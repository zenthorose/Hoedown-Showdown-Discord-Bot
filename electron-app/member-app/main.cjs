const fs = require('node:fs/promises');
const path = require('node:path');
const { app, BrowserWindow, ipcMain, safeStorage } = require('electron');
const { NsisUpdater } = require('electron-updater');
const updateConfig = require('./update-config.json');

let mainWindow;
let updater;
let sessionToken = null;
let passwordChangeToken = null;

function sessionFile() {
  return path.join(app.getPath('userData'), 'member-session.json');
}

function isTrustedSender(event) {
  return mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents;
}

function serviceUrl() {
  let url;
  try {
    url = new URL(updateConfig.apiBaseUrl);
  } catch {
    throw new Error('The Member App service URL is invalid.');
  }
  const local = !app.isPackaged && ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('The Member App service must use HTTPS.');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('The Member App service URL must not include credentials or query parameters.');
  }
  return url.origin;
}

async function readSavedSession() {
  let saved;
  try {
    saved = JSON.parse(await fs.readFile(sessionFile(), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error(`Could not read the saved Member App session: ${error.message}`);
  }
  if (!saved || typeof saved !== 'object' || !safeStorage.isEncryptionAvailable() ||
      typeof saved.encryptedToken !== 'string' || !saved.encryptedToken) {
    throw new Error('Secure session storage is unavailable or the saved session is invalid.');
  }
  try {
    const token = safeStorage.decryptString(Buffer.from(saved.encryptedToken, 'base64'));
    if (!token) throw new Error('Saved session is empty.');
    return token;
  } catch (error) {
    throw new Error(`Could not decrypt the saved Member App session: ${error.message}`);
  }
}

async function saveSession(token) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Secure session storage is unavailable on this computer.');
  }
  const encryptedToken = safeStorage.encryptString(token).toString('base64');
  await fs.mkdir(path.dirname(sessionFile()), { recursive: true });
  await fs.writeFile(sessionFile(), JSON.stringify({ encryptedToken }), 'utf8');
}

async function clearSavedSession() {
  try {
    await fs.unlink(sessionFile());
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  sessionToken = null;
}

async function requestApi(route, { method = 'GET', token, body } = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(new URL(route, `${serviceUrl()}/`), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal
    });
    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error(response.ok
        ? 'The Member App service returned an invalid response.'
        : `The Member App service returned HTTP ${response.status} with a non-JSON response.`);
    }
    return { response, data };
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('The Member App request timed out. Check your connection and retry.');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function requireSuccessfulResponse(result) {
  if (!result.response.ok) {
    throw new Error(typeof result.data.error === 'string'
      ? result.data.error
      : `The Member App service returned HTTP ${result.response.status}.`);
  }
  return result.data;
}

function validateProfile(profile) {
  if (!profile || typeof profile !== 'object' ||
      typeof profile.discordId !== 'string' || !/^\d{17,20}$/.test(profile.discordId) ||
      typeof profile.username !== 'string' || !profile.username.trim() || profile.username.length > 64 ||
      typeof profile.avatarUrl !== 'string' || profile.avatarUrl.length > 512 ||
      (profile.avatarUrl && !/^https:\/\/cdn\.discordapp\.com\//.test(profile.avatarUrl))) {
    throw new Error('The Member App service returned an invalid Discord profile.');
  }
  return {
    discordId: profile.discordId,
    username: profile.username,
    avatarUrl: profile.avatarUrl
  };
}

const themeColorFields = ['background', 'surface', 'accent', 'accentText', 'text', 'muted', 'border'];

function validateThemeColors(colors) {
  if (!colors || typeof colors !== 'object' || Array.isArray(colors) ||
      Object.keys(colors).length !== themeColorFields.length ||
      Object.keys(colors).some((field) => !themeColorFields.includes(field)) ||
      themeColorFields.some((field) => typeof colors[field] !== 'string' || !/^#[0-9a-f]{6}$/i.test(colors[field]))) {
    throw new Error('The Member App service returned invalid theme colors.');
  }
  return Object.fromEntries(themeColorFields.map((field) => [field, colors[field].toLowerCase()]));
}

function requireSessionToken() {
  if (!sessionToken) throw new Error('Sign in again to manage your account settings.');
  return sessionToken;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 900,
    height: 640,
    minWidth: 720,
    minHeight: 520,
    title: 'Hoedown Showdown Member App',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
}

function configureUpdater() {
  if (!app.isPackaged) return;
  const serviceUrl = new URL(updateConfig.apiBaseUrl);
  if (serviceUrl.protocol !== 'https:' || !['beta', 'stable'].includes(updateConfig.updateChannel)) {
    throw new Error('Member App update configuration is invalid.');
  }
  updater = new NsisUpdater({
    provider: 'generic',
    url: `${serviceUrl.origin}/api/member-app-updates/${updateConfig.updateChannel}/`
  });
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.on('update-available', (info) => {
    mainWindow?.webContents.send('member:update-status', `Update ${info.version} is available.`);
  });
  updater.on('update-not-available', () => {
    mainWindow?.webContents.send('member:update-status', 'The app is up to date.');
  });
  updater.on('error', (error) => {
    mainWindow?.webContents.send('member:update-status', `Update check failed: ${error.message}`);
  });
  updater.on('download-progress', (progress) => {
    mainWindow?.webContents.send('member:update-status', `Downloading update: ${Math.round(progress.percent)}%.`);
  });
  updater.on('update-downloaded', () => {
    mainWindow?.webContents.send('member:update-status', 'Update downloaded. Restart to install it.');
  });
}

ipcMain.handle('member:check-updates', async (event) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted update request.');
  if (!updater) return { available: false, message: 'Updates are available in the installed app.' };
  const result = await updater.checkForUpdates();
  return { available: Boolean(result && result.updateInfo && result.updateInfo.version !== app.getVersion()) };
});

ipcMain.handle('member:download-update', async (event) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted update request.');
  if (!updater) throw new Error('Updates are available in the installed app.');
  await updater.downloadUpdate();
});

ipcMain.handle('member:install-update', (event) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted update request.');
  if (!updater) throw new Error('Updates are available in the installed app.');
  updater.quitAndInstall();
});

ipcMain.handle('member:auth-status', async (event) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App status request.');
  if (!sessionToken) sessionToken = await readSavedSession();
  if (!sessionToken) return { signedIn: false };
  const result = await requestApi('/api/member/auth/profile', { token: sessionToken });
  if (result.response.status === 401) {
    await clearSavedSession();
    return { signedIn: false };
  }
  const data = requireSuccessfulResponse(result);
  return { signedIn: true, profile: validateProfile(data.profile) };
});

ipcMain.handle('member:login', async (event, credentials) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App sign-in request.');
  if (!credentials || typeof credentials.username !== 'string' ||
      typeof credentials.password !== 'string' ||
      credentials.username.length > 64 || credentials.password.length > 128) {
    throw new TypeError('Enter a valid username and password.');
  }
  await clearSavedSession();
  passwordChangeToken = null;
  const data = requireSuccessfulResponse(await requestApi('/api/member/auth/login', {
    method: 'POST',
    body: { username: credentials.username, password: credentials.password }
  }));
  if (data.passwordChangeRequired === true) {
    if (typeof data.resetToken !== 'string' || data.resetToken.split('.').length !== 3) {
      throw new Error('The Member App service returned an invalid password-change request.');
    }
    passwordChangeToken = data.resetToken;
    return { passwordChangeRequired: true };
  }
  if (typeof data.token !== 'string' || data.token.split('.').length !== 3) {
    throw new Error('The Member App service returned an invalid session.');
  }
  const profile = validateProfile(data.profile);
  await saveSession(data.token);
  sessionToken = data.token;
  return { signedIn: true, profile };
});

ipcMain.handle('member:change-password', async (event, password) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App password-change request.');
  if (!passwordChangeToken || typeof password !== 'string') {
    throw new Error('Sign in again to change the temporary password.');
  }
  const result = await requestApi('/api/member/auth/change-password', {
    method: 'POST',
    token: passwordChangeToken,
    body: { password }
  });
  if (result.response.status === 401) passwordChangeToken = null;
  const data = requireSuccessfulResponse(result);
  if (typeof data.token !== 'string' || data.token.split('.').length !== 3) {
    throw new Error('The Member App service returned an invalid session.');
  }
  const profile = validateProfile(data.profile);
  await saveSession(data.token);
  sessionToken = data.token;
  passwordChangeToken = null;
  return { signedIn: true, profile };
});

ipcMain.handle('member:update-password', async (event, values) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App password-update request.');
  if (!values || typeof values.currentPassword !== 'string' || typeof values.password !== 'string' ||
      values.currentPassword.length > 128 || values.password.length > 128) {
    throw new TypeError('Enter your current and new password.');
  }
  const data = requireSuccessfulResponse(await requestApi('/api/member/auth/update-password', {
    method: 'POST',
    token: requireSessionToken(),
    body: { currentPassword: values.currentPassword, password: values.password }
  }));
  if (typeof data.token !== 'string' || data.token.split('.').length !== 3) {
    throw new Error('The Member App service returned an invalid session.');
  }
  const profile = validateProfile(data.profile);
  await saveSession(data.token);
  sessionToken = data.token;
  return { signedIn: true, profile };
});

ipcMain.handle('member:get-settings', async (event) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App settings request.');
  const data = requireSuccessfulResponse(await requestApi('/api/member/auth/settings', {
    token: requireSessionToken()
  }));
  return {
    themeColors: data.themeColors === null ? null : validateThemeColors(data.themeColors)
  };
});

ipcMain.handle('member:save-theme-colors', async (event, colors) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App theme update request.');
  const validatedColors = validateThemeColors(colors);
  const data = requireSuccessfulResponse(await requestApi('/api/member/auth/settings/theme-colors', {
    method: 'PUT',
    token: requireSessionToken(),
    body: { colors: validatedColors }
  }));
  return { themeColors: validateThemeColors(data.themeColors) };
});

ipcMain.handle('member:reset-theme-colors', async (event) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App theme reset request.');
  const data = requireSuccessfulResponse(await requestApi('/api/member/auth/settings/theme-colors', {
    method: 'DELETE',
    token: requireSessionToken()
  }));
  if (data.themeColors !== null) throw new Error('The Member App service returned an invalid theme reset.');
  return { themeColors: null };
});

ipcMain.handle('member:logout', async (event) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App sign-out request.');
  if (!sessionToken) sessionToken = await readSavedSession();
  if (!sessionToken) return { signedOut: true };
  const result = await requestApi('/api/member/auth/logout', {
    method: 'POST',
    token: sessionToken
  });
  if (!result.response.ok && result.response.status !== 401) {
    requireSuccessfulResponse(result);
  }
  await clearSavedSession();
  passwordChangeToken = null;
  return { signedOut: true };
});

app.whenReady().then(() => {
  configureUpdater();
  createWindow();
  if (updater) updater.checkForUpdates().catch((error) => {
    mainWindow?.webContents.send('member:update-status', `Update check failed: ${error.message}`);
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
