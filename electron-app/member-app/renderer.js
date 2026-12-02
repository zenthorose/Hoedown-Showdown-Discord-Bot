const status = document.getElementById('update-status');
const downloadButton = document.getElementById('download-update');
const installButton = document.getElementById('install-update');
const authStatus = document.getElementById('auth-status');
const loginForm = document.getElementById('login-form');
const passwordForm = document.getElementById('password-form');
const profilePanel = document.getElementById('profile-panel');

function showSignedOut(message = '') {
  loginForm.hidden = false;
  passwordForm.hidden = true;
  profilePanel.hidden = true;
  authStatus.textContent = message;
}

function showPasswordChange() {
  loginForm.hidden = true;
  passwordForm.hidden = false;
  profilePanel.hidden = true;
  authStatus.textContent = 'Change your temporary password to continue.';
}

function showProfile(profile) {
  loginForm.hidden = true;
  passwordForm.hidden = true;
  profilePanel.hidden = false;
  document.getElementById('profile-username').textContent = profile.username;
  document.getElementById('profile-discord-id').textContent = `Discord ID: ${profile.discordId}`;
  const avatar = document.getElementById('profile-avatar');
  avatar.hidden = !profile.avatarUrl;
  avatar.src = profile.avatarUrl;
  authStatus.textContent = 'Signed in.';
}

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
    showProfile(result.profile);
  } catch (error) {
    showSignedOut(error.message || 'Could not sign in.');
  } finally {
    document.getElementById('password').value = '';
    button.disabled = false;
  }
});

passwordForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const password = document.getElementById('new-password').value;
  if (password !== document.getElementById('confirm-password').value) {
    authStatus.textContent = 'The passwords do not match.';
    return;
  }
  const button = passwordForm.querySelector('button[type="submit"]');
  button.disabled = true;
  authStatus.textContent = 'Changing your password…';
  try {
    const result = await window.memberApp.changeTemporaryPassword(password);
    document.getElementById('new-password').value = '';
    document.getElementById('confirm-password').value = '';
    showProfile(result.profile);
  } catch (error) {
    authStatus.textContent = error.message || 'Could not change your password.';
  } finally {
    button.disabled = false;
  }
});

document.getElementById('sign-out').addEventListener('click', async () => {
  try {
    await window.memberApp.logout();
    showSignedOut('You have signed out.');
  } catch (error) {
    authStatus.textContent = error.message || 'Could not sign out.';
  }
});

window.memberApp.getAuthStatus().then((result) => {
  if (result.signedIn) showProfile(result.profile);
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
