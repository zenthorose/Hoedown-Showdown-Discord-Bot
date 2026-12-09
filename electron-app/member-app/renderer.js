const status = document.getElementById('update-status');
const currentVersion = document.getElementById('current-version');
const downloadButton = document.getElementById('download-update');
const installButton = document.getElementById('install-update');
const authStatus = document.getElementById('auth-status');
const authView = document.getElementById('auth-view');
const loginForm = document.getElementById('login-form');
const passwordForm = document.getElementById('password-form');
const appShell = document.getElementById('app-shell');
const profilePicker = document.getElementById('profile-picker');
const profileList = document.getElementById('profile-list');
const profileEmpty = document.getElementById('profile-empty');
const addProfileButton = document.getElementById('add-profile');
const profileDeleteDialog = document.getElementById('profile-delete-confirmation');
const homeView = document.getElementById('home-view');
const tictactoeView = document.getElementById('tictactoe-view');
const bingoView = document.getElementById('bingo-view');
const featureView = document.getElementById('feature-view');
const streamerTabs = [...document.querySelectorAll('[data-streamers-tab]')];
const liveStreamersPanel = document.getElementById('live-streamers-panel');
const pastTeamsPanel = document.getElementById('past-teams-panel');
const pastTeamsEventSelect = document.getElementById('past-teams-event');
const findPastTeamsButton = document.getElementById('find-past-teams');
const pastTeamsStatus = document.getElementById('past-teams-status');
const pastTeamsResults = document.getElementById('past-teams-results');
const settingsView = document.getElementById('settings-view');
const settingsFeedback = document.getElementById('settings-feedback');
const themeInputs = [...document.querySelectorAll('[data-theme-color]')];
const accountDialog = document.getElementById('account-settings-dialog');
const accountDialogStatus = document.getElementById('account-dialog-status');
const accountSettingsOptions = document.getElementById('account-settings-options');
const accountPasswordForm = document.getElementById('account-password-form');
const accountProfileForm = document.getElementById('account-profile-form');
const uninstallDialog = document.getElementById('uninstall-confirmation');
const tictactoeStatus = document.getElementById('tictactoe-status');
const tictactoeLobbyActions = document.getElementById('tictactoe-lobby-actions');
const tictactoeRoom = document.getElementById('tictactoe-room');
const tictactoeParticipants = document.getElementById('tictactoe-participants');
const tictactoeTurn = document.getElementById('tictactoe-turn');
const tictactoeResetButton = document.getElementById('reset-tictactoe-game');
const bingoStatus = document.getElementById('bingo-status');
const bingoRoom = document.getElementById('bingo-room');
const bingoPlayers = document.getElementById('bingo-players');
const bingoResetButton = document.getElementById('reset-bingo-card');
const bingoResetConfirmation = document.getElementById('bingo-reset-confirmation');
const DEFAULT_THEME_COLORS = {
  background: '#101413',
  surface: '#171d19',
  accent: '#a8863b',
  accentText: '#f0d58f',
  text: '#f2f5ef',
  muted: '#a5aea6',
  border: '#536044'
};
const MEMBER_SESSION_CHECK_INTERVAL_MS = 30_000;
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
  streamers: {
    title: 'Live Streamers',
    icon: '📺',
    description: 'Browse and search Hoedown streamers who are live.'
  }
};
let currentPage = 'home';
let currentTicTacToeLobby = null;
let currentBingoLobby = null;
let bingoResetAvailabilityTimeout = null;
let profilePendingDeletion = null;
let currentDisplayBadgeId = null;
let badgeOptionsRequest = 0;
let displayBadgeOptionsLoaded = false;
let sessionValidationTimer = null;
let sessionValidationInFlight = false;
let pastTeamsEventsLoaded = false;

window.memberApp.onTicTacToeLobbyUpdate(({ code, lobby }) => {
  if (currentPage !== 'tictactoe' || !currentTicTacToeLobby ||
      currentTicTacToeLobby.code !== code) return;
  if (lobby) renderTicTacToeLobby(lobby);
  else renderTicTacToeLobby(null, 'This lobby expired or was closed.');
});

window.memberApp.onTicTacToeStreamStatus(({ code, message, isError }) => {
  if (currentTicTacToeLobby && currentTicTacToeLobby.code === code) {
    setTicTacToeStatus(message, isError);
  }
  if (isError && /session expired/i.test(message || '')) void verifyMemberSession();
});

window.memberApp.onBingoLobbyUpdate(({ code, lobby }) => {
  if (currentPage !== 'bingo' || !currentBingoLobby ||
      currentBingoLobby.code !== code) return;
  if (lobby) renderBingoLobby(lobby);
  else renderBingoLobby(null, 'This Bingo lobby expired or was closed.');
});

window.memberApp.onBingoStreamStatus(({ code, message, isError }) => {
  if (currentBingoLobby && currentBingoLobby.code === code) {
    setBingoStatus(message, isError);
  }
  if (isError && /session expired/i.test(message || '')) void verifyMemberSession();
});

function showPage(page) {
  const isHome = page === 'home';
  const isTicTacToe = page === 'tictactoe';
  const isBingo = page === 'bingo';
  const isSettings = page === 'settings';
  const previousPage = currentPage;
  currentPage = page;
  if (!isTicTacToe) window.memberApp.stopTicTacToeLiveUpdates();
  if (!isBingo) window.memberApp.stopBingoLiveUpdates();
  homeView.hidden = !isHome;
  tictactoeView.hidden = !isTicTacToe;
  bingoView.hidden = !isBingo;
  featureView.hidden = isHome || isTicTacToe || isBingo || isSettings;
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
  if (isTicTacToe) {
    document.getElementById('page-title').textContent = 'Tic-Tac-Toe';
    if (previousPage !== 'tictactoe') openTicTacToePage();
    return;
  }
  if (isBingo) {
    document.getElementById('page-title').textContent = 'Custom Bingo';
    if (previousPage !== 'bingo') openBingoPage();
    return;
  }
  const details = pageDetails[page];
  if (!details) return;
  document.getElementById('page-title').textContent = details.title;
  document.getElementById('feature-icon').textContent = details.icon;
  document.getElementById('feature-heading').textContent = details.title;
  document.getElementById('feature-description').textContent = details.description;
}

function setPastTeamsStatus(message, isError = false) {
  pastTeamsStatus.textContent = message;
  pastTeamsStatus.dataset.error = String(isError);
}

async function loadPastTeamsEvents() {
  if (pastTeamsEventsLoaded) return;
  pastTeamsEventSelect.disabled = true;
  findPastTeamsButton.disabled = true;
  setPastTeamsStatus('Loading Hoedown events…');
  try {
    const result = await window.memberApp.getPastTeams();
    if (!Array.isArray(result.events) ||
        result.events.some((event) => !event || typeof event.id !== 'string' || typeof event.name !== 'string')) {
      throw new Error('The Hoedown event list could not be loaded.');
    }
    pastTeamsEventSelect.replaceChildren();
    result.events.forEach((event) => {
      const option = document.createElement('option');
      option.value = event.id;
      option.textContent = event.name;
      pastTeamsEventSelect.append(option);
    });
    pastTeamsEventsLoaded = true;
    pastTeamsEventSelect.disabled = result.events.length === 0;
    findPastTeamsButton.disabled = result.events.length === 0;
    if (result.events.length) setPastTeamsStatus('Choose an event, then select Find teams.');
    else setPastTeamsStatus('There are no Hoedown events available yet.');
  } catch (error) {
    setPastTeamsStatus(error.message || 'Unable to load Hoedown events.', true);
  }
}

function activateStreamersTab(tabName, focus = false) {
  streamerTabs.forEach((tab) => {
    const selected = tab.dataset.streamersTab === tabName;
    tab.classList.toggle('active', selected);
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    if (selected && focus) tab.focus();
  });
  liveStreamersPanel.hidden = tabName !== 'live';
  pastTeamsPanel.hidden = tabName !== 'past-teams';
  if (tabName === 'past-teams') void loadPastTeamsEvents();
}

function renderPastTeams(teams) {
  pastTeamsResults.replaceChildren();
  teams.forEach((team) => {
    const card = document.createElement('article');
    card.className = 'past-team-card';
    const heading = document.createElement('h3');
    heading.textContent = `Round #${team.round} — Team ${team.team}`;
    const members = document.createElement('ul');
    (Array.isArray(team.members) ? team.members : []).forEach((name) => {
      const item = document.createElement('li');
      item.textContent = name;
      members.append(item);
    });
    card.append(heading, members);
    pastTeamsResults.append(card);
  });
}

async function findPastTeams() {
  const eventId = pastTeamsEventSelect.value;
  if (!eventId || findPastTeamsButton.disabled) return;
  const eventName = pastTeamsEventSelect.selectedOptions[0]?.textContent || 'the selected event';
  findPastTeamsButton.disabled = true;
  pastTeamsEventSelect.disabled = true;
  pastTeamsResults.replaceChildren();
  setPastTeamsStatus(`Searching your past teams for ${eventName}…`);
  try {
    const result = await window.memberApp.getPastTeams(eventId);
    if (!Array.isArray(result.teams)) throw new Error('Past team history could not be loaded.');
    renderPastTeams(result.teams);
    setPastTeamsStatus(result.teams.length
      ? `Found ${result.teams.length} team${result.teams.length === 1 ? '' : 's'} for ${eventName}.`
      : `No past teams found for ${eventName}.`);
  } catch (error) {
    setPastTeamsStatus(error.message || 'Unable to load your past teams.', true);
  } finally {
    pastTeamsEventSelect.disabled = false;
    findPastTeamsButton.disabled = false;
  }
}

function setTicTacToeStatus(message, isError = false) {
  tictactoeStatus.textContent = message;
  tictactoeStatus.dataset.error = String(isError);
}

function describeTicTacToeState(lobby) {
  if (lobby.status === 'waiting') {
    const players = new Set(lobby.participants
      .filter((participant) => participant.role === 'player')
      .map((participant) => participant.mark));
    const openMark = ['X', 'O'].find((mark) => !players.has(mark));
    return openMark
      ? `Waiting for someone to choose ${openMark}.`
      : 'Waiting for both players to choose their spots.';
  }
  if (lobby.status === 'finished') {
    return lobby.winner ? `${lobby.winner} wins!` : 'The game is a draw.';
  }
  const player = lobby.participants.find((participant) => participant.isYou);
  return player && player.role === 'player' && player.mark === lobby.currentTurn
    ? `Your turn (${lobby.currentTurn}).`
    : `${lobby.currentTurn}'s turn.`;
}

function createTicTacToeAvatar(participant) {
  const avatar = participant.avatarUrl
    ? document.createElement('img')
    : document.createElement('span');
  avatar.className = 'role-slot-avatar';
  if (participant.avatarUrl) {
    avatar.alt = '';
    avatar.src = participant.avatarUrl;
  } else {
    avatar.textContent = participant.username.slice(0, 1).toUpperCase();
  }
  return avatar;
}

function renderTicTacToeLobby(lobby, emptyMessage = 'Create a lobby or join with a code to play.') {
  if (lobby && currentTicTacToeLobby && lobby.code === currentTicTacToeLobby.code &&
      lobby.version < currentTicTacToeLobby.version) return;
  currentTicTacToeLobby = lobby;
  tictactoeLobbyActions.hidden = Boolean(lobby);
  tictactoeRoom.hidden = !lobby;
  if (!lobby) {
    window.memberApp.stopTicTacToeLiveUpdates();
    tictactoeResetButton.hidden = true;
    document.getElementById('tictactoe-records-list').replaceChildren();
    setTicTacToeStatus(emptyMessage);
    tictactoeTurn.textContent = '';
    return;
  }

  tictactoeResetButton.hidden = lobby.status !== 'finished';
  document.getElementById('tictactoe-lobby-code').textContent = lobby.code;
  tictactoeParticipants.replaceChildren();
  const currentParticipant = lobby.participants.find((participant) => participant.isYou);
  const roles = [
    { role: 'X', label: 'X', participants: lobby.participants.filter((participant) => participant.role === 'player' && participant.mark === 'X') },
    { role: 'O', label: 'O', participants: lobby.participants.filter((participant) => participant.role === 'player' && participant.mark === 'O') },
    { role: 'spectator', label: 'Spectator', participants: lobby.participants.filter((participant) => participant.role === 'spectator') }
  ];
  roles.forEach(({ role, label, participants }) => {
    const item = document.createElement('li');
    item.className = 'lobby-participant role-slot';
    const heading = document.createElement('span');
    heading.className = 'role-slot-heading';
    heading.textContent = label;
    const roleButton = document.createElement('button');
    const youHaveRole = role === 'spectator'
      ? currentParticipant && currentParticipant.role === 'spectator'
      : currentParticipant && currentParticipant.role === 'player' && currentParticipant.mark === role;
    const occupiedByOther = role !== 'spectator' && participants.length > 0 && !youHaveRole;
    const spectatorsFull = role === 'spectator' && participants.length >= 3 && !youHaveRole;
    roleButton.type = 'button';
    roleButton.className = 'role-select-button';
    roleButton.dataset.action = 'set-role';
    roleButton.dataset.role = role;
    if (participants.length === 0) {
      roleButton.textContent = role === 'spectator' ? '0/3' : 'Open';
    }
    if (role === 'spectator' && participants.length === 1) {
      const participant = participants[0];
      const identity = document.createElement('span');
      identity.className = 'role-slot-identity';
      identity.append(createTicTacToeAvatar(participant));
      const username = document.createElement('span');
      username.className = 'role-slot-username';
      username.textContent = participant.username;
      identity.append(username);
      roleButton.append(identity);
    } else if (role === 'spectator' && participants.length > 1) {
      const avatarList = document.createElement('span');
      avatarList.className = 'role-slot-avatars';
      avatarList.setAttribute('aria-hidden', 'true');
      participants.forEach((participant) => {
        avatarList.append(createTicTacToeAvatar(participant));
      });
      roleButton.append(avatarList);
    } else if (participants.length) {
      const participant = participants[0];
      const identity = document.createElement('span');
      identity.className = 'role-slot-identity';
      identity.append(createTicTacToeAvatar(participant));
      const username = document.createElement('span');
      username.className = 'role-slot-username';
      username.textContent = participant.username;
      identity.append(username);
      roleButton.append(identity);
    }
    roleButton.disabled = !currentParticipant || youHaveRole || occupiedByOther || spectatorsFull;
    roleButton.setAttribute('aria-pressed', String(Boolean(youHaveRole)));
    roleButton.setAttribute('aria-label', youHaveRole
      ? `Your current role is ${label}.`
      : occupiedByOther
        ? `${label} is occupied by ${participants[0].username}.`
        : spectatorsFull
          ? 'All three spectator spots are taken.'
          : role === 'spectator' && participants.length
            ? `Spectators: ${participants.map((participant) => participant.username).join(', ')}. Choose ${label}.`
            : `Choose ${label}.`);
    item.append(heading, roleButton);
    tictactoeParticipants.append(item);
  });

  const recordsList = document.getElementById('tictactoe-records-list');
  recordsList.replaceChildren();
  lobby.participants.forEach((participant) => {
    const item = document.createElement('li');
    item.className = 'tictactoe-record';
    const identity = document.createElement('span');
    identity.className = 'tictactoe-record-identity';
    identity.append(createTicTacToeAvatar(participant));
    const username = document.createElement('span');
    username.className = 'role-slot-username';
    username.textContent = participant.username;
    identity.append(username);
    const record = participant.gameRecords.tictactoe;
    const totals = document.createElement('span');
    totals.className = 'tictactoe-record-totals';
    totals.textContent = `W ${record.wins} | L ${record.losses} | T ${record.ties}`;
    item.append(identity, totals);
    recordsList.append(item);
  });

  tictactoeTurn.textContent = describeTicTacToeState(lobby);
  document.querySelectorAll('.tictactoe-cell').forEach((button) => {
    const cell = Number(button.dataset.cell);
    const mark = lobby.board[cell];
    button.textContent = mark || '';
    button.classList.toggle('mark-x', mark === 'X');
    button.classList.toggle('mark-o', mark === 'O');
    button.classList.toggle('winning-cell', lobby.winningLine.includes(cell));
    button.disabled = !mark && (lobby.status !== 'playing' || !currentParticipant ||
      currentParticipant.role !== 'player' || currentParticipant.mark !== lobby.currentTurn);
    button.setAttribute('aria-label', `Square ${cell + 1}${mark ? `, ${mark}` : ', empty'}`);
  });
  setTicTacToeStatus('');
}

function setBingoStatus(message, isError = false) {
  bingoStatus.textContent = message;
  bingoStatus.dataset.error = String(isError);
}

function renderBingoLobby(lobby, emptyMessage = 'Open Bingo to load your saved card.') {
  if (lobby && currentBingoLobby && lobby.version < currentBingoLobby.version) return;
  currentBingoLobby = lobby;
  bingoRoom.hidden = !lobby;
  document.getElementById('bingo-my-wins').textContent = `Wins: ${lobby ? lobby.myWins : 0}`;
  const cells = document.querySelectorAll('.bingo-cell');
  if (!lobby) {
    document.getElementById('bingo-last-winner').textContent = '';
    bingoPlayers.replaceChildren();
    updateBingoResetAvailability();
    cells.forEach((button) => {
      const cell = Number(button.dataset.cell);
      button.textContent = cell === 12 ? 'FREE' : 'Prompt';
      button.disabled = true;
      button.classList.remove('bingo-marked');
      button.setAttribute('aria-pressed', 'false');
    });
    setBingoStatus(emptyMessage);
    return;
  }

  document.getElementById('bingo-last-winner').textContent = lobby.lastBingo
    ? `${lobby.lastBingo.username} — ${new Date(lobby.lastBingo.completedAt).toLocaleString()}`
    : '';
  const playerItems = lobby.players.map((player) => {
    const item = document.createElement('li');
    item.className = 'bingo-player';
    if (player.avatarUrl) {
      const avatar = document.createElement('img');
      avatar.className = 'bingo-player-avatar';
      avatar.src = player.avatarUrl;
      avatar.alt = '';
      avatar.referrerPolicy = 'no-referrer';
      item.append(avatar);
    }
    const name = document.createElement('span');
    name.className = 'bingo-player-name';
    name.textContent = `${player.username}${player.isYou ? ' (you)' : ''}`;
    const wins = document.createElement('span');
    wins.className = 'bingo-player-wins';
    wins.textContent = `${player.wins} ${player.wins === 1 ? 'win' : 'wins'}`;
    item.append(name, wins);
    return item;
  });
  if (lobby.hasMorePlayers) {
    const more = document.createElement('li');
    more.className = 'bingo-player-more';
    more.textContent = `Showing ${lobby.players.length} of ${lobby.playerCount} players`;
    playerItems.push(more);
  }
  bingoPlayers.replaceChildren(...playerItems);

  cells.forEach((button) => {
    const cell = Number(button.dataset.cell);
    const marked = lobby.myCard.marks[cell];
    button.textContent = lobby.myCard.cells[cell];
    button.disabled = cell === 12;
    button.classList.toggle('bingo-marked', marked && cell !== 12);
    button.setAttribute('aria-pressed', String(marked));
    button.setAttribute('aria-label', `${lobby.myCard.cells[cell]}${marked ? ', marked' : ', not marked'}`);
  });
  updateBingoResetAvailability();
  setBingoStatus('Mark the prompts on your card that apply to you. Click a marked square again to unmark it.');
}

function updateBingoResetAvailability() {
  if (bingoResetAvailabilityTimeout !== null) {
    clearTimeout(bingoResetAvailabilityTimeout);
    bingoResetAvailabilityTimeout = null;
  }
  const resetAt = currentBingoLobby?.myCard.resetAvailableAt
    ? Date.parse(currentBingoLobby.myCard.resetAvailableAt)
    : 0;
  const remaining = resetAt - Date.now();
  bingoResetButton.disabled = !currentBingoLobby || !Number.isFinite(remaining) || remaining > 0;
  if (currentBingoLobby && Number.isFinite(remaining) && remaining > 0) {
    bingoResetAvailabilityTimeout = setTimeout(() => {
      bingoResetAvailabilityTimeout = null;
      updateBingoResetAvailability();
    }, remaining);
  }
}

async function openTicTacToePage() {
  setTicTacToeStatus('Checking for your active lobby…');
  tictactoeRoom.hidden = true;
  tictactoeLobbyActions.hidden = false;
  try {
    const result = await window.memberApp.rejoinTicTacToeLobby();
    if (currentPage !== 'tictactoe') return;
    renderTicTacToeLobby(result.lobby);
    if (result.lobby) window.memberApp.startTicTacToeLiveUpdates(result.lobby.code);
  } catch (error) {
    if (currentPage !== 'tictactoe') return;
    setTicTacToeStatus(error.message || 'Could not load your active lobby.', true);
  }
}

async function openBingoPage() {
  setBingoStatus('Loading your saved Bingo card…');
  bingoRoom.hidden = true;
  try {
    const result = await window.memberApp.rejoinBingoLobby();
    if (currentPage !== 'bingo') return;
    renderBingoLobby(result.lobby);
    if (result.lobby) window.memberApp.startBingoLiveUpdates();
  } catch (error) {
    if (currentPage !== 'bingo') return;
    setBingoStatus(error.message || 'Could not load your active Bingo lobby.', true);
  }
}

async function runTicTacToeAction(action, successMessage) {
  try {
    const result = await action();
    if (result.lobby) {
      renderTicTacToeLobby(result.lobby);
      window.memberApp.startTicTacToeLiveUpdates(result.lobby.code);
      if (successMessage) setTicTacToeStatus(successMessage);
    } else {
      renderTicTacToeLobby(null, successMessage || 'You left the lobby.');
    }
    return true;
  } catch (error) {
    setTicTacToeStatus(error.message || 'The game action could not be completed.', true);
    return false;
  }
}

async function runBingoAction(action, successMessage) {
  try {
    const result = await action();
    if (result.lobby) {
      renderBingoLobby(result.lobby);
      window.memberApp.startBingoLiveUpdates();
      if (successMessage) setBingoStatus(successMessage);
    } else {
      window.memberApp.stopBingoLiveUpdates();
      renderBingoLobby(null, successMessage || 'You left the lobby.');
    }
    return true;
  } catch (error) {
    setBingoStatus(error.message || 'The Bingo action could not be completed.', true);
    return false;
  }
}

function stopTicTacToeLiveUpdates() {
  window.memberApp.stopTicTacToeLiveUpdates();
  currentTicTacToeLobby = null;
  renderTicTacToeLobby(null);
}

function stopBingoLiveUpdates() {
  window.memberApp.stopBingoLiveUpdates();
  currentBingoLobby = null;
  renderBingoLobby(null);
}

function showProfileSelection(profiles = [], message = '') {
  stopSessionValidation();
  stopTicTacToeLiveUpdates();
  stopBingoLiveUpdates();
  authView.hidden = false;
  appShell.hidden = true;
  profilePicker.hidden = false;
  loginForm.hidden = true;
  passwordForm.hidden = true;
  document.getElementById('auth-title').textContent = 'Select account';
  document.getElementById('auth-status').textContent = message;
  document.getElementById('username').value = '';
  document.getElementById('password').value = '';
  applyThemeColors(DEFAULT_THEME_COLORS);
  profileList.replaceChildren();

  for (const profile of profiles) {
    const card = document.createElement('article');
    card.className = 'profile-card';
    const button = document.createElement('button');
    button.className = 'profile-choice';
    button.type = 'button';
    const avatar = document.createElement('span');
    avatar.className = 'profile-avatar';
    avatar.setAttribute('aria-hidden', 'true');
    const initials = (profile.username || '')
      .split(/[.\s_-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase();
    const avatarFallback = initials || '+';
    avatar.textContent = avatarFallback;
    if (typeof profile.avatarUrl === 'string' &&
        /^https:\/\/cdn\.discordapp\.com\//.test(profile.avatarUrl)) {
      const image = document.createElement('img');
      image.src = profile.avatarUrl;
      image.alt = '';
      image.loading = 'lazy';
      image.referrerPolicy = 'no-referrer';
      image.addEventListener('error', () => {
        avatar.replaceChildren();
        avatar.textContent = avatarFallback;
      }, { once: true });
      avatar.replaceChildren(image);
    }
    const name = document.createElement('span');
    name.className = 'profile-choice-name';
    name.textContent = profile.username || 'New profile';
    const detail = document.createElement('span');
    detail.className = 'profile-choice-detail';
    detail.textContent = profile.hasSavedSession
      ? 'Saved sign-in'
      : profile.username ? 'Sign-in required' : 'Sign-in not completed';
    button.setAttribute('aria-label', `Select ${name.textContent}`);
    button.append(avatar, name, detail);
    button.addEventListener('click', async () => {
      profileList.querySelectorAll('button').forEach((choice) => { choice.disabled = true; });
      document.getElementById('auth-status').textContent = 'Checking saved account…';
      try {
        applyAuthState(await window.memberApp.selectProfile(profile.id));
      } catch (error) {
        showProfileSelection(profiles, error.message || 'Could not open this saved account.');
      }
    });

    const menu = document.createElement('details');
    menu.className = 'profile-menu';
    const menuButton = document.createElement('summary');
    menuButton.textContent = '⋯';
    menuButton.setAttribute('aria-label', `Actions for ${name.textContent}`);
    const deleteButton = document.createElement('button');
    deleteButton.className = 'profile-delete';
    deleteButton.type = 'button';
    deleteButton.textContent = 'Delete';
    deleteButton.addEventListener('click', () => {
      menu.open = false;
      profilePendingDeletion = profile;
      document.getElementById('profile-delete-confirmation-message').textContent =
        `Delete ${profile.username || 'this profile'} and its saved session from this device? The member account and any server session will remain unchanged.`;
      profileDeleteDialog.showModal();
    });
    menu.append(menuButton, deleteButton);
    card.append(button, menu);
    profileList.append(card);
  }

  profileList.append(addProfileButton);
  addProfileButton.disabled = false;
  profileEmpty.hidden = profiles.length > 0;
  profileList.querySelectorAll('button').forEach((button) => { button.disabled = false; });
}

function showSignedOut(message = '', profileName = '') {
  stopSessionValidation();
  stopTicTacToeLiveUpdates();
  stopBingoLiveUpdates();
  authView.hidden = false;
  appShell.hidden = true;
  profilePicker.hidden = true;
  loginForm.hidden = false;
  passwordForm.hidden = true;
  document.getElementById('auth-title').textContent = 'Sign in';
  const selectedProfile = document.getElementById('selected-profile-name');
  selectedProfile.textContent = profileName;
  selectedProfile.hidden = !profileName;
  document.getElementById('back-to-profiles').hidden = false;
  authStatus.textContent = message;
}

function showPasswordChange() {
  stopSessionValidation();
  authView.hidden = false;
  appShell.hidden = true;
  profilePicker.hidden = true;
  loginForm.hidden = true;
  passwordForm.hidden = false;
  document.getElementById('auth-title').textContent = 'Change password';
  authStatus.textContent = 'Change your temporary password to continue.';
}

function applyAuthState(state) {
  if (state && state.profileSelection) {
    showProfileSelection(Array.isArray(state.profiles) ? state.profiles : [], state.error || '');
    return;
  }
  if (state && state.signedIn) {
    void showProfile(state.profile);
    return;
  }
  showSignedOut(state && state.error || '', state && state.profileName || '');
}

function stopSessionValidation() {
  if (sessionValidationTimer !== null) clearTimeout(sessionValidationTimer);
  sessionValidationTimer = null;
}

function scheduleSessionValidation(delay = MEMBER_SESSION_CHECK_INTERVAL_MS) {
  stopSessionValidation();
  if (appShell.hidden) return;
  sessionValidationTimer = setTimeout(() => {
    sessionValidationTimer = null;
    void verifyMemberSession();
  }, delay);
}

async function verifyMemberSession() {
  if (sessionValidationInFlight || appShell.hidden) return;
  sessionValidationInFlight = true;
  try {
    const state = await window.memberApp.getAuthStatus(false);
    if (!state.signedIn) applyAuthState(state);
  } catch (error) {
    console.warn('Could not verify the Member App session; it will be checked again.', error);
  } finally {
    sessionValidationInFlight = false;
    scheduleSessionValidation();
  }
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

function setAccountProfileFormEnabled(enabled) {
  accountProfileForm.querySelectorAll('input').forEach((input) => {
    input.disabled = !enabled;
  });
  document.getElementById('submit-profile-update').disabled = !enabled;
}

function setDisplayBadgeControlsEnabled(enabled) {
  document.getElementById('display-badge-select').disabled = !enabled;
  document.getElementById('submit-badge-display').disabled = !enabled;
}

async function refreshDisplayBadgeOptions(preserveDraft = false) {
  const request = ++badgeOptionsRequest;
  const select = document.getElementById('display-badge-select');
  const preserveCurrentDraft = preserveDraft && displayBadgeOptionsLoaded;
  const draftBadgeId = preserveCurrentDraft ? select.value : null;
  const result = await window.memberApp.getDisplayBadges();
  if (request !== badgeOptionsRequest || accountProfileForm.hidden) return;

  select.replaceChildren();
  const noBadge = document.createElement('option');
  noBadge.value = '';
  noBadge.textContent = 'No badge emoji';
  select.append(noBadge);
  for (const badge of result.badges) {
    const option = document.createElement('option');
    option.value = badge.id;
    option.textContent = `${badge.emoji} ${badge.name}`;
    select.append(option);
  }
  currentDisplayBadgeId = result.selectedBadgeId;
  const selectionExists = result.badges.some((badge) => badge.id === currentDisplayBadgeId);
  const draftExists = preserveCurrentDraft &&
    (draftBadgeId === '' || result.badges.some((badge) => badge.id === draftBadgeId));
  select.value = draftExists
    ? draftBadgeId
    : selectionExists
      ? currentDisplayBadgeId
      : '';
  setDisplayBadgeControlsEnabled(true);
  displayBadgeOptionsLoaded = true;
  setAccountDialogStatus(
    preserveCurrentDraft && draftBadgeId && !draftExists
      ? 'Your selected badge is no longer available. Choose another badge or no badge emoji.'
      : currentDisplayBadgeId && !selectionExists
        ? 'Your displayed badge is no longer available. Choose another badge or no badge emoji.'
        : ''
  );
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
  profilePicker.hidden = true;
  loginForm.hidden = true;
  passwordForm.hidden = true;
  authStatus.textContent = '';
  document.getElementById('account-name').textContent = profile.username;
  document.getElementById('welcome-name').textContent = profile.username;
  const avatar = document.getElementById('account-avatar');
  avatar.hidden = !profile.avatarUrl;
  if (profile.avatarUrl) avatar.src = profile.avatarUrl;
  else avatar.removeAttribute('src');
  showPage('home');
  scheduleSessionValidation();
  await loadAccountSettings();
}

document.querySelectorAll('[data-page]').forEach((button) => {
  button.addEventListener('click', () => showPage(button.dataset.page));
});

streamerTabs.forEach((tab, index) => {
  tab.addEventListener('click', () => activateStreamersTab(tab.dataset.streamersTab));
  tab.addEventListener('keydown', (event) => {
    let nextIndex;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % streamerTabs.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + streamerTabs.length) % streamerTabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = streamerTabs.length - 1;
    else return;
    event.preventDefault();
    activateStreamersTab(streamerTabs[nextIndex].dataset.streamersTab, true);
  });
});

findPastTeamsButton.addEventListener('click', () => void findPastTeams());
pastTeamsEventSelect.addEventListener('change', () => {
  pastTeamsResults.replaceChildren();
  setPastTeamsStatus('Choose an event, then select Find teams.');
});

document.getElementById('tictactoe-lobby-code').addEventListener('click', async (event) => {
  if (!currentTicTacToeLobby) return;
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await window.memberApp.copyTicTacToeLobbyCode(currentTicTacToeLobby.code);
    setTicTacToeStatus('Lobby code copied to the clipboard.');
  } catch (error) {
    setTicTacToeStatus(error.message || 'Could not copy the lobby code.', true);
  } finally {
    button.disabled = false;
  }
});

document.getElementById('create-tictactoe-lobby').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  setTicTacToeStatus('Creating lobby…');
  await runTicTacToeAction(
    () => window.memberApp.createTicTacToeLobby(),
    'Lobby created. Share the code with another member.'
  );
  button.disabled = false;
});

document.getElementById('join-tictactoe-lobby-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  setTicTacToeStatus('Joining lobby…');
  try {
    const result = await window.memberApp.joinTicTacToeLobby(
      document.getElementById('tictactoe-join-code').value
    );
    renderTicTacToeLobby(result.lobby);
    form.reset();
  } catch (error) {
    setTicTacToeStatus(error.message || 'Could not join that lobby.', true);
  } finally {
    button.disabled = false;
  }
});

document.querySelectorAll('.tictactoe-cell').forEach((button) => {
  button.addEventListener('click', async () => {
    if (!currentTicTacToeLobby || button.disabled) return;
    const cell = Number(button.dataset.cell);
    document.querySelectorAll('.tictactoe-cell').forEach((control) => { control.disabled = true; });
    setTicTacToeStatus('Sending your move…');
    const completed = await runTicTacToeAction(
      () => window.memberApp.makeTicTacToeMove({
        code: currentTicTacToeLobby.code,
        cell
      })
    );
    if (!completed && currentTicTacToeLobby) {
      const message = tictactoeStatus.textContent;
      renderTicTacToeLobby(currentTicTacToeLobby);
      setTicTacToeStatus(message, true);
    }
  });
});

document.getElementById('reset-tictactoe-game').addEventListener('click', async (event) => {
  if (!currentTicTacToeLobby || currentTicTacToeLobby.status !== 'finished') return;
  const button = event.currentTarget;
  button.disabled = true;
  await runTicTacToeAction(
    () => window.memberApp.resetTicTacToeGame(currentTicTacToeLobby.code),
    'The game was reset.'
  );
  button.disabled = false;
});

tictactoeParticipants.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action="set-role"]');
  if (!button || !currentTicTacToeLobby) return;
  const code = currentTicTacToeLobby.code;
  const role = button.dataset.role;
  button.disabled = true;
  const completed = await runTicTacToeAction(
    () => window.memberApp.setTicTacToeRole({ code, role }),
    'Role updated. The board was reset.'
  );
  if (!completed && currentTicTacToeLobby && currentTicTacToeLobby.code === code) {
    const message = tictactoeStatus.textContent;
    renderTicTacToeLobby(currentTicTacToeLobby);
    setTicTacToeStatus(message, true);
  }
});

document.getElementById('leave-tictactoe-lobby').addEventListener('click', async (event) => {
  if (!currentTicTacToeLobby) return;
  const button = event.currentTarget;
  const code = currentTicTacToeLobby.code;
  button.disabled = true;
  setTicTacToeStatus('Leaving lobby…');
  await runTicTacToeAction(
    () => window.memberApp.leaveTicTacToeLobby(code),
    'You left the lobby.'
  );
  button.disabled = false;
});

document.getElementById('reset-bingo-card').addEventListener('click', () => {
  if (!currentBingoLobby || bingoResetButton.disabled) return;
  bingoResetConfirmation.showModal();
});

document.getElementById('cancel-bingo-reset').addEventListener('click', () => {
  bingoResetConfirmation.close();
});

document.getElementById('confirm-bingo-reset').addEventListener('click', async (event) => {
  if (!currentBingoLobby || bingoResetButton.disabled) {
    bingoResetConfirmation.close();
    return;
  }
  const confirmButton = event.currentTarget;
  confirmButton.disabled = true;
  bingoResetButton.disabled = true;
  setBingoStatus('Resetting your Bingo card…');
  const completed = await runBingoAction(
    () => window.memberApp.resetBingoCard(),
    'Your Bingo card was reset.'
  );
  if (!completed && currentBingoLobby) {
    const errorMessage = bingoStatus.textContent;
    try {
      const result = await window.memberApp.getBingoLobby();
      if (result.lobby) renderBingoLobby(result.lobby);
      setBingoStatus(errorMessage, true);
    } catch (error) {
      setBingoStatus(
        `${errorMessage} Could not confirm the saved card: ${error.message || 'refresh failed.'}`,
        true
      );
    }
  }
  bingoResetConfirmation.close();
  confirmButton.disabled = false;
  updateBingoResetAvailability();
});

document.querySelectorAll('.bingo-cell').forEach((button) => {
  button.addEventListener('click', async () => {
    if (!currentBingoLobby || button.disabled) return;
    const previousLobby = currentBingoLobby;
    const cell = Number(button.dataset.cell);
    const marked = !previousLobby.myCard.marks[cell];
    const optimisticLobby = {
      ...previousLobby,
      myCard: {
        ...previousLobby.myCard,
        marks: [...previousLobby.myCard.marks]
      }
    };
    optimisticLobby.myCard.marks[cell] = marked;
    optimisticLobby.myCard.markedAt[cell] = marked ? new Date().toISOString() : null;
    renderBingoLobby(optimisticLobby);
    document.querySelectorAll('.bingo-cell').forEach((control) => { control.disabled = true; });
    setBingoStatus(marked ? 'Marking square…' : 'Unmarking square…');
    const completed = await runBingoAction(
      () => window.memberApp.toggleBingoMark(cell)
    );
    if (!completed && currentBingoLobby) {
      const errorMessage = bingoStatus.textContent;
      try {
        const result = await window.memberApp.getBingoLobby();
        if (currentBingoLobby) {
          renderBingoLobby(result.lobby);
          setBingoStatus(errorMessage, true);
        }
      } catch (refreshError) {
        if (currentBingoLobby &&
            currentBingoLobby.version === previousLobby.version) {
          renderBingoLobby(previousLobby);
        }
        setBingoStatus(
          `${errorMessage} Could not confirm the saved card: ${refreshError.message || 'refresh failed.'}`,
          true
        );
      }
    }
  });
});

window.memberApp.onUpdateStatus((message) => {
  status.textContent = message;
  downloadButton.hidden = !message.includes('is available');
  installButton.hidden = !message.includes('Update downloaded');
});

window.memberApp.getVersion().then((version) => {
  currentVersion.textContent = version;
}).catch((error) => {
  currentVersion.textContent = `Unavailable: ${error.message || 'version could not be loaded.'}`;
});

addProfileButton.addEventListener('click', async () => {
  addProfileButton.disabled = true;
  document.getElementById('auth-status').textContent = 'Adding account…';
  try {
    applyAuthState(await window.memberApp.createProfile());
    document.getElementById('username').focus();
  } catch (error) {
    document.getElementById('auth-status').textContent =
      error.message || 'Could not add an account.';
    addProfileButton.disabled = false;
  }
});

document.getElementById('confirm-profile-delete').addEventListener('click', async (event) => {
  if (!profilePendingDeletion) return;
  const button = event.currentTarget;
  button.disabled = true;
  document.getElementById('profile-delete-confirmation-message').textContent = 'Deleting saved profile…';
  try {
    const state = await window.memberApp.deleteProfile(profilePendingDeletion.id);
    profilePendingDeletion = null;
    profileDeleteDialog.close();
    showProfileSelection(
      Array.isArray(state.profiles) ? state.profiles : [],
      state.error || 'Saved profile deleted from this device.'
    );
  } catch (error) {
    document.getElementById('profile-delete-confirmation-message').textContent =
      error.message || 'Could not delete the saved profile.';
  } finally {
    button.disabled = false;
  }
});

document.getElementById('cancel-profile-delete').addEventListener('click', () => {
  profilePendingDeletion = null;
  profileDeleteDialog.close();
});
profileDeleteDialog.addEventListener('close', () => {
  profilePendingDeletion = null;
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
    showSignedOut(
      error.message || 'Could not sign in.',
      document.getElementById('selected-profile-name').textContent
    );
  } finally {
    document.getElementById('password').value = '';
    button.disabled = false;
    if (authStatus.textContent === 'Signing in…') {
      authStatus.textContent = 'Sign-in did not finish. Please retry; if it keeps happening, check the app console for details.';
    }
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
    const state = await window.memberApp.logout();
    accountDialog.close();
    applyAuthState({ ...state, error: state.profileSelection ? message : state.error });
  } catch (error) {
    setAccountDialogStatus(error.message || 'Could not sign out.', true);
  }
}

document.getElementById('open-account-settings').addEventListener('click', () => {
  accountSettingsOptions.hidden = false;
  accountPasswordForm.hidden = true;
  accountProfileForm.hidden = true;
  accountProfileForm.reset();
  currentDisplayBadgeId = null;
  badgeOptionsRequest += 1;
  displayBadgeOptionsLoaded = false;
  setAccountProfileFormEnabled(false);
  setDisplayBadgeControlsEnabled(false);
  setAccountDialogStatus('');
  accountDialog.showModal();
  window.memberApp.startBadgeLiveUpdates();
});

document.getElementById('close-account-settings').addEventListener('click', () => accountDialog.close());
document.getElementById('switch-account').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  setAccountDialogStatus('Loading saved accounts…');
  try {
    const state = await window.memberApp.backToProfiles();
    accountDialog.close();
    applyAuthState(state);
  } catch (error) {
    setAccountDialogStatus(error.message || 'Could not switch accounts.', true);
  } finally {
    button.disabled = false;
  }
});
document.getElementById('back-to-profiles').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  authStatus.textContent = 'Loading saved accounts…';
  try {
    applyAuthState(await window.memberApp.backToProfiles());
  } catch (error) {
    authStatus.textContent = error.message || 'Could not return to saved accounts.';
  } finally {
    button.disabled = false;
  }
});
document.getElementById('open-password-form').addEventListener('click', () => {
  accountSettingsOptions.hidden = true;
  accountProfileForm.hidden = true;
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
  window.memberApp.stopBadgeLiveUpdates();
  badgeOptionsRequest += 1;
  displayBadgeOptionsLoaded = false;
  accountPasswordForm.reset();
  accountPasswordForm.hidden = true;
  accountProfileForm.reset();
  accountProfileForm.hidden = true;
  setAccountProfileFormEnabled(false);
  setDisplayBadgeControlsEnabled(false);
  currentDisplayBadgeId = null;
  accountSettingsOptions.hidden = false;
});

document.getElementById('open-profile-form').addEventListener('click', async () => {
  displayBadgeOptionsLoaded = false;
  accountSettingsOptions.hidden = true;
  accountPasswordForm.hidden = true;
  accountProfileForm.hidden = false;
  setAccountProfileFormEnabled(false);
  setDisplayBadgeControlsEnabled(false);
  setAccountDialogStatus('Loading your profile…');
  try {
    const result = await window.memberApp.getProfileFields();
    document.getElementById('profile-stream-link').value = result.profile.streamLink;
    document.getElementById('profile-steam-id').value = result.profile.steamId;
    document.getElementById('profile-region').value = result.profile.region;
    setAccountProfileFormEnabled(true);
    document.getElementById('profile-stream-link').focus();
  } catch (error) {
    setAccountDialogStatus(error.message || 'Could not load your profile.', true);
    return;
  }
  try {
    await refreshDisplayBadgeOptions();
    document.getElementById('display-badge-select').focus();
  } catch (error) {
    setAccountDialogStatus(
      error.message || 'Could not load your earned badges. Profile editing is still available.',
      true
    );
  }
});

window.memberApp.onBadgesChanged(() => {
  if (accountProfileForm.hidden) return;
  void refreshDisplayBadgeOptions(true).catch((error) => {
    setAccountDialogStatus(error.message || 'Could not refresh earned badges.', true);
  });
});

window.memberApp.onBadgeStreamStatus((status) => {
  if (accountDialog.open && status?.message) {
    setAccountDialogStatus(status.message, status.isError === true);
  }
});

document.getElementById('submit-badge-display').addEventListener('click', async (event) => {
  const selectedBadgeId = document.getElementById('display-badge-select').value || null;
  if (selectedBadgeId === currentDisplayBadgeId) {
    setAccountDialogStatus('That badge is already selected.');
    return;
  }
  setDisplayBadgeControlsEnabled(false);
  setAccountDialogStatus('Updating your Discord nickname…');
  try {
    const result = await window.memberApp.setDisplayBadge(selectedBadgeId);
    currentDisplayBadgeId = result.selectedBadgeId;
    setAccountDialogStatus(
      result.selectedBadgeId ? 'Your displayed badge was updated.' : 'Your badge emoji was removed.'
    );
  } catch (error) {
    setAccountDialogStatus(error.message || 'Could not update your displayed badge.', true);
  } finally {
    if (!accountProfileForm.hidden) setDisplayBadgeControlsEnabled(true);
  }
});

document.getElementById('cancel-profile-edit').addEventListener('click', () => {
  accountProfileForm.reset();
  accountProfileForm.hidden = true;
  setAccountProfileFormEnabled(false);
  setDisplayBadgeControlsEnabled(false);
  accountSettingsOptions.hidden = false;
  setAccountDialogStatus('');
});

accountProfileForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = document.getElementById('submit-profile-update');
  button.disabled = true;
  setAccountDialogStatus('Saving your profile…');
  try {
    const result = await window.memberApp.saveProfileFields({
      streamLink: document.getElementById('profile-stream-link').value,
      steamId: document.getElementById('profile-steam-id').value,
      region: document.getElementById('profile-region').value
    });
    document.getElementById('profile-stream-link').value = result.profile.streamLink;
    document.getElementById('profile-steam-id').value = result.profile.steamId;
    document.getElementById('profile-region').value = result.profile.region;
    accountProfileForm.hidden = true;
    setAccountProfileFormEnabled(false);
    accountSettingsOptions.hidden = false;
    setDisplayBadgeControlsEnabled(false);
    setAccountDialogStatus('Profile updated.');
  } catch (error) {
    setAccountDialogStatus(error.message || 'Could not save your profile.', true);
  } finally {
    if (!accountProfileForm.hidden) button.disabled = false;
  }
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

window.memberApp.getAuthStatus().then(applyAuthState).catch((error) => {
  showProfileSelection([], error.message || 'Could not load saved accounts.');
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !appShell.hidden) {
    scheduleSessionValidation(0);
  }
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

document.getElementById('open-uninstall-confirmation').addEventListener('click', () => {
  document.getElementById('uninstall-status').textContent = '';
  uninstallDialog.showModal();
});

document.getElementById('cancel-uninstall').addEventListener('click', () => uninstallDialog.close());

document.getElementById('confirm-uninstall').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  document.getElementById('uninstall-status').textContent = 'Starting the uninstaller…';
  try {
    await window.memberApp.uninstall();
  } catch (error) {
    document.getElementById('uninstall-status').textContent =
      error.message || 'Could not start the uninstaller.';
    button.disabled = false;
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
