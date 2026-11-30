const assert = require('node:assert/strict');
const test = require('node:test');
const {
  getDefaultNotificationSettings,
  normalizeNotificationSettings
} = require('./notification-settings.cjs');

const alarm = {
  id: '01234567-89ab-42cd-8abc-0123456789ab',
  at: '2026-12-01T18:30:00.000Z',
  timeZone: 'America/Los_Angeles'
};

test('notification settings default event toggles on with no alarms', () => {
  assert.deepEqual(normalizeNotificationSettings(undefined), getDefaultNotificationSettings());
});

test('normalizes valid event toggles and one-time alarms', () => {
  const value = {
    events: { alarm: false, newTicket: true, customerReply: false },
    alarms: [alarm]
  };

  assert.deepEqual(normalizeNotificationSettings(value), value);
});

test('rejects invalid alarm IDs, times, timezones and duplicate IDs', () => {
  const base = {
    events: { alarm: true, newTicket: true, customerReply: true },
    alarms: [alarm]
  };

  for (const invalidAlarm of [
    { ...alarm, id: '../alarm' },
    { ...alarm, at: 'not-a-date' },
    { ...alarm, timeZone: 'Not/A_Timezone' }
  ]) {
    assert.throws(() => normalizeNotificationSettings({
      ...base,
      alarms: [invalidAlarm]
    }), /alarm entry is invalid/);
  }

  assert.throws(() => normalizeNotificationSettings({
    ...base,
    alarms: [alarm, alarm]
  }), /alarm entry is invalid/);
});

test('rejects unknown event fields and non-boolean toggles', () => {
  assert.throws(() => normalizeNotificationSettings({
    events: { alarm: true, newTicket: true, customerReply: true, staffChat: true },
    alarms: []
  }), /Notification settings are invalid/);
  assert.throws(() => normalizeNotificationSettings({
    events: { alarm: true, newTicket: 'yes', customerReply: true },
    alarms: []
  }), /Notification settings are invalid/);
});
