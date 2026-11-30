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

test('notification settings default event toggles on, repeats off, and no alarms', () => {
  const defaults = getDefaultNotificationSettings();
  assert.deepEqual(normalizeNotificationSettings(undefined), defaults);
  assert.equal(defaults.repeats.alarm.enabled, false);
  assert.equal(defaults.repeats.newTicket.enabled, false);
  assert.equal(defaults.repeats.customerReply.enabled, false);
  assert.equal(defaults.events.staffReply, false);
  assert.equal(defaults.repeats.staffReply.enabled, false);
});

test('normalizes valid event toggles and one-time alarms', () => {
  const value = {
    events: { alarm: false, newTicket: true, customerReply: false, staffReply: true },
    repeats: {
      alarm: {
        enabled: true,
        mode: 'until_dismissed',
        additionalPlays: 2,
        intervalSeconds: 5
      },
      newTicket: {
        enabled: true,
        mode: 'fixed_count',
        additionalPlays: 3,
        intervalSeconds: 2
      },
      customerReply: {
        enabled: false,
        mode: 'fixed_count',
        additionalPlays: 1,
        intervalSeconds: 10
      },
      staffReply: {
        enabled: true,
        mode: 'until_dismissed',
        additionalPlays: 1,
        intervalSeconds: 8
      }
    },
    alarms: [alarm]
  };

  assert.deepEqual(normalizeNotificationSettings(value), value);
});

test('defaults repeat settings for older saved notification preferences', () => {
  const legacy = {
    events: { alarm: true, newTicket: false, customerReply: true },
    alarms: []
  };
  const normalized = normalizeNotificationSettings(legacy);
  assert.deepEqual(normalized.events, { ...legacy.events, staffReply: false });
  assert.deepEqual(normalized.alarms, []);
  assert.deepEqual(normalized.repeats, getDefaultNotificationSettings().repeats);
});

test('rejects invalid repeat modes, counts, intervals and event keys', () => {
  const defaults = getDefaultNotificationSettings();
  for (const repeat of [
    { ...defaults.repeats.alarm, mode: 'forever' },
    { ...defaults.repeats.alarm, additionalPlays: 0 },
    { ...defaults.repeats.alarm, additionalPlays: 11 },
    { ...defaults.repeats.alarm, intervalSeconds: 0 },
    { ...defaults.repeats.alarm, intervalSeconds: 61 },
    { ...defaults.repeats.alarm, enabled: 'yes' }
  ]) {
    assert.throws(() => normalizeNotificationSettings({
      ...defaults,
      repeats: { ...defaults.repeats, alarm: repeat }
    }), /repeat setting is invalid/);
  }
  assert.throws(() => normalizeNotificationSettings({
    ...defaults,
    repeats: { ...defaults.repeats, staffChat: defaults.repeats.alarm }
  }), /repeat settings are invalid/);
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
