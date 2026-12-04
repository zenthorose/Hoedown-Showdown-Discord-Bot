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
  startTicTacToeLiveUpdates: (code) => ipcRenderer.send('member:tictactoe-watch-lobby', code),
  stopTicTacToeLiveUpdates: () => ipcRenderer.send('member:tictactoe-stop-live-updates'),
  onTicTacToeLobbyUpdate: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Tic-Tac-Toe update callback must be a function.');
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('member:tictactoe-lobby-update', listener);
    return () => ipcRenderer.removeListener('member:tictactoe-lobby-update', listener);
  },
  onTicTacToeStreamStatus: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Tic-Tac-Toe status callback must be a function.');
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('member:tictactoe-stream-status', listener);
    return () => ipcRenderer.removeListener('member:tictactoe-stream-status', listener);
  },
  rejoinTicTacToeLobby: () => ipcRenderer.invoke('member:tictactoe-rejoin-lobby'),
  createTicTacToeLobby: () => ipcRenderer.invoke('member:tictactoe-create-lobby'),
  joinTicTacToeLobby: (code) => ipcRenderer.invoke('member:tictactoe-join-lobby', code),
  getTicTacToeLobby: (code) => ipcRenderer.invoke('member:tictactoe-get-lobby', code),
  copyTicTacToeLobbyCode: (code) => ipcRenderer.invoke('member:tictactoe-copy-lobby-code', code),
  makeTicTacToeMove: (values) => ipcRenderer.invoke('member:tictactoe-move', values),
  resetTicTacToeGame: (code) => ipcRenderer.invoke('member:tictactoe-reset-game', code),
  setTicTacToeRole: (values) => ipcRenderer.invoke('member:tictactoe-set-role', values),
  leaveTicTacToeLobby: (code) => ipcRenderer.invoke('member:tictactoe-leave-lobby', code),
  startBingoLiveUpdates: (code) => ipcRenderer.send('member:bingo-watch-lobby', code),
  stopBingoLiveUpdates: () => ipcRenderer.send('member:bingo-stop-live-updates'),
  onBingoLobbyUpdate: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Custom Bingo update callback must be a function.');
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('member:bingo-lobby-update', listener);
    return () => ipcRenderer.removeListener('member:bingo-lobby-update', listener);
  },
  onBingoStreamStatus: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Custom Bingo status callback must be a function.');
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('member:bingo-stream-status', listener);
    return () => ipcRenderer.removeListener('member:bingo-stream-status', listener);
  },
  rejoinBingoLobby: () => ipcRenderer.invoke('member:bingo-rejoin-lobby'),
  createBingoLobby: () => ipcRenderer.invoke('member:bingo-create-lobby'),
  joinBingoLobby: (code) => ipcRenderer.invoke('member:bingo-join-lobby', code),
  getBingoLobby: (code) => ipcRenderer.invoke('member:bingo-get-lobby', code),
  copyBingoLobbyCode: (code) => ipcRenderer.invoke('member:bingo-copy-lobby-code', code),
  toggleBingoMark: (values) => ipcRenderer.invoke('member:bingo-toggle-mark', values),
  leaveBingoLobby: (code) => ipcRenderer.invoke('member:bingo-leave-lobby', code),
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
