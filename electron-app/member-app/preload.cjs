const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('memberApp', {
  getAuthStatus: () => ipcRenderer.invoke('member:auth-status'),
  login: (credentials) => ipcRenderer.invoke('member:login', credentials),
  changeTemporaryPassword: (password) => ipcRenderer.invoke('member:change-password', password),
  updatePassword: (values) => ipcRenderer.invoke('member:update-password', values),
  getSettings: () => ipcRenderer.invoke('member:get-settings'),
  saveThemeColors: (colors) => ipcRenderer.invoke('member:save-theme-colors', colors),
  resetThemeColors: () => ipcRenderer.invoke('member:reset-theme-colors'),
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
