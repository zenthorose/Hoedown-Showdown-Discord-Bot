const fs = require('node:fs/promises');
const path = require('node:path');
const { app, BrowserWindow, clipboard, ipcMain, safeStorage } = require('electron');
const { NsisUpdater } = require('electron-updater');
const updateConfig = require('./update-config.json');
const { createProfileStore } = require('./profile-store.cjs');

let mainWindow;
let updater;
let profileStore;
let activeProfileId = null;
let activeProfile = null;
let sessionToken = null;
let passwordChangeToken = null;

function sessionFile(profileId = activeProfileId) {
  if (!profileStore || !profileId) throw new Error('Select a Member App profile first.');
  return profileStore.sessionPath(profileId);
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
  const file = sessionFile();
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ encryptedToken }), 'utf8');
}

async function clearSavedSession() {
  if (!activeProfileId) {
    sessionToken = null;
    return;
  }
  try {
    await fs.unlink(sessionFile());
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  sessionToken = null;
}

function clearActiveProfile() {
  activeProfileId = null;
  activeProfile = null;
  sessionToken = null;
  passwordChangeToken = null;
}

async function getProfileSelectionState(error = '') {
  const state = {
    signedIn: false,
    profileSelection: true,
    profiles: await profileStore.listProfiles()
  };
  if (error) state.error = error;
  return state;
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
const TIC_TAC_TOE_LOBBY_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{6}$/;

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

function normalizeTicTacToeLobbyCode(value) {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!TIC_TAC_TOE_LOBBY_CODE_PATTERN.test(code)) {
    throw new TypeError('Enter a valid six-character lobby code.');
  }
  return code;
}

function validateTicTacToeLobby(lobby) {
  const participants = lobby && Array.isArray(lobby.participants) ? lobby.participants : [];
  const players = participants.filter((participant) => participant && participant.role === 'player');
  const spectators = participants.filter((participant) => participant && participant.role === 'spectator');
  const playerMarks = players.map((participant) => participant.mark);
  const validParticipants = participants.every((participant) =>
    participant && typeof participant.username === 'string' &&
    typeof participant.avatarUrl === 'string' && participant.avatarUrl.length <= 512 &&
    (!participant.avatarUrl || /^https:\/\/cdn\.discordapp\.com\//.test(participant.avatarUrl)) &&
    typeof participant.isYou === 'boolean' && typeof participant.isHost === 'boolean' &&
    (participant.role === 'player'
      ? participant.mark === 'X' || participant.mark === 'O'
      : participant.role === 'spectator' && participant.mark === null));
  if (!lobby || typeof lobby !== 'object' ||
      typeof lobby.code !== 'string' || !TIC_TAC_TOE_LOBBY_CODE_PATTERN.test(lobby.code) ||
      !['waiting', 'playing', 'finished'].includes(lobby.status) ||
      !Array.isArray(lobby.board) || lobby.board.length !== 9 ||
      lobby.board.some((cell) => cell !== null && cell !== 'X' && cell !== 'O') ||
      participants.length < 1 || participants.length > 3 ||
      spectators.length > 3 || !validParticipants || new Set(playerMarks).size !== playerMarks.length ||
      !Number.isSafeInteger(lobby.version) ||
      !Array.isArray(lobby.winningLine) ||
      lobby.winningLine.some((cell) => !Number.isInteger(cell) || cell < 0 || cell > 8)) {
    throw new Error('The Member App service returned an invalid Tic-Tac-Toe lobby.');
  }
  return {
    code: lobby.code,
    status: lobby.status,
    board: lobby.board,
    currentTurn: lobby.currentTurn === 'X' || lobby.currentTurn === 'O' ? lobby.currentTurn : null,
    winner: lobby.winner === 'X' || lobby.winner === 'O' ? lobby.winner : null,
    winningLine: lobby.winningLine,
    version: lobby.version,
    createdAt: lobby.createdAt,
    updatedAt: lobby.updatedAt,
    expiresAt: lobby.expiresAt,
    participants: lobby.participants.map((participant) => ({
      username: participant.username,
      avatarUrl: participant.avatarUrl,
      role: participant.role,
      mark: participant.mark,
      isYou: participant.isYou,
      isHost: participant.isHost
    }))
  };
}

async function requestTicTacToeApi(route, { notFoundAsNull = false, ...options } = {}) {
  const result = await requestApi(route, { ...options, token: requireSessionToken() });
  if (notFoundAsNull && result.response.status === 404) return null;
  return requireSuccessfulResponse(result);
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

ipcMain.handle('member:profile-select', async (event, profileId) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App profile selection request.');
  const profile = await profileStore.readProfile(profileId);
  if (!profile) {
    return getProfileSelectionState('That saved profile could not be found.');
  }
  activeProfileId = profile.id;
  activeProfile = profile;
  sessionToken = null;
  passwordChangeToken = null;
  try {
    return await getCurrentAuthStatus();
  } catch (error) {
    clearActiveProfile();
    return getProfileSelectionState(error.message || 'Could not open this saved profile.');
  }
});

ipcMain.handle('member:profile-create', async (event) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App profile creation request.');
  if (activeProfileId) throw new Error('Return to the profile list before adding another account.');
  const profile = await profileStore.createProfile();
  activeProfileId = profile.id;
  activeProfile = profile;
  sessionToken = null;
  passwordChangeToken = null;
  return { signedIn: false, profileSelected: true, profileName: '' };
});

ipcMain.handle('member:profile-delete', async (event, profileId) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App profile deletion request.');
  if (activeProfileId) throw new Error('Return to the profile list before deleting a profile.');
  const deleted = await profileStore.deleteProfile(profileId);
  const state = await getProfileSelectionState();
  if (!deleted) return { ...state, error: 'That saved profile could not be found.' };
  return { ...state, profileDeleted: true };
});

ipcMain.handle('member:profile-back-to-list', async (event) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App profile navigation request.');
  clearActiveProfile();
  return getProfileSelectionState();
});

async function getCurrentAuthStatus() {
  if (!activeProfileId) return getProfileSelectionState();
  if (!sessionToken) sessionToken = await readSavedSession();
  if (!sessionToken) {
    return {
      signedIn: false,
      profileSelected: true,
      profileName: activeProfile && activeProfile.username || ''
    };
  }
  const result = await requestApi('/api/member/auth/profile', { token: sessionToken });
  if (result.response.status === 401) {
    await clearSavedSession();
    return {
      signedIn: false,
      profileSelected: true,
      profileName: activeProfile && activeProfile.username || '',
      error: result.data.error || 'Your session expired. Sign in again.'
    };
  }
  const data = requireSuccessfulResponse(result);
  const profile = validateProfile(data.profile);
  activeProfile = await profileStore.updateAccount(
    activeProfileId,
    profile.username,
    profile.avatarUrl
  );
  return { signedIn: true, profile };
}

ipcMain.handle('member:auth-status', async (event) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App status request.');
  return getCurrentAuthStatus();
});

ipcMain.handle('member:login', async (event, credentials) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App sign-in request.');
  if (!activeProfileId) throw new Error('Select or add a saved profile before signing in.');
  if (!credentials || typeof credentials.username !== 'string' ||
      typeof credentials.password !== 'string' ||
      credentials.username.length > 64 || credentials.password.length > 128) {
    throw new TypeError('Enter a valid username and password.');
  }
  const startedAt = Date.now();
  passwordChangeToken = null;
  try {
    const result = await requestApi('/api/member/auth/login', {
      method: 'POST',
      body: { username: credentials.username, password: credentials.password }
    });
    if (!app.isPackaged) {
      console.info(`[Member App] Sign-in service responded HTTP ${result.response.status} after ${Date.now() - startedAt}ms.`);
    }
    const data = requireSuccessfulResponse(result);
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
    activeProfile = await profileStore.updateAccount(
      activeProfileId,
      profile.username,
      profile.avatarUrl
    );
    await saveSession(data.token);
    sessionToken = data.token;
    if (!app.isPackaged) console.info('[Member App] Sign-in completed and the local session was saved.');
    return { signedIn: true, profile };
  } catch (error) {
    if (!app.isPackaged) {
      console.error(`[Member App] Sign-in failed after ${Date.now() - startedAt}ms:`, error);
    }
    throw error;
  }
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
  activeProfile = await profileStore.updateAccount(
    activeProfileId,
    profile.username,
    profile.avatarUrl
  );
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
  activeProfile = await profileStore.updateAccount(
    activeProfileId,
    profile.username,
    profile.avatarUrl
  );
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

ipcMain.handle('member:tictactoe-rejoin-lobby', async (event) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Tic-Tac-Toe request.');
  const data = await requestTicTacToeApi('/api/member/games/tictactoe/my-lobby/rejoin', {
    method: 'POST'
  });
  return { lobby: data && data.lobby ? validateTicTacToeLobby(data.lobby) : null };
});

ipcMain.handle('member:tictactoe-create-lobby', async (event) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Tic-Tac-Toe request.');
  const data = await requestTicTacToeApi('/api/member/games/tictactoe/lobbies', { method: 'POST' });
  return { lobby: validateTicTacToeLobby(data.lobby) };
});

ipcMain.handle('member:tictactoe-join-lobby', async (event, rawCode) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Tic-Tac-Toe request.');
  const code = normalizeTicTacToeLobbyCode(rawCode);
  const data = await requestTicTacToeApi(`/api/member/games/tictactoe/lobbies/${code}/join`, { method: 'POST' });
  return { lobby: validateTicTacToeLobby(data.lobby) };
});

ipcMain.handle('member:tictactoe-get-lobby', async (event, rawCode) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Tic-Tac-Toe request.');
  const code = normalizeTicTacToeLobbyCode(rawCode);
  const data = await requestTicTacToeApi(`/api/member/games/tictactoe/lobbies/${code}`, {
    notFoundAsNull: true
  });
  return { lobby: data && data.lobby ? validateTicTacToeLobby(data.lobby) : null };
});

ipcMain.handle('member:tictactoe-copy-lobby-code', (event, rawCode) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Tic-Tac-Toe clipboard request.');
  const code = normalizeTicTacToeLobbyCode(rawCode);
  clipboard.writeText(code);
  return { copied: true };
});

ipcMain.handle('member:tictactoe-move', async (event, values) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Tic-Tac-Toe request.');
  if (!values || !Number.isInteger(values.cell) || values.cell < 0 || values.cell > 8) {
    throw new TypeError('Choose a valid board square.');
  }
  const code = normalizeTicTacToeLobbyCode(values.code);
  const data = await requestTicTacToeApi(`/api/member/games/tictactoe/lobbies/${code}/moves`, {
    method: 'POST',
    body: { cell: values.cell }
  });
  return { lobby: validateTicTacToeLobby(data.lobby) };
});

ipcMain.handle('member:tictactoe-reset-game', async (event, rawCode) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Tic-Tac-Toe request.');
  const code = normalizeTicTacToeLobbyCode(rawCode);
  const data = await requestTicTacToeApi(`/api/member/games/tictactoe/lobbies/${code}/reset`, {
    method: 'POST'
  });
  return { lobby: validateTicTacToeLobby(data.lobby) };
});

ipcMain.handle('member:tictactoe-set-role', async (event, values) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Tic-Tac-Toe request.');
  if (!values || !['X', 'O', 'spectator'].includes(values.role)) {
    throw new TypeError('Choose X, O, or Spectator.');
  }
  const code = normalizeTicTacToeLobbyCode(values.code);
  const data = await requestTicTacToeApi(`/api/member/games/tictactoe/lobbies/${code}/role`, {
    method: 'POST',
    body: { role: values.role }
  });
  return { lobby: validateTicTacToeLobby(data.lobby) };
});

ipcMain.handle('member:tictactoe-leave-lobby', async (event, rawCode) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Tic-Tac-Toe request.');
  const code = normalizeTicTacToeLobbyCode(rawCode);
  const data = await requestTicTacToeApi(`/api/member/games/tictactoe/lobbies/${code}/leave`, {
    method: 'POST'
  });
  return {
    left: true,
    lobby: data && data.lobby ? validateTicTacToeLobby(data.lobby) : null
  };
});

ipcMain.handle('member:logout', async (event) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App sign-out request.');
  if (!sessionToken) sessionToken = await readSavedSession();
  if (sessionToken) {
    const result = await requestApi('/api/member/auth/logout', {
      method: 'POST',
      token: sessionToken
    });
    if (!result.response.ok && result.response.status !== 401) {
      requireSuccessfulResponse(result);
    }
  }
  await clearSavedSession();
  clearActiveProfile();
  return getProfileSelectionState();
});

app.whenReady().then(async () => {
  profileStore = createProfileStore(app.getPath('userData'));
  await profileStore.migrateLegacySession();
  configureUpdater();
  createWindow();
  if (updater) updater.checkForUpdates().catch((error) => {
    mainWindow?.webContents.send('member:update-status', `Update check failed: ${error.message}`);
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
