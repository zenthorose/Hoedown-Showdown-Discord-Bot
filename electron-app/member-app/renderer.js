const status = document.getElementById('update-status');
const downloadButton = document.getElementById('download-update');
const installButton = document.getElementById('install-update');
const authStatus = document.getElementById('auth-status');
const authView = document.getElementById('auth-view');
const loginForm = document.getElementById('login-form');
const passwordForm = document.getElementById('password-form');
const appShell = document.getElementById('app-shell');
const homeView = document.getElementById('home-view');
const featureView = document.getElementById('feature-view');
const settingsView = document.getElementById('settings-view');
const settingsFeedback = document.getElementById('settings-feedback');
const themeInputs = [...document.querySelectorAll('[data-theme-color]')];
const accountDialog = document.getElementById('account-settings-dialog');
const accountDialogStatus = document.getElementById('account-dialog-status');
const accountSettingsOptions = document.getElementById('account-settings-options');
const accountPasswordForm = document.getElementById('account-password-form');
const DEFAULT_THEME_COLORS = {
  background: '#101413',
  surface: '#171d19',
  accent: '#a8863b',
  accentText: '#f0d58f',
  text: '#f2f5ef',
  muted: '#a5aea6',
  border: '#536044'
};
const THEME_VARIABLES = {
  background: '--theme-background',
  surface: '--theme-surface',
  accent: '--theme-accent',
  accentText: '--theme-accent-text',
  text: '--theme-text',
  muted: '--theme-muted',
  border: '--theme-border'
};
const pageDetails = {
  tictactoe: {
    title: 'Tic-Tac-Toe',
    icon: '✕',
    description: 'Challenge another member to a quick game of Tic-Tac-Toe.'
  },
  bingo: {
    title: 'Custom Bingo',
    icon: '▦',
    description: 'Create and play bingo with custom Hoedown cards.'
  },
  streamers: {
    title: 'Live Streamers',
    icon: '📺',
    description: 'Browse and search Hoedown streamers who are live.'
  }
};

function showPage(page) {
  const isHome = page === 'home';
  const isSettings = page === 'settings';
  homeView.hidden = !isHome;
  featureView.hidden = isHome || isSettings;
  settingsView.hidden = !isSettings;
  document.querySelectorAll('.nav-item').forEach((button) => {
    const active = button.dataset.page === page;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  if (isHome) {
    document.getElementById('page-title').textContent = 'Home';
    return;
  }
  if (isSettings) {
    document.getElementById('page-title').textContent = 'Settings';
    return;
  }
  const details = pageDetails[page];
  if (!details) return;
  document.getElementById('page-title').textContent = details.title;
  document.getElementById('feature-icon').textContent = details.icon;
  document.getElementById('feature-heading').textContent = details.title;
  document.getElementById('feature-description').textContent = details.description;
}

function showSignedOut(message = '') {
  authView.hidden = false;
  appShell.hidden = true;
  loginForm.hidden = false;
  passwordForm.hidden = true;
  authStatus.textContent = message;
}

function showPasswordChange() {
  authView.hidden = false;
  appShell.hidden = true;
  loginForm.hidden = true;
  passwordForm.hidden = false;
  authStatus.textContent = 'Change your temporary password to continue.';
}

function applyThemeColors(colors) {
  const selectedColors = colors || DEFAULT_THEME_COLORS;
  Object.entries(THEME_VARIABLES).forEach(([key, variable]) => {
    document.documentElement.style.setProperty(variable, selectedColors[key]);
  });
  themeInputs.forEach((input) => {
    input.value = selectedColors[input.dataset.themeColor];
  });
}

function setSettingsFeedback(message, isError = false) {
  settingsFeedback.textContent = message;
  settingsFeedback.dataset.error = String(isError);
}

function setAccountDialogStatus(message, isError = false) {
  accountDialogStatus.textContent = message;
  accountDialogStatus.dataset.error = String(isError);
}

async function loadAccountSettings() {
  try {
    const result = await window.memberApp.getSettings();
    applyThemeColors(result.themeColors);
    setSettingsFeedback('');
  } catch (error) {
    setSettingsFeedback(error.message || 'Could not load your saved appearance settings.', true);
  }
}

async function showProfile(profile) {
  authView.hidden = true;
  appShell.hidden = false;
  loginForm.hidden = true;
  passwordForm.hidden = true;
  document.getElementById('account-name').textContent = profile.username;
  document.getElementById('welcome-name').textContent = profile.username;
  const avatar = document.getElementById('account-avatar');
  avatar.hidden = !profile.avatarUrl;
  if (profile.avatarUrl) avatar.src = profile.avatarUrl;
  else avatar.removeAttribute('src');
  showPage('home');
  await loadAccountSettings();
}

document.querySelectorAll('[data-page]').forEach((button) => {
  button.addEventListener('click', () => showPage(button.dataset.page));
});

window.memberApp.onUpdateStatus((message) => {
  status.textContent = message;
  downloadButton.hidden = !message.includes('is available');
  installButton.hidden = !message.includes('Update downloaded');
});

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = loginForm.querySelector('button[type="submit"]');
  button.disabled = true;
  authStatus.textContent = 'Signing in…';
  try {
    const result = await window.memberApp.login({
      username: document.getElementById('username').value,
      password: document.getElementById('password').value
    });
    document.getElementById('password').value = '';
    if (result.passwordChangeRequired) {
      showPasswordChange();
      return;
    }
    await showProfile(result.profile);
  } catch (error) {
    showSignedOut(error.message || 'Could not sign in.');
  } finally {
    document.getElementById('password').value = '';
    button.disabled = false;
  }
});

passwordForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const password = document.getElementById('temporary-new-password').value;
  if (password !== document.getElementById('temporary-confirm-password').value) {
    authStatus.textContent = 'The passwords do not match.';
    return;
  }
  const button = passwordForm.querySelector('button[type="submit"]');
  button.disabled = true;
  authStatus.textContent = 'Changing your password…';
  try {
    const result = await window.memberApp.changeTemporaryPassword(password);
    document.getElementById('temporary-new-password').value = '';
    document.getElementById('temporary-confirm-password').value = '';
    await showProfile(result.profile);
  } catch (error) {
    authStatus.textContent = error.message || 'Could not change your password.';
  } finally {
    button.disabled = false;
  }
});

async function signOut(message) {
  try {
    await window.memberApp.logout();
    accountDialog.close();
    showSignedOut(message);
  } catch (error) {
    setAccountDialogStatus(error.message || 'Could not sign out.', true);
  }
}

document.getElementById('open-account-settings').addEventListener('click', () => {
  accountSettingsOptions.hidden = false;
  accountPasswordForm.hidden = true;
  setAccountDialogStatus('');
  accountDialog.showModal();
});

document.getElementById('close-account-settings').addEventListener('click', () => accountDialog.close());
document.getElementById('open-password-form').addEventListener('click', () => {
  accountSettingsOptions.hidden = true;
  accountPasswordForm.hidden = false;
  setAccountDialogStatus('');
  document.getElementById('current-password').focus();
});
document.getElementById('cancel-password-change').addEventListener('click', () => {
  accountPasswordForm.reset();
  accountPasswordForm.hidden = true;
  accountSettingsOptions.hidden = false;
  setAccountDialogStatus('');
});
accountDialog.addEventListener('close', () => {
  accountPasswordForm.reset();
  accountPasswordForm.hidden = true;
  accountSettingsOptions.hidden = false;
});

accountPasswordForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const password = document.getElementById('new-password').value;
  if (password !== document.getElementById('confirm-password').value) {
    setAccountDialogStatus('The passwords do not match.', true);
    return;
  }
  const button = document.getElementById('submit-password-change');
  button.disabled = true;
  setAccountDialogStatus('Changing your password…');
  try {
    const result = await window.memberApp.updatePassword({
      currentPassword: document.getElementById('current-password').value,
      password
    });
    await showProfile(result.profile);
    accountDialog.close();
    authStatus.textContent = '';
  } catch (error) {
    setAccountDialogStatus(error.message || 'Could not change your password.', true);
  } finally {
    button.disabled = false;
  }
});

document.getElementById('sign-out').addEventListener('click', () => signOut('You have signed out.'));

themeInputs.forEach((input) => {
  input.addEventListener('input', () => {
    const colors = Object.fromEntries(themeInputs.map((control) => [control.dataset.themeColor, control.value]));
    applyThemeColors(colors);
    setSettingsFeedback('Unsaved changes');
  });
});

document.getElementById('save-theme-colors').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  setSettingsFeedback('Saving appearance…');
  try {
    const colors = Object.fromEntries(themeInputs.map((input) => [input.dataset.themeColor, input.value]));
    const result = await window.memberApp.saveThemeColors(colors);
    applyThemeColors(result.themeColors);
    setSettingsFeedback('Appearance saved to your account.');
  } catch (error) {
    setSettingsFeedback(error.message || 'Could not save your appearance settings.', true);
  } finally {
    button.disabled = false;
  }
});

document.getElementById('reset-theme-colors').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  setSettingsFeedback('Resetting appearance…');
  try {
    await window.memberApp.resetThemeColors();
    applyThemeColors(DEFAULT_THEME_COLORS);
    setSettingsFeedback('Appearance reset to defaults.');
  } catch (error) {
    setSettingsFeedback(error.message || 'Could not reset your appearance settings.', true);
  } finally {
    button.disabled = false;
  }
});

window.memberApp.getAuthStatus().then(async (result) => {
  if (result.signedIn) await showProfile(result.profile);
  else showSignedOut();
}).catch((error) => {
  showSignedOut(error.message || 'Could not restore your saved session.');
});

document.getElementById('check-updates').addEventListener('click', async () => {
  status.textContent = 'Checking for updates…';
  try {
    const result = await window.memberApp.checkForUpdates();
    if (!result.available) status.textContent = result.message || 'The app is up to date.';
  } catch (error) {
    status.textContent = `Update check failed: ${error.message}`;
  }
});

downloadButton.addEventListener('click', async () => {
  downloadButton.disabled = true;
  try {
    await window.memberApp.downloadUpdate();
  } catch (error) {
    status.textContent = `Update download failed: ${error.message}`;
  } finally {
    downloadButton.disabled = false;
  }
});

installButton.addEventListener('click', () => window.memberApp.installUpdate());
