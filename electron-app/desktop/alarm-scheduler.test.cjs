const assert = require('node:assert/strict');
const test = require('node:test');
const { createAlarmScheduler } = require('./alarm-scheduler.cjs');

const alarm = {
  id: '01234567-89ab-42cd-8abc-0123456789ab',
  at: '2026-12-01T18:30:00.000Z',
  timeZone: 'America/Los_Angeles'
};

test('schedules a future alarm once and ignores expired alarms', () => {
  let now = Date.parse('2026-12-01T18:00:00.000Z');
  const timers = [];
  const fired = [];
  const scheduler = createAlarmScheduler({
    now: () => now,
    setTimer(callback, delay) {
      const timer = { callback, delay, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer(timer) {
      timer.cleared = true;
    },
    onAlarm: (id) => fired.push(id)
  });

  scheduler.schedule([alarm]);
  assert.equal(timers[0].delay, 30 * 60 * 1000);
  now = Date.parse(alarm.at);
  timers[0].callback();
  assert.deepEqual(fired, [alarm.id]);
  scheduler.schedule([{ ...alarm, at: '2026-12-01T17:00:00.000Z' }]);
  assert.equal(timers.length, 1);
});

test('replaces active schedules and rejects malformed alarms', () => {
  const timers = [];
  const scheduler = createAlarmScheduler({
    now: () => Date.parse('2026-12-01T18:00:00.000Z'),
    setTimer(callback, delay) {
      const timer = { callback, delay, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer(timer) {
      timer.cleared = true;
    },
    onAlarm() {}
  });

  scheduler.schedule([alarm]);
  scheduler.schedule([]);
  assert.equal(timers[0].cleared, true);
  assert.throws(() => scheduler.schedule([{ ...alarm, at: 'tomorrow' }]), /schedule is invalid/);
});
