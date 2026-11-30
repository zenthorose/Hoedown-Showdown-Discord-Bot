const assert = require('node:assert/strict');
const test = require('node:test');
const { createNotificationRepeatController } = require('./notification-repeat.js');

function createTimers() {
  const timers = [];
  return {
    timers,
    setTimer(callback, delay) {
      const timer = { callback, delay, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer(timer) {
      timer.cleared = true;
    }
  };
}

async function flush() {
  await new Promise((resolve) => setImmediate(resolve));
}

test('plays the initial sound and configured additional plays, then stops', async () => {
  const timers = createTimers();
  const plays = [];
  const states = [];
  const controller = createNotificationRepeatController({
    playSound: async (soundId) => plays.push(soundId),
    onStateChange: (state) => states.push(state),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer
  });

  controller.start({
    eventName: 'alarm',
    soundId: 'builtin:classic-chime',
    repeat: {
      enabled: true,
      mode: 'fixed_count',
      additionalPlays: 2,
      intervalSeconds: 4
    }
  });
  await flush();
  assert.deepEqual(plays, ['builtin:classic-chime']);
  assert.equal(timers.timers[0].delay, 4000);
  timers.timers[0].callback();
  await flush();
  timers.timers[1].callback();
  await flush();

  assert.equal(plays.length, 3);
  assert.deepEqual(states.at(-1), []);
});

test('until-dismissed playback repeats until stopped and clears its timer', async () => {
  const timers = createTimers();
  let plays = 0;
  const states = [];
  const controller = createNotificationRepeatController({
    playSound: async () => { plays += 1; },
    onStateChange: (state) => states.push(state),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer
  });

  controller.start({
    eventName: 'customerReply',
    soundId: 'builtin:soft-bell',
    repeat: {
      enabled: true,
      mode: 'until_dismissed',
      additionalPlays: 1,
      intervalSeconds: 2
    }
  });
  await flush();
  assert.equal(plays, 1);
  assert.equal(timers.timers[0].delay, 2000);
  timers.timers[0].callback();
  await flush();
  assert.equal(plays, 2);

  assert.equal(controller.stop(), true);
  assert.equal(controller.stop(), false);
  assert.equal(timers.timers[1].cleared, true);
  assert.deepEqual(states.at(-1), []);
});

test('keeps repeat sessions independent across event types', async () => {
  const timers = createTimers();
  const plays = [];
  const states = [];
  const controller = createNotificationRepeatController({
    playSound: async (soundId) => plays.push(soundId),
    onStateChange: (state) => states.push(state),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer
  });
  const repeat = {
    enabled: true,
    mode: 'until_dismissed',
    additionalPlays: 1,
    intervalSeconds: 2
  };

  controller.start({ eventName: 'alarm', soundId: 'alarm-sound', repeat });
  controller.start({ eventName: 'newTicket', soundId: 'ticket-sound', repeat });
  await flush();

  assert.deepEqual(plays.sort(), ['alarm-sound', 'ticket-sound']);
  assert.equal(states.at(-1).length, 2);
  assert.equal(controller.stop('alarm'), true);
  assert.equal(states.at(-1).length, 1);
  assert.equal(controller.stop(), true);
  assert.deepEqual(states.at(-1), []);
});

test('stopping an active sound cancels playback without scheduling another repeat', async () => {
  const timers = createTimers();
  let stopped = false;
  const controller = createNotificationRepeatController({
    playSound: async (_soundId, session) => new Promise((resolve) => {
      session.stopPlayback = () => {
        stopped = true;
        resolve();
      };
    }),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer
  });

  controller.start({
    eventName: 'alarm',
    soundId: 'builtin:classic-chime',
    repeat: {
      enabled: true,
      mode: 'until_dismissed',
      additionalPlays: 2,
      intervalSeconds: 1
    }
  });
  await flush();
  assert.equal(controller.stop('alarm'), true);
  await flush();

  assert.equal(stopped, true);
  assert.equal(timers.timers.length, 0);
});

test('snoozes an until-dismissed sound and resumes it after the requested delay', async () => {
  const timers = createTimers();
  let plays = 0;
  const now = 1_800_000_000_000;
  const states = [];
  const controller = createNotificationRepeatController({
    playSound: async () => { plays += 1; },
    onStateChange: (state) => states.push(state),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    now: () => now
  });

  controller.start({
    eventName: 'newTicket',
    soundId: 'builtin:classic-chime',
    repeat: {
      enabled: true,
      mode: 'until_dismissed',
      additionalPlays: 2,
      intervalSeconds: 3
    }
  });
  await flush();
  assert.equal(plays, 1);
  const repeatTimer = timers.timers[0];

  assert.equal(controller.snooze('newTicket', 5 * 60 * 1000), true);
  assert.equal(repeatTimer.cleared, true);
  assert.equal(timers.timers[1].delay, 5 * 60 * 1000);
  assert.equal(states.at(-1)[0].state, 'snoozed');
  assert.equal(states.at(-1)[0].snoozedUntil, now + 5 * 60 * 1000);

  timers.timers[1].callback();
  await flush();
  assert.equal(plays, 2);
  assert.equal(states.at(-1)[0].state, 'waiting');
  assert.equal(states.at(-1)[0].snoozedUntil, null);
  assert.equal(controller.stop('newTicket'), true);
});

test('only until-dismissed notifications can be snoozed', async () => {
  const controller = createNotificationRepeatController({
    playSound: async () => {}
  });
  controller.start({
    eventName: 'alarm',
    soundId: 'alarm-sound',
    repeat: {
      enabled: true,
      mode: 'fixed_count',
      additionalPlays: 1,
      intervalSeconds: 1
    }
  });
  await flush();
  assert.equal(controller.snooze('alarm', 5 * 60 * 1000), false);
  controller.stop();
});
