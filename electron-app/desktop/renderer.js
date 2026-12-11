const loginForm = document.getElementById('login-form');
const passwordForm = document.getElementById('password-form');
const signedInPanel = document.getElementById('signed-in');
const status = document.getElementById('status');
const connection = document.getElementById('connection');
const profilePicker = document.getElementById('profile-picker');
const profileList = document.getElementById('profile-list');
const profileEmpty = document.getElementById('profile-empty');
const selfPasswordForm = document.getElementById('self-password-form');
const updateBox = document.getElementById('update-box');
let resetToken = null;
let profilePendingDeletion = null;
let localRoundActionPending = false;
let roundStatusRequestPending = false;
let roundUnoptInPending = false;
let tempVcPending = false;
let hoedownResetPending = false;
let hoedownResetImpactId = '';
let roundActionState = {
  running: false,
  lastClickedBy: null,
  lastClickedAt: null,
  lastOutcome: 'none'
};
let currentRoundDraft = null;
let roundPreviewOpen = false;
let roundPreviewRequestGeneration = 0;
let roundDraftPresenceGenerationId = '';
let roundDraftPresenceRequest = null;
let roundDraftPresencePending = false;
let roundDraftActionPending = false;
let roundDraftViewGeneration = 0;
let draggedRoundPlayerId = '';
let selectedRoundPlayerId = '';
let selectedRoundFillerSlot = null;
let draggedRoundSlot = null;
let messageComposerOptions = null;
let messageComposerBusy = false;
let messageChannelLookupTimer = null;
let selectedMessageId = '';
let messageIdBeforeDialog = '';
let memberRecords = [];
let membersLoaded = false;
let membersLoading = false;
let memberResyncPending = false;
let memberPasswordResetTarget = null;
let memberPasswordResetPending = false;
let badgeRecords = [];
let selectedBadgeId = null;
let badgesLoaded = false;
let badgesLoading = false;
let badgesResyncPending = false;
let badgeStatusTarget = null;
let badgeStatusPending = false;
let badgeDeleteTarget = null;
let badgeDeletePending = false;
let bingoSuggestions = [];
let bingoDenials = [];
let bingoDelays = [];
let bingoPrompts = [];
let bingoPromptPage = 1;
let bingoCardsLoaded = false;
let bingoCardsLoading = false;
let bingoCardsResyncPending = false;
let bingoCardsResyncTimer = null;
let bingoReviewPending = false;
let bingoPromptDeleteTargets = [];
let bingoPromptDeletePending = false;
let bingoPromptBulkPending = false;
const bingoCardDateStates = new Map();
let avoidRecords = [];
let avoidsLoaded = false;
let avoidsLoading = false;
let avoidsResyncPending = false;
let avoidTargetFieldId = 0;
const editingAvoiderIds = new Set();
const expandedAvoiderIds = new Set();
const pendingAvoidRemovals = new Set();
let ticketPeople = [];
let ticketsLoaded = false;
let ticketsLoading = false;
let ticketLoadError = '';
let ticketLoadGeneration = 0;
let ticketResyncTimer = null;
let ticketMessageResyncTimer = null;
let lastTicketMessageRefresh = 0;
let ticketPage = 1;
let ticketPageSize = 50;
let ticketTotal = 0;
let ticketCollectionCount = null;
let ticketDetailGeneration = 0;
let personTicketLoadGeneration = 0;
let personTicketRecords = [];
let personTicketsLoading = false;
let personTicketsError = '';
let selectedPersonSummary = null;
let selectedTicketSummary = null;
let ticketActionInProgress = false;
let ticketClearConfirmationResolver = null;
let ticketCreatePending = false;
let settingsLoaded = false;
let settingsLoading = false;
let settingsBusy = false;
let settingsGeneration = 0;
function createDefaultNotificationSettings() {
  const repeat = () => ({
    enabled: false,
    mode: 'fixed_count',
    additionalPlays: 2,
    intervalSeconds: 5
  });
  return {
    events: { alarm: true, newTicket: true, customerReply: true, staffReply: false },
    repeats: {
      alarm: repeat(),
      newTicket: repeat(),
      customerReply: repeat(),
      staffReply: repeat()
    },
    alarms: []
  };
}
let notificationSettings = createDefaultNotificationSettings();
let selectedNotificationSoundId = 'builtin:classic-chime';
let customNotificationSounds = [];
let notificationAudioContext = null;
let activeNotificationAudios = new Set();
let notificationSaveQueue = Promise.resolve();
let notificationRepeatController = null;
let activeNotificationPromptEvent = null;
let activeNotificationSnoozes = [];
let ticketCloseConfirmationResolver = null;
let memberReplyConfirmationResolver = null;
let memberReplyConfirmationPromise = null;
const memberEdits = new Map();
const memberChangeVersions = new Map();
const DEFAULT_THEME_COLORS = {
  background: '#101413',
  surface: '#171d19',
  accent: '#a8863b',
  accentText: '#f0d58f',
  text: '#f2f5ef',
  muted: '#a5aea6',
  border: '#536044'
};
const BUILT_IN_NOTIFICATION_SOUNDS = [
  { id: 'builtin:classic-chime', name: 'Classic chime' },
  { id: 'builtin:soft-bell', name: 'Soft bell' },
  { id: 'builtin:double-alert', name: 'Double alert' }
];
const THEME_COLOR_VARIABLES = {
  background: '--theme-background',
  surface: '--theme-surface',
  accent: '--theme-accent',
  accentText: '--theme-accent-text',
  text: '--theme-text',
  muted: '--theme-muted',
  border: '--theme-border'
};

const pages = {
  members: {
    title: 'Members',
    icon: '👥',
    description: 'Member tools and player information will live here.'
  },
  badges: {
    title: 'Badges',
    icon: '🏅',
    description: 'Create Discord badges, upload artwork, and manage member awards.'
  },
  'bingo-cards': {
    title: 'Bingo-Cards',
    icon: '🎱',
    description: 'Review Bingo card suggestions and manage the shared prompt pool.'
  },
  avoids: {
    title: 'Avoids',
    icon: '🚫',
    description: 'Search and add directional Avoid Pairings.'
  },
  rounds: {
    title: 'Rounds',
    icon: '🤠',
    description: 'View and manage Hoedown rounds and teams here.'
  },
  tickets: {
    title: 'Tickets',
    icon: '🎟️',
    description: 'Browse people with ticket history and review open or closed tickets.'
  },
  settings: {
    title: 'Settings',
    icon: '⚙️',
    description: 'Customize your app appearance and preferences.'
  }
};
const editableMemberFields = [
  { name: 'nickname', label: 'Nickname', maxLength: 32 },
  { name: 'region', label: 'Region', maxLength: 32 },
  { name: 'steamId', label: 'Steam ID', maxLength: 128 },
  { name: 'streamLink', label: 'Stream link', maxLength: 2048, type: 'url' }
];

function showStatus(message) {
  status.textContent = message || '';
}

function setLiveUpdatesStatus(liveStatus = {}) {
  const indicator = document.getElementById('live-updates-status');
  const connected = liveStatus.connected === true;
  const label = connected
    ? 'Live updates connected'
    : liveStatus.reconnecting
      ? 'Live updates reconnecting'
      : liveStatus.connecting
        ? 'Connecting live updates'
        : 'Live updates disconnected';
  indicator.classList.toggle('connected', connected);
  indicator.classList.toggle('disconnected', !connected);
  indicator.setAttribute('aria-label', label);
  indicator.title = label;
}

function setAvoidsFeedback(message, isError = false) {
  const feedback = document.getElementById('avoids-feedback');
  feedback.textContent = message || '';
  feedback.classList.toggle('error', isError);
  feedback.hidden = !message;
}

function normalizeThemeColors(colors = {}) {
  return Object.fromEntries(Object.entries(DEFAULT_THEME_COLORS).map(([key, fallback]) => {
    const value = colors && colors[key];
    return [key, typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
      ? value.toLowerCase()
      : fallback];
  }));
}

function applyThemeColors(colors) {
  const themeColors = normalizeThemeColors(colors);
  for (const [key, variable] of Object.entries(THEME_COLOR_VARIABLES)) {
    document.documentElement.style.setProperty(variable, themeColors[key]);
  }
  document.querySelectorAll('[data-theme-color]').forEach((input) => {
    if (Object.hasOwn(themeColors, input.dataset.themeColor)) {
      input.value = themeColors[input.dataset.themeColor];
    }
  });
  return themeColors;
}

function readThemeColorsFromInputs() {
  return Object.fromEntries([...document.querySelectorAll('[data-theme-color]')].map((input) => [
    input.dataset.themeColor,
    input.value
  ]));
}

function setSettingsFeedback(message, isError = false) {
  const feedback = document.getElementById('settings-feedback');
  feedback.textContent = message || '';
  feedback.dataset.error = String(isError);
}

function setNotificationFeedback(message, isError = false) {
  const feedback = document.getElementById('notification-settings-feedback');
  feedback.textContent = message || '';
  feedback.dataset.error = String(isError);
}

function setSettingsControlsDisabled(disabled) {
  document.querySelectorAll('[data-theme-color]').forEach((input) => { input.disabled = disabled; });
  document.querySelectorAll('[data-notification-control]').forEach((input) => {
    const needsCustomSound = input.dataset.requiresCustomSound === 'true' &&
      !customNotificationSounds.some((sound) => sound.id === selectedNotificationSoundId);
    input.disabled = disabled || needsCustomSound;
  });
  document.getElementById('save-theme-colors').disabled = disabled;
  document.getElementById('reset-theme-colors').disabled = disabled;
}

function normalizeClientNotificationSettings(value) {
  if (!value || typeof value !== 'object' ||
      !value.events || typeof value.events !== 'object' ||
      !Array.isArray(value.alarms)) {
    throw new Error('The service returned invalid notification settings.');
  }
  const eventKeys = ['alarm', 'newTicket', 'customerReply', 'staffReply'];
  if (eventKeys.some((key) => typeof value.events[key] !== 'boolean')) {
    throw new Error('The service returned invalid notification event settings.');
  }
  const defaultRepeats = createDefaultNotificationSettings().repeats;
  const repeats = value.repeats === undefined ? defaultRepeats : value.repeats;
  if (!repeats || typeof repeats !== 'object' ||
      eventKeys.some((key) => !repeats[key] || typeof repeats[key] !== 'object')) {
    throw new Error('The service returned invalid notification repeat settings.');
  }
  for (const key of eventKeys) {
    const repeat = repeats[key];
    if (typeof repeat.enabled !== 'boolean' ||
        !['fixed_count', 'until_dismissed'].includes(repeat.mode) ||
        !Number.isInteger(repeat.additionalPlays) ||
        repeat.additionalPlays < 1 || repeat.additionalPlays > 10 ||
        !Number.isInteger(repeat.intervalSeconds) ||
        repeat.intervalSeconds < 1 || repeat.intervalSeconds > 60) {
      throw new Error('The service returned invalid notification repeat settings.');
    }
  }
  const seen = new Set();
  const alarms = value.alarms.map((alarm) => {
    if (!alarm || typeof alarm.id !== 'string' ||
        typeof alarm.at !== 'string' || Number.isNaN(Date.parse(alarm.at)) ||
        typeof alarm.timeZone !== 'string') {
      throw new Error('The service returned an invalid alarm.');
    }
    if (seen.has(alarm.id)) throw new Error('The service returned duplicate alarms.');
    seen.add(alarm.id);
    return { id: alarm.id, at: alarm.at, timeZone: alarm.timeZone };
  });
  return {
    events: Object.fromEntries(eventKeys.map((key) => [key, value.events[key]])),
    repeats: Object.fromEntries(eventKeys.map((key) => [key, {
      enabled: repeats[key].enabled,
      mode: repeats[key].mode,
      additionalPlays: repeats[key].additionalPlays,
      intervalSeconds: repeats[key].intervalSeconds
    }])),
    alarms
  };
}

function renderNotificationSettings() {
  const soundSelect = document.getElementById('notification-sound');
  const sounds = [...BUILT_IN_NOTIFICATION_SOUNDS, ...customNotificationSounds];
  soundSelect.replaceChildren(...sounds.map((sound) => {
    const option = document.createElement('option');
    option.value = sound.id;
    option.textContent = sound.name;
    return option;
  }));
  if (!sounds.some((sound) => sound.id === selectedNotificationSoundId)) {
    selectedNotificationSoundId = 'builtin:classic-chime';
  }
  soundSelect.value = selectedNotificationSoundId;
  document.getElementById('delete-notification-sound').disabled =
    !customNotificationSounds.some((sound) => sound.id === selectedNotificationSoundId);
  document.querySelectorAll('[data-notification-event]').forEach((input) => {
    input.checked = notificationSettings.events[input.dataset.notificationEvent] === true;
  });
  document.querySelectorAll('[data-repeat-event][data-repeat-setting]').forEach((input) => {
    const repeat = notificationSettings.repeats[input.dataset.repeatEvent];
    const setting = input.dataset.repeatSetting;
    input[setting === 'enabled' ? 'checked' : 'value'] = repeat[setting];
  });
  document.querySelectorAll('[data-repeat-options]').forEach((options) => {
    const repeat = notificationSettings.repeats[options.dataset.repeatOptions];
    options.hidden = repeat.enabled !== true;
  });
  document.querySelectorAll('[data-repeat-count-controls]').forEach((controls) => {
    controls.hidden = notificationSettings.repeats[controls.dataset.repeatCountControls].mode !==
      'fixed_count';
  });

  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  document.getElementById('notification-timezone').textContent =
    `Alarm times use this device’s local timezone (${timezone}).`;
  const today = new Date();
  document.getElementById('notification-alarm-date').min = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0')
  ].join('-');
  renderNotificationAlarmList();
}

function renderNotificationAlarmList() {
  const list = document.getElementById('notification-alarms');
  list.replaceChildren();
  const entries = [
    ...notificationSettings.alarms.map((alarm) => ({
      type: 'alarm',
      timestamp: Date.parse(alarm.at),
      alarm
    })),
    ...activeNotificationSnoozes.map((snooze) => ({
      type: 'snooze',
      timestamp: snooze.snoozedUntil,
      snooze
    }))
  ].sort((left, right) => left.timestamp - right.timestamp);
  if (!entries.length) {
    const empty = document.createElement('li');
    empty.className = 'muted';
    empty.textContent = 'No alarms scheduled.';
    list.append(empty);
    return;
  }
  const snoozeLabels = {
    alarm: 'Time alarm',
    newTicket: 'New ticket',
    customerReply: 'Member reply',
    staffReply: 'Staff reply'
  };
  for (const entry of entries) {
    const item = document.createElement('li');
    item.className = 'notification-alarm-row';
    const time = document.createElement('span');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'secondary';
    remove.dataset.notificationControl = '';
    if (entry.type === 'alarm') {
      time.textContent = new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: entry.alarm.timeZone
      }).format(new Date(entry.alarm.at));
      remove.dataset.removeAlarm = entry.alarm.id;
      remove.textContent = 'Remove';
    } else {
      const eventLabel = snoozeLabels[entry.snooze.eventName] || 'Notification';
      const resumesAt = new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short'
      }).format(new Date(entry.snooze.snoozedUntil));
      time.textContent = `Snoozed — ${eventLabel} · resumes ${resumesAt}`;
      remove.dataset.dismissSnoozedEvent = entry.snooze.eventName;
      remove.textContent = 'Dismiss';
    }
    item.append(time, remove);
    list.append(item);
  }
}

async function loadSettings() {
  if (settingsLoaded || settingsLoading || signedInPanel.hidden) return;
  settingsLoading = true;
  const generation = settingsGeneration;
  setSettingsControlsDisabled(true);
  setSettingsFeedback('Loading your settings…');
  try {
    const result = await window.hoedown.getSettings();
    if (generation !== settingsGeneration || signedInPanel.hidden) return;
    if (!result.ok) throw new Error(result.error || 'Could not load your settings.');
    applyThemeColors(result.themeColors);
    notificationSettings = normalizeClientNotificationSettings(result.notifications);
    const now = Date.now();
    const oldAlarmCount = notificationSettings.alarms.length;
    notificationSettings.alarms = notificationSettings.alarms.filter((alarm) =>
      Date.parse(alarm.at) > now
    );
    customNotificationSounds = Array.isArray(result.customSounds) ? result.customSounds : [];
    selectedNotificationSoundId = typeof result.selectedSoundId === 'string'
      ? result.selectedSoundId
      : 'builtin:classic-chime';
    renderNotificationSettings();
    const scheduled = await window.hoedown.scheduleNotificationAlarms(notificationSettings.alarms);
    if (!scheduled.ok) throw new Error(scheduled.error || 'Could not schedule your alarms.');
    settingsLoaded = true;
    setSettingsFeedback('');
    if (notificationSettings.alarms.length !== oldAlarmCount) {
      void persistNotificationSettings({ feedback: false });
    }
  } catch (error) {
    if (generation === settingsGeneration) {
      setSettingsFeedback(error.message || 'Could not load your settings.', true);
    }
  } finally {
    if (generation === settingsGeneration) {
      settingsLoading = false;
      setSettingsControlsDisabled(false);
    }
  }
}

async function saveThemeColors() {
  if (settingsBusy || signedInPanel.hidden) return;
  settingsBusy = true;
  const generation = settingsGeneration;
  const colors = readThemeColorsFromInputs();
  setSettingsControlsDisabled(true);
  setSettingsFeedback('Saving your colors…');
  try {
    const result = await window.hoedown.saveThemeColors(colors);
    if (generation !== settingsGeneration || signedInPanel.hidden) return;
    if (!result.ok) throw new Error(result.error || 'Could not save your colors.');
    applyThemeColors(result.themeColors);
    settingsLoaded = true;
    setSettingsFeedback('Colors saved to your account.');
  } catch (error) {
    if (generation === settingsGeneration) {
      setSettingsFeedback(error.message || 'Could not save your colors.', true);
    }
  } finally {
    if (generation === settingsGeneration) {
      settingsBusy = false;
      setSettingsControlsDisabled(false);
    }
  }
}

async function resetThemeColors() {
  if (settingsBusy || signedInPanel.hidden) return;
  settingsBusy = true;
  const generation = settingsGeneration;
  setSettingsControlsDisabled(true);
  setSettingsFeedback('Resetting your colors…');
  try {
    const result = await window.hoedown.resetThemeColors();
    if (generation !== settingsGeneration || signedInPanel.hidden) return;
    if (!result.ok) throw new Error(result.error || 'Could not reset your colors.');
    applyThemeColors(DEFAULT_THEME_COLORS);
    settingsLoaded = true;
    setSettingsFeedback('Colors reset to defaults and saved to your account.');
  } catch (error) {
    if (generation === settingsGeneration) {
      setSettingsFeedback(error.message || 'Could not reset your colors.', true);
    }
  } finally {
    if (generation === settingsGeneration) {
      settingsBusy = false;
      setSettingsControlsDisabled(false);
    }
  }
}

function scheduleNotificationAlarms() {
  return window.hoedown.scheduleNotificationAlarms(notificationSettings.alarms);
}

function persistNotificationSettings({ feedback = true } = {}) {
  const generation = settingsGeneration;
  const snapshot = JSON.parse(JSON.stringify(notificationSettings));
  const save = async () => {
    const result = await window.hoedown.saveNotificationSettings(snapshot);
    if (generation !== settingsGeneration || signedInPanel.hidden) return;
    if (!result.ok) throw new Error(result.error || 'Could not save notification settings.');
    notificationSettings = normalizeClientNotificationSettings(result.notifications);
    const scheduled = await scheduleNotificationAlarms();
    if (!scheduled.ok) throw new Error(scheduled.error || 'Could not schedule your alarms.');
    renderNotificationSettings();
    if (feedback) setNotificationFeedback('Notification settings saved to your account.');
  };
  const task = notificationSaveQueue.then(save, save);
  notificationSaveQueue = task.catch(() => {});
  return task.catch((error) => {
    if (generation === settingsGeneration && feedback) {
      setNotificationFeedback(error.message || 'Could not save notification settings.', true);
    }
    if (generation === settingsGeneration && !feedback) {
      console.error('Could not save notification settings after an alarm:', error);
    }
  });
}

function addNotificationAlarm() {
  const dateValue = document.getElementById('notification-alarm-date').value;
  const timeValue = document.getElementById('notification-alarm-time').value;
  const dateParts = dateValue.split('-').map(Number);
  const timeParts = timeValue.split(':').map(Number);
  if (dateParts.length !== 3 || timeParts.length !== 2 ||
      dateParts.some((value) => !Number.isInteger(value)) ||
      timeParts.some((value) => !Number.isInteger(value))) {
    setNotificationFeedback('Choose a valid alarm day and time.', true);
    return;
  }
  const [year, month, day] = dateParts;
  const [hour, minute] = timeParts;
  const localDate = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (localDate.getFullYear() !== year || localDate.getMonth() !== month - 1 ||
      localDate.getDate() !== day || localDate.getHours() !== hour ||
      localDate.getMinutes() !== minute) {
    setNotificationFeedback('That local time does not exist on this date because of a timezone change.', true);
    return;
  }
  if (localDate.getTime() <= Date.now()) {
    setNotificationFeedback('Choose a future alarm time.', true);
    return;
  }
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  notificationSettings.alarms.push({
    id: crypto.randomUUID(),
    at: localDate.toISOString(),
    timeZone
  });
  renderNotificationSettings();
  setNotificationFeedback('Alarm added. Save notification settings to keep it.');
}

function getNotificationAudioContext() {
  if (!notificationAudioContext) {
    const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextConstructor) throw new Error('Audio playback is not supported on this device.');
    notificationAudioContext = new AudioContextConstructor();
  }
  return notificationAudioContext;
}

async function playNotificationSound(soundId = selectedNotificationSoundId, session = null) {
  const patterns = {
    'builtin:classic-chime': { type: 'sine', notes: [659.25, 830.61, 987.77] },
    'builtin:soft-bell': { type: 'sine', notes: [523.25, 659.25, 783.99] },
    'builtin:double-alert': { type: 'triangle', notes: [880, 660] }
  };
  const pattern = patterns[soundId];
  if (pattern) {
    const context = getNotificationAudioContext();
    if (context.state === 'suspended') await context.resume();
    const start = context.currentTime + 0.02;
    const oscillators = [];
    let timer;
    let resolvePlayback;
    const playback = new Promise((resolve) => { resolvePlayback = resolve; });
    const stopPlayback = () => {
      clearTimeout(timer);
      for (const oscillator of oscillators) {
        try {
          oscillator.stop();
        } catch {}
      }
      if (session?.stopPlayback === stopPlayback) session.stopPlayback = null;
      resolvePlayback();
    };
    pattern.notes.forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const noteStart = start + index * 0.17;
      const noteEnd = noteStart + 0.26;
      oscillator.type = pattern.type;
      oscillator.frequency.setValueAtTime(frequency, noteStart);
      gain.gain.setValueAtTime(0.001, noteStart);
      gain.gain.exponentialRampToValueAtTime(0.16, noteStart + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.001, noteEnd);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(noteStart);
      oscillator.stop(noteEnd);
      oscillators.push(oscillator);
    });
    if (session) session.stopPlayback = stopPlayback;
    timer = setTimeout(stopPlayback, 700);
    await playback;
    return;
  }

  const result = await window.hoedown.readNotificationSound(soundId);
  if (!result.ok) throw new Error(result.error || 'Could not load the selected custom sound.');
  const audio = new Audio(result.sound.dataUrl);
  audio.loop = false;
  audio.volume = 0.8;
  activeNotificationAudios.add(audio);
  let resolvePlayback;
  let playbackError = null;
  let playbackFinished = false;
  const playback = new Promise((resolve) => { resolvePlayback = resolve; });
  const finishPlayback = (error = null) => {
    if (playbackFinished) return;
    playbackFinished = true;
    playbackError = error;
    resolvePlayback();
  };
  const stopPlayback = () => {
    audio.pause();
    finishPlayback();
  };
  audio.addEventListener('ended', () => finishPlayback(), { once: true });
  audio.addEventListener('error', () => {
    finishPlayback(new Error('The selected custom sound could not be played.'));
  }, { once: true });
  if (session) session.stopPlayback = stopPlayback;
  try {
    await audio.play();
    await playback;
    if (playbackError) throw playbackError;
  } catch (error) {
    finishPlayback();
    throw error;
  } finally {
    activeNotificationAudios.delete(audio);
    if (session?.stopPlayback === stopPlayback) session.stopPlayback = null;
  }
}

function reportNotificationPlaybackError(error) {
  console.error('Could not play the notification sound:', error);
  if (!document.getElementById('settings-view').hidden) {
    setNotificationFeedback(error.message || 'Could not play the selected sound.', true);
  }
}

function renderActiveNotificationRepeat(states = []) {
  activeNotificationSnoozes = states.filter((state) =>
    state.state === 'snoozed' && Number.isFinite(state.snoozedUntil)
  );
  renderNotificationAlarmList();
  const dialog = document.getElementById('notification-repeat-dialog');
  const message = document.getElementById('notification-repeat-dialog-message');
  const prompts = states.filter((state) =>
    state.mode === 'until_dismissed' && state.state !== 'snoozed'
  );
  const currentPrompt = prompts.find((state) =>
    state.eventName === activeNotificationPromptEvent
  );
  const prompt = currentPrompt || prompts[0];
  if (!prompt) {
    activeNotificationPromptEvent = null;
    if (dialog.open) dialog.close();
    return;
  }
  activeNotificationPromptEvent = prompt.eventName;
  const labels = {
    alarm: 'Time alarm',
    newTicket: 'New ticket',
    customerReply: 'Member reply',
    staffReply: 'Staff reply'
  };
  const eventLabel = labels[prompt.eventName] || 'Notification';
  message.textContent = `${eventLabel}: sound will continue until dismissed. Snoozing pauses it for 5 minutes.`;
  if (!dialog.open) dialog.showModal();
}

notificationRepeatController = window.hoedownNotificationRepeat.createNotificationRepeatController({
  playSound: playNotificationSound,
  onStateChange: renderActiveNotificationRepeat,
  onError: reportNotificationPlaybackError
});

function playNotificationEvent(eventName) {
  if (!settingsLoaded || notificationSettings.events[eventName] !== true) return;
  notificationRepeatController.stop('preview');
  notificationRepeatController.start({
    eventName,
    soundId: selectedNotificationSoundId,
    repeat: notificationSettings.repeats[eventName]
  });
}

function handleNotificationAlarm({ alarmId } = {}) {
  const alarmIndex = notificationSettings.alarms.findIndex((alarm) => alarm.id === alarmId);
  if (alarmIndex < 0) return;
  notificationSettings.alarms.splice(alarmIndex, 1);
  renderNotificationSettings();
  void persistNotificationSettings({ feedback: false });
  playNotificationEvent('alarm');
}

async function selectNotificationSound(soundId) {
  const previous = selectedNotificationSoundId;
  selectedNotificationSoundId = soundId;
  renderNotificationSettings();
  try {
    const result = await window.hoedown.selectNotificationSound(soundId);
    if (!result.ok) throw new Error(result.error || 'Could not select the notification sound.');
    setNotificationFeedback('Sound choice saved to this app profile.');
  } catch (error) {
    selectedNotificationSoundId = previous;
    renderNotificationSettings();
    setNotificationFeedback(error.message || 'Could not select the notification sound.', true);
  }
}

async function uploadNotificationSound(file) {
  if (!file) return;
  const previousSelection = selectedNotificationSoundId;
  if (file.size > 5 * 1024 * 1024) {
    setNotificationFeedback('Choose an audio file up to 5 MB.', true);
    return;
  }
  try {
    const result = await window.hoedown.uploadNotificationSound({
      name: file.name,
      bytes: new Uint8Array(await file.arrayBuffer())
    });
    if (!result.ok) throw new Error(result.error || 'Could not upload the custom sound.');
    customNotificationSounds = result.customSounds;
    renderNotificationSettings();
    selectedNotificationSoundId = result.sound.id;
    const selected = await window.hoedown.selectNotificationSound(result.sound.id);
    if (!selected.ok) throw new Error(selected.error || 'Could not select the uploaded sound.');
    renderNotificationSettings();
    setNotificationFeedback('Custom sound uploaded and selected for this app profile.');
  } catch (error) {
    selectedNotificationSoundId = previousSelection;
    renderNotificationSettings();
    setNotificationFeedback(error.message || 'Could not upload the custom sound.', true);
  } finally {
    document.getElementById('notification-sound-upload').value = '';
  }
}

async function deleteSelectedNotificationSound() {
  try {
    const result = await window.hoedown.deleteNotificationSound(selectedNotificationSoundId);
    if (!result.ok) throw new Error(result.error || 'Could not delete the custom sound.');
    customNotificationSounds = result.customSounds;
    selectedNotificationSoundId = result.selectedSoundId;
    renderNotificationSettings();
    setNotificationFeedback(result.deleted ? 'Custom sound deleted.' : 'The custom sound was already removed.');
  } catch (error) {
    setNotificationFeedback(error.message || 'Could not delete the custom sound.', true);
  }
}

function showSignedOut(profileSelected = true) {
  closeRoundDraftPreview();
  profilePicker.hidden = profileSelected;
  loginForm.hidden = !profileSelected;
  passwordForm.hidden = true;
  signedInPanel.hidden = true;
  roundPreviewOpen = false;
  currentRoundDraft = null;
  selectedRoundPlayerId = '';
  selectedRoundFillerSlot = null;
  draggedRoundSlot = null;
  roundDraftActionPending = false;
  roundDraftViewGeneration += 1;
  document.getElementById('open-round-preview').disabled = false;
  document.getElementById('round-preview-panel').hidden = true;
  document.getElementById('round-preview-teams').replaceChildren();
  applyRoundPreviewIndicator(null);
  renderRoundApprovalActivity(null);
  updateRoundDraftControls();
  renderRoundReviewers([]);
  document.getElementById('auth-header').hidden = false;
  document.getElementById('auth-title').textContent = profileSelected ? 'Sign in' : 'Select your profile';
  document.getElementById('back-to-profiles').hidden = !profileSelected;
  const profileName = document.getElementById('selected-profile-name');
  profileName.hidden = !profileSelected || !profileName.textContent;
  selfPasswordForm.hidden = true;
  connection.hidden = true;
  showStatus('');
  document.getElementById('app-footer').hidden = false;
  membersLoaded = false;
  memberRecords = [];
  badgeRecords = [];
  selectedBadgeId = null;
  badgesLoaded = false;
  badgesLoading = false;
  badgesResyncPending = false;
  badgeStatusTarget = null;
  badgeStatusPending = false;
  updateRoundUnoptInOptions();
  memberEdits.clear();
  memberChangeVersions.clear();
  memberResyncPending = false;
  document.getElementById('members-list').replaceChildren();
  document.getElementById('members-summary').textContent = 'Sign in to load member records.';
  document.getElementById('members-state').textContent = 'Member records are not loaded.';
  document.getElementById('badge-selector').replaceChildren();
  document.getElementById('badges-list').replaceChildren();
  document.getElementById('badges-summary').textContent = 'Sign in to manage badges.';
  document.getElementById('badges-state').textContent = 'Badge records are not loaded.';
  setLiveUpdatesStatus();
  document.getElementById('add-avoid-pairing').disabled = true;
  avoidRecords = [];
  avoidsLoaded = false;
  avoidsResyncPending = false;
  editingAvoiderIds.clear();
  expandedAvoiderIds.clear();
  pendingAvoidRemovals.clear();
  document.getElementById('avoids-list').replaceChildren();
  document.getElementById('avoids-summary').textContent = 'Sign in to load avoid relationships.';
  document.getElementById('avoids-state').textContent = 'Avoid relationships are not loaded.';
  resetAvoidPairingForm();
  ticketsLoaded = false;
  ticketsLoading = false;
  ticketLoadError = '';
  ticketLoadGeneration += 1;
  ticketDetailGeneration += 1;
  personTicketLoadGeneration += 1;
  settingsGeneration += 1;
  settingsLoaded = false;
  settingsLoading = false;
  settingsBusy = false;
  notificationRepeatController?.stop();
  for (const audio of activeNotificationAudios) audio.pause();
  activeNotificationAudios.clear();
  notificationSettings = createDefaultNotificationSettings();
  customNotificationSounds = [];
  selectedNotificationSoundId = 'builtin:classic-chime';
  notificationSaveQueue = Promise.resolve();
  renderNotificationSettings();
  applyThemeColors(DEFAULT_THEME_COLORS);
  setSettingsFeedback('');
  setNotificationFeedback('');
  setSettingsControlsDisabled(false);
  if (ticketResyncTimer) clearTimeout(ticketResyncTimer);
  ticketResyncTimer = null;
  if (ticketMessageResyncTimer) clearTimeout(ticketMessageResyncTimer);
  ticketMessageResyncTimer = null;
  ticketPage = 1;
  ticketTotal = 0;
  ticketCollectionCount = null;
  ticketPeople = [];
  personTicketRecords = [];
  personTicketsLoading = false;
  personTicketsError = '';
  selectedPersonSummary = null;
  selectedTicketSummary = null;
  document.getElementById('tickets-list').replaceChildren();
  document.getElementById('tickets-summary').textContent = 'Sign in to load ticket history.';
  document.getElementById('tickets-state').textContent = 'Tickets are not loaded.';
  document.getElementById('ticket-search').value = '';
  document.getElementById('ticket-from').value = '';
  document.getElementById('ticket-to').value = '';
  document.getElementById('ticket-create-member').value = '';
  document.getElementById('ticket-create-status').hidden = true;
  document.getElementById('ticket-create-status').textContent = '';
  ticketCreatePending = false;
  updateTicketCreateButton();
  document.getElementById('person-tickets-view').hidden = true;
  document.getElementById('ticket-list-view').hidden = false;
  document.getElementById('ticket-person-summary').textContent = '';
  document.getElementById('open-person-tickets').replaceChildren();
  document.getElementById('closed-person-tickets').replaceChildren();
  document.getElementById('ticket-detail-content').replaceChildren();
  document.getElementById('ticket-detail-view').hidden = true;
  resetToken = null;
}

function showProfileSelection(profiles = []) {
  const addButton = document.getElementById('add-profile');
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
    detail.textContent = profile.username ? 'Saved sign-in' : 'Sign-in not completed';
    button.setAttribute('aria-label', `Select ${name.textContent}`);
    button.append(avatar, name, detail);
    button.addEventListener('click', async () => {
      profileList.querySelectorAll('button').forEach((choice) => { choice.disabled = true; });
      document.getElementById('add-profile').disabled = true;
      showStatus('Checking saved profile…');
      try {
        applyAuthState(await window.hoedown.selectProfile(profile.id));
      } catch (error) {
        showStatus(error.message || 'Could not open this profile.');
        profileList.querySelectorAll('button').forEach((choice) => { choice.disabled = false; });
        document.getElementById('add-profile').disabled = false;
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
        `Delete ${profile.username || 'this profile'} from this device? Its saved profile and session will be removed. The account and service session will remain unchanged.`;
      document.getElementById('profile-delete-confirmation').showModal();
    });
    menu.append(menuButton, deleteButton);
    card.append(button, menu);
    profileList.append(card);
  }
  profileList.append(addButton);
  addButton.disabled = false;
  profileList.querySelectorAll('button').forEach((choice) => { choice.disabled = false; });
  profileEmpty.hidden = profiles.length > 0;
}

function applyAuthState(state) {
  if (state && state.profileSelection) {
    showSignedOut(false);
    document.getElementById('username').value = '';
    document.getElementById('password').value = '';
    showProfileSelection(Array.isArray(state.profiles) ? state.profiles : []);
    if (state.error) {
      connection.textContent = state.error;
      connection.hidden = false;
      showStatus(state.error);
    }
    return;
  }
  if (state && state.signedIn) {
    loginForm.hidden = true;
    profilePicker.hidden = true;
    passwordForm.hidden = true;
    signedInPanel.hidden = false;
    document.getElementById('auth-header').hidden = true;
    document.getElementById('account-name').textContent = state.username || 'Account';
    const accountAvatar = document.getElementById('account-avatar');
    if (typeof state.avatarUrl === 'string' && state.avatarUrl.length <= 512 &&
        /^https:\/\/cdn\.discordapp\.com\//.test(state.avatarUrl)) {
      accountAvatar.src = state.avatarUrl;
      accountAvatar.hidden = false;
      accountAvatar.onerror = () => {
        accountAvatar.hidden = true;
        accountAvatar.removeAttribute('src');
      };
    } else {
      accountAvatar.hidden = true;
      accountAvatar.removeAttribute('src');
      accountAvatar.onerror = null;
    }
    document.getElementById('welcome-name').textContent = state.username || 'partner';
    document.getElementById('app-footer').hidden = true;
    connection.hidden = true;
    showStatus('');
    if (!membersLoaded && !membersLoading) void loadMembers();
    if (!avoidsLoaded && !avoidsLoading) void loadAvoids();
    if (!ticketsLoaded && !ticketsLoading) void loadTickets(1);
    if (!settingsLoaded && !settingsLoading) void loadSettings();
    if (!document.getElementById('rounds-view').hidden) void refreshRoundDraftStatus();
  } else {
    showSignedOut();
    const profileName = document.getElementById('selected-profile-name');
    profileName.textContent = state?.profileName ? `Profile: ${state.profileName}` : '';
    profileName.hidden = !state?.profileSelected || !state?.profileName;
    if (state && state.error) {
      connection.textContent = state.error;
      connection.hidden = false;
    }
  }
}

function applyRoundActionState(state) {
  if (!state || typeof state.running !== 'boolean') return;
  roundActionState = state;
  const button = document.getElementById('grab-round-reactions');
  const indicator = document.getElementById('rounds-generation-indicator');
  const lastClicked = document.getElementById('rounds-last-clicked');
  const running = state.running || localRoundActionPending;
  button.disabled = running;
  indicator.classList.remove('loading', 'complete', 'pending');

  if (running) {
    indicator.classList.add('loading');
    indicator.textContent = '';
    indicator.setAttribute('aria-label', 'Round generation in progress');
  } else if (state.lastOutcome === 'success') {
    indicator.classList.add('complete');
    indicator.textContent = '✓';
    indicator.setAttribute('aria-label', 'Round generated');
  } else {
    indicator.classList.add('pending');
    indicator.textContent = '✕';
    indicator.setAttribute('aria-label', state.lastOutcome === 'failed'
      ? 'Last round generation failed'
      : 'Round not generated');
  }

  const actor = state.lastClickedBy;
  if (!actor) {
    lastClicked.textContent = state.running
      ? 'Generating now'
      : 'No one has clicked this action yet.';
    return;
  }

  const accountName = actor.username || 'Unknown account';
  const initials = accountName
    .split(/[.\s_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
  const avatarFallback = initials || '?';
  const avatar = document.createElement('span');
  avatar.className = 'rounds-last-clicked-avatar';
  avatar.setAttribute('aria-hidden', 'true');
  avatar.textContent = avatarFallback;
  if (typeof actor.avatarUrl === 'string' && actor.avatarUrl.length <= 512 &&
      /^https:\/\/cdn\.discordapp\.com\//.test(actor.avatarUrl)) {
    const image = document.createElement('img');
    image.src = actor.avatarUrl;
    image.alt = '';
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('error', () => {
      avatar.replaceChildren();
      avatar.textContent = avatarFallback;
    }, { once: true });
    avatar.replaceChildren(image);
  }

  const label = document.createElement('span');
  label.textContent = state.running ? 'Generating now · Last clicked by' : 'Last clicked by';
  const name = document.createElement('span');
  name.className = 'rounds-last-clicked-name';
  name.textContent = accountName;
  lastClicked.replaceChildren(label, avatar, name);
}

async function refreshRoundActionStatus() {
  if (roundStatusRequestPending || signedInPanel.hidden) return;
  roundStatusRequestPending = true;
  try {
    const result = await window.hoedown.getRoundActionStatus();
    if (!result.ok) throw new Error(result.error || 'Could not load round action status.');
    applyRoundActionState(result.state);
  } catch (error) {
    document.getElementById('rounds-last-clicked').textContent =
      `Round activity status unavailable: ${error.message || 'Could not load status.'}`;
  } finally {
    roundStatusRequestPending = false;
  }
}

function applyRoundPreviewIndicator(draft) {
  const indicator = document.getElementById('round-preview-indicator');
  const finalChecks = draft?.checks?.final;
  const checksAvailable = Boolean(draft && finalChecks &&
    Array.isArray(finalChecks.avoidConflicts) &&
    Array.isArray(finalChecks.previousConflicts) &&
    Array.isArray(finalChecks.regionErrors));
  const hasConflicts = Boolean(checksAvailable && (
    finalChecks.avoidConflicts.length > 0 ||
    finalChecks.previousConflicts.length > 0 ||
    finalChecks.regionErrors.length > 0));
  const hasIssues = !draft || !checksAvailable || hasConflicts;
  const approvedWithConflicts = hasConflicts && draft.myVote === 'approve';
  indicator.classList.remove('loading', 'complete', 'pending', 'accepted-with-conflicts');
  indicator.classList.add(approvedWithConflicts
    ? 'accepted-with-conflicts'
    : hasIssues
      ? 'pending'
      : 'complete');
  indicator.textContent = approvedWithConflicts || !hasIssues ? '✓' : '✕';
  indicator.setAttribute('aria-label', !draft
    ? 'No pending team preview'
    : approvedWithConflicts
    ? 'Team preview marked Looks good with known conflicts'
    : hasIssues
      ? 'Team preview has issues'
      : 'Team preview has no issues');
}

function renderRoundReviewers(activity, emptyMessage = 'No one is viewing this draft yet.') {
  const reviewers = document.getElementById('round-reviewers');
  reviewers.replaceChildren();
  if (!activity?.length) {
    const empty = document.createElement('span');
    empty.className = 'muted';
    empty.textContent = emptyMessage;
    reviewers.append(empty);
    return;
  }
  for (const reviewer of activity) {
    const item = document.createElement('span');
    item.className = 'round-reviewer';
    const accountName = reviewer.username || reviewer.discordUsername || 'Unknown account';
    const initials = accountName
      .split(/[.\s_-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase();
    const avatar = document.createElement('span');
    avatar.className = 'rounds-last-clicked-avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = initials || '?';
    if (typeof reviewer.avatarUrl === 'string' &&
        /^https:\/\/cdn\.discordapp\.com\//.test(reviewer.avatarUrl)) {
      const image = document.createElement('img');
      image.src = reviewer.avatarUrl;
      image.alt = '';
      image.loading = 'lazy';
      image.referrerPolicy = 'no-referrer';
      image.addEventListener('error', () => {
        avatar.replaceChildren();
        avatar.textContent = initials || '?';
      }, { once: true });
      avatar.replaceChildren(image);
    }
    const name = document.createElement('span');
    name.className = 'rounds-last-clicked-name';
    name.textContent = accountName;
    item.append(avatar, name);
    reviewers.append(item);
  }
}

function renderRoundApprovalActivity(draft) {
  const indicator = document.getElementById('round-approval-indicator');
  const activity = document.getElementById('round-approval-activity');
  const approval = draft?.approvalActivity;
  const approvalStatus = draft?.status === 'approved'
    ? 'sent'
    : approval?.status || (draft?.status === 'approving' ? 'failed' : 'pending');
  indicator.classList.remove('loading', 'complete', 'pending');
  if (approvalStatus === 'sending') {
    indicator.classList.add('loading');
    indicator.textContent = '';
    indicator.setAttribute('aria-label', 'Round approval in progress');
  } else if (approvalStatus === 'sent') {
    indicator.classList.add('complete');
    indicator.textContent = '✓';
    indicator.setAttribute('aria-label', 'Round approved');
  } else {
    indicator.classList.add('pending');
    indicator.textContent = '✕';
    indicator.setAttribute('aria-label', approvalStatus === 'failed'
      ? 'Round approval incomplete'
      : 'Round not approved');
  }

  const actor = approval?.actor;
  if (!actor) {
    activity.textContent = draft?.status === 'approved'
      ? 'Round approved.'
      : approvalStatus === 'sending'
        ? 'Approving round…'
        : approvalStatus === 'failed'
          ? 'Approval incomplete. Retry to continue.'
          : 'No approval attempt yet.';
    return;
  }
  const accountName = actor.username || actor.discordUsername || 'Unknown account';
  const initials = accountName
    .split(/[.\s_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase() || '?';
  const avatar = document.createElement('span');
  avatar.className = 'rounds-last-clicked-avatar';
  avatar.setAttribute('aria-hidden', 'true');
  avatar.textContent = initials;
  if (typeof actor.avatarUrl === 'string' && actor.avatarUrl.length <= 512 &&
      /^https:\/\/cdn\.discordapp\.com\//.test(actor.avatarUrl)) {
    const image = document.createElement('img');
    image.src = actor.avatarUrl;
    image.alt = '';
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('error', () => {
      avatar.replaceChildren();
      avatar.textContent = initials;
    }, { once: true });
    avatar.replaceChildren(image);
  }
  const label = document.createElement('span');
  label.textContent = approvalStatus === 'sending'
    ? 'Approving now · requested by'
    : approvalStatus === 'sent'
      ? 'Approved by'
      : 'Approval incomplete · last tried by';
  const name = document.createElement('span');
  name.className = 'rounds-last-clicked-name';
  name.textContent = accountName;
  activity.replaceChildren(label, avatar, name);
}

function clearRoundDraftRelationshipHighlights() {
  document.querySelectorAll('.round-preview-player').forEach((player) => {
    player.classList.remove('avoid-highlight', 'previous-pairing-highlight');
  });
}

function highlightRoundDraftRelations(discordId) {
  clearRoundDraftRelationshipHighlights();
  const relations = currentRoundDraft?.pairingRelations || {};
  const avoidIds = new Set();
  const previousPairingIds = new Set();
  for (const pair of Array.isArray(relations.avoids) ? relations.avoids : []) {
    if (pair.discordIdA === discordId) avoidIds.add(pair.discordIdB);
    else if (pair.discordIdB === discordId) avoidIds.add(pair.discordIdA);
  }
  for (const pair of Array.isArray(relations.previousPairings) ? relations.previousPairings : []) {
    if (pair.discordIdA === discordId) previousPairingIds.add(pair.discordIdB);
    else if (pair.discordIdB === discordId) previousPairingIds.add(pair.discordIdA);
  }
  document.querySelectorAll('.round-preview-player[data-discord-id]').forEach((player) => {
    const playerId = player.dataset.discordId;
    player.classList.toggle('avoid-highlight', avoidIds.has(playerId));
    player.classList.toggle('previous-pairing-highlight', previousPairingIds.has(playerId));
  });
}

function updateRoundPlayerSelection() {
  document.querySelectorAll('button.round-preview-player').forEach((player) => {
    const pressed = player.dataset.discordId
      ? player.dataset.discordId === selectedRoundPlayerId
      : Boolean(selectedRoundFillerSlot &&
        player.dataset.team === selectedRoundFillerSlot.teamName &&
        player.dataset.slotIndex === String(selectedRoundFillerSlot.slotIndex));
    player.setAttribute('aria-pressed', String(pressed));
  });
  updateRoundDraftControls();
  renderRoundReplacementMembers();
}

function updateRoundDraftControls() {
  const addTeamButton = document.getElementById('round-add-filler-team');
  const replaceButton = document.getElementById('round-open-replacement');
  const replaceWithFillerButton = document.getElementById('round-replace-with-filler');
  const canEditDraft = currentRoundDraft?.status === 'pending';
  const canApproveDraft = ['pending', 'approving'].includes(currentRoundDraft?.status);
  const approveFinalButton = document.getElementById('round-approve-final');
  const approvalInProgress = currentRoundDraft?.status !== 'approved' &&
    currentRoundDraft?.approvalActivity?.status === 'sending';
  const selectedPlayerExists = Boolean(currentRoundDraft?.teams.some((team) =>
    team.players.some((player) => player.discordId === selectedRoundPlayerId)));
  const selectedFillerExists = Boolean(selectedRoundFillerSlot &&
    currentRoundDraft?.teams.some((team) => team.name === selectedRoundFillerSlot.teamName &&
      team.players[selectedRoundFillerSlot.slotIndex]?.region === 'Filler' &&
      !team.players[selectedRoundFillerSlot.slotIndex]?.discordId));
  if (addTeamButton) addTeamButton.disabled = !canEditDraft || roundDraftActionPending;
  if (replaceButton) {
    replaceButton.textContent = selectedFillerExists ? 'Fill selected slot' : 'Replace selected player';
    replaceButton.disabled = !canEditDraft ||
      (!selectedPlayerExists && !selectedFillerExists) || roundDraftActionPending;
  }
  if (replaceWithFillerButton) {
    replaceWithFillerButton.hidden = !selectedPlayerExists;
    replaceWithFillerButton.disabled = !canEditDraft || roundDraftActionPending;
  }
  document.querySelectorAll('button.round-preview-player').forEach((player) => {
    player.disabled = !canEditDraft || roundDraftActionPending;
    player.draggable = canEditDraft && !roundDraftActionPending;
  });
  document.querySelectorAll('.round-preview-delete-filler-team').forEach((button) => {
    button.disabled = !canEditDraft || roundDraftActionPending;
  });
  document.getElementById('round-review-approve').disabled = !canEditDraft || roundDraftActionPending;
  document.getElementById('round-review-changes').disabled = !canEditDraft || roundDraftActionPending;
  if (approveFinalButton) {
    approveFinalButton.disabled = !canApproveDraft || roundDraftActionPending || approvalInProgress;
    approveFinalButton.classList.toggle('is-loading', approvalInProgress);
    approveFinalButton.textContent = approvalInProgress
      ? 'Approving round…'
      : currentRoundDraft?.status === 'approved'
        ? 'Round approved'
        : currentRoundDraft?.status === 'approving'
          ? 'Retry round approval'
          : 'Approve round';
  }
  renderRoundApprovalActivity(currentRoundDraft);
  const search = document.getElementById('round-replacement-search');
  const closeButton = document.getElementById('round-close-replacement');
  if (search) search.disabled = !canEditDraft || roundDraftActionPending;
  if (closeButton) closeButton.disabled = roundDraftActionPending;
  document.querySelectorAll('#round-replacement-results button').forEach((button) => {
    button.disabled = !canEditDraft || roundDraftActionPending;
  });
}

function updateRoundDraftConflictMarkers(teamsContainer, pairingRelations) {
  const teamsByPlayer = new Map();
  teamsContainer.querySelectorAll('li[data-team][data-discord-id]').forEach((row) => {
    if (row.dataset.discordId) teamsByPlayer.set(row.dataset.discordId, row.dataset.team);
  });
  const getConflictedPlayers = (pairs) => {
    const conflictedPlayers = new Set();
    for (const pair of Array.isArray(pairs) ? pairs : []) {
      const teamA = teamsByPlayer.get(pair.discordIdA);
      if (teamA && teamA === teamsByPlayer.get(pair.discordIdB)) {
        conflictedPlayers.add(pair.discordIdA);
        conflictedPlayers.add(pair.discordIdB);
      }
    }
    return conflictedPlayers;
  };
  const avoidConflicts = getConflictedPlayers(pairingRelations?.avoids);
  const previousConflicts = getConflictedPlayers(pairingRelations?.previousPairings);

  teamsContainer.querySelectorAll('.round-preview-player-label').forEach((label) => {
    label.querySelectorAll('.round-preview-conflict-marker').forEach((marker) => marker.remove());
    const player = label.querySelector('.round-preview-player[data-discord-id]');
    if (!player) return;
    for (const [conflicts, className, description] of [
      [avoidConflicts, 'avoid', 'Current same-team Avoid conflict'],
      [previousConflicts, 'previous', 'Current same-team previous-pairing conflict']
    ]) {
      if (!conflicts.has(player.dataset.discordId)) continue;
      const marker = document.createElement('span');
      marker.className = `round-preview-conflict-marker ${className}`;
      marker.textContent = '*';
      marker.title = description;
      marker.setAttribute('role', 'img');
      marker.setAttribute('aria-label', description);
      label.append(marker);
    }
  });
}

function renderRoundDraft(draft) {
  if (currentRoundDraft && currentRoundDraft.generationId !== draft.generationId) {
    selectedRoundPlayerId = '';
    selectedRoundFillerSlot = null;
    document.getElementById('round-replacement-panel').hidden = true;
  }
  const selectedSlotStillExists = Boolean(selectedRoundFillerSlot &&
    draft.teams.some((team) => team.name === selectedRoundFillerSlot.teamName &&
      team.players[selectedRoundFillerSlot.slotIndex]?.region === 'Filler' &&
      !team.players[selectedRoundFillerSlot.slotIndex]?.discordId));
  const selectedPlayerStillExists = Boolean(selectedRoundPlayerId && draft.teams.some((team) =>
    team.players.some((player) => player.discordId === selectedRoundPlayerId)));
  if ((selectedRoundPlayerId && !selectedPlayerStillExists) ||
      (selectedRoundFillerSlot && !selectedSlotStillExists)) {
    selectedRoundPlayerId = '';
    selectedRoundFillerSlot = null;
    document.getElementById('round-replacement-panel').hidden = true;
  }
  currentRoundDraft = draft;
  renderRoundApprovalActivity(draft);
  const panel = document.getElementById('round-preview-panel');
  const title = document.getElementById('round-preview-title');
  const previewStatus = document.getElementById('round-preview-status');
  const teamsContainer = document.getElementById('round-preview-teams');
  const statusParts = [];
  const finalChecks = draft.checks?.final || {};
  const avoidCount = Array.isArray(finalChecks.avoidConflicts) ? finalChecks.avoidConflicts.length : 0;
  const previousCount = Array.isArray(finalChecks.previousConflicts)
    ? finalChecks.previousConflicts.length
    : 0;
  const regionCount = Array.isArray(finalChecks.regionErrors) ? finalChecks.regionErrors.length : 0;
  applyRoundPreviewIndicator(draft);
  renderRoundReviewers(draft.activeViewers);
  if (avoidCount) statusParts.push(`${avoidCount} Avoid conflict${avoidCount === 1 ? '' : 's'}`);
  if (previousCount) statusParts.push(`${previousCount} previous pairing${previousCount === 1 ? '' : 's'}`);
  if (regionCount) statusParts.push(`${regionCount} region conflict${regionCount === 1 ? '' : 's'}`);
  if (draft.status === 'approving') statusParts.push('Approval incomplete; retry when ready');
  if (draft.status === 'approved') statusParts.push('Round approved');
  title.textContent = `Round #${draft.round} Team Preview`;
  previewStatus.textContent = draft.status === 'approved'
    ? `Round #${draft.round} is approved.`
    : draft.status === 'approving'
      ? `Round #${draft.round} approval is incomplete; retry it to continue${statusParts.length ? ` · ${statusParts.join(' · ')}` : ''}.`
      : draft.previewStatus === 'failed'
    ? `Teams are saved, but the Discord preview needs attention${statusParts.length ? ` · ${statusParts.join(' · ')}` : ''}.`
    : statusParts.length
      ? `Draft warnings: ${statusParts.join(' · ')}.`
      : 'Draft is ready. No team conflicts were found.';

  const approveButton = document.getElementById('round-review-approve');
  const changesButton = document.getElementById('round-review-changes');
  approveButton.setAttribute('aria-pressed', String(draft.myVote === 'approve'));
  changesButton.setAttribute('aria-pressed', String(draft.myVote === 'changes'));
  approveButton.disabled = draft.status !== 'pending' || roundDraftActionPending;
  changesButton.disabled = draft.status !== 'pending' || roundDraftActionPending;

  teamsContainer.replaceChildren();
  for (const team of draft.teams) {
    const card = document.createElement('article');
    card.className = 'round-preview-team';
    card.dataset.team = team.name;
    const teamHeader = document.createElement('div');
    teamHeader.className = 'round-preview-team-header';
    const heading = document.createElement('h3');
    heading.textContent = `Team ${team.name}`;
    teamHeader.append(heading);
    const isAllFillerTeam = team.players.length === 3 &&
      team.players.every((player) => player.region === 'Filler' && !player.discordId);
    if (isAllFillerTeam && draft.teams.length > 1) {
      const deleteButton = document.createElement('button');
      deleteButton.type = 'button';
      deleteButton.className = 'round-preview-delete-filler-team';
      deleteButton.textContent = '×';
      deleteButton.setAttribute('aria-label', `Delete all-filler Team ${team.name}`);
      deleteButton.title = 'Delete this all-filler team';
      deleteButton.disabled = roundDraftActionPending;
      teamHeader.append(deleteButton);
    }
    const list = document.createElement('ul');
    team.players.forEach((player, slotIndex) => {
      const row = document.createElement('li');
      row.dataset.team = team.name;
      row.dataset.slotIndex = String(slotIndex);
      row.dataset.discordId = player.discordId || '';
      const isFillerSlot = player.region === 'Filler' && !player.discordId;
      const name = player.discordId || isFillerSlot
        ? document.createElement('button')
        : document.createElement('span');
      name.className = 'round-preview-player';
      if (isFillerSlot) name.classList.add('filler-slot');
      name.textContent = player.name;
      name.draggable = Boolean(player.discordId || isFillerSlot) && !roundDraftActionPending;
      if (player.discordId || isFillerSlot) {
        name.type = 'button';
        name.disabled = roundDraftActionPending;
        name.dataset.team = team.name;
        name.dataset.slotIndex = String(slotIndex);
        name.setAttribute('aria-pressed', String(
          player.discordId === selectedRoundPlayerId ||
          (isFillerSlot && selectedRoundFillerSlot?.teamName === team.name &&
            selectedRoundFillerSlot.slotIndex === slotIndex)
        ));
        if (player.discordId) {
          name.dataset.discordId = player.discordId;
          name.title = 'Click to show Avoids and previous pairings, or drag to swap';
        } else {
          name.dataset.fillerSlot = 'true';
          name.title = 'Click to add an unassigned member, or drag onto a player to move them here';
        }
      }
      const region = document.createElement('span');
      region.className = 'round-preview-region';
      region.textContent = player.region;
      const playerLabel = document.createElement('span');
      playerLabel.className = 'round-preview-player-label';
      playerLabel.append(name);
      row.append(playerLabel, region);
      list.append(row);
    });
    card.append(teamHeader, list);
    teamsContainer.append(card);
  }
  updateRoundDraftConflictMarkers(teamsContainer, draft.pairingRelations);
  if (selectedRoundPlayerId) highlightRoundDraftRelations(selectedRoundPlayerId);
  updateRoundDraftControls();
  renderRoundReplacementMembers();
  panel.hidden = false;
  roundPreviewOpen = true;
}

function renderRoundReplacementMembers() {
  const panel = document.getElementById('round-replacement-panel');
  if (!panel || panel.hidden) return;
  const currentLabel = document.getElementById('round-replacement-current');
  const search = document.getElementById('round-replacement-search');
  const results = document.getElementById('round-replacement-results');
  results.replaceChildren();

  const selectedTeam = currentRoundDraft?.teams.find((team) =>
    team.players.some((player) => player.discordId === selectedRoundPlayerId));
  const selectedPlayer = selectedTeam?.players.find((player) =>
    player.discordId === selectedRoundPlayerId);
  const selectedFillerTeam = selectedRoundFillerSlot
    ? currentRoundDraft?.teams.find((team) => team.name === selectedRoundFillerSlot.teamName)
    : null;
  const selectedFiller = selectedFillerTeam?.players[selectedRoundFillerSlot?.slotIndex];
  const fillingFillerSlot = selectedFiller?.region === 'Filler' && !selectedFiller.discordId;
  document.getElementById('round-replace-with-filler').hidden = !selectedPlayer;
  if (!selectedPlayer && !fillingFillerSlot) {
    currentLabel.textContent = 'Select a player in the preview first.';
    return;
  }
  document.querySelector('#round-replacement-panel h3').textContent =
    fillingFillerSlot ? 'Fill filler slot' : 'Replace selected player';
  currentLabel.textContent = fillingFillerSlot
    ? `Adding a member to Team ${selectedFillerTeam.name}.`
    : `Replacing ${selectedPlayer.name} on Team ${selectedTeam.name}.`;
  if (!membersLoaded) {
    currentLabel.textContent += membersLoading
      ? ' Loading the Members list…'
      : ' Open the Members tab and refresh the member list before replacing players.';
    return;
  }

  const assignedIds = new Set(currentRoundDraft.teams.flatMap((team) =>
    team.players.map((player) => player.discordId).filter(Boolean)));
  const teammates = (fillingFillerSlot ? selectedFillerTeam : selectedTeam).players.filter(
    (player, index) => player.discordId &&
      (fillingFillerSlot || player.discordId !== selectedRoundPlayerId) &&
      (!fillingFillerSlot || index !== selectedRoundFillerSlot.slotIndex)
  );
  const query = search.value.trim().toLowerCase();
  const candidates = memberRecords.filter((member) => {
    const discordId = member.discordId || '';
    const region = (member.region || '').trim();
    if (!/^\d{17,20}$/.test(discordId) || assignedIds.has(discordId) ||
        !['East', 'West', 'Both'].includes(region)) {
      return false;
    }
    if (teammates.some((teammate) =>
      (region === 'East' && teammate.region === 'West') ||
      (region === 'West' && teammate.region === 'East'))) {
      return false;
    }
    const searchText = [
      member.nickname,
      member.username,
      discordId,
      region
    ].join(' ').toLowerCase();
    return !query || searchText.includes(query);
  });

  for (const member of candidates.slice(0, 50)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'round-replacement-option';
    button.dataset.discordId = member.discordId;
    const name = document.createElement('span');
    name.textContent = member.nickname || member.username || member.discordId;
    const details = document.createElement('small');
    details.textContent = `${member.username ? `@${member.username} · ` : ''}${member.region}`;
    button.append(name, details);
    results.append(button);
  }
  currentLabel.textContent = candidates.length
    ? `Choose a registered member to ${fillingFillerSlot
      ? `fill the slot on Team ${selectedFillerTeam.name}`
      : `replace ${selectedPlayer.name}`}.` +
      (candidates.length > 50 ? ' Showing the first 50 matches.' : '')
    : 'No eligible, unassigned members match your search.';
}

function showRoundDraftFillerTeamImmediately() {
  const card = document.createElement('article');
  card.className = 'round-preview-team';
  card.dataset.team = '';
  const heading = document.createElement('h3');
  heading.textContent = 'Adding filler team…';
  const teamHeader = document.createElement('div');
  teamHeader.className = 'round-preview-team-header';
  teamHeader.append(heading);
  const list = document.createElement('ul');
  for (let slot = 0; slot < 3; slot += 1) {
    const row = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'round-preview-player';
    name.textContent = 'Filler';
    const region = document.createElement('span');
    region.className = 'round-preview-region';
    region.textContent = 'Filler';
    row.append(name, region);
    list.append(row);
  }
  card.append(teamHeader, list);
  document.getElementById('round-preview-teams').append(card);
}

function showRoundDraftFillerTeamDeletionImmediately(teamName) {
  const card = [...document.querySelectorAll('#round-preview-teams .round-preview-team')]
    .find((candidate) => candidate.dataset.team === teamName);
  if (!card) return false;
  card.remove();
  return true;
}

function showRoundDraftPlayerReplacementImmediately(member) {
  const row = selectedRoundFillerSlot
    ? [...document.querySelectorAll('#round-preview-teams li[data-team][data-slot-index]')]
      .find((candidate) => candidate.dataset.team === selectedRoundFillerSlot.teamName &&
        candidate.dataset.slotIndex === String(selectedRoundFillerSlot.slotIndex))
    : [...document.querySelectorAll('#round-preview-teams li[data-discord-id]')]
      .find((candidate) => candidate.dataset.discordId === selectedRoundPlayerId);
  const player = row?.querySelector('.round-preview-player');
  const region = row?.querySelector('.round-preview-region');
  if (!row || !player || !region) return false;

  player.textContent = member.nickname || member.username || member.discordId;
  player.dataset.discordId = member.discordId;
  player.dataset.team = row.dataset.team;
  player.dataset.slotIndex = row.dataset.slotIndex;
  delete player.dataset.fillerSlot;
  player.setAttribute('aria-pressed', 'false');
  player.classList.remove('avoid-highlight', 'previous-pairing-highlight', 'dragging');
  player.draggable = false;
  player.disabled = true;
  row.dataset.discordId = member.discordId;
  region.textContent = member.region;
  clearRoundDraftRelationshipHighlights();
  updateRoundDraftConflictMarkers(
    document.getElementById('round-preview-teams'),
    currentRoundDraft?.pairingRelations
  );
  return true;
}

function showRoundDraftPlayerFillerImmediately() {
  const playerDiscordId = selectedRoundPlayerId;
  const row = [...document.querySelectorAll('#round-preview-teams li[data-discord-id]')]
    .find((candidate) => candidate.dataset.discordId === playerDiscordId);
  const player = row?.querySelector('.round-preview-player');
  const region = row?.querySelector('.round-preview-region');
  if (!row || !player || !region) return false;

  const usedNumbers = new Set();
  for (const team of currentRoundDraft?.teams || []) {
    for (const draftPlayer of team.players) {
      for (const value of [draftPlayer.id, draftPlayer.name]) {
        const match = String(value || '').match(/^(?:FILLER_|Filler #)(\d+)$/i);
        if (match) usedNumbers.add(Number(match[1]));
      }
    }
  }
  let fillerNumber = 1;
  while (usedNumbers.has(fillerNumber)) fillerNumber += 1;

  player.textContent = `Filler #${fillerNumber}`;
  delete player.dataset.discordId;
  player.dataset.fillerSlot = 'true';
  player.dataset.team = row.dataset.team;
  player.dataset.slotIndex = row.dataset.slotIndex;
  player.classList.add('filler-slot');
  player.classList.remove('avoid-highlight', 'previous-pairing-highlight', 'dragging');
  player.setAttribute('aria-pressed', 'false');
  player.draggable = false;
  player.disabled = true;
  row.dataset.discordId = '';
  region.textContent = 'Filler';
  selectedRoundPlayerId = '';
  selectedRoundFillerSlot = null;
  document.getElementById('round-replacement-panel').hidden = true;
  clearRoundDraftRelationshipHighlights();
  updateRoundDraftConflictMarkers(
    document.getElementById('round-preview-teams'),
    currentRoundDraft?.pairingRelations
  );
  return true;
}

function stopRoundDraftViewerPresence(generationId) {
  if (!generationId) return;
  roundDraftPresenceGenerationId = '';
  const pendingRequest = roundDraftPresenceRequest;
  void (async () => {
    if (pendingRequest) {
      try {
        await pendingRequest;
      } catch {
        // The release request below still lets the server clear the presence.
      }
    }
    try {
      const result = await window.hoedown.updateCurrentRoundDraftPresence({
        generationId,
        viewing: false
      });
      if (!result.ok) {
        console.warn('Could not clear Team Check viewer presence:', result.error);
      }
    } catch (error) {
      console.warn('Could not clear Team Check viewer presence:', error);
    }
  })();
}

function closeRoundDraftPreview() {
  roundPreviewRequestGeneration += 1;
  const generationId = roundDraftPresenceGenerationId ||
    (roundPreviewOpen ? currentRoundDraft?.generationId : '');
  roundPreviewOpen = false;
  stopRoundDraftViewerPresence(generationId);
  selectedRoundPlayerId = '';
  selectedRoundFillerSlot = null;
  draggedRoundSlot = null;
  document.getElementById('round-replacement-panel').hidden = true;
  clearRoundDraftRelationshipHighlights();
  updateRoundPlayerSelection();
  document.getElementById('round-preview-panel').hidden = true;
}

async function renewRoundDraftViewerPresence() {
  const generationId = currentRoundDraft?.generationId;
  if (!roundPreviewOpen || !generationId || roundDraftPresencePending) return;
  const viewGeneration = roundDraftViewGeneration;
  roundDraftPresencePending = true;
  const request = window.hoedown.updateCurrentRoundDraftPresence({
    generationId,
    viewing: true
  });
  roundDraftPresenceRequest = request;
  try {
    const result = await request;
    if (viewGeneration !== roundDraftViewGeneration || !roundPreviewOpen) return;
    if (!result.ok) {
      console.warn('Could not renew Team Check viewer presence:', result.error);
      return;
    }
    currentRoundDraft.activeViewers = result.draft.activeViewers;
    renderRoundReviewers(currentRoundDraft.activeViewers);
  } catch (error) {
    console.warn('Could not renew Team Check viewer presence:', error);
  } finally {
    if (roundDraftPresenceRequest === request) roundDraftPresenceRequest = null;
    roundDraftPresencePending = false;
  }
}

async function refreshRoundDraftStatus() {
  if (roundDraftActionPending || signedInPanel.hidden) return;
  const viewGeneration = roundDraftViewGeneration;
  try {
    const result = await window.hoedown.getCurrentRoundDraft();
    if (viewGeneration !== roundDraftViewGeneration || signedInPanel.hidden) return;
    if (!result.ok) {
      currentRoundDraft = null;
      selectedRoundPlayerId = '';
      selectedRoundFillerSlot = null;
      applyRoundPreviewIndicator(null);
      renderRoundApprovalActivity(null);
      updateRoundDraftControls();
      renderRoundReviewers([], /no pending Team Check draft/i.test(result.error || '')
        ? 'No pending draft.'
        : 'Preview activity unavailable.');
      if (roundPreviewOpen) {
        document.getElementById('round-preview-title').textContent = 'Team Preview unavailable';
        document.getElementById('round-preview-status').textContent =
          result.error || 'Could not refresh the Team Check draft.';
        document.getElementById('round-preview-teams').replaceChildren();
      }
      return;
    }
    if (roundPreviewOpen) {
      renderRoundDraft(result.draft);
      return;
    }
    currentRoundDraft = result.draft;
    applyRoundPreviewIndicator(result.draft);
    renderRoundReviewers(result.draft.activeViewers);
    renderRoundApprovalActivity(result.draft);
    updateRoundDraftControls();
  } catch (error) {
    if (viewGeneration === roundDraftViewGeneration && !signedInPanel.hidden) {
      currentRoundDraft = null;
      selectedRoundPlayerId = '';
      selectedRoundFillerSlot = null;
      applyRoundPreviewIndicator(null);
      renderRoundApprovalActivity(null);
      updateRoundDraftControls();
      renderRoundReviewers([], 'Preview activity unavailable.');
      document.getElementById('round-preview-status').textContent =
        error.message || 'Could not refresh the Team Check draft.';
    }
  }
}

async function saveRoundDraftReview(vote) {
  if (!currentRoundDraft || roundDraftActionPending) return;
  const finalChecks = currentRoundDraft.checks?.final || {};
  const conflicts = [
    ['Avoid', finalChecks.avoidConflicts],
    ['previous pairing', finalChecks.previousConflicts],
    ['region', finalChecks.regionErrors]
  ].flatMap(([label, entries]) => {
    const count = Array.isArray(entries) ? entries.length : 0;
    return count ? [`${count} ${label} conflict${count === 1 ? '' : 's'}`] : [];
  });
  if (vote === 'approve' && conflicts.length) {
    roundDraftActionPending = true;
    updateRoundDraftControls();
    let confirmed = false;
    try {
      confirmed = await confirmRoundReviewWithConflicts(
        `This draft still has ${conflicts.join(', ')}. You are marking the list “Looks good” with these known conflicts. Approve anyway?`
      );
    } catch (error) {
      document.getElementById('round-preview-status').textContent =
        error.message || 'Could not open the conflict confirmation.';
    } finally {
      roundDraftActionPending = false;
      updateRoundDraftControls();
    }
    if (!confirmed) return;
  }
  if (!currentRoundDraft || roundDraftActionPending) return;
  const viewGeneration = roundDraftViewGeneration;
  roundDraftActionPending = true;
  document.getElementById('round-review-approve').disabled = true;
  document.getElementById('round-review-changes').disabled = true;
  document.getElementById('round-preview-status').textContent = 'Saving your review mark…';
  let reviewError = '';
  try {
    const result = await window.hoedown.reviewCurrentRoundDraft({
      generationId: currentRoundDraft.generationId,
      vote
    });
    if (viewGeneration !== roundDraftViewGeneration || signedInPanel.hidden) return;
    if (result.draft) renderRoundDraft(result.draft);
    if (!result.ok) throw new Error(result.error || 'Could not save your review mark.');
  } catch (error) {
    if (viewGeneration === roundDraftViewGeneration && !signedInPanel.hidden) {
      reviewError = error.message || 'Could not save your review mark.';
    }
  } finally {
    if (viewGeneration === roundDraftViewGeneration) {
      roundDraftActionPending = false;
      if (currentRoundDraft) renderRoundDraft(currentRoundDraft);
      if (reviewError) {
        document.getElementById('round-preview-status').textContent = reviewError;
      }
    }
  }
}

function showRoundDraftPlayerSwapImmediately(input) {
  const rows = [...document.querySelectorAll('#round-preview-teams li[data-team][data-slot-index]')];
  const sourceRow = input.sourceTeam && Number.isInteger(input.sourceSlotIndex)
    ? rows.find((row) => row.dataset.team === input.sourceTeam &&
      row.dataset.slotIndex === String(input.sourceSlotIndex) &&
      row.dataset.discordId === (input.sourceDiscordId || ''))
    : rows.find((row) => row.dataset.discordId === input.playerDiscordId);
  const targetRow = rows.find((row) =>
    row.dataset.team === input.targetTeam &&
    row.dataset.slotIndex === String(input.targetSlotIndex));
  if (!sourceRow || !targetRow || sourceRow === targetRow ||
      targetRow.dataset.discordId !== (input.targetDiscordId || '')) {
    return false;
  }

  const sourceChildren = [...sourceRow.children];
  const targetChildren = [...targetRow.children];
  sourceRow.replaceChildren(...targetChildren);
  targetRow.replaceChildren(...sourceChildren);
  sourceRow.dataset.discordId = input.targetDiscordId || '';
  targetRow.dataset.discordId = input.playerDiscordId;

  for (const row of [sourceRow, targetRow]) {
    const player = row.querySelector('.round-preview-player');
    if (!player) continue;
    player.classList.remove('dragging');
    player.dataset.team = row.dataset.team;
    player.dataset.slotIndex = row.dataset.slotIndex;
    if (row.dataset.discordId) {
      player.dataset.discordId = row.dataset.discordId;
      delete player.dataset.fillerSlot;
    } else {
      delete player.dataset.discordId;
      player.dataset.fillerSlot = 'true';
    }
    player.draggable = false;
    if (player.tagName === 'BUTTON') player.disabled = true;
  }
  if (!input.sourceDiscordId && input.sourceTeam && Number.isInteger(input.sourceSlotIndex)) {
    selectedRoundFillerSlot = {
      teamName: input.targetTeam,
      slotIndex: input.targetSlotIndex
    };
  }
  updateRoundPlayerSelection();
  updateRoundDraftConflictMarkers(
    document.getElementById('round-preview-teams'),
    currentRoundDraft?.pairingRelations
  );
  return true;
}

function confirmRoundReviewWithConflicts(message) {
  const dialog = document.getElementById('round-review-conflicts-confirmation');
  document.getElementById('round-review-conflicts-message').textContent = message;
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      resolve(dialog.returnValue === 'approve');
    }, { once: true });
    dialog.showModal();
  });
}

function confirmRoundApproval(message) {
  const dialog = document.getElementById('round-approve-confirmation');
  if (dialog.open) return Promise.resolve(false);
  document.getElementById('round-approve-confirmation-message').textContent = message;
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      resolve(dialog.returnValue === 'approve');
    }, { once: true });
    dialog.showModal();
  });
}

async function saveRoundDraftMutation(submitRequest, savingMessage, successMessage, onStart) {
  if (!currentRoundDraft || roundDraftActionPending) return;
  const viewGeneration = roundDraftViewGeneration;
  const generationId = currentRoundDraft.generationId;
  const actionStatus = document.getElementById('round-draft-action-status');
  roundDraftActionPending = true;
  actionStatus.textContent = savingMessage;
  document.getElementById('round-preview-status').textContent = savingMessage;
  updateRoundDraftControls();
  try {
    onStart?.();
    const result = await submitRequest(generationId);
    if (viewGeneration !== roundDraftViewGeneration || signedInPanel.hidden) return;
    if (result.draft) renderRoundDraft(result.draft);
    if (!result.ok) throw new Error(result.error || 'Could not save the team adjustment.');
    actionStatus.textContent = successMessage;
  } catch (error) {
    if (viewGeneration === roundDraftViewGeneration && !signedInPanel.hidden) {
      actionStatus.textContent = error.message || 'Could not save the team adjustment.';
    }
  } finally {
    if (viewGeneration === roundDraftViewGeneration) {
      roundDraftActionPending = false;
      if (currentRoundDraft) renderRoundDraft(currentRoundDraft);
    }
  }
}

async function approveCurrentRoundDraft() {
  const draft = currentRoundDraft;
  if (!draft || !['pending', 'approving'].includes(draft.status) || roundDraftActionPending) return;
  const finalChecks = draft.checks?.final || {};
  const avoidCount = Array.isArray(finalChecks.avoidConflicts) ? finalChecks.avoidConflicts.length : 0;
  const previousCount = Array.isArray(finalChecks.previousConflicts)
    ? finalChecks.previousConflicts.length
    : 0;
  const regionCount = Array.isArray(finalChecks.regionErrors) ? finalChecks.regionErrors.length : 0;
  const conflictCount = avoidCount + previousCount + regionCount;
  const conflictMessage = conflictCount
    ? ` This draft has ${avoidCount} Avoid conflict(s), ${previousCount} previous-pairing conflict(s), and ${regionCount} region conflict(s).`
    : '';
  const retryMessage = draft.status === 'approving'
    ? ' This will retry any incomplete approval steps.'
    : '';
  const confirmed = await confirmRoundApproval(
    `Approve Round #${draft.round}? This applies the configured Discord actions.${conflictMessage}${retryMessage}`
  );
  if (!confirmed || currentRoundDraft?.generationId !== draft.generationId) return;

  const viewGeneration = roundDraftViewGeneration;
  const actionStatus = document.getElementById('round-draft-action-status');
  roundDraftActionPending = true;
  draft.approvalActivity = {
    status: 'sending',
    actor: {
      username: document.getElementById('account-name').textContent || 'Your account',
      discordUsername: '',
      avatarUrl: ''
    }
  };
  renderRoundApprovalActivity(draft);
  actionStatus.textContent = `Approving Round #${draft.round} and applying configured Discord actions…`;
  document.getElementById('round-preview-status').textContent = actionStatus.textContent;
  updateRoundDraftControls();
  try {
    const result = await window.hoedown.approveCurrentRoundDraft({
      generationId: draft.generationId
    });
    if (viewGeneration !== roundDraftViewGeneration || signedInPanel.hidden) return;
    if (result.draft) renderRoundDraft(result.draft);
    if (!result.ok) throw new Error(result.error || 'Round approval is incomplete and can be retried.');
    actionStatus.textContent = result.message || `Round #${draft.round} approved successfully.`;
    stopRoundDraftViewerPresence(draft.generationId);
  } catch (error) {
    if (viewGeneration === roundDraftViewGeneration && !signedInPanel.hidden) {
      if (currentRoundDraft?.generationId === draft.generationId &&
          currentRoundDraft.approvalActivity?.status === 'sending') {
        currentRoundDraft.approvalActivity = {
          ...currentRoundDraft.approvalActivity,
          status: 'failed',
          error: error.message || 'Could not approve this round.'
        };
        renderRoundApprovalActivity(currentRoundDraft);
      }
      actionStatus.textContent = error.message || 'Could not approve this round.';
    }
  } finally {
    if (viewGeneration === roundDraftViewGeneration) {
      roundDraftActionPending = false;
      if (currentRoundDraft) renderRoundDraft(currentRoundDraft);
    }
  }
}

function saveRoundDraftPlayerSwap(input) {
  return saveRoundDraftMutation(
    (generationId) => window.hoedown.swapCurrentRoundDraftPlayers({ generationId, ...input }),
    'Saving the team adjustment and refreshing Discord…',
    'Team adjustment saved. The Discord preview is up to date.',
    () => {
      if (showRoundDraftPlayerSwapImmediately(input)) {
        document.getElementById('round-preview-status').textContent =
          'Swap shown. Saving the adjustment and refreshing Discord…';
      }
    }
  );
}

function saveRoundDraftFillerTeam() {
  return saveRoundDraftMutation(
    (generationId) => window.hoedown.addCurrentRoundDraftFillerTeam({ generationId }),
    'Adding a filler team and refreshing Discord…',
    'Filler team added. The Discord preview is up to date.',
    showRoundDraftFillerTeamImmediately
  );
}

function saveRoundDraftFillerTeamDeletion(teamName) {
  return saveRoundDraftMutation(
    (generationId) => window.hoedown.deleteCurrentRoundDraftFillerTeam({
      generationId,
      teamName
    }),
    `Deleting all-filler Team ${teamName} and refreshing Discord…`,
    `Team ${teamName} deleted. The Discord preview is up to date.`,
    () => {
      showRoundDraftFillerTeamDeletionImmediately(teamName);
    }
  );
}

function saveRoundDraftPlayerReplacement(member) {
  const playerDiscordId = selectedRoundPlayerId;
  const fillerSlot = selectedRoundFillerSlot ? { ...selectedRoundFillerSlot } : null;
  return saveRoundDraftMutation(
    (generationId) => fillerSlot
      ? window.hoedown.fillCurrentRoundDraftSlot({
        generationId,
        targetTeam: fillerSlot.teamName,
        targetSlotIndex: fillerSlot.slotIndex,
        replacementDiscordId: member.discordId
      })
      : window.hoedown.replaceCurrentRoundDraftPlayer({
        generationId,
        playerDiscordId,
        replacementDiscordId: member.discordId
      }),
    fillerSlot
      ? 'Filling the slot and refreshing Discord…'
      : 'Replacing the player and refreshing Discord…',
    fillerSlot
      ? 'Filler slot filled. The Discord preview is up to date.'
      : 'Player replaced. The Discord preview is up to date.',
    () => {
      if (showRoundDraftPlayerReplacementImmediately(member)) {
        document.getElementById('round-replacement-current').textContent =
          'Replacement shown. Saving the player change…';
      }
    }
  );
}

function saveRoundDraftPlayerWithFiller() {
  const playerDiscordId = selectedRoundPlayerId;
  return saveRoundDraftMutation(
    (generationId) => window.hoedown.replaceCurrentRoundDraftPlayerWithFiller({
      generationId,
      playerDiscordId
    }),
    'Replacing the player with a filler and refreshing Discord…',
    'Player replaced with a filler. The Discord preview is up to date.',
    () => {
      showRoundDraftPlayerFillerImmediately();
    }
  );
}

function badgeMemberOption(member) {
  const displayName = member.nickname || member.username || member.discordId;
  const username = member.username ? `@${member.username}` : 'no username';
  return `${displayName} — ${username} — ${member.discordId}`;
}

function setBadgeFeedback(message, isError = false) {
  const state = document.getElementById('badges-state');
  state.textContent = message || '';
  state.classList.toggle('error', isError);
  state.hidden = Boolean(badgeRecords.length && !isError && !message);
}

function updateBadgeMemberOptions() {
  const options = document.getElementById('badge-member-options');
  options.replaceChildren();
  for (const member of memberRecords) {
    if (!member.discordId) continue;
    const option = document.createElement('option');
    option.value = badgeMemberOption(member);
    options.append(option);
  }
}

function renderBadges() {
  const selector = document.getElementById('badge-selector');
  const list = document.getElementById('badges-list');
  const state = document.getElementById('badges-state');
  const totalAwards = badgeRecords.reduce(
    (total, badge) => total + (Array.isArray(badge.holders) ? badge.holders.length : 0),
    0
  );
  document.getElementById('badge-catalog-count').textContent =
    `${badgeRecords.length} badge${badgeRecords.length === 1 ? '' : 's'}`;
  document.getElementById('badges-summary').textContent =
    `${badgeRecords.length} badge${badgeRecords.length === 1 ? '' : 's'} · ${totalAwards} award${totalAwards === 1 ? '' : 's'}.`;
  selector.replaceChildren();
  list.replaceChildren();

  if (!badgeRecords.some((badge) => badge.id === selectedBadgeId)) {
    selectedBadgeId = badgeRecords[0]?.id || null;
  }

  for (const badge of badgeRecords) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'badge-selector-button secondary';
    button.dataset.badgeSelect = badge.id;
    button.setAttribute('aria-pressed', String(badge.id === selectedBadgeId));
    if (typeof badge.imageUrl === 'string' && /^https:\/\//.test(badge.imageUrl)) {
      const image = document.createElement('img');
      image.className = 'badge-selector-image';
      image.src = badge.imageUrl;
      image.alt = '';
      image.loading = 'lazy';
      button.append(image);
    } else {
      const placeholder = document.createElement('span');
      placeholder.className = 'badge-selector-placeholder';
      placeholder.setAttribute('aria-hidden', 'true');
      placeholder.textContent = 'No image';
      button.append(placeholder);
    }
    const name = document.createElement('span');
    name.className = 'badge-selector-name';
    name.textContent = `${badge.emoji ? `${badge.emoji} ` : ''}${badge.name}`;
    button.append(name);
    if (badge.active === false) {
      const archived = document.createElement('small');
      archived.textContent = 'Archived';
      button.append(archived);
    }
    selector.append(button);
  }

  const badge = badgeRecords.find((item) => item.id === selectedBadgeId);
  if (badge) {
    const card = document.createElement('article');
    card.className = 'badge-card';
    card.dataset.badgeId = badge.id;

    const header = document.createElement('header');
    header.className = 'badge-card-header';
    const identity = document.createElement('div');
    const title = document.createElement('h3');
    title.textContent = `${badge.emoji ? `${badge.emoji} ` : ''}${badge.name}`;
    const description = document.createElement('p');
    description.textContent = badge.description || 'No description.';
    identity.append(title, description);
    if (badge.active === false) {
      const archived = document.createElement('span');
      archived.className = 'badge-archived-label';
      archived.textContent = 'Archived';
      identity.append(archived);
    }
    if (typeof badge.imageUrl === 'string' && /^https:\/\//.test(badge.imageUrl)) {
      const image = document.createElement('img');
      image.className = 'badge-image';
      image.src = badge.imageUrl;
      image.alt = `${badge.name} badge artwork`;
      image.loading = 'lazy';
      header.append(image);
    }
    header.append(identity);

    const editForm = document.createElement('form');
    editForm.className = 'badge-edit-form';
    editForm.dataset.badgeId = badge.id;
    const nameLabel = document.createElement('label');
    nameLabel.textContent = 'Badge name';
    const nameInput = document.createElement('input');
    nameInput.name = 'name';
    nameInput.maxLength = 64;
    nameInput.required = true;
    nameInput.value = badge.name;
    nameLabel.append(nameInput);
    const emojiLabel = document.createElement('label');
    emojiLabel.textContent = 'Badge emoji';
    const emojiInput = document.createElement('input');
    emojiInput.name = 'emoji';
    emojiInput.maxLength = 16;
    emojiInput.value = badge.emoji || '';
    emojiInput.placeholder = 'Optional, e.g. ⭐';
    emojiLabel.append(emojiInput);
    const descriptionLabel = document.createElement('label');
    descriptionLabel.textContent = 'Description';
    const descriptionInput = document.createElement('textarea');
    descriptionInput.name = 'description';
    descriptionInput.maxLength = 500;
    descriptionInput.rows = 2;
    descriptionInput.value = badge.description || '';
    descriptionLabel.append(descriptionInput);
    const editActions = document.createElement('div');
    editActions.className = 'badge-form-actions';
    const saveButton = document.createElement('button');
    saveButton.type = 'submit';
    saveButton.textContent = 'Save details';
    editActions.append(saveButton);
    editForm.append(nameLabel, descriptionLabel, emojiLabel, editActions);

    const cardActions = document.createElement('div');
    cardActions.className = 'badge-card-actions';
    const uploadButton = document.createElement('button');
    uploadButton.type = 'button';
    uploadButton.className = 'secondary';
    uploadButton.dataset.badgeAction = 'upload';
    uploadButton.dataset.badgeId = badge.id;
    uploadButton.textContent = badge.imageUrl ? 'Replace artwork' : 'Upload artwork';
    const statusButton = document.createElement('button');
    statusButton.type = 'button';
    statusButton.className = badge.active === false ? 'secondary' : 'danger';
    statusButton.dataset.badgeAction = 'status';
    statusButton.dataset.badgeId = badge.id;
    statusButton.dataset.active = String(badge.active === false);
    statusButton.textContent = badge.active === false ? 'Restore badge' : 'Archive badge';
    const deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.className = 'danger badge-delete-button';
    deleteButton.dataset.badgeAction = 'delete';
    deleteButton.dataset.badgeId = badge.id;
    deleteButton.textContent = 'Delete badge';
    cardActions.append(uploadButton, statusButton, deleteButton);

    const awardForm = document.createElement('form');
    awardForm.className = 'badge-award-form';
    awardForm.dataset.badgeId = badge.id;
    const memberLabel = document.createElement('label');
    memberLabel.textContent = 'Award to member';
    const memberInput = document.createElement('input');
    memberInput.name = 'member';
    memberInput.setAttribute('list', 'badge-member-options');
    memberInput.autocomplete = 'off';
    memberInput.placeholder = 'Search roster by name or username';
    memberInput.required = true;
    memberLabel.append(memberInput);
    const awardButton = document.createElement('button');
    awardButton.type = 'submit';
    awardButton.textContent = 'Award badge';
    awardButton.disabled = badge.active === false;
    awardForm.append(memberLabel, awardButton);

    const holderHeading = document.createElement('h4');
    holderHeading.textContent = `Holders (${badge.holders.length})`;
    const holderList = document.createElement('ul');
    holderList.className = 'badge-holder-list';
    for (const holder of badge.holders) {
      const item = document.createElement('li');
      const holderInfo = document.createElement('span');
      const currentMember = memberRecords.find((member) => member.discordId === holder.discordId);
      const holderName = currentMember?.nickname || currentMember?.username ||
        holder.displayName || holder.username || holder.discordId;
      const holderUsername = currentMember?.username || holder.username;
      const actor = holder.awardedBy?.username || 'Team App';
      const awardedAt = holder.awardedAt && Number.isFinite(Date.parse(holder.awardedAt))
        ? new Date(holder.awardedAt).toLocaleDateString()
        : 'date unavailable';
      holderInfo.textContent =
        `${holderName} (@${holderUsername || 'unknown'}) · ${holder.discordId} · awarded by ${actor} on ${awardedAt}`;
      const revokeButton = document.createElement('button');
      revokeButton.type = 'button';
      revokeButton.className = 'secondary';
      revokeButton.dataset.badgeAction = 'revoke';
      revokeButton.dataset.badgeId = badge.id;
      revokeButton.dataset.discordId = holder.discordId;
      revokeButton.textContent = 'Remove';
      item.append(holderInfo, revokeButton);
      holderList.append(item);
    }

    card.append(header, editForm, cardActions, awardForm, holderHeading, holderList);
    list.append(card);
  }

  state.hidden = badgeRecords.length > 0;
  if (!badgeRecords.length && !badgesLoading) state.textContent = 'No badges have been created yet.';
}

async function loadBadges() {
  if (badgesLoading) return;
  badgesLoading = true;
  document.getElementById('refresh-badges').disabled = true;
  document.getElementById('badges-state').hidden = false;
  document.getElementById('badges-state').textContent = 'Loading badges…';
  try {
    if (!membersLoaded && !membersLoading) await loadMembers();
    const result = await window.hoedown.getBadges();
    if (!result.ok) throw new Error(result.error || 'Could not load badges.');
    badgeRecords = result.badges;
    badgesLoaded = true;
    document.getElementById('badges-state').classList.remove('error');
    updateBadgeMemberOptions();
    renderBadges();
    return true;
  } catch (error) {
    badgesLoaded = false;
    document.getElementById('badges-state').hidden = false;
    document.getElementById('badges-state').textContent = error.message || 'Could not load badges.';
    document.getElementById('badges-state').classList.add('error');
    return false;
  } finally {
    badgesLoading = false;
    document.getElementById('refresh-badges').disabled = false;
    if (badgesResyncPending) {
      badgesResyncPending = false;
      badgesLoaded = false;
      if (!document.getElementById('badges-view').hidden) void loadBadges();
    }
  }
}

function resyncBadges() {
  badgesLoaded = false;
  if (badgesLoading) {
    badgesResyncPending = true;
    return;
  }
  if (!signedInPanel.hidden && !document.getElementById('badges-view').hidden) {
    void loadBadges();
  }
}

function setBingoStatus(elementId, message, isError = false, hidden = false) {
  const element = document.getElementById(elementId);
  element.textContent = message || '';
  element.classList.toggle('error', isError);
  element.hidden = hidden;
}

function renderBingoSuggestions() {
  const list = document.getElementById('bingo-suggestions-list');
  list.replaceChildren();
  document.getElementById('bingo-suggestion-count').textContent =
    `${bingoSuggestions.length} pending`;
  setBingoStatus(
    'bingo-suggestions-state',
    bingoSuggestions.length ? '' : 'No pending suggestions.',
    false,
    bingoSuggestions.length > 0
  );
  for (const suggestion of bingoSuggestions) {
    const card = document.createElement('article');
    card.className = 'bingo-suggestion-card';
    const content = document.createElement('div');
    content.className = 'bingo-suggestion-content';
    const text = document.createElement('p');
    text.className = 'bingo-suggestion-text';
    text.textContent = suggestion.suggestion;
    const submitter = document.createElement('p');
    submitter.className = 'muted';
    const submittedAt = suggestion.submittedAt
      ? new Date(suggestion.submittedAt).toLocaleString()
      : 'Submission time unavailable';
    submitter.textContent = `${suggestion.submittedBy?.username || 'Unknown member'} · ${submittedAt}`;
    content.append(text, submitter);
    const actions = document.createElement('div');
    actions.className = 'bingo-suggestion-actions';
    for (const [decision, label, className] of [
      ['approve', 'Approve', ''],
      ['deny', 'Deny', 'danger'],
      ['delay', 'Delay', 'secondary']
    ]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = className;
      button.dataset.bingoSuggestionId = suggestion.id;
      button.dataset.bingoDecision = decision;
      button.textContent = label;
      button.disabled = bingoReviewPending;
      actions.append(button);
    }
    card.append(content, actions);
    list.append(card);
  }
}

function renderBingoReviewHistory(listId, records, countId, emptyMessage) {
  const list = document.getElementById(listId);
  list.replaceChildren();
  document.getElementById(countId).textContent = String(records.length);
  if (!records.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = emptyMessage;
    list.append(empty);
    return;
  }
  for (const record of records) {
    const item = document.createElement('article');
    item.className = 'bingo-review-item';
    const text = document.createElement('p');
    text.textContent = record.suggestion;
    const detail = document.createElement('p');
    detail.className = 'muted';
    const reviewedAt = record.reviewedAt
      ? new Date(record.reviewedAt).toLocaleString()
      : 'Review time unavailable';
    detail.textContent = `${record.submittedBy?.username || 'Unknown member'} · reviewed by ${record.reviewedBy?.username || 'Unknown staff'} · ${reviewedAt}`;
    item.append(text, detail);
    list.append(item);
  }
}

function renderBingoPrompts() {
  const list = document.getElementById('bingo-prompts-list');
  list.replaceChildren();
  const activeCount = bingoPrompts.filter((prompt) => prompt.active).length;
  document.getElementById('bingo-prompt-count').textContent =
    `${activeCount} active · ${bingoPrompts.length} total`;
  for (const prompt of bingoPrompts) {
    const card = document.createElement('article');
    card.className = 'bingo-prompt-card';
    card.dataset.bingoPromptId = prompt.id;
    const heading = document.createElement('h4');
    heading.textContent = prompt.normalizedText.replace(/^prompt-/i, 'Prompt-');
    const title = document.createElement('div');
    title.className = 'bingo-prompt-title';
    const select = document.createElement('input');
    select.type = 'checkbox';
    select.className = 'bingo-prompt-select';
    select.setAttribute('aria-label', `Select ${heading.textContent}`);
    title.append(select, heading);
    const text = document.createElement('textarea');
    text.className = 'bingo-prompt-edit-text';
    text.maxLength = 500;
    text.rows = 2;
    text.value = prompt.text;
    const controls = document.createElement('div');
    controls.className = 'bingo-prompt-controls';
    const activeLabel = document.createElement('label');
    activeLabel.className = 'bingo-prompt-active';
    const active = document.createElement('input');
    active.type = 'checkbox';
    active.className = 'bingo-prompt-edit-active';
    active.checked = prompt.active;
    activeLabel.append(active, document.createTextNode(' Active'));
    const actions = document.createElement('div');
    actions.className = 'bingo-prompt-actions';
    const save = document.createElement('button');
    save.type = 'button';
    save.dataset.bingoPromptAction = 'save';
    save.textContent = 'Save';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'danger';
    remove.dataset.bingoPromptAction = 'delete';
    remove.textContent = 'Delete';
    actions.append(save, remove);
    controls.append(activeLabel, actions);
    card.append(title, text, controls);
    list.append(card);
  }
  filterBingoPrompts();
}

function filterBingoPrompts(resetPage = false) {
  const query = document.getElementById('bingo-prompt-search').value.trim().toLocaleLowerCase();
  const list = document.getElementById('bingo-prompts-list');
  const selectedPageSize = Number(document.getElementById('bingo-prompt-page-size').value);
  const pageSize = [10, 25, 50, 100].includes(selectedPageSize) ? selectedPageSize : 10;
  const matchingPrompts = bingoPrompts.filter((prompt) =>
    prompt.text.toLocaleLowerCase().includes(query)
  );
  const matchingIds = new Set(matchingPrompts.map((prompt) => prompt.id));
  const totalPages = Math.max(1, Math.ceil(matchingPrompts.length / pageSize));
  if (resetPage) bingoPromptPage = 1;
  bingoPromptPage = Math.min(bingoPromptPage, totalPages);
  const startIndex = (bingoPromptPage - 1) * pageSize;
  let matchingIndex = 0;

  for (const card of list.querySelectorAll('.bingo-prompt-card')) {
    const matches = matchingIds.has(card.dataset.bingoPromptId);
    const onCurrentPage = matches && matchingIndex >= startIndex && matchingIndex < startIndex + pageSize;
    if (matches) matchingIndex += 1;
    card.hidden = !onCurrentPage;
  }
  const message = bingoPrompts.length === 0
    ? 'No Bingo prompts have been added yet.'
    : matchingPrompts.length === 0 ? 'No prompts match your search.' : '';
  setBingoStatus('bingo-prompts-state', message, false, Boolean(matchingPrompts.length));
  document.getElementById('bingo-prompt-page-status').textContent =
    `Page ${bingoPromptPage} of ${totalPages} · ${matchingPrompts.length ? startIndex + 1 : 0}–` +
    `${Math.min(startIndex + pageSize, matchingPrompts.length)} of ${matchingPrompts.length}`;
  document.getElementById('bingo-prompt-previous-page').disabled = bingoPromptPage <= 1;
  document.getElementById('bingo-prompt-next-page').disabled = bingoPromptPage >= totalPages;
  updateBingoPromptSelectionControls();
}

function getSelectedBingoPromptCards() {
  return [...document.querySelectorAll('#bingo-prompts-list .bingo-prompt-card')]
    .filter((card) => card.querySelector('.bingo-prompt-select').checked);
}

function updateBingoPromptSelectionControls() {
  const selectedCount = getSelectedBingoPromptCards().length;
  const visibleCards = [...document.querySelectorAll('#bingo-prompts-list .bingo-prompt-card')]
    .filter((card) => !card.hidden);
  const visibleSelectedCount = visibleCards
    .filter((card) => card.querySelector('.bingo-prompt-select').checked).length;
  const selectVisible = document.getElementById('bingo-prompt-select-visible');
  selectVisible.checked = visibleCards.length > 0 && visibleSelectedCount === visibleCards.length;
  selectVisible.indeterminate = visibleSelectedCount > 0 && visibleSelectedCount < visibleCards.length;
  selectVisible.disabled = visibleCards.length === 0 || bingoPromptBulkPending;
  document.getElementById('bingo-prompt-selection-count').textContent =
    `${selectedCount} selected`;
  for (const button of document.querySelectorAll('[data-bingo-prompt-bulk-action]')) {
    button.disabled = selectedCount === 0 || bingoPromptBulkPending;
  }
}

function renderBingoCards() {
  renderBingoSuggestions();
  renderBingoReviewHistory(
    'bingo-denials-list',
    bingoDenials,
    'bingo-denial-count',
    'No denied suggestions.'
  );
  renderBingoReviewHistory(
    'bingo-delays-list',
    bingoDelays,
    'bingo-delay-count',
    'No delayed suggestions.'
  );
  renderBingoPrompts();
  document.getElementById('bingo-cards-summary').textContent =
    `${bingoSuggestions.length} pending suggestion${bingoSuggestions.length === 1 ? '' : 's'} · ` +
    `${bingoPrompts.filter((prompt) => prompt.active).length} active prompt${bingoPrompts.filter((prompt) => prompt.active).length === 1 ? '' : 's'}.`;
}

async function loadBingoCards() {
  if (bingoCardsLoading) return false;
  bingoCardsLoading = true;
  document.getElementById('refresh-bingo-cards').disabled = true;
  setBingoStatus('bingo-suggestions-state', 'Loading Bingo suggestions…');
  setBingoStatus('bingo-prompts-state', 'Loading Bingo prompts…');
  try {
    const result = await window.hoedown.getBingoCards();
    if (!result.ok) throw new Error(result.error || 'Could not load Bingo card data.');
    bingoSuggestions = result.suggestions;
    bingoDenials = result.denials;
    bingoDelays = result.delays;
    bingoPrompts = result.prompts;
    bingoCardsLoaded = true;
    renderBingoCards();
    filterBingoPrompts();
    return true;
  } catch (error) {
    bingoCardsLoaded = false;
    setBingoStatus(
      'bingo-suggestions-state',
      error.message || 'Could not load Bingo suggestions.',
      true
    );
    setBingoStatus(
      'bingo-prompts-state',
      error.message || 'Could not load Bingo prompts.',
      true
    );
    return false;
  } finally {
    bingoCardsLoading = false;
    document.getElementById('refresh-bingo-cards').disabled = false;
    if (bingoCardsResyncPending) {
      bingoCardsResyncPending = false;
      bingoCardsLoaded = false;
      if (!document.getElementById('bingo-cards-view').hidden) void loadBingoCards();
    }
  }
}

function resyncBingoCards() {
  bingoCardsLoaded = false;
  clearTimeout(bingoCardsResyncTimer);
  bingoCardsResyncTimer = setTimeout(() => {
    bingoCardsResyncTimer = null;
    if (bingoCardsLoading) {
      bingoCardsResyncPending = true;
      return;
    }
    if (!signedInPanel.hidden && !document.getElementById('bingo-cards-view').hidden) {
      void loadBingoCards();
    }
  }, 100);
}

async function reviewBingoSuggestion(suggestionId, decision) {
  if (bingoReviewPending) return;
  bingoReviewPending = true;
  renderBingoSuggestions();
  setBingoStatus(
    'bingo-suggestions-state',
    decision === 'approve' ? 'Approving suggestion…' :
      decision === 'deny' ? 'Denying suggestion…' : 'Delaying suggestion…'
  );
  let statusMessage = '';
  let statusIsError = false;
  try {
    const result = await window.hoedown.reviewBingoSuggestion({ id: suggestionId, decision });
    if (!result.ok) throw new Error(result.error || 'Could not review the Bingo suggestion.');
    bingoCardsLoaded = false;
    await loadBingoCards();
    statusMessage = decision === 'approve'
      ? `Suggestion approved and added as ${result.promptNormalizedText}.`
      : decision === 'deny' ? 'Suggestion denied.' : 'Suggestion delayed.';
  } catch (error) {
    statusMessage = error.message || 'Could not review the Bingo suggestion.';
    statusIsError = true;
  } finally {
    bingoReviewPending = false;
    renderBingoSuggestions();
    if (statusMessage) {
      setBingoStatus('bingo-suggestions-state', statusMessage, statusIsError);
    }
  }
}

async function createBingoPrompt(text, submitButton) {
  submitButton.disabled = true;
  setBingoStatus('bingo-prompts-state', 'Adding prompt…');
  try {
    const result = await window.hoedown.createBingoPrompt({ text });
    if (!result.ok) throw new Error(result.error || 'Could not add the Bingo prompt.');
    document.getElementById('bingo-prompt-new-text').value = '';
    bingoCardsLoaded = false;
    await loadBingoCards();
    setBingoStatus('bingo-prompts-state', `Added ${result.prompt.normalizedText.replace(/^prompt-/i, 'Prompt-')}.`);
  } catch (error) {
    setBingoStatus('bingo-prompts-state', error.message || 'Could not add the Bingo prompt.', true);
  } finally {
    submitButton.disabled = false;
  }
}

async function saveBingoPrompt(card, button) {
  if (bingoPromptBulkPending) return;
  button.disabled = true;
  setBingoStatus('bingo-prompts-state', 'Saving prompt…');
  try {
    const result = await window.hoedown.updateBingoPrompt({
      id: card.dataset.bingoPromptId,
      text: card.querySelector('.bingo-prompt-edit-text').value,
      active: card.querySelector('.bingo-prompt-edit-active').checked
    });
    if (!result.ok) throw new Error(result.error || 'Could not save the Bingo prompt.');
    bingoCardsLoaded = false;
    await loadBingoCards();
    setBingoStatus('bingo-prompts-state', 'Prompt saved.');
  } catch (error) {
    setBingoStatus('bingo-prompts-state', error.message || 'Could not save the Bingo prompt.', true);
  } finally {
    button.disabled = false;
  }
}

async function updateSelectedBingoPrompts(action, button) {
  const cards = getSelectedBingoPromptCards();
  if (!cards.length || bingoPromptBulkPending) return;
  bingoPromptBulkPending = true;
  updateBingoPromptSelectionControls();
  button.disabled = true;
  const failures = [];
  let savedCount = 0;
  try {
    for (let index = 0; index < cards.length; index += 1) {
      const card = cards[index];
      const activeInput = card.querySelector('.bingo-prompt-edit-active');
      const active = action === 'activate' ? true : action === 'deactivate' ? false : activeInput.checked;
      setBingoStatus('bingo-prompts-state', `Saving selected prompts (${index + 1} of ${cards.length})…`);
      try {
        const result = await window.hoedown.updateBingoPrompt({
          id: card.dataset.bingoPromptId,
          text: card.querySelector('.bingo-prompt-edit-text').value,
          active
        });
        if (!result.ok) throw new Error(result.error || 'Could not save the Bingo prompt.');
        savedCount += 1;
      } catch (error) {
        failures.push(error.message || 'Could not save the Bingo prompt.');
      }
    }
    bingoCardsLoaded = false;
    if (!await loadBingoCards()) return;
    if (failures.length) {
      setBingoStatus(
        'bingo-prompts-state',
        `Saved ${savedCount} of ${cards.length} selected prompts. ${failures.length} failed: ${failures[0]}`,
        true
      );
    } else {
      setBingoStatus('bingo-prompts-state', `Saved ${savedCount} selected prompts.`);
    }
  } catch (error) {
    setBingoStatus('bingo-prompts-state', error.message || 'Could not save the selected prompts.', true);
  } finally {
    bingoPromptBulkPending = false;
    updateBingoPromptSelectionControls();
  }
}

async function deleteBingoPrompt(button) {
  if (!bingoPromptDeleteTargets.length || bingoPromptDeletePending) return;
  bingoPromptDeletePending = true;
  bingoPromptBulkPending = true;
  updateBingoPromptSelectionControls();
  button.disabled = true;
  document.getElementById('bingo-prompt-delete-feedback').textContent =
    `Deleting ${bingoPromptDeleteTargets.length === 1 ? 'prompt' : `${bingoPromptDeleteTargets.length} prompts`}…`;
  const targets = [...bingoPromptDeleteTargets];
  const failures = [];
  let deletedCount = 0;
  try {
    for (const target of targets) {
      try {
        const result = await window.hoedown.deleteBingoPrompt(target.id);
        if (!result.ok) throw new Error(result.error || 'Could not delete the Bingo prompt.');
        deletedCount += 1;
      } catch (error) {
        failures.push(error.message || 'Could not delete the Bingo prompt.');
      }
    }
    document.getElementById('bingo-prompt-delete-dialog').close();
    bingoPromptDeleteTargets = [];
    bingoCardsLoaded = false;
    if (!await loadBingoCards()) return;
    if (failures.length) {
      setBingoStatus(
        'bingo-prompts-state',
        `Deleted ${deletedCount} of ${targets.length} selected prompts. ${failures.length} failed: ${failures[0]}`,
        true
      );
    } else {
      setBingoStatus(
        'bingo-prompts-state',
        `Deleted ${deletedCount} ${deletedCount === 1 ? 'prompt' : 'prompts'}.`
      );
    }
  } catch (error) {
    document.getElementById('bingo-prompt-delete-feedback').textContent =
      error.message || 'Could not delete the Bingo prompt.';
  } finally {
    bingoPromptDeletePending = false;
    bingoPromptBulkPending = false;
    button.disabled = false;
    updateBingoPromptSelectionControls();
  }
}

async function performBadgeMutation(button, operation, successMessage) {
  button.disabled = true;
  setBadgeFeedback('Saving badge changes…');
  try {
    const result = await operation();
    if (result.cancelled) {
      setBadgeFeedback('');
      return false;
    }
    if (!result.ok) throw new Error(result.error || 'Could not save badge changes.');
    badgesLoaded = false;
    if (!await loadBadges()) return false;
    const auditFailed = result.auditLogged === false;
    const warnings = [];
    if (result.artworkWarning) warnings.push(result.artworkWarning);
    if (result.badgeDisplayWarning) warnings.push(result.badgeDisplayWarning);
    if (auditFailed) warnings.push('its audit entry could not be saved.');
    setBadgeFeedback(
      warnings.length ? `${successMessage} Warning: ${warnings.join(' ')}` : successMessage,
      warnings.length > 0
    );
    return true;
  } catch (error) {
    setBadgeFeedback(error.message || 'Could not save badge changes.', true);
    return false;
  } finally {
    button.disabled = false;
  }
}

async function createBadgeWithArtwork(input, imageFile) {
  const result = await window.hoedown.createBadge(input);
  if (!result.ok || !imageFile) return result;
  try {
    const uploadResult = await window.hoedown.uploadBadgeImage(result.badge.id, {
      contentType: imageFile.type,
      bytes: new Uint8Array(await imageFile.arrayBuffer())
    });
    if (!uploadResult.ok) {
      return {
        ...result,
        artworkWarning: `Artwork was not uploaded: ${uploadResult.error || 'the upload failed.'}`
      };
    }
    if (uploadResult.auditLogged === false) {
      return { ...result, artworkWarning: 'Artwork uploaded, but its audit entry could not be saved.' };
    }
    return result;
  } catch (error) {
    return {
      ...result,
      artworkWarning: `Artwork was not uploaded: ${error.message || 'the upload failed.'}`
    };
  }
}

const badgeManagementTabs = document.getElementById('badge-management-tabs');
const badgeTabButtons = [...badgeManagementTabs.querySelectorAll('[role="tab"]')];

function activateBadgeTab(tabName, focus = false) {
  const selectedTab = badgeTabButtons.find((tab) => tab.dataset.badgeTab === tabName);
  if (!selectedTab) return;

  for (const tab of badgeTabButtons) {
    const isSelected = tab === selectedTab;
    tab.setAttribute('aria-selected', String(isSelected));
    tab.tabIndex = isSelected ? 0 : -1;
    document.getElementById(tab.getAttribute('aria-controls')).hidden = !isSelected;
  }
  if (focus) selectedTab.focus();
}

badgeManagementTabs.addEventListener('click', (event) => {
  const tab = event.target.closest('button[data-badge-tab]');
  if (tab && badgeManagementTabs.contains(tab)) activateBadgeTab(tab.dataset.badgeTab);
});

badgeManagementTabs.addEventListener('keydown', (event) => {
  const currentTab = event.target.closest('button[role="tab"]');
  const currentIndex = badgeTabButtons.indexOf(currentTab);
  if (currentIndex < 0) return;

  let nextIndex;
  if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % badgeTabButtons.length;
  else if (event.key === 'ArrowLeft') nextIndex = (currentIndex + badgeTabButtons.length - 1) % badgeTabButtons.length;
  else if (event.key === 'Home') nextIndex = 0;
  else if (event.key === 'End') nextIndex = badgeTabButtons.length - 1;
  else return;

  event.preventDefault();
  activateBadgeTab(badgeTabButtons[nextIndex].dataset.badgeTab, true);
});

document.getElementById('badge-create-image').addEventListener('change', (event) => {
  const file = event.target.files[0];
  document.getElementById('badge-create-image-name').textContent =
    file ? file.name : 'PNG, JPEG, GIF, or WebP up to 3 MB.';
});

document.getElementById('badge-create-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const name = document.getElementById('badge-create-name').value.trim();
  const emoji = document.getElementById('badge-create-emoji').value.trim();
  const description = document.getElementById('badge-create-description').value.trim();
  const imageFile = document.getElementById('badge-create-image').files[0] || null;
  const button = document.getElementById('create-badge');
  if (imageFile && (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(imageFile.type) ||
      imageFile.size < 1 || imageFile.size > 3 * 1024 * 1024)) {
    setBadgeFeedback('Choose a PNG, JPEG, GIF, or WebP image up to 3 MB.', true);
    return;
  }
  void performBadgeMutation(
    button,
    () => createBadgeWithArtwork({ name, emoji, description }, imageFile),
    'Badge created.'
  ).then((succeeded) => {
    if (succeeded) {
      event.target.reset();
      document.getElementById('badge-create-image-name').textContent =
        'PNG, JPEG, GIF, or WebP up to 3 MB.';
    }
  });
});

document.getElementById('badge-selector').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-badge-select]');
  if (!button || !badgeRecords.some((badge) => badge.id === button.dataset.badgeSelect)) return;
  selectedBadgeId = button.dataset.badgeSelect;
  renderBadges();
});

document.getElementById('badges-list').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target;
  const badgeId = form.dataset.badgeId;
  const button = event.submitter || form.querySelector('button[type="submit"]');
  if (form.matches('.badge-edit-form')) {
    void performBadgeMutation(
      button,
      () => window.hoedown.updateBadge({
        id: badgeId,
        name: form.elements.name.value.trim(),
        emoji: form.elements.emoji.value.trim(),
        description: form.elements.description.value.trim()
      }),
      'Badge details saved.'
    );
    return;
  }
  if (!form.matches('.badge-award-form')) return;
  const memberText = form.elements.member.value;
  const member = memberRecords.find((candidate) =>
    badgeMemberOption(candidate) === memberText
  );
  if (!member) {
    setBadgeFeedback('Choose a member from the roster suggestions.', true);
    return;
  }
  void performBadgeMutation(
    button,
    () => window.hoedown.awardBadge(badgeId, member.discordId),
    `Badge awarded to ${member.nickname || member.username}.`
  ).then((succeeded) => {
    if (succeeded) form.reset();
  });
});

document.getElementById('badges-list').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-badge-action]');
  if (!button) return;
  const { badgeAction, badgeId, discordId } = button.dataset;
  if (badgeAction === 'upload') {
    void performBadgeMutation(
      button,
      () => window.hoedown.uploadBadgeImage(badgeId),
      'Badge artwork uploaded.'
    );
  } else if (badgeAction === 'revoke') {
    void performBadgeMutation(
      button,
      () => window.hoedown.revokeBadge(badgeId, discordId),
      'Badge award removed.'
    );
  } else if (badgeAction === 'status') {
    const badge = badgeRecords.find((item) => item.id === badgeId);
    if (!badge) return;
    const active = button.dataset.active === 'true';
    badgeStatusTarget = { badge, active };
    document.getElementById('badge-status-title').textContent =
      active ? 'Restore badge?' : 'Archive badge?';
    document.getElementById('badge-status-message').textContent = active
      ? `Restore "${badge.name}"? New awards will be allowed again. Existing history and artwork are unchanged.`
      : `Archive "${badge.name}"? New awards will stop, but all existing holders and artwork will be preserved and remain visible with /badges.`;
    document.getElementById('badge-status-feedback').textContent = '';
    const confirmButton = document.getElementById('confirm-badge-status');
    confirmButton.textContent = active ? 'Restore badge' : 'Archive badge';
    confirmButton.classList.toggle('danger', !active);
    confirmButton.classList.toggle('secondary', active);
    document.getElementById('badge-status-dialog').showModal();
  } else if (badgeAction === 'delete') {
    const badge = badgeRecords.find((item) => item.id === badgeId);
    if (!badge) return;
    badgeDeleteTarget = badge;
    document.getElementById('badge-delete-title').textContent = 'Delete badge permanently?';
    document.getElementById('badge-delete-message').textContent =
      `Delete "${badge.name}" and remove all ${badge.holders.length} holder records, related award audit history, and artwork? This cannot be undone.`;
    document.getElementById('badge-delete-feedback').textContent = '';
    document.getElementById('badge-delete-dialog').showModal();
  }
});

document.getElementById('refresh-badges').addEventListener('click', () => {
  badgesLoaded = false;
  void loadBadges();
});
document.getElementById('cancel-badge-status').addEventListener('click', () => {
  document.getElementById('badge-status-dialog').close();
  badgeStatusTarget = null;
});
document.getElementById('confirm-badge-status').addEventListener('click', async (event) => {
  if (!badgeStatusTarget || badgeStatusPending) return;
  badgeStatusPending = true;
  event.currentTarget.disabled = true;
  const statusElement = document.getElementById('badge-status-feedback');
  statusElement.textContent = badgeStatusTarget.active ? 'Restoring badge…' : 'Archiving badge…';
  try {
    const target = badgeStatusTarget;
    const result = await window.hoedown.setBadgeActive(target.badge.id, target.active);
    if (!result.ok) throw new Error(result.error || 'Could not update the badge status.');
    document.getElementById('badge-status-dialog').close();
    badgeStatusTarget = null;
    badgeRecords = badgeRecords.map((badge) =>
      badge.id === result.badge.id ? result.badge : badge
    );
    badgesLoaded = true;
    renderBadges();
    const successMessage = target.active ? 'Badge restored.' : 'Badge archived.';
    const auditFailed = result.auditLogged === false;
    setBadgeFeedback(
      auditFailed ? `${successMessage} Warning: its audit entry could not be saved.` : successMessage,
      auditFailed
    );
  } catch (error) {
    statusElement.textContent = error.message || 'Could not update the badge status.';
  } finally {
    badgeStatusPending = false;
    event.currentTarget.disabled = false;
  }
});

document.getElementById('cancel-badge-delete').addEventListener('click', () => {
  document.getElementById('badge-delete-dialog').close();
  badgeDeleteTarget = null;
});
document.getElementById('confirm-badge-delete').addEventListener('click', async (event) => {
  if (!badgeDeleteTarget || badgeDeletePending) return;
  badgeDeletePending = true;
  event.currentTarget.disabled = true;
  const statusElement = document.getElementById('badge-delete-feedback');
  statusElement.textContent = 'Deleting badge and its records…';
  try {
    const target = badgeDeleteTarget;
    const result = await window.hoedown.deleteBadge(target.id);
    if (!result.ok) throw new Error(result.error || 'Could not delete the badge.');
    document.getElementById('badge-delete-dialog').close();
    badgeDeleteTarget = null;
    badgeRecords = badgeRecords.filter((badge) => badge.id !== target.id);
    badgesLoaded = true;
    renderBadges();
    setBadgeFeedback(`Badge "${target.name}" and its holder records were deleted.`);
  } catch (error) {
    statusElement.textContent = error.message || 'Could not delete the badge.';
  } finally {
    badgeDeletePending = false;
    event.currentTarget.disabled = false;
  }
});

document.getElementById('refresh-bingo-cards').addEventListener('click', () => {
  bingoCardsLoaded = false;
  void loadBingoCards();
});
const bingoManagementTabs = document.getElementById('bingo-management-tabs');
const bingoManagementTabButtons = [...bingoManagementTabs.querySelectorAll('[role="tab"]')];

function activateBingoManagementTab(tabName, focus = false) {
  const selectedTab = bingoManagementTabButtons.find((tab) =>
    tab.dataset.bingoManagementTab === tabName
  );
  if (!selectedTab) return;

  for (const tab of bingoManagementTabButtons) {
    const isSelected = tab === selectedTab;
    tab.setAttribute('aria-selected', String(isSelected));
    tab.tabIndex = isSelected ? 0 : -1;
    document.getElementById(tab.getAttribute('aria-controls')).hidden = !isSelected;
  }
  if (focus) selectedTab.focus();
}

bingoManagementTabs.addEventListener('click', (event) => {
  const tab = event.target.closest('button[data-bingo-management-tab]');
  if (tab && bingoManagementTabs.contains(tab)) {
    activateBingoManagementTab(tab.dataset.bingoManagementTab);
  }
});

bingoManagementTabs.addEventListener('keydown', (event) => {
  const currentTab = event.target.closest('button[role="tab"]');
  const currentIndex = bingoManagementTabButtons.indexOf(currentTab);
  if (currentIndex < 0) return;

  let nextIndex;
  if (event.key === 'ArrowRight') {
    nextIndex = (currentIndex + 1) % bingoManagementTabButtons.length;
  } else if (event.key === 'ArrowLeft') {
    nextIndex = (currentIndex + bingoManagementTabButtons.length - 1) % bingoManagementTabButtons.length;
  } else if (event.key === 'Home') {
    nextIndex = 0;
  } else if (event.key === 'End') {
    nextIndex = bingoManagementTabButtons.length - 1;
  } else {
    return;
  }

  event.preventDefault();
  activateBingoManagementTab(bingoManagementTabButtons[nextIndex].dataset.bingoManagementTab, true);
});

document.getElementById('bingo-suggestions-list').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-bingo-suggestion-id]');
  if (!button || bingoReviewPending) return;
  void reviewBingoSuggestion(button.dataset.bingoSuggestionId, button.dataset.bingoDecision);
});
document.getElementById('bingo-prompt-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const text = document.getElementById('bingo-prompt-new-text').value;
  void createBingoPrompt(text, document.getElementById('bingo-prompt-create'));
});
document.getElementById('bingo-prompt-search').addEventListener('input', () => filterBingoPrompts(true));
document.getElementById('bingo-prompt-page-size').addEventListener('change', () => filterBingoPrompts(true));
document.getElementById('bingo-prompt-previous-page').addEventListener('click', () => {
  if (bingoPromptPage <= 1) return;
  bingoPromptPage -= 1;
  filterBingoPrompts();
});
document.getElementById('bingo-prompt-next-page').addEventListener('click', () => {
  bingoPromptPage += 1;
  filterBingoPrompts();
});
document.getElementById('bingo-prompt-select-visible').addEventListener('change', (event) => {
  for (const card of document.querySelectorAll('#bingo-prompts-list .bingo-prompt-card:not([hidden])')) {
    card.querySelector('.bingo-prompt-select').checked = event.currentTarget.checked;
  }
  updateBingoPromptSelectionControls();
});
document.getElementById('bingo-prompt-bulk-toolbar').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-bingo-prompt-bulk-action]');
  if (!button) return;
  if (button.dataset.bingoPromptBulkAction === 'delete') {
    const prompts = getSelectedBingoPromptCards()
      .map((card) => bingoPrompts.find((prompt) => prompt.id === card.dataset.bingoPromptId))
      .filter(Boolean);
    if (!prompts.length) return;
    bingoPromptDeleteTargets = prompts;
    const count = prompts.length;
    document.getElementById('bingo-prompt-delete-title').textContent =
      `Delete ${count} ${count === 1 ? 'Bingo prompt' : 'Bingo prompts'}?`;
    document.getElementById('bingo-prompt-delete-message').textContent =
      `Delete ${count} selected ${count === 1 ? 'prompt' : 'prompts'}? Existing member cards keep their saved prompt text.`;
    document.getElementById('bingo-prompt-delete-feedback').textContent = '';
    document.getElementById('confirm-bingo-prompt-delete').textContent =
      `Delete ${count} ${count === 1 ? 'prompt' : 'prompts'}`;
    document.getElementById('bingo-prompt-delete-dialog').showModal();
    return;
  }
  void updateSelectedBingoPrompts(button.dataset.bingoPromptBulkAction, button);
});
document.getElementById('bingo-prompts-list').addEventListener('change', (event) => {
  if (event.target.matches('.bingo-prompt-select')) updateBingoPromptSelectionControls();
});
document.getElementById('bingo-prompts-list').addEventListener('click', (event) => {
  if (bingoPromptBulkPending) return;
  const button = event.target.closest('button[data-bingo-prompt-action]');
  if (!button) return;
  const card = button.closest('[data-bingo-prompt-id]');
  if (!card) return;
  if (button.dataset.bingoPromptAction === 'save') {
    void saveBingoPrompt(card, button);
  } else if (button.dataset.bingoPromptAction === 'delete') {
    const prompt = bingoPrompts.find((item) => item.id === card.dataset.bingoPromptId);
    if (!prompt) return;
    bingoPromptDeleteTargets = [prompt];
    document.getElementById('bingo-prompt-delete-title').textContent = 'Delete Bingo prompt?';
    document.getElementById('bingo-prompt-delete-message').textContent =
      `Delete ${prompt.normalizedText.replace(/^prompt-/i, 'Prompt-')}? Existing member cards keep their saved prompt text.`;
    document.getElementById('bingo-prompt-delete-feedback').textContent = '';
    document.getElementById('confirm-bingo-prompt-delete').textContent = 'Delete prompt';
    document.getElementById('bingo-prompt-delete-dialog').showModal();
  }
});
document.getElementById('cancel-bingo-prompt-delete').addEventListener('click', () => {
  document.getElementById('bingo-prompt-delete-dialog').close();
  bingoPromptDeleteTargets = [];
  document.getElementById('bingo-prompt-delete-title').textContent = 'Delete Bingo prompt?';
  document.getElementById('confirm-bingo-prompt-delete').textContent = 'Delete prompt';
});
document.getElementById('confirm-bingo-prompt-delete').addEventListener('click', (event) => {
  void deleteBingoPrompt(event.currentTarget);
});

document.getElementById('app-navigation').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-tab]');
  if (!button) return;
  const page = pages[button.dataset.tab];
  if (!page) return;
  if (button.dataset.tab === 'rounds') void refreshRoundDraftStatus();

  document.querySelectorAll('.nav-item').forEach((item) => {
    item.classList.toggle('active', item === button);
    if (item === button) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  });
  document.getElementById('page-title').textContent = page.title;
  document.getElementById('page-heading').textContent = page.title;
  document.getElementById('page-icon').textContent = page.icon;
  document.getElementById('page-description').textContent = page.description;
  const isMembers = button.dataset.tab === 'members';
  const isBadges = button.dataset.tab === 'badges';
  const isBingoCards = button.dataset.tab === 'bingo-cards';
  const isAvoids = button.dataset.tab === 'avoids';
  const isRounds = button.dataset.tab === 'rounds';
  const isTickets = button.dataset.tab === 'tickets';
  const isSettings = button.dataset.tab === 'settings';
  if (!isRounds && roundPreviewOpen) closeRoundDraftPreview();
  document.getElementById('members-view').hidden = !isMembers;
  document.getElementById('badges-view').hidden = !isBadges;
  document.getElementById('bingo-cards-view').hidden = !isBingoCards;
  document.getElementById('avoids-view').hidden = !isAvoids;
  document.getElementById('rounds-view').hidden = !isRounds;
  document.getElementById('tickets-view').hidden = !isTickets;
  document.getElementById('settings-view').hidden = !isSettings;
  if (isRounds) void refreshRoundActionStatus();
  document.getElementById('page-card').hidden =
    isMembers || isBadges || isBingoCards || isAvoids || isRounds || isTickets || isSettings;
  selfPasswordForm.hidden = true;
  showStatus('');
  if (isMembers && !membersLoaded && !membersLoading) void loadMembers();
  if (isBadges && !badgesLoaded && !badgesLoading) void loadBadges();
  if (isBingoCards && !bingoCardsLoaded && !bingoCardsLoading) void loadBingoCards();
  if (isAvoids && !avoidsLoaded && !avoidsLoading) void loadAvoids();
  if (isSettings && !settingsLoaded && !settingsLoading) void loadSettings();
  if (isTickets && !ticketsLoaded && !ticketsLoading) void loadTickets(1);
  else if (isTickets && selectedPersonSummary) {
    if (selectedTicketSummary && !document.getElementById('ticket-detail-view').hidden) {
      void openTicket(selectedTicketSummary, { preserveScroll: true });
    } else {
      void loadPersonTickets(selectedPersonSummary);
    }
  }
});

document.querySelectorAll('[data-theme-color]').forEach((input) => {
  input.addEventListener('input', () => {
    applyThemeColors(readThemeColorsFromInputs());
    setSettingsFeedback('Previewing changes. Save colors to keep them on your account.');
  });
});
document.getElementById('save-theme-colors').addEventListener('click', () => {
  void saveThemeColors();
});
document.getElementById('reset-theme-colors').addEventListener('click', () => {
  void resetThemeColors();
});
document.getElementById('notification-sound').addEventListener('change', (event) => {
  void selectNotificationSound(event.currentTarget.value);
});
document.getElementById('preview-notification-sound').addEventListener('click', () => {
  notificationRepeatController.stop();
  notificationRepeatController.start({
    eventName: 'preview',
    soundId: selectedNotificationSoundId,
    repeat: { ...notificationSettings.repeats.alarm, enabled: false }
  });
});
document.getElementById('notification-sound-upload').addEventListener('change', (event) => {
  void uploadNotificationSound(event.currentTarget.files?.[0]);
});
document.getElementById('delete-notification-sound').addEventListener('click', () => {
  void deleteSelectedNotificationSound();
});
document.querySelectorAll('[data-notification-event]').forEach((input) => {
  input.addEventListener('change', () => {
    notificationSettings.events[input.dataset.notificationEvent] = input.checked;
    setNotificationFeedback('Unsaved changes. Save notification settings to keep them.');
  });
});
document.querySelectorAll('[data-repeat-event][data-repeat-setting]').forEach((input) => {
  input.addEventListener('change', () => {
    const eventName = input.dataset.repeatEvent;
    const setting = input.dataset.repeatSetting;
    let value;
    if (setting === 'enabled') {
      value = input.checked;
    } else if (setting === 'mode') {
      value = input.value;
    } else {
      value = Number(input.value);
      const inRange = setting === 'additionalPlays'
        ? Number.isInteger(value) && value >= 1 && value <= 10
        : Number.isInteger(value) && value >= 1 && value <= 60;
      if (!inRange) {
        setNotificationFeedback(
          setting === 'additionalPlays'
            ? 'Additional plays must be between 1 and 10.'
            : 'The delay must be between 1 and 60 seconds.',
          true
        );
        renderNotificationSettings();
        return;
      }
    }
    notificationSettings.repeats[eventName][setting] = value;
    renderNotificationSettings();
    setNotificationFeedback('Unsaved changes. Save notification settings to keep them.');
  });
});
document.getElementById('add-notification-alarm').addEventListener('click', addNotificationAlarm);
document.getElementById('notification-alarms').addEventListener('click', (event) => {
  const snoozedAlert = event.target.closest('button[data-dismiss-snoozed-event]');
  if (snoozedAlert) {
    notificationRepeatController.stop(snoozedAlert.dataset.dismissSnoozedEvent);
    return;
  }
  const button = event.target.closest('button[data-remove-alarm]');
  if (!button) return;
  notificationSettings.alarms = notificationSettings.alarms.filter((alarm) =>
    alarm.id !== button.dataset.removeAlarm
  );
  renderNotificationSettings();
  setNotificationFeedback('Alarm removed. Save notification settings to keep the change.');
});
document.getElementById('save-notification-settings').addEventListener('click', () => {
  void persistNotificationSettings();
});
document.getElementById('notification-repeat-dialog').addEventListener('cancel', (event) => {
  event.preventDefault();
});
document.getElementById('dismiss-notification-repeat').addEventListener('click', () => {
  if (activeNotificationPromptEvent) {
    notificationRepeatController.stop(activeNotificationPromptEvent);
  }
});
document.getElementById('snooze-notification-repeat').addEventListener('click', () => {
  if (activeNotificationPromptEvent) {
    notificationRepeatController.snooze(activeNotificationPromptEvent, 5 * 60 * 1000);
  }
});

function createMemberDetail(fieldName, label, value) {
  const detail = document.createElement('div');
  detail.className = 'member-detail';
  if (fieldName === 'username' || fieldName === 'nickname') {
    detail.classList.add('member-detail-editable');
  }
  const term = document.createElement('span');
  term.className = 'member-detail-label';
  term.textContent = label;
  const description = document.createElement('span');
  description.className = 'member-detail-value';
  description.dataset.memberField = fieldName;
  if (fieldName === 'streamLink' && value) {
    let url;
    try {
      url = new URL(value);
    } catch {
      url = null;
    }
    if (url && ['http:', 'https:'].includes(url.protocol)) {
      const link = document.createElement('a');
      link.href = url.href;
      link.textContent = value;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.referrerPolicy = 'no-referrer';
      link.addEventListener('click', (event) => {
        event.preventDefault();
        void window.hoedown.openExternalUrl(url.href).catch((error) => {
          showStatus(error.message || 'Could not open the stream link.');
        });
      });
      description.append(link);
    } else {
      description.textContent = value;
    }
  } else {
    description.textContent = value || '—';
  }
  detail.append(term, description);
  return detail;
}

function memberDisplayName(member) {
  return member?.nickname || member?.username || member?.discordId || 'Unknown member';
}

function formatDiscordJoinDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
}

function createMemberRelationshipLink(member, memberIds) {
  const name = memberDisplayName(member);
  if (!member?.discordId || !memberIds.has(member.discordId)) {
    return document.createTextNode(name);
  }
  const link = document.createElement('button');
  link.type = 'button';
  link.className = 'member-relationship-link';
  link.dataset.memberLink = member.discordId;
  link.textContent = name;
  link.setAttribute('aria-label', `Jump to ${name}'s member entry`);
  return link;
}

function createMemberInviteDetail(label, invitedBy, invitedMembers, memberIds) {
  const detail = document.createElement('div');
  detail.className = 'member-detail';
  const term = document.createElement('span');
  term.className = 'member-detail-label';
  term.textContent = label;
  const description = document.createElement('div');
  description.className = 'member-detail-value';

  if (label === 'Invited by') {
    if (invitedBy) description.append(createMemberRelationshipLink(invitedBy, memberIds));
    else description.textContent = '—';
  } else if (invitedMembers.length === 0) {
    description.textContent = 'None recorded';
  } else {
    const sortedInvitedMembers = invitedMembers.slice().sort((left, right) =>
      memberDisplayName(left).localeCompare(memberDisplayName(right), 'en', {
        sensitivity: 'base',
        numeric: true
      }));
    const listDetails = document.createElement('details');
    listDetails.className = 'member-invited-list';
    const summary = document.createElement('summary');
    summary.textContent = `${sortedInvitedMembers.length} member${sortedInvitedMembers.length === 1 ? '' : 's'}`;
    const list = document.createElement('ul');
    for (const invitedMember of sortedInvitedMembers) {
      const item = document.createElement('li');
      item.append(createMemberRelationshipLink(invitedMember, memberIds));
      list.append(item);
    }
    listDetails.append(summary, list);
    description.append(listDetails);
  }

  detail.append(term, description);
  return detail;
}

function createMemberProfileGroup(label, memberDetails, open = false) {
  const group = document.createElement('details');
  group.className = 'member-profile-group';
  group.open = open;
  const summary = document.createElement('summary');
  summary.textContent = label;
  const content = document.createElement('div');
  content.className = 'member-profile-group-content';
  content.append(...memberDetails);
  group.append(summary, content);
  return group;
}

function createMemberAction(label, className, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = label;
  button.addEventListener('click', action);
  return button;
}

function openMemberAppPasswordReset(member) {
  if (!member || !/^\d{17,20}$/.test(String(member.discordId || ''))) return;
  const dialog = document.getElementById('member-app-password-reset-dialog');
  const name = member.nickname || member.username || member.discordId;
  memberPasswordResetTarget = { discordId: member.discordId, name };
  document.getElementById('member-app-password-reset-title').textContent =
    'Reset Member App password?';
  document.getElementById('member-app-password-reset-message').textContent =
    `This will sign ${name} out of existing Member App sessions and generate a temporary password. ` +
    'Send it by Discord DM or a direct reply in their support ticket; do not send it as staff chat. ' +
    'They must change it when they sign in.';
  document.getElementById('member-app-password-reset-status').textContent = '';
  document.getElementById('member-app-temporary-password').value = '';
  document.getElementById('member-app-temporary-password-field').hidden = true;
  document.getElementById('confirm-member-app-password-reset').hidden = false;
  document.getElementById('confirm-member-app-password-reset').disabled = false;
  document.getElementById('copy-member-app-temporary-password').hidden = true;
  document.getElementById('close-member-app-password-reset').textContent = 'Cancel';
  if (!dialog.open) dialog.showModal();
}

function createMemberEditor(field, member, edit) {
  const detail = document.createElement('label');
  detail.className = 'member-detail';
  const term = document.createElement('span');
  term.className = 'member-detail-label';
  term.textContent = field.label;
  const input = document.createElement('input');
  input.className = 'member-edit-input';
  input.dataset.memberField = field.name;
  input.type = field.type || 'text';
  input.name = field.name;
  input.maxLength = field.maxLength;
  input.required = field.required === true;
  input.value = edit.fields[field.name] || '';
  input.disabled = edit.saving;
  input.setAttribute('aria-label', field.label);
  input.addEventListener('input', () => {
    edit.fields[field.name] = input.value;
    if (edit.conflicts.has(field.name) && input.value === (member[field.name] || '')) {
      edit.conflicts.delete(field.name);
    }
    const row = input.closest('.member-row');
    const notice = row.querySelector('.member-edit-conflict');
    notice.hidden = edit.conflicts.size === 0;
    if (!notice.hidden) notice.textContent = conflictMessage(edit);
  });
  detail.append(term, input);
  return detail;
}

function conflictMessage(edit) {
  const fields = [...edit.conflicts].map((name) =>
    editableMemberFields.find((field) => field.name === name)?.label || name
  );
  return `Updated elsewhere (${fields.join(', ')}). Your draft is preserved; saving will apply your values for those fields.`;
}

function editMemberRow(row, member) {
  memberEdits.set(member.discordId, {
    baseline: { ...member },
    fields: Object.fromEntries(editableMemberFields.map((field) => [
      field.name,
      member[field.name] || ''
    ])),
    conflicts: new Set(),
    error: '',
    saving: false
  });
  renderMembers();
  document.querySelector(
    `.member-row[data-discord-id="${CSS.escape(member.discordId)}"] .member-edit-input`
  )?.focus();
}

function mergeMemberDraft(member, updatedMember, edit) {
  if (!edit) return;
  for (const field of editableMemberFields) {
    const previousValue = edit.baseline[field.name] || '';
    const remoteValue = updatedMember[field.name] || '';
    const localValue = edit.fields[field.name] || '';
    if (remoteValue === previousValue) continue;
    if (localValue !== previousValue && localValue !== remoteValue) {
      edit.conflicts.add(field.name);
    } else {
      edit.fields[field.name] = remoteValue;
      edit.conflicts.delete(field.name);
    }
  }
  edit.baseline = { ...updatedMember };
}

function mergeMemberList(profiles) {
  const currentMembers = new Map(memberRecords.map((member) => [member.discordId, member]));
  const updatedIds = new Set();
  const nextMembers = profiles.map((profile) => {
    updatedIds.add(profile.discordId);
    const current = currentMembers.get(profile.discordId);
    mergeMemberDraft(current, profile, memberEdits.get(profile.discordId));
    return profile;
  });
  for (const member of memberRecords) {
    if (!updatedIds.has(member.discordId) && memberEdits.has(member.discordId)) {
      nextMembers.push(member);
    }
  }
  memberRecords = nextMembers.sort((a, b) =>
    (a.username || '').localeCompare(b.username || '', 'en', { sensitivity: 'base' })
  );
}

function preserveMemberDirectoryMetadata(member, previousMember) {
  return {
    ...member,
    joinedAt: previousMember?.joinedAt || null,
    gameRecords: previousMember?.gameRecords || {
      tictactoe: { wins: 0, losses: 0, ties: 0 },
      bingo: { wins: 0 }
    },
    invitedBy: previousMember?.invitedBy || null,
    invited: Array.isArray(previousMember?.invited) ? previousMember.invited : []
  };
}

function applyMemberChange(change) {
  if (!change || typeof change !== 'object') return;
  if (change.type === 'deleted' && typeof change.discordId === 'string') {
    memberChangeVersions.set(
      change.discordId,
      (memberChangeVersions.get(change.discordId) || 0) + 1
    );
    if (memberEdits.has(change.discordId)) {
      const edit = memberEdits.get(change.discordId);
      edit.error = 'This profile was removed elsewhere. Your draft is preserved, but it can no longer be saved.';
    } else {
      memberRecords = memberRecords.filter((member) => member.discordId !== change.discordId);
    }
    updateAvoidMemberOptions();
    renderMembers();
    renderRoundReplacementMembers();
    if (badgesLoaded) renderBadges();
    return;
  }
  const updatedMember = change.member;
  if (change.type !== 'updated' || !updatedMember || typeof updatedMember.discordId !== 'string') return;
  memberChangeVersions.set(
    updatedMember.discordId,
    (memberChangeVersions.get(updatedMember.discordId) || 0) + 1
  );
  const index = memberRecords.findIndex((member) => member.discordId === updatedMember.discordId);
  if (index === -1) {
    memberRecords.push(preserveMemberDirectoryMetadata(updatedMember, null));
    memberRecords.sort((a, b) =>
      (a.username || '').localeCompare(b.username || '', 'en', { sensitivity: 'base' })
    );
  } else {
    const currentMember = memberRecords[index];
    mergeMemberDraft(
      currentMember,
      updatedMember,
      memberEdits.get(updatedMember.discordId)
    );
    memberRecords[index] = preserveMemberDirectoryMetadata(updatedMember, currentMember);
  }
  updateAvoidMemberOptions();
  renderMembers();
  renderRoundReplacementMembers();
  if (badgesLoaded) renderBadges();
}

async function saveMemberRow(member) {
  const edit = memberEdits.get(member.discordId);
  const currentMember = memberRecords.find((entry) => entry.discordId === member.discordId);
  if (!edit || !currentMember || edit.saving) return;
  const fields = Object.fromEntries(editableMemberFields
    .filter((field) => (edit.fields[field.name] || '') !== (currentMember[field.name] || ''))
    .map((field) => [field.name, edit.fields[field.name] || '']));
  if (!Object.keys(fields).length) {
    memberEdits.delete(member.discordId);
    renderMembers();
    return;
  }

  const observedChangeVersion = memberChangeVersions.get(member.discordId) || 0;
  edit.saving = true;
  edit.error = '';
  renderMembers();
  try {
    const result = await window.hoedown.updateMember(member.discordId, fields);
    if (!result.ok) throw new Error(result.error || 'Could not save member changes.');
    const memberIndex = memberRecords.findIndex((entry) => entry.discordId === member.discordId);
    if (memberIndex === -1) throw new Error('The saved member is no longer in the list. Refresh and try again.');
    if ((memberChangeVersions.get(member.discordId) || 0) === observedChangeVersion) {
      memberRecords[memberIndex] = preserveMemberDirectoryMetadata(
        result.member,
        memberRecords[memberIndex]
      );
    }
    memberEdits.delete(member.discordId);
    renderMembers();
  } catch (error) {
    edit.saving = false;
    edit.error = error.message || 'Could not save member changes.';
    renderMembers();
  }
}

function formatBingoHistoryDate(value) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Unknown date';
}

function formatBingoCardDuration(elapsedMs) {
  const totalSeconds = Math.floor(elapsedMs / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) return `${totalMinutes}m ${totalSeconds % 60}s`;
  return `${Math.floor(totalMinutes / 60)}h ${totalMinutes % 60}m`;
}

function createBingoHistoryCard(card) {
  const entry = document.createElement('details');
  entry.className = 'bingo-history-entry';
  const summary = document.createElement('summary');
  const outcome = card.outcome === 'win' ? 'Bingo win' : 'Manual reset';
  summary.textContent =
    `Card ${card.cardGeneration} · ${outcome} · ${formatBingoHistoryDate(card.completedAt)}`;
  entry.append(summary);

  const cardInfo = document.createElement('p');
  cardInfo.className = 'bingo-history-card-info';
  cardInfo.textContent =
    `Started ${formatBingoHistoryDate(card.cardCreatedAt)} · Played for ${formatBingoCardDuration(card.elapsedMs)}`;
  entry.append(cardInfo);
  if (card.outcome === 'win' && Array.isArray(card.winningLine)) {
    const winningLine = document.createElement('p');
    winningLine.className = 'bingo-history-winning-line';
    winningLine.textContent = `Winning squares: ${card.winningLine.map((cell) => cell + 1).join(', ')}`;
    entry.append(winningLine);
  }

  const table = document.createElement('table');
  table.className = 'bingo-history-grid';
  table.setAttribute('aria-label', `Bingo card ${card.cardGeneration}`);
  const header = document.createElement('thead');
  const headerRow = document.createElement('tr');
  for (const letter of 'BINGO') {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = letter;
    headerRow.append(cell);
  }
  header.append(headerRow);
  table.append(header);
  const body = document.createElement('tbody');
  for (let rowIndex = 0; rowIndex < 5; rowIndex += 1) {
    const row = document.createElement('tr');
    for (let columnIndex = 0; columnIndex < 5; columnIndex += 1) {
      const index = rowIndex * 5 + columnIndex;
      const cell = document.createElement('td');
      cell.className = card.marks[index] ? 'bingo-history-cell is-marked' : 'bingo-history-cell';
      const prompt = document.createElement('span');
      prompt.textContent = card.cells[index];
      const markStatus = document.createElement('small');
      if (index === 12) {
        markStatus.textContent = 'Free space';
      } else if (card.marks[index]) {
        markStatus.textContent = `Marked · ${formatBingoHistoryDate(card.markedAt[index])}`;
      } else {
        markStatus.textContent = 'Not marked';
      }
      cell.append(prompt, markStatus);
      row.append(cell);
    }
    body.append(row);
  }
  table.append(body);
  entry.append(table);
  return entry;
}

async function loadMemberBingoCardDates(member, state) {
  if (state.loading || !state.hasMore) return;
  const offset = state.nextOffset;
  state.loading = true;
  state.error = '';
  state.render();
  try {
    const result = await window.hoedown.getMemberBingoCardHistory(
      member.discordId,
      offset
    );
    if (!result.ok) throw new Error(result.error || 'Could not load Bingo card history.');
    state.cards.push(...result.cards);
    state.nextOffset = result.nextOffset;
    state.hasMore = result.hasMore;
    state.loaded = true;
  } catch (error) {
    state.error = error.message || 'Could not load Bingo card history.';
  } finally {
    state.loading = false;
    state.render();
  }
}

function openMemberBingoCard(member, card) {
  const outcome = card.outcome === 'win' ? 'Bingo win' : 'Manual reset';
  document.getElementById('bingo-history-title').textContent =
    `Bingo card · ${member.nickname || member.username || member.discordId}`;
  document.getElementById('bingo-history-status').textContent =
    `${outcome} · ${formatBingoHistoryDate(card.completedAt)}`;
  const entry = createBingoHistoryCard(card);
  entry.open = true;
  document.getElementById('bingo-history-cards').replaceChildren(entry);
  document.getElementById('bingo-history-dialog').showModal();
}

function createMemberBingoHistoryDetail(member) {
  let state = bingoCardDateStates.get(member.discordId);
  if (!state) {
    state = {
      cards: [],
      nextOffset: 0,
      hasMore: true,
      loaded: false,
      loading: false,
      error: '',
      render: () => {}
    };
    bingoCardDateStates.set(member.discordId, state);
  }

  const detail = document.createElement('div');
  detail.className = 'member-detail';
  const term = document.createElement('span');
  term.className = 'member-detail-label';
  term.textContent = 'Bingo card history';
  const description = document.createElement('div');
  description.className = 'member-detail-value';
  const listDetails = document.createElement('details');
  listDetails.className = 'member-bingo-history-list';
  const summary = document.createElement('summary');
  const list = document.createElement('ul');
  const status = document.createElement('p');
  status.className = 'member-bingo-history-status';
  status.setAttribute('role', 'status');
  const loadMore = document.createElement('button');
  loadMore.type = 'button';
  loadMore.className = 'member-bingo-history-load-more';

  state.render = () => {
    list.replaceChildren(...state.cards.map((card) => {
      const item = document.createElement('li');
      const date = document.createElement('button');
      const outcome = card.outcome === 'win' ? 'Bingo win' : 'Manual reset';
      const completedAt = formatBingoHistoryDate(card.completedAt);
      date.type = 'button';
      date.className = 'member-relationship-link';
      date.textContent = `${completedAt} · ${outcome}`;
      date.setAttribute('aria-label', `View ${outcome.toLowerCase()} card from ${completedAt}`);
      date.addEventListener('click', () => openMemberBingoCard(member, card));
      item.append(date);
      return item;
    }));
    summary.textContent = state.cards.length
      ? `${state.cards.length}${state.hasMore ? '+' : ''} card${state.cards.length === 1 ? '' : 's'}`
      : 'Bingo cards';
    status.textContent = state.error || (state.loading
      ? state.loaded ? 'Loading older dates…' : 'Loading card dates…'
      : state.loaded && state.cards.length === 0
        ? 'No Bingo cards have been archived for this member yet.'
        : '');
    status.hidden = !status.textContent;
    loadMore.textContent = state.error
      ? state.loaded ? 'Retry older dates' : 'Retry loading dates'
      : 'Load older dates';
    loadMore.hidden = state.loading || (!state.error && (!state.loaded || !state.hasMore));
    loadMore.disabled = state.loading;
  };
  state.render();

  listDetails.addEventListener('toggle', () => {
    if (listDetails.open && !state.loaded && !state.loading) {
      void loadMemberBingoCardDates(member, state);
    }
  });
  loadMore.addEventListener('click', () => {
    void loadMemberBingoCardDates(member, state);
  });
  listDetails.append(summary, list, status, loadMore);
  description.append(listDetails);
  detail.append(term, description);
  return detail;
}

function renderMembers() {
  const list = document.getElementById('members-list');
  const state = document.getElementById('members-state');
  const query = document.getElementById('member-search').value.trim().toLowerCase();
  const sortOrder = document.getElementById('member-sort').value;
  const regionFilter = document.getElementById('member-region-filter').value;
  const scrollTop = list.scrollTop;
  const activeElement = document.activeElement;
  const activeRow = activeElement?.closest('.member-row');
  const activeDiscordId = activeRow?.dataset.discordId;
  const activeField = activeElement?.dataset.memberField;
  const activeAction = activeElement?.classList.contains('member-save-button')
    ? 'member-save-button'
    : activeElement?.classList.contains('member-cancel-button') ? 'member-cancel-button' : '';
  const selectionStart = typeof activeElement?.selectionStart === 'number' ? activeElement.selectionStart : null;
  const selectionEnd = typeof activeElement?.selectionEnd === 'number' ? activeElement.selectionEnd : null;
  list.replaceChildren();

  const compareText = (left, right) =>
    left.localeCompare(right, 'en', { sensitivity: 'base', numeric: true });
  const gameWins = (member) => {
    const ticTacToeWins = member.gameRecords?.tictactoe?.wins;
    const bingoWins = member.gameRecords?.bingo?.wins;
    return (Number.isSafeInteger(ticTacToeWins) ? ticTacToeWins : 0) +
      (Number.isSafeInteger(bingoWins) ? bingoWins : 0);
  };
  const compareSteamIds = (left, right) => {
    const first = (left || '').trim();
    const second = (right || '').trim();
    if (/^\d+$/.test(first) && /^\d+$/.test(second)) {
      const normalizedFirst = first.replace(/^0+(?=\d)/, '');
      const normalizedSecond = second.replace(/^0+(?=\d)/, '');
      return normalizedFirst.length - normalizedSecond.length ||
        normalizedFirst.localeCompare(normalizedSecond);
    }
    return compareText(first, second);
  };
  const sortedMembers = memberRecords.slice().sort((left, right) => {
    if (sortOrder.startsWith('steam-')) {
      const leftSteamId = (left.steamId || '').trim();
      const rightSteamId = (right.steamId || '').trim();
      if (!leftSteamId || !rightSteamId) {
        if (!leftSteamId && rightSteamId) return 1;
        if (leftSteamId && !rightSteamId) return -1;
      } else {
        const result = compareSteamIds(leftSteamId, rightSteamId);
        if (result) return sortOrder === 'steam-desc' ? -result : result;
      }
    }
    if (sortOrder.startsWith('games-won-')) {
      const result = gameWins(left) - gameWins(right);
      if (result) return sortOrder === 'games-won-desc' ? -result : result;
    }
    const leftName = left.nickname || left.username || left.discordId || '';
    const rightName = right.nickname || right.username || right.discordId || '';
    const result = compareText(leftName, rightName) ||
      compareText(left.username || '', right.username || '') ||
      compareText(left.discordId || '', right.discordId || '');
    return sortOrder === 'name-desc' ? -result : result;
  });
  const memberIds = new Set(sortedMembers.map((member) => member.discordId));

  for (const member of sortedMembers) {
    const edit = memberEdits.get(member.discordId);
    const username = member.username || '';
    const nickname = member.nickname || '';
    const discordId = member.discordId || '';
    const region = member.region || '';
    const steamId = member.steamId || '';
    const streamLink = member.streamLink || '';
    const ticTacToeRecord = member.gameRecords?.tictactoe || {};
    const ticTacToeStats = [
      Number.isSafeInteger(ticTacToeRecord.wins) ? ticTacToeRecord.wins : 0,
      Number.isSafeInteger(ticTacToeRecord.losses) ? ticTacToeRecord.losses : 0,
      Number.isSafeInteger(ticTacToeRecord.ties) ? ticTacToeRecord.ties : 0
    ].join('-');
    const bingoWins = Number.isSafeInteger(member.gameRecords?.bingo?.wins)
      ? member.gameRecords.bingo.wins
      : 0;
    const row = document.createElement('article');
    row.className = 'member-row';
    row.setAttribute('role', 'listitem');
    row.tabIndex = -1;
    row.dataset.region = region.trim();
    row.dataset.search = [
      username,
      nickname,
      discordId,
      region,
      steamId,
      streamLink
    ].join(' ').toLowerCase();

    const identity = document.createElement('div');
    identity.className = 'member-identity';
    const name = document.createElement('h3');
    name.textContent = nickname || username || discordId || 'Unknown member';
    const account = document.createElement('p');
    account.textContent = username ? `@${username}` : 'No username listed';
    identity.append(name, account);

    const details = document.createElement('div');
    details.className = 'member-details';
    const generalInfo = [createMemberDetail('discordId', 'Discord ID', discordId)];
    if (edit) {
      for (const field of editableMemberFields) {
        generalInfo.push(createMemberEditor(field, member, edit));
      }
    } else {
      generalInfo.push(
        createMemberDetail('region', 'Region', region),
        createMemberDetail('steamId', 'Steam ID', steamId),
        createMemberDetail('streamLink', 'Stream link', streamLink),
        createMemberDetail('nickname', 'Nickname', nickname),
        createMemberDetail('joinedAt', 'Joined Discord', formatDiscordJoinDate(member.joinedAt))
      );
    }
    const memberAppPasswordReset = document.createElement('div');
    memberAppPasswordReset.className = 'member-detail';
    const memberAppPasswordResetLabel = document.createElement('span');
    memberAppPasswordResetLabel.className = 'member-detail-label';
    memberAppPasswordResetLabel.textContent = 'Member App';
    memberAppPasswordReset.append(
      memberAppPasswordResetLabel,
      createMemberAction('Reset password', 'member-password-reset-button secondary', () =>
        openMemberAppPasswordReset(member))
    );
    generalInfo.push(memberAppPasswordReset);
    details.append(
      createMemberProfileGroup('General Info', generalInfo, Boolean(edit)),
      createMemberProfileGroup('Invite Info', [
        createMemberInviteDetail('Invited by', member.invitedBy, [], memberIds),
        createMemberInviteDetail(
          'Invited',
          null,
          Array.isArray(member.invited) ? member.invited : [],
          memberIds
        )
      ]),
      createMemberProfileGroup('Game Info', [
        createMemberDetail('tictactoeRecord', 'Tic-Tac-Toe Record (W-L-T)', ticTacToeStats),
        createMemberDetail('bingoWins', 'Bingo Wins', String(bingoWins)),
        createMemberBingoHistoryDetail(member)
      ])
      )
    const actions = document.createElement('div');
    actions.className = 'member-actions';
    actions.append(
      createMemberAction('Edit', 'member-edit-button', () => editMemberRow(row, member)),
      createMemberAction('Save', 'member-save-button', () => { void saveMemberRow(member); }),
      createMemberAction('Cancel', 'member-cancel-button secondary', () => {
        memberEdits.delete(member.discordId);
        renderMembers();
      })
    );
    actions.querySelector('.member-edit-button').hidden = Boolean(edit);
    actions.querySelector('.member-save-button').hidden = !edit;
    actions.querySelector('.member-save-button').disabled = Boolean(edit?.saving);
    actions.querySelector('.member-cancel-button').hidden = !edit;
    const editError = document.createElement('p');
    editError.className = 'member-edit-error';
    editError.setAttribute('role', 'alert');
    editError.textContent = edit?.error || '';
    editError.hidden = !edit?.error;
    const editConflict = document.createElement('p');
    editConflict.className = 'member-edit-conflict';
    editConflict.setAttribute('role', 'status');
    editConflict.hidden = !edit || edit.conflicts.size === 0;
    if (edit && edit.conflicts.size) editConflict.textContent = conflictMessage(edit);
    row.dataset.discordId = discordId;
    row.append(identity, details, actions, editError, editConflict);
    list.append(row);
  }
  list.scrollTop = scrollTop;
  if (activeDiscordId) {
    const row = [...list.children].find((item) => item.dataset.discordId === activeDiscordId);
    const focusTarget = activeField
      ? row?.querySelector(`[data-member-field="${activeField}"]`)
      : activeAction ? row?.querySelector(`.${activeAction}`) : null;
    if (focusTarget && !focusTarget.disabled && !focusTarget.hidden) {
      focusTarget.focus();
      if (selectionStart !== null && typeof focusTarget.setSelectionRange === 'function') {
        focusTarget.setSelectionRange(selectionStart, selectionEnd);
      }
    }
  }

  const visibleCount = [...list.children].filter((row) => {
    const regionMatches = regionFilter === 'all' || row.dataset.region === regionFilter;
    const visible = regionMatches && (!query || row.dataset.search.includes(query));
    row.hidden = !visible;
    return visible;
  }).length;
  const totalCount = memberRecords.length;
  const filtered = Boolean(query) || regionFilter !== 'all';
  document.getElementById('members-summary').textContent = filtered
    ? `Showing ${visibleCount} of ${totalCount} member(s)${regionFilter === 'all' ? '' : ` · Region: ${regionFilter}`}.`
    : `${totalCount} member${totalCount === 1 ? '' : 's'}.`;
  state.hidden = visibleCount > 0;
  if (totalCount === 0) state.textContent = 'No member records were found.';
  else if (filtered && visibleCount === 0) state.textContent = 'No members match the selected search and region.';
}

async function loadMembers(options = {}) {
  if (membersLoading) return;
  membersLoading = true;
  document.getElementById('add-avoid-pairing').disabled = true;
  document.getElementById('invite-button').disabled = true;
  const refreshButton = document.getElementById('refresh-members');
  const state = document.getElementById('members-state');
  refreshButton.disabled = true;
  state.hidden = false;
  state.textContent = 'Loading members…';
  document.getElementById('members-summary').textContent = 'Loading member records…';
  try {
    const result = await window.hoedown.getMembers();
    if (!result.ok) throw new Error(result.error || 'Could not load Members.');
    if (options.preserveEdits) mergeMemberList(result.members);
    else memberRecords = result.members;
    membersLoaded = true;
    updateAvoidMemberOptions();
    renderMembers();
    renderRoundReplacementMembers();
    updateTicketCreateOptions();
    if (result.truncated) {
      document.getElementById('members-summary').textContent += ' Only the first 5,000 records are shown.';
    }
  } catch (error) {
    membersLoaded = false;
    state.hidden = false;
    state.textContent = error.message || 'Could not load members.';
    document.getElementById('members-summary').textContent = 'Member records could not be loaded.';
  } finally {
    membersLoading = false;
    refreshButton.disabled = false;
    document.getElementById('invite-button').disabled =
      !membersLoaded || memberRecords.length === 0;
    document.getElementById('add-avoid-pairing').disabled =
      !membersLoaded || !memberRecords.some((member) => member.username);
    updateRoundDraftControls();
    renderRoundReplacementMembers();
    updateTicketCreateButton();
    if (memberResyncPending) {
      memberResyncPending = false;
      void loadMembers({ preserveEdits: true });
    }
  }
}

async function resyncMembers() {
  if (membersLoading) {
    memberResyncPending = true;
    return;
  }
  try {
    await loadMembers({ preserveEdits: true });
  } catch (error) {
    document.getElementById('members-state').textContent = error.message || 'Could not refresh members.';
  }
}

function confirmAvoidRemoval(avoiderName, avoidedName) {
  const dialog = document.getElementById('avoid-remove-confirmation');
  document.getElementById('avoid-remove-confirmation-message').textContent =
    `Remove ${avoidedName} from ${avoiderName}'s Avoiding list?`;
  dialog.returnValue = '';
  return new Promise((resolve, reject) => {
    const onClose = () => resolve(dialog.returnValue === 'remove');
    dialog.addEventListener('close', onClose, { once: true });
    try {
      dialog.showModal();
    } catch (error) {
      dialog.removeEventListener('close', onClose);
      reject(error);
    }
  });
}

async function removeAvoidRelationship(group, member) {
  const key = `${group.avoiderDiscordId}\0${member.discordId}`;
  if (pendingAvoidRemovals.has(key)) return;
  try {
    if (!await confirmAvoidRemoval(group.avoiderName, member.name)) return;
  } catch (error) {
    setAvoidsFeedback(error.message || 'Could not open the confirmation dialog.', true);
    return;
  }

  pendingAvoidRemovals.add(key);
  renderAvoids();
  setAvoidsFeedback(`Removing ${member.name} from ${group.avoiderName}'s Avoiding list…`);
  try {
    const result = await window.hoedown.removeAvoid({
      avoiderDiscordId: group.avoiderDiscordId,
      avoidedDiscordId: member.discordId
    });
    if (!result.ok) throw new Error(result.error || 'Could not remove the Avoid relationship.');
    avoidRecords = avoidRecords.filter((pair) =>
      pair.avoiderDiscordId !== group.avoiderDiscordId ||
      pair.avoidedDiscordId !== member.discordId);
    if (!avoidRecords.some((pair) => pair.avoiderDiscordId === group.avoiderDiscordId)) {
      editingAvoiderIds.delete(group.avoiderDiscordId);
    }
    renderAvoids();
    setAvoidsFeedback(`Removed ${member.name} from ${group.avoiderName}'s Avoiding list.`);
  } catch (error) {
    setAvoidsFeedback(error.message || 'Could not remove the Avoid relationship.', true);
  } finally {
    pendingAvoidRemovals.delete(key);
    renderAvoids();
  }
}

function renderAvoids() {
  const list = document.getElementById('avoids-list');
  const state = document.getElementById('avoids-state');
  const query = document.getElementById('avoids-search').value.trim().toLowerCase();
  const groupedByAvoider = new Map();
  for (const pair of avoidRecords) {
    let group = groupedByAvoider.get(pair.avoiderDiscordId);
    if (!group) {
      group = {
        avoiderDiscordId: pair.avoiderDiscordId,
        avoiderNickname: pair.avoiderNickname || '',
        avoiderUsername: pair.avoiderUsername || '',
        avoiderName: pair.avoiderName,
        avoidedMembers: []
      };
      groupedByAvoider.set(pair.avoiderDiscordId, group);
    }
    group.avoidedMembers.push({
      discordId: pair.avoidedDiscordId,
      nickname: pair.avoidedNickname || '',
      username: pair.avoidedUsername || '',
      name: pair.avoidedName
    });
  }
  const avoiders = [...groupedByAvoider.values()];
  for (const details of list.querySelectorAll('details[data-avoider-id]')) {
    const avoiderId = details.dataset.avoiderId;
    if (!groupedByAvoider.has(avoiderId)) {
      expandedAvoiderIds.delete(avoiderId);
    } else if (details.open) {
      expandedAvoiderIds.add(avoiderId);
    } else {
      expandedAvoiderIds.delete(avoiderId);
    }
  }
  for (const avoiderId of expandedAvoiderIds) {
    if (!groupedByAvoider.has(avoiderId)) expandedAvoiderIds.delete(avoiderId);
  }
  const matches = avoiders.filter((group) => [
    group.avoiderName,
    group.avoiderNickname,
    group.avoiderUsername,
    group.avoiderDiscordId,
    ...group.avoidedMembers.flatMap((member) => [
      member.nickname,
      member.username,
      member.name,
      member.discordId
    ])
  ].join(' ').toLowerCase().includes(query));
  list.replaceChildren();

  for (const group of matches) {
    const row = document.createElement('article');
    row.className = 'avoid-row';
    row.setAttribute('role', 'listitem');
    const isEditing = editingAvoiderIds.has(group.avoiderDiscordId);
    const avoider = document.createElement('div');
    avoider.className = 'avoid-player';
    const avoiderHeading = document.createElement('div');
    avoiderHeading.className = 'avoid-player-heading';
    const avoiderLabel = document.createElement('span');
    avoiderLabel.className = 'avoid-player-label';
    avoiderLabel.textContent = 'Avoider';
    const editButton = document.createElement('button');
    editButton.type = 'button';
    editButton.className = 'secondary icon-button avoid-edit-button';
    editButton.textContent = isEditing ? '✓' : '✎';
    editButton.setAttribute('aria-label', isEditing
      ? `Finish editing ${group.avoiderName}'s Avoids`
      : `Edit ${group.avoiderName}'s Avoids`);
    editButton.title = isEditing ? 'Done editing Avoids' : 'Edit Avoiding list';
    editButton.setAttribute('aria-pressed', String(isEditing));
    editButton.addEventListener('click', () => {
      if (isEditing) editingAvoiderIds.delete(group.avoiderDiscordId);
      else editingAvoiderIds.add(group.avoiderDiscordId);
      renderAvoids();
    });
    avoiderHeading.append(avoiderLabel, editButton);
    const avoiderName = document.createElement('strong');
    avoiderName.textContent = group.avoiderNickname || group.avoiderUsername || 'No nickname set';
    const avoiderUsername = document.createElement('small');
    avoiderUsername.textContent = group.avoiderUsername ? `@${group.avoiderUsername}` : 'No username listed';
    const avoiderId = document.createElement('small');
    avoiderId.textContent = group.avoiderDiscordId || '';
    avoider.append(avoiderHeading, avoiderName, avoiderUsername, avoiderId);

    const avoided = document.createElement('details');
    avoided.className = 'avoid-targets';
    avoided.dataset.avoiderId = group.avoiderDiscordId;
    avoided.open = expandedAvoiderIds.has(group.avoiderDiscordId);
    avoided.addEventListener('toggle', () => {
      if (avoided.open) expandedAvoiderIds.add(group.avoiderDiscordId);
      else expandedAvoiderIds.delete(group.avoiderDiscordId);
    });
    const avoidedLabel = document.createElement('summary');
    avoidedLabel.className = 'avoid-player-label avoid-targets-summary';
    avoidedLabel.textContent = `Avoiding (${group.avoidedMembers.length})`;
    const avoidedList = document.createElement('ul');
    avoidedList.className = 'avoid-target-list';
    for (const member of group.avoidedMembers) {
      const item = document.createElement('li');
      item.className = 'avoid-target-item';
      const identity = document.createElement('div');
      identity.className = 'avoid-target-identity';
      const name = document.createElement('strong');
      name.textContent = member.nickname || member.username || 'No nickname set';
      const username = document.createElement('small');
      username.textContent = member.username ? `@${member.username}` : 'No username listed';
      const discordId = document.createElement('small');
      discordId.textContent = member.discordId || '';
      identity.append(name, username, discordId);
      item.append(identity);
      if (isEditing) {
        const removeButton = document.createElement('button');
        removeButton.type = 'button';
        removeButton.className = 'avoid-remove-button';
        removeButton.textContent = '−';
        removeButton.setAttribute('aria-label', `Remove ${member.name} from ${group.avoiderName}'s Avoiding list`);
        removeButton.title = 'Remove Avoid relationship';
        removeButton.disabled = pendingAvoidRemovals.has(
          `${group.avoiderDiscordId}\0${member.discordId}`
        );
        removeButton.addEventListener('click', () => {
          void removeAvoidRelationship(group, member);
        });
        item.append(removeButton);
      }
      avoidedList.append(item);
    }
    avoided.append(avoidedLabel, avoidedList);
    row.append(avoider, avoided);
    list.append(row);
  }

  state.hidden = matches.length > 0;
  if (avoiders.length === 0) state.textContent = 'No Avoid Pairings were found.';
  else if (matches.length === 0 && query) state.textContent = 'No Avoid Pairings match your search.';
  const pairCount = avoidRecords.length;
  document.getElementById('avoids-summary').textContent = query
    ? `Showing ${matches.length} of ${avoiders.length} avoider(s) (${pairCount} pairing(s)).`
    : `${avoiders.length} avoider${avoiders.length === 1 ? '' : 's'}, ${pairCount} pairing${pairCount === 1 ? '' : 's'}.`;
}

async function loadAvoids() {
  if (avoidsLoading) return;
  avoidsLoading = true;
  const refreshButton = document.getElementById('refresh-avoids');
  const state = document.getElementById('avoids-state');
  refreshButton.disabled = true;
  state.hidden = false;
  state.textContent = 'Loading avoid relationships…';
  document.getElementById('avoids-summary').textContent = 'Loading avoid relationships…';
  try {
    const result = await window.hoedown.getAvoids();
    if (!result.ok) throw new Error(result.error || 'Could not load Avoids.');
    avoidRecords = result.pairs;
    avoidsLoaded = true;
    renderAvoids();
  } catch (error) {
    avoidsLoaded = false;
    state.hidden = false;
    state.textContent = error.message || 'Could not load avoid relationships.';
    document.getElementById('avoids-summary').textContent = 'Avoid relationships could not be loaded.';
  } finally {
    avoidsLoading = false;
    refreshButton.disabled = false;
    if (avoidsResyncPending) {
      avoidsResyncPending = false;
      void loadAvoids();
    }
  }
}

function resyncAvoids() {
  avoidsLoaded = false;
  if (avoidsLoading) {
    avoidsResyncPending = true;
    return;
  }
  if (document.querySelector('.nav-item.active')?.dataset.tab === 'avoids') {
    void loadAvoids();
  }
}

function ticketFiltersAreActive() {
  return Boolean(
    document.getElementById('ticket-search').value.trim() ||
    document.getElementById('ticket-from').value ||
    document.getElementById('ticket-to').value
  );
}

function renderTicketPeople() {
  const list = document.getElementById('tickets-list');
  const state = document.getElementById('tickets-state');
  list.replaceChildren();

  for (const person of ticketPeople) {
    const row = document.createElement('article');
    row.className = 'ticket-row';
    row.setAttribute('role', 'listitem');
    const openButton = document.createElement('button');
    openButton.className = 'ticket-open-button';
    openButton.type = 'button';
    openButton.addEventListener('click', () => { void selectTicketPerson(person); });

    const identity = document.createElement('div');
    identity.className = 'ticket-identity';
    const title = document.createElement('strong');
    title.textContent = person.username || person.userID || 'Unknown player';
    const user = document.createElement('span');
    user.textContent = `${person.userID || 'Discord ID unavailable'} · ${person.ticketCount} ticket${person.ticketCount === 1 ? '' : 's'}`;
    identity.append(title, user);

    const details = document.createElement('div');
    details.className = 'ticket-row-details';
    const latest = document.createElement('span');
    latest.textContent = `Latest: ${person.latestCreatedAt || 'Date unavailable'}`;
    const counts = document.createElement('span');
    counts.textContent = `${person.openTicketCount} open · ${person.closedTicketCount} closed`;
    details.append(latest, counts);
    openButton.append(identity, details);
    row.append(openButton);
    list.append(row);
  }

  const totalPages = Math.max(1, Math.ceil(ticketTotal / ticketPageSize));
  document.getElementById('tickets-page-label').textContent = `Page ${ticketPage} of ${totalPages}`;
  document.getElementById('tickets-previous').disabled = ticketsLoading || ticketPage <= 1;
  document.getElementById('tickets-next').disabled = ticketsLoading || ticketPage >= totalPages;
  document.getElementById('refresh-tickets').disabled = ticketsLoading;
  state.hidden = ticketPeople.length > 0 && !ticketsLoading && !ticketLoadError;
  const hasFilters = ticketFiltersAreActive();
  if (ticketsLoading) state.textContent = 'Loading ticket history…';
  else if (ticketLoadError) state.textContent = ticketLoadError;
  else if (ticketCollectionCount === 0) state.textContent = 'No ticket archive collections were found.';
  else if (ticketTotal === 0 && hasFilters) state.textContent = 'No people match your search and date filters.';
  else if (ticketTotal === 0) state.textContent = 'No people with ticket history were found.';
  else if (ticketPeople.length === 0) state.textContent = 'There are no people on this page.';

  const start = ticketTotal ? (ticketPage - 1) * ticketPageSize + 1 : 0;
  const end = Math.min(start + ticketPeople.length - 1, ticketTotal);
  document.getElementById('tickets-summary').textContent = ticketsLoading
    ? 'Loading people with ticket history…'
    : ticketLoadError
      ? 'Ticket history could not be loaded.'
      : ticketTotal
        ? `Showing ${start}–${end} of ${ticketTotal} player${ticketTotal === 1 ? '' : 's'}.`
        : ticketCollectionCount !== null
          ? hasFilters
            ? `No matches across ${ticketCollectionCount} ticket archive(s).`
            : `0 players across ${ticketCollectionCount} ticket archive(s).`
          : '0 players found.';
}

async function loadTickets(page = ticketPage) {
  const generation = ++ticketLoadGeneration;
  ticketsLoading = true;
  ticketLoadError = '';
  ticketPage = page;
  const state = document.getElementById('tickets-state');
  state.hidden = ticketPeople.length > 0;
  state.textContent = 'Loading ticket history…';
  document.getElementById('tickets-summary').textContent = 'Loading people with ticket history…';
  renderTicketPeople();
  try {
    const result = await window.hoedown.getTicketPeople({
      search: document.getElementById('ticket-search').value.trim(),
      from: document.getElementById('ticket-from').value,
      to: document.getElementById('ticket-to').value,
      page: String(page)
    });
    if (generation !== ticketLoadGeneration) return;
    if (!result.ok) throw new Error(result.error || 'Could not load ticket history.');
    ticketPeople = result.people;
    ticketTotal = result.total;
    ticketCollectionCount = Number.isSafeInteger(result.collectionCount)
      ? result.collectionCount
      : null;
    ticketPage = result.page;
    ticketPageSize = result.pageSize;
    ticketsLoaded = true;
    ticketLoadError = '';
    renderTicketPeople();
  } catch (error) {
    if (generation !== ticketLoadGeneration) return;
    ticketsLoaded = false;
    ticketLoadError = error.message || 'Could not load ticket history.';
  } finally {
    if (generation === ticketLoadGeneration) {
      ticketsLoading = false;
      renderTicketPeople();
    }
  }
}

function createTicketRow(ticket) {
  const row = document.createElement('article');
  row.className = 'ticket-row';
  row.setAttribute('role', 'listitem');
  const openButton = document.createElement('button');
  openButton.className = 'ticket-open-button';
  openButton.type = 'button';
  openButton.addEventListener('click', () => { void openTicket(ticket); });

  const identity = document.createElement('div');
  identity.className = 'ticket-identity';
  const title = document.createElement('strong');
  title.textContent = ticket.ticketID || 'Untitled ticket';
  const created = document.createElement('span');
  created.textContent = ticket.createdAt || 'Date unavailable';
  identity.append(title, created);

  const details = document.createElement('div');
  details.className = 'ticket-row-details';
  const staff = document.createElement('span');
  staff.textContent = `${ticket.staffIDs.length} staff member${ticket.staffIDs.length === 1 ? '' : 's'}`;
  const status = document.createElement('span');
  status.className = 'ticket-status';
  status.textContent = ticket.status || 'Unknown status';
  details.append(staff, status);
  openButton.append(identity, details);
  row.append(openButton);
  return row;
}

function renderPersonTickets() {
  const openList = document.getElementById('open-person-tickets');
  const closedList = document.getElementById('closed-person-tickets');
  const openState = document.getElementById('open-person-tickets-state');
  const closedState = document.getElementById('closed-person-tickets-state');
  openList.replaceChildren();
  closedList.replaceChildren();

  const openTickets = personTicketRecords.filter((ticket) =>
    typeof ticket.status === 'string' && ticket.status.toLocaleLowerCase('en') === 'open'
  );
  const closedTickets = personTicketRecords.filter((ticket) =>
    !ticket.status || ticket.status.toLocaleLowerCase('en') !== 'open'
  );
  for (const ticket of openTickets) openList.append(createTicketRow(ticket));
  for (const ticket of closedTickets) closedList.append(createTicketRow(ticket));

  document.getElementById('ticket-person-name').textContent =
    selectedPersonSummary?.username || selectedPersonSummary?.userID || 'Ticket history';
  document.getElementById('ticket-person-summary').textContent = selectedPersonSummary
    ? `${selectedPersonSummary.userID || 'Discord ID unavailable'} · ${personTicketRecords.length} ticket${personTicketRecords.length === 1 ? '' : 's'} · ${selectedPersonSummary.openTicketCount} open · ${selectedPersonSummary.closedTicketCount} closed`
    : '';
  document.getElementById('refresh-person-tickets').disabled = personTicketsLoading;

  for (const [state, records, label] of [
    [openState, openTickets, 'open tickets'],
    [closedState, closedTickets, 'closed tickets']
  ]) {
    state.hidden = records.length > 0 && !personTicketsLoading && !personTicketsError;
    if (personTicketsLoading) state.textContent = 'Loading ticket history…';
    else if (personTicketsError) state.textContent = personTicketsError;
    else state.textContent = `No ${label}.`;
  }
}

async function selectTicketPerson(person) {
  selectedPersonSummary = person;
  selectedTicketSummary = null;
  personTicketRecords = [];
  personTicketsError = '';
  personTicketsLoading = false;
  document.getElementById('ticket-list-view').hidden = true;
  document.getElementById('person-tickets-view').hidden = false;
  document.getElementById('ticket-detail-view').hidden = true;
  await loadPersonTickets(person, { preserve: false });
}

async function loadPersonTickets(person, { preserve = true } = {}) {
  if (!person) return;
  selectedPersonSummary = person;
  const generation = ++personTicketLoadGeneration;
  personTicketsLoading = true;
  personTicketsError = '';
  if (!preserve) personTicketRecords = [];
  renderPersonTickets();
  try {
    const result = await window.hoedown.getTicketsForPerson(person.personId);
    if (generation !== personTicketLoadGeneration) return;
    if (!result.ok) throw new Error(result.error || 'Could not load this ticket history.');
    personTicketRecords = result.tickets;
    const openCount = personTicketRecords.filter((ticket) =>
      ticket.status?.toLocaleLowerCase('en') === 'open'
    ).length;
    selectedPersonSummary = {
      ...selectedPersonSummary,
      ...result.person,
      ticketCount: result.total,
      openTicketCount: openCount,
      closedTicketCount: result.total - openCount
    };
    if (selectedTicketSummary) {
      selectedTicketSummary = personTicketRecords.find((ticket) =>
        ticket.collectionName === selectedTicketSummary.collectionName &&
        ticket.ticketId === selectedTicketSummary.ticketId
      ) || selectedTicketSummary;
    }
  } catch (error) {
    if (generation !== personTicketLoadGeneration) return;
    personTicketsError = error.message || 'Could not load this ticket history.';
  } finally {
    if (generation === personTicketLoadGeneration) {
      personTicketsLoading = false;
      renderPersonTickets();
    }
  }
}

function resyncTickets() {
  if (signedInPanel.hidden) return;
  if (ticketResyncTimer) clearTimeout(ticketResyncTimer);
  ticketResyncTimer = setTimeout(() => {
    ticketResyncTimer = null;
    ticketsLoaded = false;
    void loadTickets(ticketPage);
    if (!selectedPersonSummary) return;

    void loadPersonTickets(selectedPersonSummary, { preserve: true });
    const ticketsView = document.getElementById('tickets-view');
    const detailView = document.getElementById('ticket-detail-view');
    if (!ticketsView.hidden && !detailView.hidden && selectedTicketSummary) {
      void openTicket(selectedTicketSummary, { preserveScroll: true });
    }
  }, 200);
}

function resyncTicketMessage(update) {
  const collectionName = update?.collectionName;
  if (signedInPanel.hidden || typeof collectionName !== 'string' ||
      !selectedPersonSummary?.collectionNames?.includes(collectionName) ||
      ticketMessageResyncTimer) return;

  const wait = Math.max(0, 1500 - (Date.now() - lastTicketMessageRefresh));
  ticketMessageResyncTimer = setTimeout(() => {
    ticketMessageResyncTimer = null;
    lastTicketMessageRefresh = Date.now();
    if (!selectedPersonSummary?.collectionNames?.includes(collectionName)) return;

    void loadPersonTickets(selectedPersonSummary, { preserve: true });
    const ticketsView = document.getElementById('tickets-view');
    const detailView = document.getElementById('ticket-detail-view');
    if (!ticketsView.hidden && !detailView.hidden &&
        selectedTicketSummary?.collectionName === collectionName) {
      void openTicket(selectedTicketSummary, { preserveScroll: true });
    }
  }, wait);
}

function showTicketPeople() {
  ticketDetailGeneration += 1;
  personTicketLoadGeneration += 1;
  selectedPersonSummary = null;
  selectedTicketSummary = null;
  document.getElementById('ticket-detail-view').hidden = true;
  document.getElementById('person-tickets-view').hidden = true;
  document.getElementById('ticket-list-view').hidden = false;
}

function showPersonTickets() {
  ticketDetailGeneration += 1;
  selectedTicketSummary = null;
  document.getElementById('ticket-detail-view').hidden = true;
  document.getElementById('ticket-list-view').hidden = true;
  document.getElementById('person-tickets-view').hidden = false;
}

async function openTicket(ticketSummary, { preserveScroll = false } = {}) {
  selectedTicketSummary = ticketSummary;
  const generation = ++ticketDetailGeneration;
  const detailView = document.getElementById('ticket-detail-view');
  const content = document.getElementById('ticket-detail-content');
  const state = document.getElementById('ticket-detail-state');
  const chatSyncWarning = document.getElementById('ticket-chat-sync-warning');
  const replyForm = document.getElementById('ticket-reply-form');
  const replyUnavailable = document.getElementById('ticket-reply-unavailable');
  const replyStatus = document.getElementById('ticket-reply-status');
  const clearStatus = document.getElementById('ticket-clear-status');
  const closeStatus = document.getElementById('ticket-close-status');
  document.getElementById('ticket-list-view').hidden = true;
  document.getElementById('person-tickets-view').hidden = true;
  detailView.hidden = false;
  if (preserveScroll) {
    state.hidden = true;
  } else {
    content.replaceChildren();
    replyForm.hidden = true;
    replyUnavailable.hidden = true;
    document.getElementById('ticket-message-mode').value = 'reply';
    updateTicketMessageMode();
    document.getElementById('ticket-reply-input').value = '';
    replyStatus.textContent = '';
    replyStatus.dataset.error = 'false';
    chatSyncWarning.hidden = true;
    chatSyncWarning.textContent = '';
    clearStatus.hidden = true;
    clearStatus.textContent = '';
    clearStatus.dataset.error = 'false';
    closeStatus.hidden = true;
    closeStatus.textContent = '';
    closeStatus.dataset.error = 'false';
    state.hidden = false;
    state.textContent = 'Loading ticket transcript…';
  }

  try {
    const result = await window.hoedown.getTicket(
      ticketSummary.collectionName,
      ticketSummary.ticketId,
      { syncStaffChat: !preserveScroll }
    );
    if (generation !== ticketDetailGeneration) return;
    if (!result.ok) throw new Error(result.error || 'Could not load the ticket transcript.');
    const ticket = result.ticket;
    const heading = document.createElement('h2');
    heading.className = 'ticket-detail-title';
    heading.textContent = ticket.ticketID || 'Ticket transcript';
    const summary = document.createElement('p');
    summary.className = 'ticket-detail-summary muted';
    summary.textContent = `${ticket.username || 'Unknown player'}${ticket.userID ? ` · ${ticket.userID}` : ''}`;

    const metadata = document.createElement('dl');
    metadata.className = 'ticket-metadata';
    for (const [label, value] of [
      ['Status', ticket.status || 'Unknown'],
      ['Created', ticket.createdAt || 'Unknown'],
      ['Closed', ticket.closedAt || (ticket.status === 'Open' ? 'Not closed' : 'Unknown')]
    ]) {
      const entry = document.createElement('div');
      const term = document.createElement('dt');
      term.textContent = label;
      const description = document.createElement('dd');
      description.textContent = value;
      entry.append(term, description);
      metadata.append(entry);
    }

    const staffHeading = document.createElement('h3');
    staffHeading.className = 'ticket-section-title';
    staffHeading.textContent = 'Staff involved';
    const staffList = document.createElement('ul');
    staffList.className = 'ticket-staff-list';
    if (ticket.staffIDs.length) {
      for (const staffId of ticket.staffIDs) {
        const item = document.createElement('li');
        item.textContent = staffId;
        staffList.append(item);
      }
    } else {
      const item = document.createElement('li');
      item.textContent = 'No staff members recorded.';
      staffList.append(item);
    }

    const transcriptHeading = document.createElement('h3');
    transcriptHeading.className = 'ticket-section-title';
    transcriptHeading.textContent = `Transcript (${ticket.messages.length} messages)`;
    const transcript = document.createElement('ol');
    transcript.className = 'ticket-transcript';
    transcript.setAttribute('aria-label', 'Ticket messages');
    const ticketIsOpen = ticket.status?.toLocaleLowerCase('en') === 'open';
    const canReply = result.canReply === true;
    for (const message of ticket.messages) {
      const item = document.createElement('li');
      const isStaffChat = message.messageType === 'staff-chat';
      item.className = isStaffChat
        ? 'ticket-message ticket-message-staff-chat'
        : 'ticket-message';
      const messageHeader = document.createElement('header');
      const author = document.createElement('strong');
      author.textContent = message.authorName || message.authorID || 'Unknown author';
      const authorBlock = document.createElement('span');
      authorBlock.className = 'ticket-message-author';
      if (typeof message.authorAvatarUrl === 'string' &&
          /^https:\/\/cdn\.discordapp\.com\//.test(message.authorAvatarUrl)) {
        const avatar = document.createElement('img');
        avatar.className = 'ticket-message-author-avatar';
        avatar.src = message.authorAvatarUrl;
        avatar.alt = '';
        avatar.loading = 'lazy';
        authorBlock.append(avatar);
      }
      authorBlock.append(author);
      const timestamp = document.createElement('time');
      timestamp.textContent = message.timestamp || 'Time unavailable';
      messageHeader.append(authorBlock, timestamp);
      const authorId = document.createElement('small');
      authorId.textContent = message.authorID?.startsWith('app:')
        ? 'App account'
        : message.authorID ? `Discord ID: ${message.authorID}` : '';
      if (isStaffChat) {
        const messageType = document.createElement('small');
        messageType.className = 'ticket-message-type';
        messageType.textContent = 'Staff chat · not sent to the member';
        item.append(messageHeader, authorId, messageType);
      } else {
        item.append(messageHeader, authorId);
      }
      const body = document.createElement('p');
      body.className = 'ticket-message-content';
      body.textContent = message.content || '[No message content]';
      item.append(body);
      if (message.editedByName) {
        const editNote = document.createElement('small');
        editNote.className = 'ticket-message-edit-note';
        const editedAt = message.editedAt ? new Date(message.editedAt) : null;
        const editTime = editedAt && !Number.isNaN(editedAt.getTime())
          ? ` · ${editedAt.toLocaleString('en-US', {
            timeZone: 'America/New_York',
            timeZoneName: 'short'
          })}`
          : '';
        editNote.textContent = `Last edited by ${message.editedByName}${editTime}`;
        item.append(editNote);
      }
      if (ticketIsOpen && canReply && message.canEdit === true && message.mirrorMessageID) {
        const actions = document.createElement('div');
        actions.className = 'ticket-message-actions';
        const editButton = document.createElement('button');
        editButton.type = 'button';
        editButton.className = 'secondary ticket-message-edit';
        editButton.textContent = 'Edit reply';
        const editor = document.createElement('form');
        editor.className = 'ticket-message-editor';
        editor.hidden = true;
        const editInput = document.createElement('textarea');
        editInput.maxLength = 1800;
        editInput.rows = 3;
        editInput.required = true;
        editInput.value = message.content || '';
        const editActions = document.createElement('div');
        editActions.className = 'ticket-message-editor-actions';
        const editStatus = document.createElement('p');
        editStatus.className = 'ticket-message-editor-status';
        editStatus.setAttribute('role', 'status');
        editStatus.setAttribute('aria-live', 'polite');
        const saveButton = document.createElement('button');
        saveButton.type = 'submit';
        saveButton.textContent = 'Save edit';
        const cancelButton = document.createElement('button');
        cancelButton.type = 'button';
        cancelButton.className = 'secondary';
        cancelButton.textContent = 'Cancel';
        editActions.append(saveButton, cancelButton);
        editor.append(editInput, editActions, editStatus);
        editButton.addEventListener('click', () => {
          editor.hidden = false;
          editButton.hidden = true;
          editInput.focus();
        });
        cancelButton.addEventListener('click', () => {
          editInput.value = message.content || '';
          editStatus.textContent = '';
          editStatus.dataset.error = 'false';
          editor.hidden = true;
          editButton.hidden = false;
        });
        editor.addEventListener('submit', async (event) => {
          event.preventDefault();
          const replyText = editInput.value.trim();
          if (!replyText) {
            editStatus.dataset.error = 'true';
            editStatus.textContent = 'A reply cannot be empty.';
            return;
          }
          saveButton.disabled = true;
          cancelButton.disabled = true;
          editInput.disabled = true;
          editStatus.dataset.error = 'false';
          editStatus.textContent = 'Updating Discord messages…';
          try {
            const result = await window.hoedown.editTicketReply({
              collectionName: ticketSummary.collectionName,
              ticketId: ticketSummary.ticketId,
              mirrorMessageID: message.mirrorMessageID,
              replyText
            });
            if (!result.ok) {
              editStatus.dataset.error = 'true';
              editStatus.textContent = result.error || 'Could not edit this reply.';
              return;
            }
            if (selectedTicketSummary?.collectionName === ticketSummary.collectionName &&
                selectedTicketSummary?.ticketId === ticketSummary.ticketId &&
                !document.getElementById('ticket-detail-view').hidden) {
              void openTicket(ticketSummary, { preserveScroll: true });
            }
          } catch (error) {
            editStatus.dataset.error = 'true';
            editStatus.textContent = error.message || 'Could not edit this reply.';
          } finally {
            saveButton.disabled = false;
            cancelButton.disabled = false;
            editInput.disabled = false;
          }
        });
        actions.append(editButton, editor);
        item.append(actions);
      }
      transcript.append(item);
    }
    const previousScrollTop = detailView.scrollTop;
    const wasAtBottom = detailView.scrollHeight - detailView.clientHeight - previousScrollTop <= 32;
    state.hidden = true;
    replyForm.hidden = !ticketIsOpen || !canReply;
    replyUnavailable.hidden = !ticketIsOpen || canReply;
    chatSyncWarning.hidden = !result.syncWarning;
    chatSyncWarning.textContent = result.syncWarning || '';
    content.replaceChildren(heading, summary, metadata, staffHeading, staffList, transcriptHeading, transcript);
    if (preserveScroll) {
      const maxScrollTop = Math.max(0, detailView.scrollHeight - detailView.clientHeight);
      detailView.scrollTop = wasAtBottom ? maxScrollTop : Math.min(previousScrollTop, maxScrollTop);
    }
  } catch (error) {
    if (generation !== ticketDetailGeneration) return;
    state.hidden = false;
    state.textContent = error.message || 'Could not load the ticket transcript.';
  }
}

function memberPickerLabel(member) {
  const name = member.nickname || member.username || member.discordId || 'Unknown member';
  const account = member.username ? `@${member.username}` : member.discordId;
  return `${name} — ${account}`;
}

function getSelectedTicketCreateMember() {
  const value = document.getElementById('ticket-create-member').value.trim();
  return memberRecords.find((member) =>
    /^\d{17,20}$/.test(member.discordId || '') &&
    member.username &&
    memberPickerLabel(member) === value
  ) || null;
}

function updateTicketCreateOptions() {
  const datalist = document.getElementById('ticket-create-options');
  if (!datalist) return;
  const options = memberRecords
    .filter((member) => /^\d{17,20}$/.test(member.discordId || '') && member.username)
    .map((member) => {
      const option = document.createElement('option');
      option.value = memberPickerLabel(member);
      return option;
    });
  datalist.replaceChildren(...options);
  updateTicketCreateButton();
}

function updateTicketCreateButton() {
  const button = document.getElementById('ticket-create-submit');
  if (button) {
    button.disabled = !membersLoaded || ticketCreatePending || !getSelectedTicketCreateMember();
  }
}

function confirmTicketCreate(memberName) {
  const dialog = document.getElementById('ticket-create-confirmation');
  document.getElementById('ticket-create-confirmation-message').textContent =
    `Open a new support ticket for ${memberName}? This creates a private staff channel and sends the member a DM that support has contacted them.`;
  dialog.returnValue = '';
  return new Promise((resolve, reject) => {
    const onClose = () => resolve(dialog.returnValue === 'open');
    dialog.addEventListener('close', onClose, { once: true });
    try {
      dialog.showModal();
    } catch (error) {
      dialog.removeEventListener('close', onClose);
      reject(error);
    }
  });
}

function getSelectedRoundUnoptInMember() {
  const value = document.getElementById('round-unoptin-member').value.trim();
  return memberRecords.find((member) =>
    /^\d{17,20}$/.test(member.discordId || '') &&
    member.username &&
    memberPickerLabel(member) === value
  ) || null;
}

function updateRoundUnoptInOptions() {
  const datalist = document.getElementById('round-unoptin-options');
  if (!datalist) return;
  const options = memberRecords
    .filter((member) => /^\d{17,20}$/.test(member.discordId || '') && member.username)
    .map((member) => {
      const option = document.createElement('option');
      option.value = memberPickerLabel(member);
      return option;
    });
  datalist.replaceChildren(...options);
  const tempVcDatalist = document.getElementById('temp-vc-member-options');
  if (tempVcDatalist) {
    tempVcDatalist.replaceChildren(...options.map((option) => option.cloneNode(true)));
  }
  updateRoundUnoptInButton();
  updateTempVcControls();
}

function updateRoundUnoptInButton() {
  const openButton = document.getElementById('open-round-unoptin');
  if (openButton) openButton.disabled = !membersLoaded || roundUnoptInPending;
  const removeButton = document.getElementById('round-unoptin-submit');
  if (removeButton) {
    removeButton.disabled = !membersLoaded || roundUnoptInPending || !getSelectedRoundUnoptInMember();
  }
}

function getTempVcMemberSelection() {
  const selectedMembers = [];
  let hasInvalidEntry = false;
  document.querySelectorAll('[data-temp-vc-member]').forEach((input) => {
    const value = input.value.trim();
    if (!value) return;
    const member = memberRecords.find((candidate) =>
      /^\d{17,20}$/.test(candidate.discordId || '') &&
      candidate.username &&
      memberPickerLabel(candidate) === value
    );
    if (member) selectedMembers.push(member);
    else hasInvalidEntry = true;
  });
  const ids = selectedMembers.map((member) => member.discordId);
  const hasDuplicates = new Set(ids).size !== ids.length;
  return {
    valid: !hasInvalidEntry && !hasDuplicates,
    ids,
    error: hasDuplicates
      ? 'Select each member only once.'
      : hasInvalidEntry
        ? 'Choose each member from the search suggestions.'
        : ''
  };
}

function updateTempVcControls() {
  const openButton = document.getElementById('open-temp-vc');
  if (!openButton) return;
  openButton.disabled = !membersLoaded || tempVcPending;
  const channelSelect = document.getElementById('temp-vc-channel');
  const submitButton = document.getElementById('submit-temp-vc');
  const memberSelection = getTempVcMemberSelection();
  submitButton.disabled = tempVcPending || !membersLoaded ||
    !channelSelect.value || !memberSelection.valid;
  document.getElementById('close-temp-vc').disabled = tempVcPending;
}

function updateHoedownResetControls() {
  const openButton = document.getElementById('open-hoedown-reset');
  const confirmButton = document.getElementById('confirm-hoedown-reset');
  if (!openButton || !confirmButton) return;
  openButton.disabled = hoedownResetPending;
  confirmButton.disabled = hoedownResetPending ||
    !hoedownResetImpactId ||
    !document.getElementById('hoedown-reset-password').value;
  document.getElementById('cancel-hoedown-reset').disabled = hoedownResetPending;
}

async function openHoedownResetDialog() {
  const dialog = document.getElementById('hoedown-reset-dialog');
  const impactList = document.getElementById('hoedown-reset-impact');
  const impactState = document.getElementById('hoedown-reset-impact-state');
  const dialogStatus = document.getElementById('hoedown-reset-dialog-status');
  const passwordInput = document.getElementById('hoedown-reset-password');
  const status = document.getElementById('hoedown-reset-status');
  hoedownResetImpactId = '';
  passwordInput.value = '';
  impactList.replaceChildren();
  impactState.dataset.error = 'false';
  impactState.textContent = 'Loading reset impact…';
  dialogStatus.dataset.error = 'false';
  dialogStatus.textContent = '';
  status.hidden = true;
  updateHoedownResetControls();
  try {
    dialog.showModal();
  } catch (error) {
    status.hidden = false;
    status.dataset.error = 'true';
    status.textContent = error.message || 'Could not open Hoedown Reset confirmation.';
    return;
  }

  try {
    const result = await window.hoedown.getHoedownResetImpact();
    if (!result.ok) throw new Error(result.error || 'Could not load Hoedown Reset impact.');
    if (typeof result.impactId !== 'string' || !/^[a-f0-9]{64}$/.test(result.impactId) ||
        !Array.isArray(result.actions) ||
        result.actions.some((action) => !action || typeof action.description !== 'string')) {
      throw new Error('The service returned an invalid Hoedown Reset impact.');
    }
    hoedownResetImpactId = result.impactId;
    result.actions.forEach((action) => {
      const item = document.createElement('li');
      item.textContent = action.description;
      impactList.append(item);
    });
    if (result.actions.length) {
      impactState.textContent = `${result.actions.length} configured action(s) will run:`;
    } else {
      impactState.dataset.error = 'true';
      impactState.textContent = 'No reset actions are currently enabled. Nothing can be run.';
    }
    updateHoedownResetControls();
  } catch (error) {
    impactState.dataset.error = 'true';
    impactState.textContent = error.message || 'Could not load Hoedown Reset impact.';
  }
}

async function openTempVcDialog() {
  if (!membersLoaded && !membersLoading) await loadMembers();
  if (!membersLoaded) {
    const status = document.getElementById('temp-vc-status');
    status.hidden = false;
    status.dataset.error = 'true';
    status.textContent = 'Could not load Members; refresh the Members list and try again.';
    return;
  }

  const dialog = document.getElementById('temp-vc-dialog');
  const channelSelect = document.getElementById('temp-vc-channel');
  const dialogStatus = document.getElementById('temp-vc-dialog-status');
  document.getElementById('temp-vc-status').hidden = true;
  dialogStatus.dataset.error = 'false';
  dialogStatus.textContent = 'Loading configured voice channels…';
  channelSelect.replaceChildren(new Option('Loading configured channels…', ''));
  channelSelect.disabled = true;
  updateTempVcControls();
  try {
    if (!dialog.open) dialog.showModal();
  } catch (error) {
    const status = document.getElementById('temp-vc-status');
    status.hidden = false;
    status.dataset.error = 'true';
    status.textContent = error.message || 'Could not open Temporary Voice Chat.';
    return;
  }

  try {
    const result = await window.hoedown.getTempVcChannels();
    if (!result.ok) throw new Error(result.error || 'Could not load configured voice channels.');
    if (!Array.isArray(result.channels) ||
        result.channels.some((channel) =>
          !channel || typeof channel.key !== 'string' || typeof channel.name !== 'string')) {
      throw new Error('The service returned an invalid voice-channel list.');
    }
    channelSelect.replaceChildren(new Option('Choose a voice channel…', ''));
    result.channels.forEach((channel) => {
      const option = new Option(channel.name, channel.key);
      channelSelect.append(option);
    });
    channelSelect.disabled = result.channels.length === 0;
    dialogStatus.dataset.error = result.channels.length ? 'false' : 'true';
    dialogStatus.textContent = result.channels.length
      ? 'Choose a channel and up to three different members.'
      : 'No configured voice channels are available.';
    updateTempVcControls();
  } catch (error) {
    dialogStatus.dataset.error = 'true';
    dialogStatus.textContent = error.message || 'Could not load configured voice channels.';
  }
}

function confirmRoundUnoptIn(memberName) {
  const dialog = document.getElementById('round-unoptin-confirmation');
  document.getElementById('round-unoptin-confirmation-message').textContent =
    `Remove ${memberName} from all Opt-In rounds? This removes their reactions from every round time slot.`;
  dialog.returnValue = '';
  return new Promise((resolve, reject) => {
    const onClose = () => resolve(dialog.returnValue === 'remove');
    dialog.addEventListener('close', onClose, { once: true });
    try {
      dialog.showModal();
    } catch (error) {
      dialog.removeEventListener('close', onClose);
      reject(error);
    }
  });
}

function updateAvoidMemberOptions() {
  const datalist = document.getElementById('avoid-member-options');
  if (!datalist) return;
  const options = memberRecords
    .filter((member) => member.username)
    .map((member) => {
    const option = document.createElement('option');
      option.value = memberPickerLabel(member);
      return option;
    });
  datalist.replaceChildren(...options);
  const addButton = document.getElementById('add-avoid-pairing');
  if (addButton) addButton.disabled = !membersLoaded || options.length === 0;
  updateRoundUnoptInOptions();
}

function createAvoidTargetField(index) {
  const row = document.createElement('div');
  row.className = 'avoid-target-row';
  const label = document.createElement('label');
  label.className = 'avoid-target-label';
  label.htmlFor = `avoid-target-${index}`;
  label.textContent = 'Avoiding';
  const inputRow = document.createElement('div');
  inputRow.className = 'avoid-target-input-row';
  if (index === 0) inputRow.classList.add('single');
  const input = document.createElement('input');
  input.id = `avoid-target-${index}`;
  input.className = 'avoid-member-input';
  input.type = 'text';
  input.setAttribute('list', 'avoid-member-options');
  input.placeholder = 'Search Members…';
  input.autocomplete = 'off';
  input.addEventListener('input', () => setAvoidsFeedback(''));

  if (index > 0) {
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'secondary avoid-target-remove';
    action.textContent = '−';
    action.setAttribute('aria-label', 'Remove this Avoiding member');
    action.title = 'Remove this Avoiding member';
    action.addEventListener('click', () => row.remove());
    inputRow.append(input, action);
  } else {
    inputRow.append(input);
  }
  row.append(label, inputRow);
  return row;
}

function addAvoidTargetField() {
  const index = avoidTargetFieldId++;
  document.getElementById('avoid-target-fields').append(createAvoidTargetField(index));
}

function resetAvoidPairingForm() {
  const form = document.getElementById('avoid-pairing-form');
  if (!form) return;
  form.hidden = true;
  document.getElementById('avoid-avoider').value = '';
  document.getElementById('avoid-target-fields').replaceChildren();
  avoidTargetFieldId = 0;
  addAvoidTargetField();
  setAvoidsFeedback('');
}

function resolveMemberPicker(value) {
  const normalizedValue = value.trim();
  return memberRecords.find((member) => memberPickerLabel(member) === normalizedValue);
}

document.getElementById('confirm-avoid-remove').addEventListener('click', () => {
  const dialog = document.getElementById('avoid-remove-confirmation');
  dialog.returnValue = 'remove';
  dialog.close();
});
document.getElementById('cancel-avoid-remove').addEventListener('click', () => {
  const dialog = document.getElementById('avoid-remove-confirmation');
  dialog.returnValue = 'cancel';
  dialog.close();
});

document.getElementById('add-avoid-pairing').addEventListener('click', () => {
  if (!membersLoaded || !memberRecords.some((member) => member.username)) {
    setAvoidsFeedback('Load registered Members before creating an Avoid Pairing.', true);
    return;
  }
  resetAvoidPairingForm();
  document.getElementById('avoid-pairing-form').hidden = false;
  document.getElementById('avoid-avoider').focus();
});

document.getElementById('cancel-avoid-pairing').addEventListener('click', resetAvoidPairingForm);
document.getElementById('add-avoid-target').addEventListener('click', addAvoidTargetField);
document.getElementById('avoid-avoider').addEventListener('input', () => setAvoidsFeedback(''));
document.getElementById('avoid-pairing-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const avoider = resolveMemberPicker(document.getElementById('avoid-avoider').value);
  const targetInputs = [...document.querySelectorAll('#avoid-target-fields .avoid-member-input')];
  const targets = targetInputs.map((input) => resolveMemberPicker(input.value));
  if (!avoider || targets.some((member) => !member)) {
    setAvoidsFeedback('Choose each member from the search suggestions.', true);
    return;
  }
  const targetIds = targets.map((member) => member.discordId);
  if (targetIds.includes(avoider.discordId)) {
    setAvoidsFeedback('The Avoider cannot also be selected as an Avoiding member.', true);
    return;
  }
  if (new Set(targetIds).size !== targetIds.length) {
    setAvoidsFeedback('Each Avoiding member can be selected only once.', true);
    return;
  }

  const saveButton = document.getElementById('save-avoid-pairing');
  saveButton.disabled = true;
  setAvoidsFeedback('Saving Avoid Pairing…');
  try {
    const result = await window.hoedown.createAvoids({
      avoiderDiscordId: avoider.discordId,
      avoidedDiscordIds: targetIds
    });
    if (!result.ok) throw new Error(result.error || 'Could not save the Avoid Pairing.');
    resetAvoidPairingForm();
    setAvoidsFeedback(`Saved ${result.mongodb.relationshipCount} Avoid relationship(s) to MongoDB.`);
    avoidsLoaded = false;
    await loadAvoids();
  } catch (error) {
    setAvoidsFeedback(error.message || 'Could not save the Avoid Pairing.', true);
  } finally {
    saveButton.disabled = false;
  }
});

document.getElementById('member-search').addEventListener('input', renderMembers);
document.getElementById('member-sort').addEventListener('change', renderMembers);
document.getElementById('member-region-filter').addEventListener('change', renderMembers);
document.getElementById('members-list').addEventListener('click', (event) => {
  const link = event.target.closest('button[data-member-link]');
  if (!link || !memberRecords.some((member) => member.discordId === link.dataset.memberLink)) return;
  document.getElementById('member-search').value = '';
  document.getElementById('member-region-filter').value = 'all';
  renderMembers();
  const targetRow = [...document.querySelectorAll('#members-list .member-row')]
    .find((row) => row.dataset.discordId === link.dataset.memberLink);
  if (!targetRow) return;
  targetRow.focus({ preventScroll: true });
  targetRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
});
document.getElementById('close-bingo-history').addEventListener('click', () => {
  document.getElementById('bingo-history-dialog').close();
});
document.getElementById('close-member-app-password-reset').addEventListener('click', () => {
  document.getElementById('member-app-password-reset-dialog').close();
});
document.getElementById('member-app-password-reset-dialog').addEventListener('close', () => {
  document.getElementById('member-app-temporary-password').value = '';
  document.getElementById('member-app-temporary-password-field').hidden = true;
  document.getElementById('copy-member-app-temporary-password').hidden = true;
  memberPasswordResetTarget = null;
  memberPasswordResetPending = false;
});
document.getElementById('member-app-password-reset-dialog').addEventListener('cancel', (event) => {
  if (memberPasswordResetPending) event.preventDefault();
});
document.getElementById('confirm-member-app-password-reset').addEventListener('click', async (event) => {
  if (!memberPasswordResetTarget || memberPasswordResetPending) return;
  const button = event.currentTarget;
  const closeButton = document.getElementById('close-member-app-password-reset');
  const statusElement = document.getElementById('member-app-password-reset-status');
  memberPasswordResetPending = true;
  button.disabled = true;
  closeButton.disabled = true;
  statusElement.textContent = 'Resetting the password and revoking existing sessions…';
  try {
    const result = await window.hoedown.resetMemberAppPassword(memberPasswordResetTarget.discordId);
    if (!result.ok) throw new Error(result.error || 'Could not reset the Member App password.');
    if (typeof result.temporaryPassword !== 'string' || result.temporaryPassword.length !== 24) {
      throw new Error('The service returned an invalid temporary password.');
    }
    document.getElementById('member-app-temporary-password').value = result.temporaryPassword;
    document.getElementById('member-app-temporary-password-field').hidden = false;
    document.getElementById('copy-member-app-temporary-password').hidden = false;
    button.hidden = true;
    closeButton.textContent = 'Close';
    document.getElementById('member-app-password-reset-title').textContent = 'Temporary password ready';
    statusElement.textContent = result.auditLogged
      ? 'Copy this password and send it by Discord DM or a member-facing reply in their support ticket. It is shown only once.'
      : 'Password reset, but the audit record could not be saved. Copy this password and send it by Discord DM or a member-facing reply in their support ticket.';
  } catch (error) {
    statusElement.textContent = error.message || 'Could not reset the Member App password.';
    button.disabled = false;
  } finally {
    memberPasswordResetPending = false;
    closeButton.disabled = false;
  }
});
document.getElementById('copy-member-app-temporary-password').addEventListener('click', async () => {
  const password = document.getElementById('member-app-temporary-password').value;
  const statusElement = document.getElementById('member-app-password-reset-status');
  try {
    const result = await window.hoedown.copyMemberAppPassword(password);
    if (!result.ok) throw new Error(result.error || 'Could not copy the temporary password.');
    statusElement.textContent =
      'Copied. Send it by Discord DM or a member-facing reply in their support ticket; do not send it as staff chat.';
  } catch (error) {
    statusElement.textContent = error.message || 'Could not copy the temporary password.';
  }
});
document.getElementById('refresh-members').addEventListener('click', () => {
  membersLoaded = false;
  void loadMembers({ preserveEdits: true });
});
document.getElementById('invite-button').addEventListener('click', () => {
  const dialog = document.getElementById('invite-dialog');
  const message = document.getElementById('invite-message');
  const field = document.getElementById('invite-field');
  const requesterField = document.getElementById('alert-me-requester-field');
  const requesterInput = document.getElementById('alert-me-requester');
  const requesterOptions = document.getElementById('alert-me-requester-options');
  const roleField = document.getElementById('alert-me-role-field');
  const roleSelect = document.getElementById('alert-me-role');
  const copyButton = document.getElementById('copy-invite');
  const createButton = document.getElementById('create-invite');
  const linkInput = document.getElementById('invite-link');
  const requesterMembers = memberRecords
    .filter((member) => /^\d{17,20}$/.test(String(member.discordId || '')))
    .sort((left, right) =>
    (left.nickname || left.username || left.discordId || '')
      .localeCompare(right.nickname || right.username || right.discordId || '', 'en', {
        sensitivity: 'base',
        numeric: true
      }));
  requesterOptions.replaceChildren(
    ...requesterMembers.map((member) => new Option(memberPickerLabel(member)))
  );
  requesterInput.value = '';
  requesterInput.disabled = requesterMembers.length === 0;
  roleSelect.value = 'alert-me';
  roleSelect.disabled = false;
  requesterField.hidden = false;
  roleField.hidden = false;
  field.hidden = true;
  copyButton.hidden = true;
  createButton.hidden = false;
  createButton.disabled = requesterMembers.length === 0;
  document.getElementById('close-invite').textContent = 'Cancel';
  document.getElementById('invite-title').textContent = 'Create invite';
  message.textContent = requesterMembers.length
    ? 'Select the requesting member and the role this invite should grant.'
    : 'No member records are available. Refresh the Members list and try again.';
  linkInput.value = '';
  if (!dialog.open) dialog.showModal();
});

document.getElementById('create-invite').addEventListener('click', async (event) => {
  const button = document.getElementById('invite-button');
  const createButton = event.currentTarget;
  const dialog = document.getElementById('invite-dialog');
  const message = document.getElementById('invite-message');
  const requesterField = document.getElementById('alert-me-requester-field');
  const requesterInput = document.getElementById('alert-me-requester');
  const requesterOptions = document.getElementById('alert-me-requester-options');
  const roleField = document.getElementById('alert-me-role-field');
  const roleSelect = document.getElementById('alert-me-role');
  const field = document.getElementById('invite-field');
  const copyButton = document.getElementById('copy-invite');
  const closeButton = document.getElementById('close-invite');
  const linkInput = document.getElementById('invite-link');
  const selectedMember = resolveMemberPicker(requesterInput.value);
  const selectedRoleChoice = roleSelect.value;
  const selectedRoleName = roleSelect.selectedOptions[0]?.textContent || 'selected role';
  if (!selectedMember) {
    message.textContent = 'Choose the requesting member from the search suggestions.';
    requesterInput.focus();
    return;
  }
  if (!['alert-me', 'fill-in'].includes(selectedRoleChoice)) {
    message.textContent = 'Select either the Alert Me! or Fill In role.';
    roleSelect.focus();
    return;
  }
  const selectedMemberId = selectedMember.discordId;
  const selectedMemberName = selectedMember?.nickname || selectedMember?.username || selectedMemberId;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  requesterInput.disabled = true;
  roleSelect.disabled = true;
  createButton.disabled = true;
  closeButton.disabled = true;
  document.getElementById('invite-title').textContent = 'Creating invite';
  message.textContent = 'Please wait while the invite is created and tracking is saved…';

  try {
    const result = await window.hoedown.createInvite(selectedMemberId, selectedRoleChoice);
    if (!result.ok) throw new Error(result.error || 'Could not create the invite.');
    linkInput.value = result.inviteUrl;
    requesterField.hidden = true;
    roleField.hidden = true;
    field.hidden = false;
    copyButton.hidden = false;
    createButton.hidden = true;
    closeButton.textContent = 'Close';
    document.getElementById('invite-title').textContent = 'Invite ready';
    message.textContent = result.auditLogged
      ? `Invite for a request from ${selectedMemberName} is ready. It grants ${selectedRoleName}, is intended for 1 join, and the bot removes it after the first matched join.`
      : `Invite for a request from ${selectedMemberName} is ready and grants ${selectedRoleName}. Tracking is saved, but its admin audit record could not be saved.`;
  } catch (error) {
    document.getElementById('invite-title').textContent = 'Could not create invite';
    message.textContent = error.message || 'Could not create the invite.';
  } finally {
    button.disabled = false;
    button.removeAttribute('aria-busy');
    createButton.disabled = requesterOptions.options.length === 0;
    requesterInput.disabled = false;
    roleSelect.disabled = false;
    closeButton.disabled = false;
  }
});
document.getElementById('copy-invite').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const message = document.getElementById('invite-message');
  button.disabled = true;
  try {
    const result = await window.hoedown.copyInviteLink(
      document.getElementById('invite-link').value
    );
    if (!result.ok) throw new Error(result.error || 'Could not copy the invite link.');
    message.textContent = 'Invite link copied. It expires in 24 hours and the bot removes it after the first join is announced.';
  } catch (error) {
    message.textContent = error.message || 'Could not copy the invite link.';
  } finally {
    button.disabled = false;
  }
});
document.getElementById('close-invite').addEventListener('click', () => {
  document.getElementById('invite-dialog').close();
});
document.getElementById('invite-dialog').addEventListener('cancel', (event) => {
  if (document.getElementById('invite-button').disabled) event.preventDefault();
});
function renderMessageRoleOptions(roles) {
  const container = document.getElementById('message-role-options');
  container.replaceChildren(...roles.map((role) => {
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = role.id;
    checkbox.dataset.roleName = role.name.toLowerCase();
    const name = document.createElement('span');
    name.textContent = role.name;
    label.append(checkbox, name);
    return label;
  }));
}

function renderMessageChannels(channels, selectedId = '') {
  const channelSelect = document.getElementById('message-channel');
  channelSelect.replaceChildren(
    new Option('Choose a text channel…', ''),
    ...channels.map((channel) => new Option(channel.name, channel.id))
  );
  if (selectedId && channels.some((channel) => channel.id === selectedId)) {
    channelSelect.value = selectedId;
  }
}

function updateMessageSendButton() {
  const action = document.getElementById('message-action').value;
  const isEditing = action === 'edit';
  document.getElementById('message-send').textContent =
    isEditing ? 'Update message' : 'Send message';
  document.getElementById('message-edit-summary').hidden = !isEditing || !selectedMessageId;
  document.getElementById('message-edit-summary').textContent = selectedMessageId
    ? `Editing message ${selectedMessageId}`
    : '';
  document.getElementById('message-change-id').hidden = !isEditing || !selectedMessageId;
  document.getElementById('message-send').disabled =
    messageComposerBusy || !document.getElementById('message-channel').value;
  const selectedChannel = messageComposerOptions?.channels.find((channel) =>
    channel.id === document.getElementById('message-channel').value);
  document.getElementById('message-delete-channel').disabled =
    messageComposerBusy || selectedChannel?.saved !== true;
}

function openMessageIdDialog() {
  const idDialog = document.getElementById('message-id-dialog');
  document.getElementById('message-id-input').value = selectedMessageId;
  document.getElementById('message-id-status').textContent = '';
  messageIdBeforeDialog = selectedMessageId;
  if (!idDialog.open) idDialog.showModal();
  document.getElementById('message-id-input').focus();
}

function cancelMessageIdDialog() {
  document.getElementById('message-id-dialog').close();
  selectedMessageId = messageIdBeforeDialog;
  if (!selectedMessageId) document.getElementById('message-action').value = 'send';
  updateMessageSendButton();
}

document.getElementById('message-button').addEventListener('click', async () => {
  if (messageComposerBusy) return;
  const dialog = document.getElementById('message-compose-dialog');
  const statusElement = document.getElementById('message-compose-status');
  const channelSelect = document.getElementById('message-channel');
  const actionSelect = document.getElementById('message-action');
  const sendButton = document.getElementById('message-send');
  const addChannelButton = document.getElementById('message-add-channel');
  document.getElementById('message-title').value = '';
  document.getElementById('message-description').value = '';
  document.getElementById('message-color').value = 'Gray';
  document.getElementById('message-role-search').value = '';
  document.getElementById('message-images').value = '';
  document.getElementById('message-text-file').value = '';
  document.getElementById('message-role-options').replaceChildren();
  selectedMessageId = '';
  messageIdBeforeDialog = '';
  actionSelect.value = 'send';
  channelSelect.replaceChildren(new Option('Loading channels…', ''));
  channelSelect.disabled = true;
  addChannelButton.disabled = true;
  sendButton.textContent = 'Send message';
  statusElement.textContent = 'Loading available channels and roles…';
  if (!dialog.open) dialog.showModal();
  messageComposerBusy = true;
  updateMessageSendButton();
  try {
    const result = await window.hoedown.getMessageComposerOptions();
    if (!result.ok) throw new Error(result.error || 'Could not load message options.');
    messageComposerOptions = result;
    renderMessageChannels(result.channels);
    renderMessageRoleOptions(result.roles);
    const defaultStatus = result.channels.length
      ? 'Choose a target channel and whether to send a new message or edit an existing one.'
      : 'The bot could not find any available text channels.';
    statusElement.textContent = result.warning
      ? `${result.warning}${result.channels.length ? '' : ' Use Add Channel to add a saved target.'}`
      : defaultStatus;
  } catch (error) {
    messageComposerOptions = null;
    channelSelect.replaceChildren(new Option('Channels unavailable', ''));
    statusElement.textContent = error.message || 'Could not load message options.';
  } finally {
    messageComposerBusy = false;
    channelSelect.disabled = !messageComposerOptions?.channels.length;
    addChannelButton.disabled = false;
    updateMessageSendButton();
  }
});

document.getElementById('badge-emojipedia-link').addEventListener('click', (event) => {
  event.preventDefault();
  void window.hoedown.openExternalUrl(event.currentTarget.href).catch((error) => {
    showStatus(error.message || 'Could not open Emojipedia.');
  });
});

document.getElementById('message-add-channel').addEventListener('click', () => {
  if (messageComposerBusy) return;
  document.getElementById('message-channel-name').value = '';
  document.getElementById('message-channel-id').value = '';
  document.getElementById('message-add-channel-status').textContent = '';
  document.getElementById('message-add-channel-save').disabled = true;
  document.getElementById('message-add-channel-dialog').showModal();
  document.getElementById('message-channel-id').focus();
});
async function lookupMessageChannelName(channelId) {
  const idInput = document.getElementById('message-channel-id');
  const nameInput = document.getElementById('message-channel-name');
  const statusElement = document.getElementById('message-add-channel-status');
  const saveButton = document.getElementById('message-add-channel-save');
  if (!channelId) return;
  if (!/^\d{17,20}$/.test(channelId)) {
    statusElement.textContent = 'Enter a valid Discord channel ID.';
    return;
  }
  if (messageComposerBusy) return;

  messageComposerBusy = true;
  idInput.disabled = true;
  document.getElementById('message-add-channel-cancel').disabled = true;
  statusElement.textContent = 'Looking up the Discord channel…';
  try {
    const result = await window.hoedown.getMessageChannelName(channelId);
    if (!result.ok) throw new Error(result.error || 'Could not look up the channel.');
    if (!result.channel || result.channel.id !== channelId ||
        typeof result.channel.name !== 'string' || !result.channel.name) {
      throw new Error('The service returned invalid channel data.');
    }
    if (idInput.value.trim() !== channelId) return;
    nameInput.value = result.channel.name;
    statusElement.textContent = 'Channel name found.';
    saveButton.disabled = false;
  } catch (error) {
    statusElement.textContent = error.message || 'Could not look up the channel.';
  } finally {
    messageComposerBusy = false;
    idInput.disabled = false;
    document.getElementById('message-add-channel-cancel').disabled = false;
  }
}

document.getElementById('message-channel-id').addEventListener('input', (event) => {
  if (messageChannelLookupTimer) clearTimeout(messageChannelLookupTimer);
  messageChannelLookupTimer = null;
  document.getElementById('message-channel-name').value = '';
  document.getElementById('message-add-channel-save').disabled = true;
  document.getElementById('message-add-channel-status').textContent = '';
  const idInput = event.currentTarget;
  if (!idInput.value.trim()) return;
  messageChannelLookupTimer = setTimeout(() => {
    messageChannelLookupTimer = null;
    void lookupMessageChannelName(idInput.value.trim());
  }, 400);
});
document.getElementById('message-channel-id').addEventListener('blur', (event) => {
  if (messageChannelLookupTimer) clearTimeout(messageChannelLookupTimer);
  messageChannelLookupTimer = null;
  void lookupMessageChannelName(event.currentTarget.value.trim());
});
document.getElementById('message-add-channel-save').addEventListener('click', async () => {
  if (messageComposerBusy) return;
  const nameInput = document.getElementById('message-channel-name');
  const idInput = document.getElementById('message-channel-id');
  const statusElement = document.getElementById('message-add-channel-status');
  const saveButton = document.getElementById('message-add-channel-save');
  const cancelButton = document.getElementById('message-add-channel-cancel');
  const name = nameInput.value.trim();
  const channelId = idInput.value.trim();
  if (!name) {
    statusElement.textContent = 'Enter a valid channel ID to look up its name.';
    idInput.focus();
    return;
  }
  if (!/^\d{17,20}$/.test(channelId)) {
    statusElement.textContent = 'Enter a valid Discord channel ID.';
    idInput.focus();
    return;
  }

  messageComposerBusy = true;
  saveButton.disabled = true;
  cancelButton.disabled = true;
  document.getElementById('message-channel').disabled = true;
  document.getElementById('message-action').disabled = true;
  statusElement.textContent = 'Validating and saving the channel…';
  try {
    const result = await window.hoedown.addMessageChannel({ channelId });
    if (!result.ok) throw new Error(result.error || 'Could not add the target channel.');
    if (!result.channel || result.channel.id !== channelId ||
        typeof result.channel.name !== 'string') {
      throw new Error('The service returned invalid channel data.');
    }
    const channelsById = new Map(
      (messageComposerOptions?.channels || []).map((channel) => [channel.id, channel])
    );
    const existingChannel = channelsById.get(result.channel.id);
    channelsById.set(result.channel.id, {
      ...result.channel,
      saved: true,
      ...(existingChannel ? { liveName: existingChannel.name } : {})
    });
    const channels = [...channelsById.values()]
      .sort((left, right) => left.name.localeCompare(right.name));
    messageComposerOptions = { ...(messageComposerOptions || { roles: [] }), channels };
    renderMessageChannels(channels, result.channel.id);
    document.getElementById('message-compose-status').textContent =
      `${result.channel.name} was saved to the Admin database and selected.`;
    document.getElementById('message-add-channel-dialog').close();
    updateMessageSendButton();
  } catch (error) {
    statusElement.textContent = error.message || 'Could not add the target channel.';
  } finally {
    messageComposerBusy = false;
    saveButton.disabled = false;
    cancelButton.disabled = false;
    document.getElementById('message-channel').disabled =
      !messageComposerOptions?.channels.length;
    document.getElementById('message-action').disabled = false;
    document.getElementById('message-add-channel').disabled = false;
    updateMessageSendButton();
  }
});
document.getElementById('message-add-channel-cancel').addEventListener('click', () => {
  document.getElementById('message-add-channel-dialog').close();
});
document.getElementById('message-add-channel-dialog').addEventListener('cancel', (event) => {
  if (messageComposerBusy) event.preventDefault();
});

document.getElementById('message-delete-channel').addEventListener('click', async () => {
  if (messageComposerBusy) return;
  const channelSelect = document.getElementById('message-channel');
  const channelId = channelSelect.value;
  const channel = messageComposerOptions?.channels.find((entry) =>
    entry.id === channelId && entry.saved === true);
  if (!channel) return;

  const statusElement = document.getElementById('message-compose-status');
  const deleteButton = document.getElementById('message-delete-channel');
  const addButton = document.getElementById('message-add-channel');
  const actionSelect = document.getElementById('message-action');
  const closeButton = document.getElementById('message-close');
  messageComposerBusy = true;
  channelSelect.disabled = true;
  actionSelect.disabled = true;
  addButton.disabled = true;
  deleteButton.disabled = true;
  closeButton.disabled = true;
  statusElement.textContent = `Removing ${channel.name} from saved target channels…`;
  try {
    const result = await window.hoedown.deleteMessageChannel(channelId);
    if (!result.ok) throw new Error(result.error || 'Could not delete the saved channel.');
    if (result.channelId !== channelId) {
      throw new Error('The service returned invalid channel deletion data.');
    }

    const channels = messageComposerOptions.channels.filter((entry) => entry.id !== channelId);
    if (channel.liveName) {
      channels.push({ id: channelId, name: channel.liveName });
      channels.sort((left, right) => left.name.localeCompare(right.name));
    }
    messageComposerOptions = { ...messageComposerOptions, channels };
    renderMessageChannels(channels, channel.liveName ? channelId : '');
    statusElement.textContent = `${channel.name} was removed from saved target channels.`;
  } catch (error) {
    statusElement.textContent = error.message || 'Could not delete the saved channel.';
  } finally {
    messageComposerBusy = false;
    channelSelect.disabled = !messageComposerOptions?.channels.length;
    actionSelect.disabled = false;
    addButton.disabled = false;
    closeButton.disabled = false;
    updateMessageSendButton();
  }
});

document.getElementById('message-channel').addEventListener('change', () => {
  updateMessageSendButton();
});
document.getElementById('message-action').addEventListener('change', (event) => {
  selectedMessageId = '';
  updateMessageSendButton();
  if (event.currentTarget.value === 'edit') openMessageIdDialog();
});
document.getElementById('message-change-id').addEventListener('click', openMessageIdDialog);
document.getElementById('message-id-apply').addEventListener('click', () => {
  const idInput = document.getElementById('message-id-input');
  const messageId = idInput.value.trim();
  if (!/^\d{17,20}$/.test(messageId)) {
    document.getElementById('message-id-status').textContent = 'Enter a valid Discord message ID.';
    idInput.focus();
    return;
  }
  selectedMessageId = messageId;
  messageIdBeforeDialog = messageId;
  document.getElementById('message-id-dialog').close();
  updateMessageSendButton();
});
document.getElementById('message-id-cancel').addEventListener('click', cancelMessageIdDialog);
document.getElementById('message-id-dialog').addEventListener('cancel', (event) => {
  event.preventDefault();
  cancelMessageIdDialog();
});
document.getElementById('message-role-search').addEventListener('input', (event) => {
  const query = event.currentTarget.value.trim().toLowerCase();
  document.querySelectorAll('#message-role-options label').forEach((label) => {
    const checkbox = label.querySelector('input');
    label.hidden = !checkbox.dataset.roleName.includes(query);
  });
});
document.getElementById('message-send').addEventListener('click', async () => {
  if (messageComposerBusy) return;
  const dialog = document.getElementById('message-compose-dialog');
  const statusElement = document.getElementById('message-compose-status');
  const sendButton = document.getElementById('message-send');
  const closeButton = document.getElementById('message-close');
  const channelSelect = document.getElementById('message-channel');
  const actionSelect = document.getElementById('message-action');
  const imageInput = document.getElementById('message-images');
  const textInput = document.getElementById('message-text-file');
  const images = [...imageInput.files];
  const textFile = textInput.files[0];
  const maxImageBytes = 8 * 1024 * 1024;
  const maxImageTotalBytes = 20 * 1024 * 1024;
  if (images.length > 10 || images.some((file) => file.size < 1 || file.size > maxImageBytes) ||
      images.reduce((total, file) => total + file.size, 0) > maxImageTotalBytes) {
    statusElement.textContent = 'Choose up to 10 images, each up to 8 MB and 20 MB total.';
    return;
  }
  if (textFile && (!textFile.name.toLowerCase().endsWith('.txt') ||
      textFile.size > 1024 * 1024)) {
    statusElement.textContent = 'Choose a .txt file up to 1 MB.';
    return;
  }
  if (!channelSelect.value) {
    statusElement.textContent = 'Choose a target channel.';
    return;
  }
  const isEditing = actionSelect.value === 'edit';
  if (isEditing && !/^\d{17,20}$/.test(selectedMessageId)) {
    statusElement.textContent = 'Enter a message ID to edit.';
    openMessageIdDialog();
    return;
  }

  messageComposerBusy = true;
  sendButton.disabled = true;
  closeButton.disabled = true;
  channelSelect.disabled = true;
  actionSelect.disabled = true;
  statusElement.textContent = isEditing
    ? 'Updating the bot message…'
    : 'Sending the bot message…';
  try {
    const imageFiles = await Promise.all(images.map(async (file) => ({
      name: file.name,
      bytes: new Uint8Array(await file.arrayBuffer())
    })));
    const result = await window.hoedown.sendBotMessage({
      channelId: channelSelect.value,
      messageId: isEditing ? selectedMessageId : '',
      title: document.getElementById('message-title').value,
      description: document.getElementById('message-description').value,
      color: document.getElementById('message-color').value,
      roleIds: [...document.querySelectorAll('#message-role-options input:checked')]
        .map((checkbox) => checkbox.value),
      imageFiles,
      txtFileContent: textFile ? await textFile.text() : ''
    });
    if (!result.ok) throw new Error(result.error || 'Could not process the bot message.');
    const operationMessage =
      `Message ${result.edited ? 'updated' : 'sent'} successfully. Message ID: ${result.messageId}`;
    imageInput.value = '';
    textInput.value = '';
    if (result.edited) {
      selectedMessageId = result.messageId;
    }
    updateMessageSendButton();
    statusElement.textContent = operationMessage;
  } catch (error) {
    statusElement.textContent = error.message || 'Could not process the bot message.';
  } finally {
    messageComposerBusy = false;
    closeButton.disabled = false;
    channelSelect.disabled = !messageComposerOptions?.channels.length;
    actionSelect.disabled = false;
    updateMessageSendButton();
    if (!dialog.open) dialog.close();
  }
});
document.getElementById('message-close').addEventListener('click', () => {
  document.getElementById('message-compose-dialog').close();
});
document.getElementById('message-compose-dialog').addEventListener('cancel', (event) => {
  if (messageComposerBusy) event.preventDefault();
});
document.getElementById('avoids-search').addEventListener('input', renderAvoids);
document.getElementById('refresh-avoids').addEventListener('click', () => {
  avoidsLoaded = false;
  void loadAvoids();
});
document.getElementById('open-round-preview').addEventListener('click', async (event) => {
  if (roundDraftActionPending) return;
  const viewGeneration = roundDraftViewGeneration;
  const requestGeneration = ++roundPreviewRequestGeneration;
  const expectedGenerationId = currentRoundDraft?.generationId || '';
  const button = event.currentTarget;
  const panel = document.getElementById('round-preview-panel');
  const previewStatus = document.getElementById('round-preview-status');
  button.disabled = true;
  panel.hidden = false;
  roundPreviewOpen = true;
  currentRoundDraft = null;
  selectedRoundPlayerId = '';
  selectedRoundFillerSlot = null;
  draggedRoundSlot = null;
  document.getElementById('round-preview-teams').replaceChildren();
  document.getElementById('round-reviewers').replaceChildren();
  previewStatus.textContent = 'Loading the current Team Check draft…';
  try {
    const result = await window.hoedown.openCurrentRoundDraft();
    if (viewGeneration !== roundDraftViewGeneration || signedInPanel.hidden ||
        requestGeneration !== roundPreviewRequestGeneration || !roundPreviewOpen) {
      if (result.draft?.generationId) stopRoundDraftViewerPresence(result.draft.generationId);
      return;
    }
    if (result.draft) renderRoundDraft(result.draft);
    if (!result.ok) throw new Error(result.error || 'Could not open the Team Check draft.');
    roundDraftPresenceGenerationId = result.draft.generationId;
  } catch (error) {
    if (viewGeneration === roundDraftViewGeneration && !signedInPanel.hidden) {
      previewStatus.textContent = error.message || 'Could not open the Team Check draft.';
    }
    if (expectedGenerationId) stopRoundDraftViewerPresence(expectedGenerationId);
  } finally {
    if (viewGeneration === roundDraftViewGeneration) button.disabled = false;
  }
});
document.getElementById('close-round-preview').addEventListener('click', () => {
  closeRoundDraftPreview();
});
document.getElementById('round-add-filler-team').addEventListener('click', () => {
  void saveRoundDraftFillerTeam();
});
document.getElementById('round-open-replacement').addEventListener('click', () => {
  if ((!selectedRoundPlayerId && !selectedRoundFillerSlot) || roundDraftActionPending) return;
  const panel = document.getElementById('round-replacement-panel');
  panel.hidden = false;
  document.getElementById('round-replacement-search').value = '';
  renderRoundReplacementMembers();
  document.getElementById('round-replacement-search').focus();
  if (!membersLoaded && !membersLoading) void loadMembers();
});
document.getElementById('round-close-replacement').addEventListener('click', () => {
  document.getElementById('round-replacement-panel').hidden = true;
});
document.getElementById('round-replace-with-filler').addEventListener('click', () => {
  if (!selectedRoundPlayerId || roundDraftActionPending) return;
  void saveRoundDraftPlayerWithFiller();
});
document.getElementById('round-replacement-search').addEventListener('input', () => {
  renderRoundReplacementMembers();
});
document.getElementById('round-replacement-results').addEventListener('click', (event) => {
  const choice = event.target.closest('button[data-discord-id]');
  if (!choice || roundDraftActionPending) return;
  const member = memberRecords.find((entry) => entry.discordId === choice.dataset.discordId);
  if (member) void saveRoundDraftPlayerReplacement(member);
});
const roundPreviewTeams = document.getElementById('round-preview-teams');
roundPreviewTeams.addEventListener('click', (event) => {
  const deleteTeamButton = event.target.closest('.round-preview-delete-filler-team');
  if (deleteTeamButton) {
    const teamCard = deleteTeamButton.closest('.round-preview-team[data-team]');
    if (teamCard && !roundDraftActionPending) {
      void saveRoundDraftFillerTeamDeletion(teamCard.dataset.team);
    }
    return;
  }
  const player = event.target.closest('.round-preview-player[data-discord-id]');
  const filler = event.target.closest('.round-preview-player[data-filler-slot="true"]');
  if ((!player && !filler) || roundDraftActionPending) return;
  if (filler) {
    const sameFiller = selectedRoundFillerSlot?.teamName === filler.dataset.team &&
      selectedRoundFillerSlot.slotIndex === Number(filler.dataset.slotIndex);
    selectedRoundPlayerId = '';
    selectedRoundFillerSlot = sameFiller
      ? null
      : { teamName: filler.dataset.team, slotIndex: Number(filler.dataset.slotIndex) };
  } else {
    selectedRoundPlayerId = selectedRoundPlayerId === player.dataset.discordId
      ? ''
      : player.dataset.discordId;
    selectedRoundFillerSlot = null;
  }
  if (!selectedRoundPlayerId && !selectedRoundFillerSlot) {
    document.getElementById('round-replacement-panel').hidden = true;
  }
  updateRoundPlayerSelection();
  if (selectedRoundPlayerId) highlightRoundDraftRelations(selectedRoundPlayerId);
  else clearRoundDraftRelationshipHighlights();
});
roundPreviewTeams.addEventListener('dragstart', (event) => {
  const player = event.target.closest('.round-preview-player');
  if ((!player?.dataset.discordId && player?.dataset.fillerSlot !== 'true') ||
      roundDraftActionPending) {
    event.preventDefault();
    return;
  }
  event.dataTransfer.effectAllowed = 'move';
  const sourceRow = player.closest('li[data-team][data-slot-index]');
  const sourceDiscordId = player.dataset.discordId || '';
  event.dataTransfer.setData('text/plain', sourceDiscordId);
  draggedRoundPlayerId = sourceDiscordId;
  draggedRoundSlot = {
    teamName: sourceRow.dataset.team,
    slotIndex: Number(sourceRow.dataset.slotIndex),
    discordId: sourceDiscordId
  };
  selectedRoundPlayerId = sourceDiscordId;
  selectedRoundFillerSlot = sourceDiscordId
    ? null
    : { teamName: draggedRoundSlot.teamName, slotIndex: draggedRoundSlot.slotIndex };
  updateRoundPlayerSelection();
  player.classList.add('dragging');
  if (draggedRoundPlayerId) highlightRoundDraftRelations(draggedRoundPlayerId);
  else clearRoundDraftRelationshipHighlights();
});
roundPreviewTeams.addEventListener('dragend', (event) => {
  event.target.closest('.round-preview-player')?.classList.remove('dragging');
  if (selectedRoundPlayerId) highlightRoundDraftRelations(selectedRoundPlayerId);
  else clearRoundDraftRelationshipHighlights();
  draggedRoundPlayerId = '';
  draggedRoundSlot = null;
  roundPreviewTeams.querySelectorAll('.drop-target').forEach((target) => {
    target.classList.remove('drop-target');
  });
});
roundPreviewTeams.addEventListener('dragover', (event) => {
  const target = event.target.closest('li[data-team][data-slot-index]');
  const draggedPlayer = roundPreviewTeams.querySelector('.round-preview-player.dragging');
  if (!target || !draggedPlayer ||
      target.dataset.team === draggedPlayer.dataset.team ||
      (draggedPlayer.dataset.fillerSlot === 'true' && !target.dataset.discordId) ||
      roundDraftActionPending) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  target.classList.add('drop-target');
});
roundPreviewTeams.addEventListener('dragleave', (event) => {
  const target = event.target.closest('li[data-team][data-slot-index]');
  if (target && !target.contains(event.relatedTarget)) {
    target.classList.remove('drop-target');
  }
});
roundPreviewTeams.addEventListener('drop', async (event) => {
  const target = event.target.closest('li[data-team][data-slot-index]');
  const source = draggedRoundSlot;
  const sourceDiscordId = source?.discordId || '';
  const sourceTeam = currentRoundDraft?.teams.find((team) =>
    team.name === source?.teamName);
  if (!target || !source || !sourceTeam || target.dataset.team === sourceTeam.name ||
      (source.discordId === '' && !target.dataset.discordId) ||
      roundDraftActionPending || !currentRoundDraft) return;
  event.preventDefault();
  target.classList.remove('drop-target');
  await saveRoundDraftPlayerSwap({
    playerDiscordId: sourceDiscordId,
    sourceTeam: source.teamName,
    sourceSlotIndex: source.slotIndex,
    sourceDiscordId,
    targetTeam: target.dataset.team,
    targetSlotIndex: Number(target.dataset.slotIndex),
    targetDiscordId: target.dataset.discordId || ''
  });
});
document.getElementById('round-review-approve').addEventListener('click', () => {
  void saveRoundDraftReview('approve');
});
document.getElementById('round-approve-final').addEventListener('click', () => {
  void approveCurrentRoundDraft();
});
document.getElementById('cancel-round-approve').addEventListener('click', () => {
  document.getElementById('round-approve-confirmation').close('cancel');
});
document.getElementById('confirm-round-approve').addEventListener('click', () => {
  document.getElementById('round-approve-confirmation').close('approve');
});
document.getElementById('cancel-round-review-conflicts').addEventListener('click', () => {
  document.getElementById('round-review-conflicts-confirmation').close('cancel');
});
document.getElementById('confirm-round-review-conflicts').addEventListener('click', () => {
  document.getElementById('round-review-conflicts-confirmation').close('approve');
});
document.getElementById('round-review-changes').addEventListener('click', () => {
  void saveRoundDraftReview('changes');
});
document.getElementById('open-temp-vc').addEventListener('click', () => {
  void openTempVcDialog();
});
document.getElementById('open-hoedown-reset').addEventListener('click', () => {
  void openHoedownResetDialog();
});
document.getElementById('cancel-hoedown-reset').addEventListener('click', () => {
  document.getElementById('hoedown-reset-dialog').close();
});
document.getElementById('hoedown-reset-dialog').addEventListener('close', () => {
  document.getElementById('hoedown-reset-password').value = '';
  hoedownResetImpactId = '';
  updateHoedownResetControls();
});
document.getElementById('hoedown-reset-password').addEventListener('input', () => {
  updateHoedownResetControls();
});
document.getElementById('confirm-hoedown-reset').addEventListener('click', async () => {
  if (hoedownResetPending || !hoedownResetImpactId) return;
  const passwordInput = document.getElementById('hoedown-reset-password');
  const password = passwordInput.value;
  if (!password) return;

  const dialogStatus = document.getElementById('hoedown-reset-dialog-status');
  const status = document.getElementById('hoedown-reset-status');
  hoedownResetPending = true;
  dialogStatus.dataset.error = 'false';
  dialogStatus.textContent = 'Verifying your password and performing the reset…';
  updateHoedownResetControls();
  try {
    const result = await window.hoedown.performHoedownReset({
      password,
      impactId: hoedownResetImpactId
    });
    passwordInput.value = '';
    if (!result.ok) throw new Error(result.error || 'Could not perform Hoedown Reset.');

    const failures = result.failed.map((action) =>
      `${action.description} ${action.error}`
    );
    status.hidden = false;
    status.dataset.error = String(result.failedCount > 0);
    status.textContent = result.failedCount
      ? `Hoedown Reset finished: ${result.completedCount} action(s) completed; ${result.failedCount} failed. ${failures.join(' ')}`
      : `Hoedown Reset completed. ${result.completedCount} action(s) completed.`;
    document.getElementById('hoedown-reset-dialog').close();
  } catch (error) {
    dialogStatus.dataset.error = 'true';
    dialogStatus.textContent = error.message || 'Could not perform Hoedown Reset.';
  } finally {
    hoedownResetPending = false;
    updateHoedownResetControls();
  }
});
document.getElementById('close-temp-vc').addEventListener('click', () => {
  document.getElementById('temp-vc-dialog').close();
});
document.getElementById('temp-vc-channel').addEventListener('change', () => {
  const status = document.getElementById('temp-vc-dialog-status');
  status.dataset.error = 'false';
  status.textContent = '';
  updateTempVcControls();
});
document.querySelectorAll('[data-temp-vc-member]').forEach((input) => {
  input.addEventListener('input', () => {
    const selection = getTempVcMemberSelection();
    const status = document.getElementById('temp-vc-dialog-status');
    status.dataset.error = selection.error ? 'true' : 'false';
    status.textContent = selection.error;
    updateTempVcControls();
  });
});
document.getElementById('submit-temp-vc').addEventListener('click', async () => {
  if (tempVcPending) return;
  const channelKey = document.getElementById('temp-vc-channel').value;
  const selection = getTempVcMemberSelection();
  if (!channelKey || !selection.valid) return;

  const dialog = document.getElementById('temp-vc-dialog');
  const dialogStatus = document.getElementById('temp-vc-dialog-status');
  const status = document.getElementById('temp-vc-status');
  tempVcPending = true;
  dialogStatus.dataset.error = 'false';
  dialogStatus.textContent = 'Granting access…';
  updateTempVcControls();
  try {
    const result = await window.hoedown.grantTempVcAccess(channelKey, selection.ids);
    if (!result.ok) throw new Error(result.error || 'Could not grant temporary voice access.');
    const fillInMessage = result.fillInGranted
      ? ' The Fill In role was also granted access.'
      : ' The Fill In role was not found.';
    const failureMessage = result.failedCount
      ? ` ${result.failedCount} permission change(s) failed; see the bot logs.`
      : '';
    status.hidden = false;
    status.dataset.error = String(result.failedCount > 0);
    status.textContent =
      `Granted access in ${result.channelName} to ${result.userGrantedCount} selected member(s).${fillInMessage}${failureMessage}`;
    document.querySelectorAll('[data-temp-vc-member]').forEach((input) => {
      input.value = '';
    });
    dialog.close();
  } catch (error) {
    dialogStatus.dataset.error = 'true';
    dialogStatus.textContent = error.message || 'Could not grant temporary voice access.';
  } finally {
    tempVcPending = false;
    updateTempVcControls();
  }
});
document.getElementById('open-round-unoptin').addEventListener('click', () => {
  const dialog = document.getElementById('round-unoptin-dialog');
  try {
    dialog.showModal();
    document.getElementById('round-unoptin-member').focus();
  } catch (error) {
    const status = document.getElementById('round-unoptin-status');
    status.hidden = false;
    status.textContent = error.message || 'Could not open the Opt-In removal window.';
  }
});
document.getElementById('round-unoptin-member').addEventListener('input', () => {
  document.getElementById('round-unoptin-status').hidden = true;
  updateRoundUnoptInButton();
});
document.getElementById('round-unoptin-submit').addEventListener('click', async () => {
  const target = getSelectedRoundUnoptInMember();
  if (!target || roundUnoptInPending) return;
  const status = document.getElementById('round-unoptin-status');
  const input = document.getElementById('round-unoptin-member');
  const targetName = target.nickname || target.username;
  roundUnoptInPending = true;
  updateRoundUnoptInButton();
  try {
    document.getElementById('round-unoptin-dialog').close();
    if (!await confirmRoundUnoptIn(targetName)) {
      document.getElementById('round-unoptin-dialog').showModal();
      input.focus();
      return;
    }
    status.hidden = false;
    status.textContent = `Removing ${targetName} from Opt-In time slots…`;
    const result = await window.hoedown.unoptInRoundMember(target.discordId);
    if (!result.ok) throw new Error(result.error || 'Could not remove the member from Opt-In slots.');
    const failures = result.failedCount > 0
      ? ` ${result.failedCount} reaction(s) could not be checked or removed; see the bot logs for details.`
      : '';
    status.textContent =
      `Removed ${result.removedCount} reaction(s) for ${targetName} across ${result.slotCount} Opt-In time-slot message(s).${failures}`;
    input.value = '';
  } catch (error) {
    status.hidden = false;
    status.textContent = error.message || 'Could not remove the member from Opt-In slots.';
  } finally {
    roundUnoptInPending = false;
    updateRoundUnoptInButton();
  }
});
document.getElementById('confirm-round-unoptin').addEventListener('click', () => {
  document.getElementById('round-unoptin-confirmation').close('remove');
});
document.getElementById('cancel-round-unoptin').addEventListener('click', () => {
  document.getElementById('round-unoptin-confirmation').close('cancel');
});
document.getElementById('close-round-unoptin').addEventListener('click', () => {
  document.getElementById('round-unoptin-dialog').close();
});
document.getElementById('grab-round-reactions').addEventListener('click', async (event) => {
  if (roundActionState.running || localRoundActionPending) return;
  localRoundActionPending = true;
  const actionStatus = document.getElementById('rounds-action-status');
  applyRoundActionState(roundActionState);
  actionStatus.hidden = false;
  actionStatus.textContent = 'Searching the Opt-In channel and generating the Team Check draft…';
  try {
    const result = await window.hoedown.grabRoundReactions();
    if (result.roundActionState) applyRoundActionState(result.roundActionState);
    if (!result.ok) throw new Error(result.error || 'Could not generate the next round draft.');
    const displayedConflicts = result.conflictDetails.slice(0, 5).join('; ');
    const additionalConflictCount = result.conflictDetails.length - 5;
    const conflictStatus = result.conflictsFound
      ? `Conflicts found: ${displayedConflicts}${additionalConflictCount > 0 ? `; and ${additionalConflictCount} more` : ''}.`
      : 'No Conflicts found.';
    const previewStatus = result.postingStatus === 'posted'
      ? 'The Team Check channel was cleared and the current preview was posted.'
      : 'Team Check preview posting is disabled.';
    actionStatus.textContent = `Round #${result.round} draft saved. ${conflictStatus} ${previewStatus}`;
  } catch (error) {
    actionStatus.textContent = error.message || 'Could not generate the next round draft.';
  } finally {
    localRoundActionPending = false;
    applyRoundActionState(roundActionState);
    void refreshRoundActionStatus();
  }
});
document.getElementById('ticket-create-member').addEventListener('focus', () => {
  if (!membersLoaded && !membersLoading) void loadMembers();
});
document.getElementById('ticket-create-member').addEventListener('input', () => {
  document.getElementById('ticket-create-status').hidden = true;
  updateTicketCreateButton();
});
document.getElementById('ticket-create-submit').addEventListener('click', async () => {
  const target = getSelectedTicketCreateMember();
  if (!target || ticketCreatePending) return;
  const input = document.getElementById('ticket-create-member');
  const status = document.getElementById('ticket-create-status');
  const targetName = target.nickname || target.username;
  ticketCreatePending = true;
  updateTicketCreateButton();
  try {
    if (!await confirmTicketCreate(targetName)) return;
    status.hidden = false;
    status.textContent = `Opening a support ticket for ${targetName}…`;
    const result = await window.hoedown.createSupportTicket(target.discordId);
    if (!result.ok) {
      const partialWarning = result.partial
        ? ' The ticket may have been partially created; do not retry.'
        : '';
      throw new Error(`${result.error || 'Could not open a support ticket.'}${partialWarning}`);
    }

    status.textContent = result.warning
      ? `Opened a support ticket for ${targetName}. ${result.warning}`
      : `Opened a support ticket for ${targetName}.`;
    input.value = '';
    ticketsLoaded = false;
    void loadTickets(1);
  } catch (error) {
    status.hidden = false;
    status.textContent = error.message || 'Could not open a support ticket.';
  } finally {
    ticketCreatePending = false;
    updateTicketCreateButton();
  }
});
document.getElementById('confirm-ticket-create').addEventListener('click', () => {
  document.getElementById('ticket-create-confirmation').close('open');
});
document.getElementById('cancel-ticket-create').addEventListener('click', () => {
  document.getElementById('ticket-create-confirmation').close('cancel');
});
document.getElementById('ticket-filters').addEventListener('submit', (event) => {
  event.preventDefault();
  ticketsLoaded = false;
  showTicketPeople();
  void loadTickets(1);
});
document.getElementById('refresh-tickets').addEventListener('click', () => {
  ticketsLoaded = false;
  showTicketPeople();
  void loadTickets(ticketPage);
});
document.getElementById('tickets-previous').addEventListener('click', () => {
  if (ticketPage > 1) {
    showTicketPeople();
    void loadTickets(ticketPage - 1);
  }
});
document.getElementById('tickets-next').addEventListener('click', () => {
  const lastPage = Math.max(1, Math.ceil(ticketTotal / ticketPageSize));
  if (ticketPage < lastPage) {
    showTicketPeople();
    void loadTickets(ticketPage + 1);
  }
});
document.getElementById('refresh-person-tickets').addEventListener('click', () => {
  if (selectedPersonSummary) void loadPersonTickets(selectedPersonSummary);
});
document.getElementById('back-to-people').addEventListener('click', showTicketPeople);
document.getElementById('back-to-tickets').addEventListener('click', showPersonTickets);

function updateTicketMessageMode() {
  const mode = document.getElementById('ticket-message-mode').value;
  const internal = mode === 'staff-chat';
  document.getElementById('ticket-message-input-label').textContent = internal
    ? 'Staff chat message'
    : 'Reply to member';
  document.getElementById('ticket-message-mode-help').textContent = internal
    ? 'This is posted only in the private staff ticket channel. It will not be sent to the member.'
    : 'This will be sent to the member’s DMs and mirrored in the ticket channel.';
  document.getElementById('ticket-message-submit').textContent = internal
    ? 'Send staff message'
    : 'Send reply';
}

function confirmMemberReply() {
  if (memberReplyConfirmationPromise) return memberReplyConfirmationPromise;
  const dialog = document.getElementById('member-reply-confirmation');
  memberReplyConfirmationPromise = new Promise((resolve) => {
    memberReplyConfirmationResolver = resolve;
    dialog.showModal();
  });
  return memberReplyConfirmationPromise;
}

function finishMemberReplyConfirmation(confirmed) {
  if (!memberReplyConfirmationResolver) return;
  const resolve = memberReplyConfirmationResolver;
  memberReplyConfirmationResolver = null;
  memberReplyConfirmationPromise = null;
  const dialog = document.getElementById('member-reply-confirmation');
  if (dialog.open) dialog.close();
  resolve(confirmed);
}

document.getElementById('confirm-member-reply').addEventListener('click', () => {
  finishMemberReplyConfirmation(true);
});
document.getElementById('cancel-member-reply').addEventListener('click', () => {
  finishMemberReplyConfirmation(false);
});
document.getElementById('member-reply-confirmation').addEventListener('cancel', (event) => {
  event.preventDefault();
  finishMemberReplyConfirmation(false);
});

document.getElementById('ticket-message-mode').addEventListener('change', () => {
  updateTicketMessageMode();
  const status = document.getElementById('ticket-reply-status');
  status.textContent = '';
  status.dataset.error = 'false';
});

document.getElementById('close-ticket-button').addEventListener('click', () => {
  const dialog = document.getElementById('ticket-close-options');
  if (selectedTicketSummary && !ticketActionInProgress && !dialog.open) dialog.showModal();
});
document.getElementById('cancel-ticket-close').addEventListener('click', () => {
  document.getElementById('ticket-close-options').close();
});
function confirmTicketClose(mode) {
  const modeLabel = mode === 'normal' ? 'normally' : 'silently';
  const dialog = document.getElementById('ticket-close-confirmation');
  document.getElementById('ticket-close-confirmation-message').textContent =
    `Are you sure you want to close this ticket ${modeLabel}?`;
  document.getElementById('confirm-ticket-close').textContent =
    mode === 'normal' ? 'Close Normally' : 'Close Silently';
  dialog.showModal();
  return new Promise((resolve) => {
    ticketCloseConfirmationResolver = resolve;
  });
}
function finishTicketCloseConfirmation(confirmed) {
  const resolve = ticketCloseConfirmationResolver;
  ticketCloseConfirmationResolver = null;
  const dialog = document.getElementById('ticket-close-confirmation');
  if (dialog.open) dialog.close();
  if (resolve) resolve(confirmed);
}
document.getElementById('confirm-ticket-close').addEventListener('click', () => {
  finishTicketCloseConfirmation(true);
});
document.getElementById('cancel-ticket-close-confirmation').addEventListener('click', () => {
  finishTicketCloseConfirmation(false);
});
document.getElementById('ticket-close-confirmation').addEventListener('cancel', (event) => {
  event.preventDefault();
  finishTicketCloseConfirmation(false);
});
function confirmTicketClearBotMessages() {
  const dialog = document.getElementById('ticket-clear-confirmation');
  dialog.showModal();
  return new Promise((resolve) => {
    ticketClearConfirmationResolver = resolve;
  });
}
function finishTicketClearConfirmation(confirmed) {
  const resolve = ticketClearConfirmationResolver;
  ticketClearConfirmationResolver = null;
  const dialog = document.getElementById('ticket-clear-confirmation');
  if (dialog.open) dialog.close();
  if (resolve) resolve(confirmed);
}
document.getElementById('confirm-ticket-clear').addEventListener('click', () => {
  finishTicketClearConfirmation(true);
});
document.getElementById('cancel-ticket-clear').addEventListener('click', () => {
  finishTicketClearConfirmation(false);
});
document.getElementById('ticket-clear-confirmation').addEventListener('cancel', (event) => {
  event.preventDefault();
  finishTicketClearConfirmation(false);
});
document.getElementById('clear-ticket-bot-messages').addEventListener('click', async () => {
  const ticket = selectedTicketSummary;
  const clearButton = document.getElementById('clear-ticket-bot-messages');
  const closeButton = document.getElementById('close-ticket-button');
  const submitButton = document.getElementById('ticket-message-submit');
  const input = document.getElementById('ticket-reply-input');
  const modeSelect = document.getElementById('ticket-message-mode');
  const status = document.getElementById('ticket-clear-status');
  if (!ticket || ticketActionInProgress || !await confirmTicketClearBotMessages()) return;

  ticketActionInProgress = true;
  clearButton.disabled = true;
  closeButton.disabled = true;
  submitButton.disabled = true;
  input.disabled = true;
  modeSelect.disabled = true;
  status.hidden = false;
  status.dataset.error = 'false';
  status.textContent = 'Clearing recent bot messages from the member’s DMs…';
  try {
    const result = await window.hoedown.clearTicketBotMessages({
      collectionName: ticket.collectionName,
      ticketId: ticket.ticketId
    });
    if (!result.ok) {
      status.dataset.error = 'true';
      status.textContent = result.partial
        ? `${result.error || 'The clear operation may be incomplete.'} Check the member’s DMs before retrying.`
        : result.error || 'Could not clear the bot messages.';
      return;
    }

    const deletedLabel = `${result.deletedCount} bot message${result.deletedCount === 1 ? '' : 's'} removed`;
    const failedLabel = result.failedCount
      ? `; ${result.failedCount} could not be removed`
      : '';
    status.dataset.error = result.failedCount > 0 ? 'true' : 'false';
    status.textContent = result.deletedCount || result.failedCount
      ? `${deletedLabel}${failedLabel}. The saved ticket transcript is unchanged.`
      : 'No recent bot messages were found. The saved ticket transcript is unchanged.';
  } catch (error) {
    status.dataset.error = 'true';
    status.textContent = error.message || 'Could not clear the bot messages.';
  } finally {
    ticketActionInProgress = false;
    clearButton.disabled = false;
    closeButton.disabled = false;
    submitButton.disabled = false;
    input.disabled = false;
    modeSelect.disabled = false;
  }
});
document.querySelectorAll('[data-close-mode]').forEach((button) => {
  button.addEventListener('click', async () => {
    const mode = button.dataset.closeMode;
    const modeLabel = mode === 'normal' ? 'normally' : 'silently';
    document.getElementById('ticket-close-options').close();
    if (!await confirmTicketClose(mode)) return;

    const ticket = selectedTicketSummary;
    const status = document.getElementById('ticket-close-status');
    const closeButton = document.getElementById('close-ticket-button');
    const input = document.getElementById('ticket-reply-input');
    const modeSelect = document.getElementById('ticket-message-mode');
    const submitButton = document.getElementById('ticket-message-submit');
    const clearButton = document.getElementById('clear-ticket-bot-messages');
    if (!ticket || ticketActionInProgress) return;
    ticketActionInProgress = true;
    closeButton.disabled = true;
    clearButton.disabled = true;
    submitButton.disabled = true;
    input.disabled = true;
    modeSelect.disabled = true;
    document.querySelectorAll('[data-close-mode]').forEach((option) => { option.disabled = true; });
    status.hidden = false;
    status.dataset.error = 'false';
    status.textContent = `Closing ticket ${modeLabel}…`;
    try {
      const result = await window.hoedown.closeTicket({
        collectionName: ticket.collectionName,
        ticketId: ticket.ticketId,
        mode
      });
      if (!result.ok && !result.partial) throw new Error(result.error || 'Could not close this ticket.');

      if (selectedPersonSummary) {
        await loadPersonTickets(selectedPersonSummary, { preserve: true });
      }
      if (selectedTicketSummary?.collectionName === ticket.collectionName &&
          selectedTicketSummary?.ticketId === ticket.ticketId &&
          !document.getElementById('ticket-detail-view').hidden) {
        await openTicket(selectedTicketSummary, { preserveScroll: true });
      }

      if (!result.ok) {
        status.dataset.error = 'true';
        status.textContent = result.error || 'The ticket was only partially closed.';
        return;
      }
      status.dataset.error = result.warning ? 'true' : 'false';
      status.textContent = result.warning || `Ticket closed ${modeLabel}.`;
    } catch (error) {
      status.dataset.error = 'true';
      status.textContent = error.message || 'Could not close this ticket.';
    } finally {
      ticketActionInProgress = false;
      closeButton.disabled = false;
      clearButton.disabled = false;
      submitButton.disabled = false;
      input.disabled = false;
      modeSelect.disabled = false;
      document.querySelectorAll('[data-close-mode]').forEach((option) => { option.disabled = false; });
    }
  });
});

document.getElementById('ticket-reply-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const input = document.getElementById('ticket-reply-input');
  const status = document.getElementById('ticket-reply-status');
  const button = form.querySelector('button[type="submit"]');
  const clearButton = document.getElementById('clear-ticket-bot-messages');
  const closeButton = document.getElementById('close-ticket-button');
  const modeSelect = document.getElementById('ticket-message-mode');
  const ticket = selectedTicketSummary;
  const replyText = input.value.trim();
  const mode = modeSelect.value;
  if (!ticket || !replyText || ticketActionInProgress) return;
  if (mode === 'reply' && !await confirmMemberReply()) return;

  ticketActionInProgress = true;
  button.disabled = true;
  clearButton.disabled = true;
  closeButton.disabled = true;
  modeSelect.disabled = true;
  input.disabled = true;
  status.dataset.error = 'false';
  status.textContent = mode === 'staff-chat' ? 'Sending staff message…' : 'Sending reply…';
  try {
    const request = mode === 'staff-chat'
      ? window.hoedown.sendTicketStaffMessage
      : window.hoedown.sendTicketReply;
    const result = await request({
      collectionName: ticket.collectionName,
      ticketId: ticket.ticketId,
      ...(mode === 'staff-chat' ? { messageText: replyText } : { replyText })
    });
    if (!result.ok) {
      status.dataset.error = 'true';
      status.textContent = result.error ||
        (mode === 'staff-chat' ? 'Could not send this staff message.' : 'Could not send this reply.');
      if (result.partial) input.value = '';
      return;
    }

    input.value = '';
    status.textContent = mode === 'staff-chat'
      ? `Staff message sent as ${result.authorName}.`
      : `Reply sent as ${result.authorName}.`;
    if (selectedTicketSummary?.collectionName === ticket.collectionName &&
        selectedTicketSummary?.ticketId === ticket.ticketId &&
        !document.getElementById('ticket-detail-view').hidden) {
      void openTicket(ticket, { preserveScroll: true });
    }
  } catch (error) {
    status.dataset.error = 'true';
    status.textContent = error.message ||
      (mode === 'staff-chat' ? 'Could not send this staff message.' : 'Could not send this reply.');
  } finally {
    ticketActionInProgress = false;
    button.disabled = false;
    clearButton.disabled = false;
    closeButton.disabled = false;
    modeSelect.disabled = false;
    input.disabled = false;
  }
});

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = loginForm.querySelector('button');
  button.disabled = true;
  showStatus('Signing in…');
  try {
    const result = await window.hoedown.login({
      username: document.getElementById('username').value,
      password: document.getElementById('password').value
    });
    document.getElementById('password').value = '';
    if (result.profileSelection) {
      applyAuthState(result);
      return;
    }
    if (!result.ok) {
      showStatus(result.error || 'Sign-in failed.');
      return;
    }
    if (result.passwordChangeRequired) {
      resetToken = result.resetToken;
      loginForm.hidden = true;
      passwordForm.hidden = false;
      showStatus('Set a new password to continue.');
      return;
    }
    applyAuthState(result);
  } catch (error) {
    showStatus(error.message || 'Could not sign in.');
  } finally {
    button.disabled = false;
  }
});

document.getElementById('add-profile').addEventListener('click', async () => {
  const button = document.getElementById('add-profile');
  button.disabled = true;
  profileList.querySelectorAll('button').forEach((choice) => { choice.disabled = true; });
  try {
    applyAuthState(await window.hoedown.createProfile());
  } catch (error) {
    connection.textContent = error.message || 'Could not create a profile.';
    connection.hidden = false;
  } finally {
    if (!profilePicker.hidden) {
      button.disabled = false;
      profileList.querySelectorAll('button').forEach((choice) => { choice.disabled = false; });
    }
  }
});

const profileDeleteDialog = document.getElementById('profile-delete-confirmation');
profileDeleteDialog.addEventListener('close', () => {
  profilePendingDeletion = null;
});
document.getElementById('cancel-profile-delete').addEventListener('click', () => {
  profileDeleteDialog.close();
});
document.getElementById('confirm-profile-delete').addEventListener('click', async (event) => {
  if (!profilePendingDeletion) return;
  const button = event.currentTarget;
  const profile = profilePendingDeletion;
  profilePendingDeletion = null;
  button.disabled = true;
  profileDeleteDialog.close();
  profileList.querySelectorAll('button').forEach((choice) => { choice.disabled = true; });
  showStatus('Deleting saved profile…');
  try {
    const result = await window.hoedown.deleteProfile(profile.id);
    applyAuthState(result);
    if (result.profileDeleted) {
      showStatus('Profile deleted from this device. The account and service session were not changed.');
    }
  } catch (error) {
    showStatus(error.message || 'Could not delete the saved profile.');
    profileList.querySelectorAll('button').forEach((choice) => { choice.disabled = false; });
  } finally {
    button.disabled = false;
  }
});

async function returnToProfiles(button) {
  button.disabled = true;
  resetToken = null;
  passwordForm.reset();
  try {
    applyAuthState(await window.hoedown.backToProfiles());
  } catch (error) {
    showStatus(error.message || 'Could not return to profiles.');
  } finally {
    button.disabled = false;
  }
}

document.getElementById('back-to-profiles').addEventListener('click', (event) => {
  void returnToProfiles(event.currentTarget);
});

passwordForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const password = document.getElementById('new-password').value;
  const confirmation = document.getElementById('confirm-password').value;
  if (password !== confirmation) {
    showStatus('The passwords do not match.');
    return;
  }
  const button = passwordForm.querySelector('button');
  button.disabled = true;
  showStatus('Changing password…');
  try {
    const result = await window.hoedown.changePassword(resetToken, password);
    if (!result.ok) {
      showStatus(result.error || 'Could not change the password.');
      return;
    }
    resetToken = null;
    passwordForm.reset();
    showSignedOut();
    showStatus('Password changed. Sign in with your new password.');
  } catch (error) {
    showStatus(error.message || 'Could not change the password.');
  } finally {
    button.disabled = false;
  }
});

document.getElementById('sign-out').addEventListener('click', async () => {
  document.getElementById('account-settings-dialog').close();
  try {
    const result = await window.hoedown.logout();
    applyAuthState(result);
    showStatus(result.warning || 'Signed out.');
  } catch (error) {
    showStatus(error.message || 'Could not sign out.');
  }
});

document.getElementById('open-password-form').addEventListener('click', () => {
  document.getElementById('account-settings-dialog').close();
  selfPasswordForm.hidden = !selfPasswordForm.hidden;
  showStatus('');
});

const accountSettingsDialog = document.getElementById('account-settings-dialog');
document.getElementById('open-account-settings').addEventListener('click', () => {
  accountSettingsDialog.showModal();
});
document.getElementById('close-account-settings').addEventListener('click', () => {
  accountSettingsDialog.close();
});
document.getElementById('switch-account').addEventListener('click', (event) => {
  accountSettingsDialog.close();
  void returnToProfiles(event.currentTarget);
});

selfPasswordForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const password = document.getElementById('self-new-password').value;
  if (password !== document.getElementById('self-confirm-password').value) {
    showStatus('The passwords do not match.');
    return;
  }
  const button = selfPasswordForm.querySelector('button');
  button.disabled = true;
  showStatus('Updating password…');
  try {
    const result = await window.hoedown.updatePassword(
      document.getElementById('current-password').value,
      password
    );
    if (!result.ok) {
      showStatus(result.error || 'Could not update password.');
      return;
    }
    selfPasswordForm.reset();
    selfPasswordForm.hidden = true;
    showStatus('Password updated. Other sessions were signed out.');
  } catch (error) {
    showStatus(error.message || 'Could not update password.');
  } finally {
    button.disabled = false;
  }
});

document.getElementById('install-update').addEventListener('click', async () => {
  try {
    await window.hoedown.installUpdate();
  } catch (error) {
    showStatus(error.message || 'Could not install the update.');
  }
});

window.hoedown.onUpdateStatus((update) => {
  if (!update || !update.message) return;
  updateBox.hidden = false;
  document.getElementById('update-message').textContent = update.message;
  document.getElementById('install-update').hidden = update.ready !== true;
});

window.hoedown.onMemberChange(applyMemberChange);
window.hoedown.onMembersResync(() => { void resyncMembers(); });
window.hoedown.onBadgesResync(resyncBadges);
window.hoedown.onBingoCardsResync(resyncBingoCards);
window.hoedown.onAvoidsResync(resyncAvoids);
window.hoedown.onTicketsResync(resyncTickets);
window.hoedown.onTicketMessage(resyncTicketMessage);
window.hoedown.onTicketCreated(() => playNotificationEvent('newTicket'));
window.hoedown.onTicketMemberReply(() => playNotificationEvent('customerReply'));
window.hoedown.onTicketStaffReply(() => playNotificationEvent('staffReply'));
window.hoedown.onNotificationAlarm(handleNotificationAlarm);
window.hoedown.onMembersLiveStatus((liveStatus) => {
  setLiveUpdatesStatus(liveStatus);
});
window.hoedown.onRoundActionStatus(applyRoundActionState);
window.hoedown.onRoundDraftUpdated(() => {
  void refreshRoundDraftStatus();
});
window.hoedown.onStatus(applyAuthState);
setInterval(() => {
  if (signedInPanel.hidden || document.getElementById('rounds-view').hidden ||
      roundDraftActionPending) {
    return;
  }
  if (roundPreviewOpen) void renewRoundDraftViewerPresence();
  else void refreshRoundDraftStatus();
}, 15_000);
window.hoedown.getStatus()
  .then(applyAuthState)
  .catch((error) => applyAuthState({ signedIn: false, error: error.message }));
