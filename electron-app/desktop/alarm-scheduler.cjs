const MAX_TIMEOUT_MS = 2_147_000_000;
const ALARM_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function createAlarmScheduler({
  onAlarm,
  now = () => Date.now(),
  setTimer = setTimeout,
  clearTimer = clearTimeout
}) {
  if (typeof onAlarm !== 'function') throw new TypeError('An alarm callback is required.');
  const timers = new Map();

  function clear() {
    for (const timer of timers.values()) clearTimer(timer);
    timers.clear();
  }

  function arm(alarm) {
    const dueAt = Date.parse(alarm.at);
    const delay = Math.min(dueAt - now(), MAX_TIMEOUT_MS);
    const timer = setTimer(() => {
      if (dueAt > now()) {
        arm(alarm);
        return;
      }
      timers.delete(alarm.id);
      onAlarm(alarm.id);
    }, Math.max(0, delay));
    timers.set(alarm.id, timer);
  }

  function schedule(alarms) {
    if (!Array.isArray(alarms)) throw new TypeError('Alarm schedules must be a list.');
    const ids = new Set();
    for (const alarm of alarms) {
      if (!alarm || typeof alarm !== 'object' ||
          typeof alarm.id !== 'string' || !ALARM_ID_PATTERN.test(alarm.id) ||
          ids.has(alarm.id) ||
          typeof alarm.at !== 'string' || !ISO_DATE_PATTERN.test(alarm.at) ||
          Number.isNaN(Date.parse(alarm.at)) || new Date(alarm.at).toISOString() !== alarm.at) {
        throw new TypeError('An alarm schedule is invalid.');
      }
      ids.add(alarm.id);
    }

    clear();
    for (const alarm of alarms) {
      if (Date.parse(alarm.at) > now()) arm(alarm);
    }
  }

  return { clear, schedule };
}

module.exports = { createAlarmScheduler };
