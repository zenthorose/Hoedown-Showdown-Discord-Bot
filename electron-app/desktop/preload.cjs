const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hoedown', {
  getStatus: () => ipcRenderer.invoke('auth:get-status'),
  login: (credentials) => ipcRenderer.invoke('auth:login', credentials),
  selectProfile: (profileId) => ipcRenderer.invoke('auth:select-profile', profileId),
  createProfile: () => ipcRenderer.invoke('auth:create-profile'),
  deleteProfile: (profileId) => ipcRenderer.invoke('auth:delete-profile', profileId),
  backToProfiles: () => ipcRenderer.invoke('auth:back-to-profiles'),
  changePassword: (token, password) =>
    ipcRenderer.invoke('auth:change-password', { token, password }),
  updatePassword: (currentPassword, password) =>
    ipcRenderer.invoke('auth:update-password', { currentPassword, password }),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveNotificationSettings: (notifications) =>
    ipcRenderer.invoke('settings:save-notifications', notifications),
  selectNotificationSound: (soundId) =>
    ipcRenderer.invoke('settings:select-notification-sound', soundId),
  uploadNotificationSound: (input) =>
    ipcRenderer.invoke('settings:upload-notification-sound', input),
  readNotificationSound: (soundId) =>
    ipcRenderer.invoke('settings:read-notification-sound', soundId),
  deleteNotificationSound: (soundId) =>
    ipcRenderer.invoke('settings:delete-notification-sound', soundId),
  scheduleNotificationAlarms: (alarms) =>
    ipcRenderer.invoke('notifications:schedule-alarms', alarms),
  saveThemeColors: (colors) => ipcRenderer.invoke('settings:save-theme-colors', colors),
  resetThemeColors: () => ipcRenderer.invoke('settings:reset-theme-colors'),
  openExternalUrl: (url) => ipcRenderer.invoke('app:open-external-url', url),
  copyInviteLink: (url) => ipcRenderer.invoke('invite:copy', url),
  createInvite: (requestedByDiscordId, roleChoice) =>
    ipcRenderer.invoke('members:create-invite', requestedByDiscordId, roleChoice),
  getMessageComposerOptions: () => ipcRenderer.invoke('messages:options'),
  getMessageChannelName: (channelId) =>
    ipcRenderer.invoke('messages:channel-name', channelId),
  addMessageChannel: (input) => ipcRenderer.invoke('messages:add-channel', input),
  deleteMessageChannel: (channelId) => ipcRenderer.invoke('messages:delete-channel', channelId),
  sendBotMessage: (input) => ipcRenderer.invoke('messages:send', input),
  getMembers: () => ipcRenderer.invoke('members:list'),
  getBadges: () => ipcRenderer.invoke('badges:list'),
  getBingoCards: () => ipcRenderer.invoke('bingo-cards:list'),
  reviewBingoSuggestion: (input) => ipcRenderer.invoke('bingo-suggestions:review', input),
  createBingoPrompt: (input) => ipcRenderer.invoke('bingo-prompts:create', input),
  updateBingoPrompt: (input) => ipcRenderer.invoke('bingo-prompts:update', input),
  deleteBingoPrompt: (promptId) => ipcRenderer.invoke('bingo-prompts:delete', promptId),
  createBadge: (input) => ipcRenderer.invoke('badges:create', input),
  updateBadge: (input) => ipcRenderer.invoke('badges:update', input),
  awardBadge: (badgeId, discordId) => ipcRenderer.invoke('badges:award', badgeId, discordId),
  revokeBadge: (badgeId, discordId) => ipcRenderer.invoke('badges:revoke', badgeId, discordId),
  setBadgeActive: (badgeId, active) => ipcRenderer.invoke('badges:set-active', badgeId, active),
  deleteBadge: (badgeId) => ipcRenderer.invoke('badges:delete', badgeId),
  uploadBadgeImage: (badgeId, image) =>
    ipcRenderer.invoke('badges:upload-image', badgeId, image),
  resetMemberAppPassword: (discordId) =>
    ipcRenderer.invoke('members:reset-member-app-password', discordId),
  copyMemberAppPassword: (password) =>
    ipcRenderer.invoke('members:copy-member-app-password', password),
  getMemberBingoCardHistory: (discordId, offset) =>
    ipcRenderer.invoke('members:bingo-card-history', discordId, offset),
  getAvoids: () => ipcRenderer.invoke('avoids:list'),
  grabRoundReactions: () => ipcRenderer.invoke('rounds:grab-reactions'),
  unoptInRoundMember: (targetDiscordId) =>
    ipcRenderer.invoke('rounds:unoptin', targetDiscordId),
  getTempVcChannels: () => ipcRenderer.invoke('rounds:temp-vc-channels'),
  grantTempVcAccess: (channelKey, userDiscordIds) =>
    ipcRenderer.invoke('rounds:temp-vc', channelKey, userDiscordIds),
  getHoedownResetImpact: () => ipcRenderer.invoke('rounds:hoedown-reset-impact'),
  performHoedownReset: (input) => ipcRenderer.invoke('rounds:hoedown-reset', input),
  getRoundActionStatus: () => ipcRenderer.invoke('rounds:get-status'),
  getCurrentRoundDraft: () => ipcRenderer.invoke('rounds:get-current-draft'),
  openCurrentRoundDraft: () => ipcRenderer.invoke('rounds:open-current-draft'),
  updateCurrentRoundDraftPresence: (input) =>
    ipcRenderer.invoke('rounds:update-current-draft-presence', input),
  reviewCurrentRoundDraft: (input) =>
    ipcRenderer.invoke('rounds:review-current-draft', input),
  approveCurrentRoundDraft: (input) =>
    ipcRenderer.invoke('rounds:approve-current-draft', input),
  addCurrentRoundDraftFillerTeam: (input) =>
    ipcRenderer.invoke('rounds:add-current-draft-filler-team', input),
  deleteCurrentRoundDraftFillerTeam: (input) =>
    ipcRenderer.invoke('rounds:delete-current-draft-filler-team', input),
  replaceCurrentRoundDraftPlayer: (input) =>
    ipcRenderer.invoke('rounds:replace-current-draft-player', input),
  replaceCurrentRoundDraftPlayerWithFiller: (input) =>
    ipcRenderer.invoke('rounds:replace-current-draft-player-with-filler', input),
  fillCurrentRoundDraftSlot: (input) =>
    ipcRenderer.invoke('rounds:fill-current-draft-slot', input),
  swapCurrentRoundDraftPlayers: (input) =>
    ipcRenderer.invoke('rounds:swap-current-draft-players', input),
  getTickets: (filters) => ipcRenderer.invoke('tickets:list', filters),
  getTicketPeople: (filters) => ipcRenderer.invoke('tickets:people', filters),
  getTicketsForPerson: (personId) => ipcRenderer.invoke('tickets:person', personId),
  getTicket: (collectionName, ticketId, options) =>
    ipcRenderer.invoke('tickets:get', { collectionName, ticketId, ...options }),
  createSupportTicket: (targetDiscordId) =>
    ipcRenderer.invoke('tickets:create', { targetDiscordId }),
  sendTicketReply: (input) => ipcRenderer.invoke('tickets:reply', input),
  sendTicketStaffMessage: (input) => ipcRenderer.invoke('tickets:staff-chat', input),
  editTicketReply: (input) => ipcRenderer.invoke('tickets:edit-reply', input),
  clearTicketBotMessages: (input) => ipcRenderer.invoke('tickets:clear-bot-messages', input),
  closeTicket: (input) => ipcRenderer.invoke('tickets:close', input),
  updateMember: (discordId, fields) =>
    ipcRenderer.invoke('members:update', { discordId, fields }),
  createAvoids: (input) => ipcRenderer.invoke('avoids:create', input),
  removeAvoid: (input) => ipcRenderer.invoke('avoids:remove', input),
  onMemberChange: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Member change callback must be a function.');
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('members:changed', listener);
    return () => ipcRenderer.removeListener('members:changed', listener);
  },
  onMembersResync: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Members resync callback must be a function.');
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('members:resync', listener);
    return () => ipcRenderer.removeListener('members:resync', listener);
  },
  onBadgesResync: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Badges resync callback must be a function.');
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('badges:resync', listener);
    return () => ipcRenderer.removeListener('badges:resync', listener);
  },
  onBingoCardsResync: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Bingo cards resync callback must be a function.');
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('bingo-cards:resync', listener);
    return () => ipcRenderer.removeListener('bingo-cards:resync', listener);
  },
  onAvoidsResync: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Avoids resync callback must be a function.');
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('avoids:resync', listener);
    return () => ipcRenderer.removeListener('avoids:resync', listener);
  },
  onTicketsResync: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Tickets resync callback must be a function.');
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('tickets:resync', listener);
    return () => ipcRenderer.removeListener('tickets:resync', listener);
  },
  onTicketMessage: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Ticket message callback must be a function.');
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('tickets:message', listener);
    return () => ipcRenderer.removeListener('tickets:message', listener);
  },
  onTicketCreated: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Ticket created callback must be a function.');
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('notifications:ticket-created', listener);
    return () => ipcRenderer.removeListener('notifications:ticket-created', listener);
  },
  onTicketMemberReply: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Ticket member reply callback must be a function.');
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('notifications:ticket-member-reply', listener);
    return () => ipcRenderer.removeListener('notifications:ticket-member-reply', listener);
  },
  onTicketStaffReply: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Ticket staff reply callback must be a function.');
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('notifications:ticket-staff-reply', listener);
    return () => ipcRenderer.removeListener('notifications:ticket-staff-reply', listener);
  },
  onTicketCustomerReply: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Ticket member reply callback must be a function.');
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('notifications:ticket-customer-reply', listener);
    return () => ipcRenderer.removeListener('notifications:ticket-customer-reply', listener);
  },
  onNotificationAlarm: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Notification alarm callback must be a function.');
    const listener = (_event, alarm) => callback(alarm);
    ipcRenderer.on('notifications:alarm', listener);
    return () => ipcRenderer.removeListener('notifications:alarm', listener);
  },
  onMembersLiveStatus: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Members live-status callback must be a function.');
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('members:live-status', listener);
    return () => ipcRenderer.removeListener('members:live-status', listener);
  },
  onRoundActionStatus: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Round action status callback must be a function.');
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('rounds:action-status', listener);
    return () => ipcRenderer.removeListener('rounds:action-status', listener);
  },
  onRoundDraftUpdated: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Round draft callback must be a function.');
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('rounds:draft-updated', listener);
    return () => ipcRenderer.removeListener('rounds:draft-updated', listener);
  },
  logout: () => ipcRenderer.invoke('auth:logout'),
  installUpdate: () => ipcRenderer.invoke('app:install-update'),
  onStatus: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Status callback must be a function.');
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('auth:status', listener);
    return () => ipcRenderer.removeListener('auth:status', listener);
  },
  onUpdateStatus: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('Update callback must be a function.');
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('app:update-status', listener);
    return () => ipcRenderer.removeListener('app:update-status', listener);
  }
});
