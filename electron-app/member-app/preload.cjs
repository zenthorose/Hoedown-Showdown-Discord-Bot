const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('memberApp', {
  getAuthStatus: () => ipcRenderer.invoke('member:auth-status'),
  selectProfile: (profileId) => ipcRenderer.invoke('member:profile-select', profileId),
  createProfile: () => ipcRenderer.invoke('member:profile-create'),
  deleteProfile: (profileId) => ipcRenderer.invoke('member:profile-delete', profileId),
  backToProfiles: () => ipcRenderer.invoke('member:profile-back-to-list'),
  login: (credentials) => ipcRenderer.invoke('member:login', credentials),
  changeTemporaryPassword: (password) => ipcRenderer.invoke('member:change-password', password),
  updatePassword: (values) => ipcRenderer.invoke('member:update-password', values),
  getSettings: () => ipcRenderer.invoke('member:get-settings'),
  saveThemeColors: (colors) => ipcRenderer.invoke('member:save-theme-colors', colors),
  resetThemeColors: () => ipcRenderer.invoke('member:reset-theme-colors'),
  rejoinTicTacToeLobby: () => ipcRenderer.invoke('member:tictactoe-rejoin-lobby'),
  createTicTacToeLobby: () => ipcRenderer.invoke('member:tictactoe-create-lobby'),
  joinTicTacToeLobby: (code) => ipcRenderer.invoke('member:tictactoe-join-lobby', code),
  getTicTacToeLobby: (code) => ipcRenderer.invoke('member:tictactoe-get-lobby', code),
  copyTicTacToeLobbyCode: (code) => ipcRenderer.invoke('member:tictactoe-copy-lobby-code', code),
  makeTicTacToeMove: (values) => ipcRenderer.invoke('member:tictactoe-move', values),
  resetTicTacToeGame: (code) => ipcRenderer.invoke('member:tictactoe-reset-game', code),
  setTicTacToeRole: (values) => ipcRenderer.invoke('member:tictactoe-set-role', values),
  leaveTicTacToeLobby: (code) => ipcRenderer.invoke('member:tictactoe-leave-lobby', code),
  logout: () => ipcRenderer.invoke('member:logout'),
  checkForUpdates: () => ipcRenderer.invoke('member:check-updates'),
  downloadUpdate: () => ipcRenderer.invoke('member:download-update'),
  installUpdate: () => ipcRenderer.invoke('member:install-update'),
  onUpdateStatus: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Update status callback must be a function.');
    const listener = (_event, message) => callback(message);
    ipcRenderer.on('member:update-status', listener);
    return () => ipcRenderer.removeListener('member:update-status', listener);
  }
});
