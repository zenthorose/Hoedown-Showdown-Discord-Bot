const DEFAULT_NOTIFICATION_SETTINGS = Object.freeze({
  events: Object.freeze({
    alarm: true,
    newTicket: true,
    customerReply: true
  }),
  alarms: Object.freeze([])
});

const EVENT_KEYS = Object.keys(DEFAULT_NOTIFICATION_SETTINGS.events);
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
    alarms: []
  };
}

function normalizeNotificationSettings(value) {
  if (value === undefined || value === null) return getDefaultNotificationSettings();
  if (!hasExactKeys(value, ['events', 'alarms']) ||
      !hasExactKeys(value.events, EVENT_KEYS) ||
      EVENT_KEYS.some((key) => typeof value.events[key] !== 'boolean') ||
      !Array.isArray(value.alarms)) {
    throw new TypeError('Notification settings are invalid.');
  }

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
    events: Object.fromEntries(EVENT_KEYS.map((key) => [key, value.events[key]])),
    alarms
  };
}

module.exports = {
  DEFAULT_NOTIFICATION_SETTINGS,
  getDefaultNotificationSettings,
  normalizeNotificationSettings
};
