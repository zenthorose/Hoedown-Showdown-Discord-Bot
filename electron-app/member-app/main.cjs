const fs = require('node:fs/promises');
const path = require('node:path');
const { app, BrowserWindow, clipboard, ipcMain, safeStorage } = require('electron');
const { NsisUpdater } = require('electron-updater');
const updateConfig = require('./update-config.json');
const { createProfileStore } = require('./profile-store.cjs');
const { launchUninstaller } = require('./uninstall.cjs');

let mainWindow;
let updater;
let profileStore;
let activeProfileId = null;
let activeProfile = null;
let sessionToken = null;
let passwordChangeToken = null;
let ticTacToeLobbyStreamController = null;
let ticTacToeLobbyStreamCode = null;
let ticTacToeLobbyStreamGeneration = 0;
let bingoLobbyStreamController = null;
let bingoLobbyStreamCode = null;
let bingoLobbyStreamGeneration = 0;
let badgeLiveUpdatesController = null;
let badgeLiveUpdatesGeneration = 0;
const BINGO_GLOBAL_LOBBY_CODE = 'GLOBAL_BINGO';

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
  stopTicTacToeLobbyStream();
  stopBingoLobbyStream();
  stopMemberBadgeLiveUpdates();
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
const memberProfileFields = { region: 32, steamId: 128, streamLink: 2048 };
const TIC_TAC_TOE_LOBBY_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{6}$/;
const BADGE_ID_PATTERN = /^[\da-f]{24}$/i;

function validateMemberProfile(profile) {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile) ||
      Object.keys(profile).length !== Object.keys(memberProfileFields).length ||
      Object.keys(profile).some((field) => !Object.hasOwn(memberProfileFields, field)) ||
      Object.entries(memberProfileFields).some(([field, maximumLength]) =>
        typeof profile[field] !== 'string' || profile[field].length > maximumLength)) {
    throw new TypeError('Enter a valid stream link, Steam ID, and region.');
  }
  if (profile.streamLink) {
    let url;
    try {
      url = new URL(profile.streamLink);
    } catch {
      throw new TypeError('Stream link must be a valid HTTP or HTTPS URL.');
    }
    if (!['http:', 'https:'].includes(url.protocol)) {
      throw new TypeError('Stream link must be a valid HTTP or HTTPS URL.');
    }
  }
  return {
    region: profile.region,
    steamId: profile.steamId,
    streamLink: profile.streamLink
  };
}

function validateThemeColors(colors) {
  if (!colors || typeof colors !== 'object' || Array.isArray(colors) ||
      Object.keys(colors).length !== themeColorFields.length ||
      Object.keys(colors).some((field) => !themeColorFields.includes(field)) ||
      themeColorFields.some((field) => typeof colors[field] !== 'string' || !/^#[0-9a-f]{6}$/i.test(colors[field]))) {
    throw new Error('The Member App service returned invalid theme colors.');
  }
  return Object.fromEntries(themeColorFields.map((field) => [field, colors[field].toLowerCase()]));
}

function validateBadgeDisplaySettings(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !Array.isArray(value.badges) ||
      !(value.selectedBadgeId === null ||
        (typeof value.selectedBadgeId === 'string' && BADGE_ID_PATTERN.test(value.selectedBadgeId)))) {
    throw new Error('The Member App service returned invalid badge display settings.');
  }
  const badges = value.badges.map((badge) => {
    if (!badge || typeof badge !== 'object' || Array.isArray(badge) ||
        typeof badge.id !== 'string' || !BADGE_ID_PATTERN.test(badge.id) ||
        typeof badge.name !== 'string' || !badge.name.trim() || badge.name.length > 64 ||
        typeof badge.emoji !== 'string' || !badge.emoji || badge.emoji.length > 16) {
      throw new Error('The Member App service returned an invalid badge option.');
    }
    return { id: badge.id, name: badge.name, emoji: badge.emoji };
  });
  return { badges, selectedBadgeId: value.selectedBadgeId };
}

function validateBadgeDisplayUpdate(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !(value.selectedBadgeId === null ||
        (typeof value.selectedBadgeId === 'string' && BADGE_ID_PATTERN.test(value.selectedBadgeId))) ||
      typeof value.nickname !== 'string' || value.nickname.length > 32) {
    throw new Error('The Member App service returned an invalid badge display update.');
  }
  return { selectedBadgeId: value.selectedBadgeId, nickname: value.nickname };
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
    participant.gameRecords && typeof participant.gameRecords === 'object' &&
    participant.gameRecords.tictactoe &&
    ['wins', 'losses', 'ties'].every((result) =>
      Number.isSafeInteger(participant.gameRecords.tictactoe[result]) &&
      participant.gameRecords.tictactoe[result] >= 0) &&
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
      isHost: participant.isHost,
      gameRecords: {
        tictactoe: {
          wins: participant.gameRecords.tictactoe.wins,
          losses: participant.gameRecords.tictactoe.losses,
          ties: participant.gameRecords.tictactoe.ties
        }
      }
    }))
  };
}

function validateBingoLobby(lobby) {
  const players = lobby && Array.isArray(lobby.players) ? lobby.players : [];
  const card = lobby && lobby.myCard;
  const validPlayers = players.every((player) =>
    player && typeof player.username === 'string' &&
    typeof player.avatarUrl === 'string' && player.avatarUrl.length <= 512 &&
    (!player.avatarUrl || /^https:\/\/cdn\.discordapp\.com\//.test(player.avatarUrl)) &&
    Number.isSafeInteger(player.wins) && player.wins >= 0 &&
    typeof player.isYou === 'boolean');
  if (!lobby || typeof lobby !== 'object' ||
      lobby.code !== BINGO_GLOBAL_LOBBY_CODE ||
      lobby.status !== 'playing' || !Number.isSafeInteger(lobby.version) ||
      !Number.isSafeInteger(lobby.playerCount) || lobby.playerCount < 0 ||
      players.length > 50 || !validPlayers ||
      typeof lobby.hasMorePlayers !== 'boolean' ||
      !Number.isSafeInteger(lobby.myWins) || lobby.myWins < 0 ||
      !card || !Array.isArray(card.cells) || card.cells.length !== 25 ||
      card.cells.some((cell) => typeof cell !== 'string' || !cell || cell.length > 256) ||
      card.cells[12] !== 'FREE' ||
      !Array.isArray(card.marks) || card.marks.length !== 25 ||
      card.marks.some((mark) => typeof mark !== 'boolean') ||
      card.marks[12] !== true ||
      !Array.isArray(card.markedAt) || card.markedAt.length !== 25 ||
      card.markedAt.some((time) => time !== null &&
        (typeof time !== 'string' || !Number.isFinite(Date.parse(time)))) ||
      !Number.isSafeInteger(card.generation) || card.generation < 0 ||
      typeof card.createdAt !== 'string' || !Number.isFinite(Date.parse(card.createdAt)) ||
      (card.resetAvailableAt !== null &&
        (typeof card.resetAvailableAt !== 'string' || !Number.isFinite(Date.parse(card.resetAvailableAt)))) ||
      (lobby.lastBingo !== null && (!lobby.lastBingo ||
        typeof lobby.lastBingo.username !== 'string' ||
        typeof lobby.lastBingo.completedAt !== 'string'))) {
    throw new Error('The Member App service returned an invalid Custom Bingo lobby.');
  }
  return {
    code: lobby.code,
    status: lobby.status,
    version: lobby.version,
    createdAt: lobby.createdAt,
    updatedAt: lobby.updatedAt,
    playerCount: lobby.playerCount,
    players: players.map((player) => ({
      username: player.username,
      avatarUrl: player.avatarUrl,
      wins: player.wins,
      isYou: player.isYou
    })),
    hasMorePlayers: lobby.hasMorePlayers,
    myWins: lobby.myWins,
    myCard: {
      cells: lobby.myCard.cells,
      marks: lobby.myCard.marks,
      markedAt: lobby.myCard.markedAt,
      generation: lobby.myCard.generation,
      createdAt: lobby.myCard.createdAt,
      resetAvailableAt: lobby.myCard.resetAvailableAt
    },
    lastBingo: lobby.lastBingo
      ? { username: lobby.lastBingo.username, completedAt: lobby.lastBingo.completedAt }
      : null
  };
}

async function requestTicTacToeApi(route, { notFoundAsNull = false, ...options } = {}) {
  const result = await requestApi(route, { ...options, token: requireSessionToken() });
  if (notFoundAsNull && result.response.status === 404) return null;
  return requireSuccessfulResponse(result);
}

async function requestBingoApi(route, { notFoundAsNull = false, ...options } = {}) {
  const result = await requestApi(route, { ...options, token: requireSessionToken() });
  if (notFoundAsNull && result.response.status === 404) return null;
  return requireSuccessfulResponse(result);
}

function stopTicTacToeLobbyStream() {
  ticTacToeLobbyStreamGeneration += 1;
  ticTacToeLobbyStreamController?.abort();
  ticTacToeLobbyStreamController = null;
  ticTacToeLobbyStreamCode = null;
}

function stopBingoLobbyStream() {
  bingoLobbyStreamGeneration += 1;
  bingoLobbyStreamController?.abort();
  bingoLobbyStreamController = null;
  bingoLobbyStreamCode = null;
}

function sendTicTacToeLobbyUpdate(code, lobby) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('member:tictactoe-lobby-update', { code, lobby });
  }
}

function sendBingoLobbyUpdate(code, lobby) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('member:bingo-lobby-update', { code, lobby });
  }
}

function sendTicTacToeStreamStatus(code, message, isError = false) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('member:tictactoe-stream-status', { code, message, isError });
  }
}

function sendBingoStreamStatus(code, message, isError = false) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('member:bingo-stream-status', { code, message, isError });
  }
}

async function consumeTicTacToeLobbyStream(response, code) {
  if (!response.body) throw new Error('The live game update stream has no response body.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let eventName = '';
  let dataLines = [];
  const dispatch = () => {
    if (!dataLines.length) return true;
    const data = dataLines.join('\n');
    dataLines = [];
    if (eventName === 'session-expired') {
      let payload;
      try {
        payload = JSON.parse(data);
      } catch {
        throw new Error('The live game stream returned invalid session data.');
      }
      sendTicTacToeStreamStatus(
        code,
        payload.error || 'Member session expired. Please sign in again.',
        true
      );
      return false;
    }
    if (eventName !== 'lobby') return true;
    let payload;
    try {
      payload = JSON.parse(data);
    } catch {
      throw new Error('The live game stream returned invalid lobby data.');
    }
    if (!payload || payload.code !== code ||
        (payload.lobby !== null && typeof payload.lobby !== 'object')) {
      throw new Error('The live game stream returned an invalid lobby update.');
    }
    const lobby = payload.lobby === null ? null : validateTicTacToeLobby(payload.lobby);
    sendTicTacToeLobbyUpdate(code, lobby);
    return lobby !== null;
  };
  const processLine = (line) => {
    if (!line) {
      const keepReading = dispatch();
      eventName = '';
      return keepReading;
    }
    if (line.startsWith(':')) return true;
    const separator = line.indexOf(':');
    const field = separator < 0 ? line : line.slice(0, separator);
    let value = separator < 0 ? '' : line.slice(separator + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') eventName = value;
    else if (field === 'data') dataLines.push(value);
    return true;
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        if (buffer) processLine(buffer.replace(/\r$/, ''));
        return dispatch();
      }
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > 65536) throw new Error('The live game update was too large.');
      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, '');
        buffer = buffer.slice(newline + 1);
        if (!processLine(line)) return false;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function consumeBingoLobbyStream(response, code) {
  if (!response.body) throw new Error('The Custom Bingo live-update stream has no response body.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let eventName = '';
  let dataLines = [];
  const dispatch = () => {
    if (!dataLines.length) return true;
    const data = dataLines.join('\n');
    dataLines = [];
    if (eventName === 'session-expired') {
      let payload;
      try {
        payload = JSON.parse(data);
      } catch {
        throw new Error('The Custom Bingo stream returned invalid session data.');
      }
      sendBingoStreamStatus(code, payload.error || 'Member session expired. Please sign in again.', true);
      return false;
    }
    if (eventName !== 'lobby') return true;
    let payload;
    try {
      payload = JSON.parse(data);
    } catch {
      throw new Error('The Custom Bingo stream returned invalid lobby data.');
    }
    if (!payload || payload.code !== code ||
        (payload.lobby !== null && typeof payload.lobby !== 'object')) {
      throw new Error('The Custom Bingo stream returned an invalid lobby update.');
    }
    const lobby = payload.lobby === null ? null : validateBingoLobby(payload.lobby);
    sendBingoLobbyUpdate(code, lobby);
    return lobby !== null;
  };
  const processLine = (line) => {
    if (!line) {
      const keepReading = dispatch();
      eventName = '';
      return keepReading;
    }
    if (line.startsWith(':')) return true;
    const separator = line.indexOf(':');
    const field = separator < 0 ? line : line.slice(0, separator);
    let value = separator < 0 ? '' : line.slice(separator + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') eventName = value;
    else if (field === 'data') dataLines.push(value);
    return true;
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        if (buffer) processLine(buffer.replace(/\r$/, ''));
        return dispatch();
      }
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > 65536) throw new Error('The Custom Bingo update was too large.');
      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, '');
        buffer = buffer.slice(newline + 1);
        if (!processLine(line)) return false;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function waitForTicTacToeReconnect(milliseconds, signal) {
  if (signal.aborted) return;
  await new Promise((resolve) => {
    let timer;
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    timer = setTimeout(finish, milliseconds);
    signal.addEventListener('abort', finish, { once: true });
    if (signal.aborted) finish();
  });
}

function stopMemberBadgeLiveUpdates() {
  badgeLiveUpdatesGeneration += 1;
  badgeLiveUpdatesController?.abort();
  badgeLiveUpdatesController = null;
}

function sendBadgeOptionsChanged() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('member:badges-changed');
  }
}

function sendBadgeStreamStatus(message, isError = false) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('member:badges-stream-status', { message, isError });
  }
}

async function consumeMemberBadgeStream(response) {
  if (!response.body) throw new Error('The live badge update stream has no response body.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let eventName = '';
  let dataLines = [];
  const dispatch = () => {
    if (!dataLines.length) return true;
    const data = dataLines.join('\n');
    dataLines = [];
    let payload;
    try {
      payload = JSON.parse(data);
    } catch {
      throw new Error('The live badge update stream returned invalid event data.');
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('The live badge update stream returned an invalid event.');
    }
    if (eventName === 'badges-resync') {
      sendBadgeOptionsChanged();
      return true;
    }
    if (eventName === 'session-expired') {
      sendBadgeStreamStatus(payload.error || 'Member session expired. Please sign in again.', true);
      return false;
    }
    return true;
  };
  const processLine = (line) => {
    if (!line) {
      const keepReading = dispatch();
      eventName = '';
      return keepReading;
    }
    if (line.startsWith(':')) return true;
    const separator = line.indexOf(':');
    const field = separator < 0 ? line : line.slice(0, separator);
    let value = separator < 0 ? '' : line.slice(separator + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') eventName = value;
    else if (field === 'data') dataLines.push(value);
    return true;
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        if (buffer) processLine(buffer.replace(/\r$/, ''));
        return dispatch();
      }
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > 65536) throw new Error('The live badge update was too large.');
      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, '');
        buffer = buffer.slice(newline + 1);
        if (!processLine(line)) return false;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function startMemberBadgeLiveUpdates() {
  if (!sessionToken || !mainWindow || badgeLiveUpdatesController) return;
  const token = sessionToken;
  const controller = new AbortController();
  badgeLiveUpdatesController = controller;
  const generation = ++badgeLiveUpdatesGeneration;
  let retryDelay = 1000;
  let connectedBefore = false;
  void (async () => {
    while (!controller.signal.aborted &&
        generation === badgeLiveUpdatesGeneration &&
        sessionToken === token) {
      const connectionController = new AbortController();
      const abortConnection = () => connectionController.abort();
      controller.signal.addEventListener('abort', abortConnection, { once: true });
      if (controller.signal.aborted) abortConnection();
      try {
        const response = await fetch(new URL(
          '/api/member/auth/settings/badges/stream',
          `${serviceUrl()}/`
        ), {
          headers: {
            Accept: 'text/event-stream',
            Authorization: `Bearer ${token}`
          },
          signal: connectionController.signal
        });
        if (response.status === 401) {
          await response.body?.cancel();
          sendBadgeStreamStatus('Member session expired. Please sign in again.', true);
          stopMemberBadgeLiveUpdates();
          return;
        }
        if (!response.ok || !response.body) {
          await response.body?.cancel();
          throw new Error(`The live badge service returned HTTP ${response.status}.`);
        }
        if (!response.headers.get('content-type')?.startsWith('text/event-stream')) {
          throw new Error('The Member App service returned an invalid live badge stream.');
        }
        if (connectedBefore) sendBadgeStreamStatus('Live badge updates restored.');
        connectedBefore = true;
        retryDelay = 1000;
        if (!await consumeMemberBadgeStream(response)) {
          if (generation === badgeLiveUpdatesGeneration) stopMemberBadgeLiveUpdates();
          return;
        }
        throw new Error('The live badge update stream closed unexpectedly.');
      } catch (error) {
        connectionController.abort();
        if (controller.signal.aborted ||
            generation !== badgeLiveUpdatesGeneration ||
            sessionToken !== token) return;
        console.error('Member badge live-update connection failed:', error);
        sendBadgeStreamStatus('Live badge updates disconnected. Reconnecting…', true);
      } finally {
        controller.signal.removeEventListener('abort', abortConnection);
      }
      await waitForTicTacToeReconnect(retryDelay, controller.signal);
      retryDelay = Math.min(retryDelay * 2, 10000);
    }
  })();
}

async function runTicTacToeLobbyStream(code, generation, controller) {
  let retryDelay = 1000;
  let connectedBefore = false;
  while (generation === ticTacToeLobbyStreamGeneration && !controller.signal.aborted) {
    const connectionController = new AbortController();
    const abortConnection = () => connectionController.abort();
    controller.signal.addEventListener('abort', abortConnection, { once: true });
    if (controller.signal.aborted) abortConnection();
    try {
      const response = await fetch(new URL(
        `/api/member/games/tictactoe/lobbies/${code}/stream`,
        `${serviceUrl()}/`
      ), {
        headers: {
          Accept: 'text/event-stream',
          Authorization: `Bearer ${requireSessionToken()}`
        },
        signal: connectionController.signal
      });
      if (!response.ok) {
        const error = new Error(`The live game stream returned HTTP ${response.status}.`);
        error.status = response.status;
        throw error;
      }
      if (!response.headers.get('content-type')?.startsWith('text/event-stream')) {
        throw new Error('The Member App service returned an invalid live game stream.');
      }
      if (connectedBefore) sendTicTacToeStreamStatus(code, 'Live game updates restored.');
      connectedBefore = true;
      retryDelay = 1000;
      if (!await consumeTicTacToeLobbyStream(response, code)) {
        if (generation === ticTacToeLobbyStreamGeneration) stopTicTacToeLobbyStream();
        return;
      }
      throw new Error('The live game update stream closed unexpectedly.');
    } catch (error) {
      connectionController.abort();
      if (generation !== ticTacToeLobbyStreamGeneration || controller.signal.aborted) return;
      if (error.status === 401) {
        sendTicTacToeStreamStatus(code, 'Member session expired. Please sign in again.', true);
        stopTicTacToeLobbyStream();
        return;
      }
      if (error.status === 403 || error.status === 404) {
        sendTicTacToeLobbyUpdate(code, null);
        stopTicTacToeLobbyStream();
        return;
      }
      sendTicTacToeStreamStatus(code, 'Live updates disconnected. Reconnecting…', true);
      await waitForTicTacToeReconnect(retryDelay, controller.signal);
      retryDelay = Math.min(retryDelay * 2, 10000);
    } finally {
      controller.signal.removeEventListener('abort', abortConnection);
    }
  }
}

async function runBingoLobbyStream(code, generation, controller) {
  let retryDelay = 1000;
  let connectedBefore = false;
  while (generation === bingoLobbyStreamGeneration && !controller.signal.aborted) {
    const connectionController = new AbortController();
    const abortConnection = () => connectionController.abort();
    controller.signal.addEventListener('abort', abortConnection, { once: true });
    if (controller.signal.aborted) abortConnection();
    try {
      const response = await fetch(new URL(
        `/api/member/games/bingo/lobbies/${code}/stream`,
        `${serviceUrl()}/`
      ), {
        headers: {
          Accept: 'text/event-stream',
          Authorization: `Bearer ${requireSessionToken()}`
        },
        signal: connectionController.signal
      });
      if (!response.ok) {
        const error = new Error(`The Custom Bingo stream returned HTTP ${response.status}.`);
        error.status = response.status;
        throw error;
      }
      if (!response.headers.get('content-type')?.startsWith('text/event-stream')) {
        throw new Error('The Member App service returned an invalid Custom Bingo stream.');
      }
      if (connectedBefore) sendBingoStreamStatus(code, 'Live Bingo updates restored.');
      connectedBefore = true;
      retryDelay = 1000;
      if (!await consumeBingoLobbyStream(response, code)) {
        if (generation === bingoLobbyStreamGeneration) stopBingoLobbyStream();
        return;
      }
      throw new Error('The Custom Bingo update stream closed unexpectedly.');
    } catch (error) {
      connectionController.abort();
      if (generation !== bingoLobbyStreamGeneration || controller.signal.aborted) return;
      if (error.status === 401) {
        sendBingoStreamStatus(code, 'Member session expired. Please sign in again.', true);
        stopBingoLobbyStream();
        return;
      }
      if (error.status === 403 || error.status === 404) {
        sendBingoLobbyUpdate(code, null);
        stopBingoLobbyStream();
        return;
      }
      sendBingoStreamStatus(code, 'Bingo live updates disconnected. Reconnecting…', true);
      await waitForTicTacToeReconnect(retryDelay, controller.signal);
      retryDelay = Math.min(retryDelay * 2, 10000);
    } finally {
      controller.signal.removeEventListener('abort', abortConnection);
    }
  }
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
  mainWindow.on('closed', () => {
    stopTicTacToeLobbyStream();
    stopBingoLobbyStream();
    mainWindow = null;
  });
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

ipcMain.handle('member:get-version', (event) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted app version request.');
  return app.getVersion();
});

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
  stopTicTacToeLobbyStream();
  stopBingoLobbyStream();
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

async function getCurrentAuthStatus(refreshProfile = true) {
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
  if (refreshProfile) {
    activeProfile = await profileStore.updateAccount(
      activeProfileId,
      profile.username,
      profile.avatarUrl
    );
  }
  return { signedIn: true, profile };
}

ipcMain.handle('member:auth-status', async (event, refreshProfile = true) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App status request.');
  if (typeof refreshProfile !== 'boolean') throw new TypeError('Session profile refresh flag is invalid.');
  return getCurrentAuthStatus(refreshProfile);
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

ipcMain.handle('member:get-profile-fields', async (event) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App profile request.');
  const data = requireSuccessfulResponse(await requestApi('/api/member/auth/settings/profile', {
    token: requireSessionToken()
  }));
  return { profile: validateMemberProfile(data.profile) };
});

ipcMain.handle('member:get-past-teams', async (event, eventId) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App past teams request.');
  if (eventId !== undefined && (typeof eventId !== 'string' || eventId.length > 64)) {
    throw new TypeError('Choose a valid Hoedown event.');
  }
  const query = eventId === undefined ? '' : `?eventId=${encodeURIComponent(eventId)}`;
  return requireSuccessfulResponse(await requestApi(`/api/member/auth/past-teams${query}`, {
    token: requireSessionToken()
  }));
});

ipcMain.handle('member:save-profile-fields', async (event, profileInput) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App profile update request.');
  const profile = validateMemberProfile(profileInput);
  const data = requireSuccessfulResponse(await requestApi('/api/member/auth/settings/profile', {
    method: 'PUT',
    token: requireSessionToken(),
    body: profile
  }));
  return { profile: validateMemberProfile(data.profile) };
});

ipcMain.handle('member:get-display-badges', async (event) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App badge display request.');
  const data = requireSuccessfulResponse(await requestApi('/api/member/auth/settings/badges', {
    token: requireSessionToken()
  }));
  return validateBadgeDisplaySettings(data);
});

ipcMain.handle('member:set-display-badge', async (event, badgeId) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App badge display update request.');
  if (!(badgeId === null || (typeof badgeId === 'string' && BADGE_ID_PATTERN.test(badgeId)))) {
    throw new TypeError('Choose an earned badge or select no badge.');
  }
  const data = requireSuccessfulResponse(await requestApi('/api/member/auth/settings/badges', {
    method: 'PUT',
    token: requireSessionToken(),
    body: { badgeId }
  }));
  return validateBadgeDisplayUpdate(data);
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

ipcMain.on('member:tictactoe-watch-lobby', (event, rawCode) => {
  if (!isTrustedSender(event)) return;
  try {
    const code = normalizeTicTacToeLobbyCode(rawCode);
    if (ticTacToeLobbyStreamCode === code &&
        ticTacToeLobbyStreamController && !ticTacToeLobbyStreamController.signal.aborted) return;
    stopTicTacToeLobbyStream();
    stopBingoLobbyStream();
    const controller = new AbortController();
    const generation = ticTacToeLobbyStreamGeneration;
    ticTacToeLobbyStreamController = controller;
    ticTacToeLobbyStreamCode = code;
    runTicTacToeLobbyStream(code, generation, controller).catch((error) => {
      if (generation !== ticTacToeLobbyStreamGeneration) return;
      sendTicTacToeStreamStatus(code, error.message || 'Could not receive live game updates.', true);
      stopTicTacToeLobbyStream();
    });
  } catch (error) {
    sendTicTacToeStreamStatus('', error.message || 'Could not start live game updates.', true);
  }
});

ipcMain.on('member:tictactoe-stop-live-updates', (event) => {
  if (!isTrustedSender(event)) return;
  stopTicTacToeLobbyStream();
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

ipcMain.on('member:badges-watch', (event) => {
  if (!isTrustedSender(event)) return;
  startMemberBadgeLiveUpdates();
});

ipcMain.on('member:badges-stop-live-updates', (event) => {
  if (!isTrustedSender(event)) return;
  stopMemberBadgeLiveUpdates();
});

ipcMain.on('member:bingo-watch-lobby', (event) => {
  if (!isTrustedSender(event)) return;
  const code = BINGO_GLOBAL_LOBBY_CODE;
  if (bingoLobbyStreamCode === code &&
      bingoLobbyStreamController && !bingoLobbyStreamController.signal.aborted) return;
  stopBingoLobbyStream();
  stopTicTacToeLobbyStream();
  const controller = new AbortController();
  const generation = bingoLobbyStreamGeneration;
  bingoLobbyStreamController = controller;
  bingoLobbyStreamCode = code;
  runBingoLobbyStream(code, generation, controller).catch((error) => {
    if (generation !== bingoLobbyStreamGeneration) return;
    sendBingoStreamStatus(code, error.message || 'Could not receive live Bingo updates.', true);
    stopBingoLobbyStream();
  });
});

ipcMain.on('member:bingo-stop-live-updates', (event) => {
  if (!isTrustedSender(event)) return;
  stopBingoLobbyStream();
});

ipcMain.handle('member:bingo-rejoin-lobby', async (event) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Custom Bingo request.');
  const data = await requestBingoApi('/api/member/games/bingo/my-lobby');
  return { lobby: data && data.lobby ? validateBingoLobby(data.lobby) : null };
});

ipcMain.handle('member:bingo-get-lobby', async (event) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Custom Bingo request.');
  const data = await requestBingoApi(`/api/member/games/bingo/lobbies/${BINGO_GLOBAL_LOBBY_CODE}`);
  return { lobby: data && data.lobby ? validateBingoLobby(data.lobby) : null };
});

ipcMain.handle('member:bingo-toggle-mark', async (event, values) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Custom Bingo request.');
  if (!values || !Number.isInteger(values.cell) || values.cell < 0 ||
      values.cell > 24 || values.cell === 12) {
    throw new TypeError('Choose a valid Bingo square.');
  }
  const data = await requestBingoApi(`/api/member/games/bingo/lobbies/${BINGO_GLOBAL_LOBBY_CODE}/marks`, {
    method: 'POST',
    body: { cell: values.cell }
  });
  return { lobby: validateBingoLobby(data.lobby) };
});

ipcMain.handle('member:bingo-reset-card', async (event) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Custom Bingo request.');
  const data = await requestBingoApi(`/api/member/games/bingo/lobbies/${BINGO_GLOBAL_LOBBY_CODE}/reset`, {
    method: 'POST'
  });
  return { lobby: validateBingoLobby(data.lobby) };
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

ipcMain.handle('member:uninstall', async (event) => {
  if (!isTrustedSender(event)) throw new Error('Untrusted Member App uninstall request.');
  if (!app.isPackaged) throw new Error('Uninstall is available only in the installed Member App.');
  await launchUninstaller(app.getPath('exe'), () => app.quit());
  return { started: true };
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

app.on('before-quit', () => {
  stopTicTacToeLobbyStream();
  stopBingoLobbyStream();
});
