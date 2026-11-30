const DEFAULT_NOTIFICATION_SETTINGS = Object.freeze({
  events: Object.freeze({
    alarm: true,
    newTicket: true,
    customerReply: true,
    staffReply: false
  }),
  repeats: Object.freeze({
    alarm: Object.freeze({
      enabled: false,
      mode: 'fixed_count',
      additionalPlays: 2,
      intervalSeconds: 5
    }),
    newTicket: Object.freeze({
      enabled: false,
      mode: 'fixed_count',
      additionalPlays: 2,
      intervalSeconds: 5
    }),
    customerReply: Object.freeze({
      enabled: false,
      mode: 'fixed_count',
      additionalPlays: 2,
      intervalSeconds: 5
    }),
    staffReply: Object.freeze({
      enabled: false,
      mode: 'fixed_count',
      additionalPlays: 2,
      intervalSeconds: 5
    })
  }),
  alarms: Object.freeze([])
});

const EVENT_KEYS = Object.keys(DEFAULT_NOTIFICATION_SETTINGS.events);
const LEGACY_EVENT_KEYS = ['alarm', 'newTicket', 'customerReply'];
const REPEAT_KEYS = Object.keys(DEFAULT_NOTIFICATION_SETTINGS.repeats);
const LEGACY_REPEAT_KEYS = ['alarm', 'newTicket', 'customerReply'];
const REPEAT_SETTING_KEYS = ['enabled', 'mode', 'additionalPlays', 'intervalSeconds'];
const ALARM_KEYS = ['id', 'at', 'timeZone'];
const ALARM_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasExactKeys(value, keys) {
  return isPlainObject(value) &&
    Object.keys(value).length === keys.length &&
    Object.keys(value).every((key) => keys.includes(key));
}

function isValidTimeZone(value) {
  if (typeof value !== 'string' || value.length > 100) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function getDefaultNotificationSettings() {
  return {
    events: { ...DEFAULT_NOTIFICATION_SETTINGS.events },
    repeats: Object.fromEntries(REPEAT_KEYS.map((key) => [
      key,
      { ...DEFAULT_NOTIFICATION_SETTINGS.repeats[key] }
    ])),
    alarms: []
  };
}

function normalizeNotificationSettings(value) {
  if (value === undefined || value === null) return getDefaultNotificationSettings();
  const includesRepeatSettings = isPlainObject(value) &&
    Object.hasOwn(value, 'repeats');
  if ((!hasExactKeys(value, ['events', 'alarms']) &&
       !hasExactKeys(value, ['events', 'alarms', 'repeats'])) ||
      (!hasExactKeys(value.events, EVENT_KEYS) &&
       !hasExactKeys(value.events, LEGACY_EVENT_KEYS)) ||
      Object.values(value.events).some((enabled) => typeof enabled !== 'boolean') ||
      !Array.isArray(value.alarms)) {
    throw new TypeError('Notification settings are invalid.');
  }

  const repeatSource = includesRepeatSettings ? value.repeats : getDefaultNotificationSettings().repeats;
  const legacyRepeats = hasExactKeys(repeatSource, LEGACY_REPEAT_KEYS);
  if (!hasExactKeys(repeatSource, REPEAT_KEYS) && !legacyRepeats) {
    throw new TypeError('Notification repeat settings are invalid.');
  }
  const repeats = Object.fromEntries(REPEAT_KEYS.map((key) => {
    const repeat = repeatSource[key] ||
      (key === 'staffReply' && legacyRepeats
        ? DEFAULT_NOTIFICATION_SETTINGS.repeats.staffReply
        : undefined);
    if (!hasExactKeys(repeat, REPEAT_SETTING_KEYS) ||
        typeof repeat.enabled !== 'boolean' ||
        !['fixed_count', 'until_dismissed'].includes(repeat.mode) ||
        !Number.isInteger(repeat.additionalPlays) ||
        repeat.additionalPlays < 1 || repeat.additionalPlays > 10 ||
        !Number.isInteger(repeat.intervalSeconds) ||
        repeat.intervalSeconds < 1 || repeat.intervalSeconds > 60) {
      throw new TypeError('A notification repeat setting is invalid.');
    }
    return [key, {
      enabled: repeat.enabled,
      mode: repeat.mode,
      additionalPlays: repeat.additionalPlays,
      intervalSeconds: repeat.intervalSeconds
    }];
  }));

  const seenIds = new Set();
  const alarms = value.alarms.map((alarm) => {
    if (!hasExactKeys(alarm, ALARM_KEYS) ||
        typeof alarm.id !== 'string' || !ALARM_ID_PATTERN.test(alarm.id) ||
        seenIds.has(alarm.id) ||
        typeof alarm.at !== 'string' || !ISO_DATE_PATTERN.test(alarm.at) ||
        Number.isNaN(Date.parse(alarm.at)) || new Date(alarm.at).toISOString() !== alarm.at ||
        !isValidTimeZone(alarm.timeZone)) {
      throw new TypeError('An alarm entry is invalid.');
    }
    seenIds.add(alarm.id);
    return {
      id: alarm.id,
      at: alarm.at,
      timeZone: alarm.timeZone
    };
  });

  return {
    events: Object.fromEntries(EVENT_KEYS.map((key) => [
      key,
      key === 'staffReply' && !Object.hasOwn(value.events, key)
        ? DEFAULT_NOTIFICATION_SETTINGS.events.staffReply
        : value.events[key]
    ])),
    repeats,
    alarms
  };
}

module.exports = {
  DEFAULT_NOTIFICATION_SETTINGS,
  getDefaultNotificationSettings,
  normalizeNotificationSettings
};
