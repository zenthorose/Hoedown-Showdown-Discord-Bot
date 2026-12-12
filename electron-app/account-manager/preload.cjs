const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('admin', {
  getSettings: () => ipcRenderer.invoke('admin:get-settings'),
  saveSettings: (settings) => ipcRenderer.invoke('admin:save-settings', settings),
  testConnection: () => ipcRenderer.invoke('admin:test-connection'),
  enrollPasskey: () => ipcRenderer.invoke('admin:enroll-passkey'),
  addPasskey: () => ipcRenderer.invoke('admin:add-passkey'),
  signInPasskey: () => ipcRenderer.invoke('admin:sign-in-passkey'),
  cancelPasskeyFlow: () => ipcRenderer.invoke('admin:cancel-passkey-flow'),
  signOutAdmin: () => ipcRenderer.invoke('admin:sign-out'),
  checkAdminAppUpdate: () => ipcRenderer.invoke('admin:check-app-update'),
  installAdminAppUpdate: () => ipcRenderer.invoke('admin:install-app-update'),
  listAdminSessions: () => ipcRenderer.invoke('admin:list-sessions'),
  revokeAdminSession: (sessionId) => ipcRenderer.invoke('admin:revoke-session', sessionId),
  listUsers: () => ipcRenderer.invoke('admin:list-users'),
  listMemberAccounts: () => ipcRenderer.invoke('admin:list-member-accounts'),
  listBetaTesters: () => ipcRenderer.invoke('admin:list-beta-testers'),
  reviewBetaTester: (discordId, action) =>
    ipcRenderer.invoke('admin:review-beta-tester', { discordId, action }),
  listBackups: () => ipcRenderer.invoke('admin:list-backups'),
  createBackups: (collections) => ipcRenderer.invoke('admin:create-backups', collections),
  generateDatabaseExportKey: () => ipcRenderer.invoke('admin:generate-database-export-key'),
  downloadDatabaseExport: (recoveryKey) =>
    ipcRenderer.invoke('admin:download-database-export', recoveryKey),
  selectDatabaseExport: () => ipcRenderer.invoke('admin:select-database-export'),
  cancelDatabaseRestoreSelection: () =>
    ipcRenderer.invoke('admin:cancel-database-restore-selection'),
  restoreDatabaseExport: (options) =>
    ipcRenderer.invoke('admin:restore-database-export', options),
  wipeCollections: (collections) => ipcRenderer.invoke('admin:wipe-collections', collections),
  getReplacementOptions: (target) => ipcRenderer.invoke('admin:get-replacement-options', target),
  chooseReplacementCsv: () => ipcRenderer.invoke('admin:choose-replacement-csv'),
  replaceFromBackup: (input) => ipcRenderer.invoke('admin:replace-from-backup', input),
  replaceFromCsv: (input) => ipcRenderer.invoke('admin:replace-from-csv', input),
  mergePastTeamsCsv: (input) => ipcRenderer.invoke('admin:merge-past-teams-csv', input),
  getBotSettings: () => ipcRenderer.invoke('admin:get-bot-settings'),
  saveBotSettings: (settings) => ipcRenderer.invoke('admin:save-bot-settings', settings),
  createUser: (account) => ipcRenderer.invoke('admin:create-user', account),
  createMemberAccount: (account) => ipcRenderer.invoke('admin:create-member-account', account),
  linkDiscord: (username, discordId) =>
    ipcRenderer.invoke('admin:link-discord', { username, discordId }),
  linkMemberDiscord: (username, discordId) =>
    ipcRenderer.invoke('admin:link-member-discord', { username, discordId }),
  manageUser: (action, username, active) =>
    ipcRenderer.invoke('admin:manage-user', { action, username, active }),
  manageMemberAccount: (action, username, active) =>
    ipcRenderer.invoke('admin:manage-member-account', { action, username, active }),
  listDevices: (username) => ipcRenderer.invoke('admin:list-devices', username),
  revokeDevice: (username, deviceId) => ipcRenderer.invoke('admin:revoke-device', { username, deviceId }),
  listMemberDevices: (username) => ipcRenderer.invoke('admin:list-member-devices', username),
  revokeMemberDevice: (username, deviceId) =>
    ipcRenderer.invoke('admin:revoke-member-device', { username, deviceId }),
  listAudit: (filters) => ipcRenderer.invoke('admin:list-audit', filters),
  saveAudit: (events) => ipcRenderer.invoke('admin:save-audit', events),
  saveReleaseSettings: (settings) => ipcRenderer.invoke('release:save-settings', settings),
  chooseSource: () => ipcRenderer.invoke('release:choose-source'),
  chooseOutput: () => ipcRenderer.invoke('release:choose-output'),
  getReleaseInfo: () => ipcRenderer.invoke('release:get-info'),
  setChannel: (channel) => ipcRenderer.invoke('release:set-channel', channel),
  fetchPublishedVersions: () => ipcRenderer.invoke('release:fetch-versions'),
  updateVersions: (versions, selections) => ipcRenderer.invoke('release:update-versions', { versions, selections }),
  listReleaseDownloadLinks: () => ipcRenderer.invoke('release:list-download-links'),
  createReleaseDownloadLink: (application, channel) =>
    ipcRenderer.invoke('release:create-download-link', { application, channel }),
  runReleaseTask: (task, channel, confirmationId) =>
    ipcRenderer.invoke('release:run-task', { task, channel, confirmationId }),
  cancelPublishConfirmation: (confirmationId) =>
    ipcRenderer.invoke('release:cancel-publish-confirmation', confirmationId),
  copyText: (text) => ipcRenderer.invoke('admin:copy-text', text),
  onOutput: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Build output callback must be a function.');
    const listener = (_event, text) => callback(text);
    ipcRenderer.on('release:output', listener);
    return () => ipcRenderer.removeListener('release:output', listener);
  },
  onBuildEtaStart: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Build ETA callback must be a function.');
    const listener = (_event, estimate) => callback(estimate);
    ipcRenderer.on('release:build-eta-start', listener);
    return () => ipcRenderer.removeListener('release:build-eta-start', listener);
  },
  onAdminUpdateStatus: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Admin update callback must be a function.');
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('admin:update-status', listener);
    return () => ipcRenderer.removeListener('admin:update-status', listener);
  },
  onPasskeyLoginLink: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Passkey link callback must be a function.');
    const listener = (_event, url) => callback(url);
    ipcRenderer.on('admin:passkey-login-link', listener);
    return () => ipcRenderer.removeListener('admin:passkey-login-link', listener);
  }
});
