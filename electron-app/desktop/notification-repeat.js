'use strict';

(function initializeNotificationRepeat(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.hoedownNotificationRepeat = api;
})(typeof globalThis === 'object' ? globalThis : this, function createNotificationRepeatModule() {
  function createNotificationRepeatController({
    playSound,
    onStateChange = () => {},
    onError = () => {},
    setTimer = setTimeout,
    clearTimer = clearTimeout,
    now = Date.now
  } = {}) {
    if (typeof playSound !== 'function') {
      throw new TypeError('A notification sound player is required.');
    }

    const activeSessions = new Map();

    function publishState() {
      onStateChange([...activeSessions.values()]
        .filter((session) => session.enabled)
        .map((session) => ({
          eventName: session.eventName,
          mode: session.mode,
          state: session.state,
          playNumber: session.plays + 1,
          totalPlays: session.mode === 'fixed_count'
            ? session.additionalPlays + 1
            : null,
          intervalSeconds: session.intervalSeconds,
          snoozedUntil: session.snoozedUntil
        })));
    }

    function stop(eventName) {
      const sessions = eventName === undefined
        ? [...activeSessions.values()]
        : [activeSessions.get(eventName)].filter(Boolean);
      if (!sessions.length) return false;
      for (const session of sessions) {
        activeSessions.delete(session.eventName);
        session.cancelled = true;
        session.playGeneration += 1;
        if (session.timer !== null) clearTimer(session.timer);
        if (typeof session.stopPlayback === 'function') session.stopPlayback();
      }
      publishState();
      return true;
    }

    function finish(session) {
      if (activeSessions.get(session.eventName) !== session) return false;
      activeSessions.delete(session.eventName);
      session.cancelled = true;
      session.playGeneration += 1;
      if (session.timer !== null) clearTimer(session.timer);
      session.stopPlayback = null;
      publishState();
      return true;
    }

    function snooze(eventName, delayMs) {
      if (!Number.isInteger(delayMs) || delayMs < 1 || delayMs > 24 * 60 * 60 * 1000) {
        throw new TypeError('Notification snooze duration is invalid.');
      }
      const session = activeSessions.get(eventName);
      if (!session || session.mode !== 'until_dismissed') return false;
      if (session.timer !== null) clearTimer(session.timer);
      session.timer = null;
      session.playGeneration += 1;
      if (typeof session.stopPlayback === 'function') session.stopPlayback();
      session.state = 'snoozed';
      session.plays = 0;
      session.snoozedUntil = now() + delayMs;
      session.timer = setTimer(() => {
        session.timer = null;
        if (activeSessions.get(session.eventName) !== session || session.cancelled) return;
        session.snoozedUntil = null;
        void session.playNext();
      }, delayMs);
      publishState();
      return true;
    }

    function start({ eventName, soundId, repeat } = {}) {
      if (typeof eventName !== 'string' || typeof soundId !== 'string' ||
          !repeat || typeof repeat.enabled !== 'boolean') {
        throw new TypeError('Notification repeat settings are invalid.');
      }
      if (repeat.enabled &&
          (!['fixed_count', 'until_dismissed'].includes(repeat.mode) ||
            !Number.isInteger(repeat.additionalPlays) ||
            repeat.additionalPlays < 1 || repeat.additionalPlays > 10 ||
            !Number.isInteger(repeat.intervalSeconds) ||
            repeat.intervalSeconds < 1 || repeat.intervalSeconds > 60)) {
        throw new TypeError('Notification repeat settings are invalid.');
      }

      stop(eventName);
      const session = {
        eventName,
        mode: repeat.mode,
        enabled: repeat.enabled,
        additionalPlays: repeat.additionalPlays,
        intervalSeconds: repeat.intervalSeconds,
        soundId,
        plays: 0,
        playGeneration: 0,
        state: 'playing',
        snoozedUntil: null,
        timer: null,
        stopPlayback: null,
        playNext: null,
        cancelled: false
      };
      activeSessions.set(eventName, session);

      const playNext = async () => {
        if (activeSessions.get(session.eventName) !== session || session.cancelled) return;
        const playGeneration = ++session.playGeneration;
        session.state = 'playing';
        publishState();
        try {
          await playSound(session.soundId, session);
        } catch (error) {
          if (activeSessions.get(session.eventName) === session) {
            finish(session);
            onError(error);
          }
          return;
        }
        if (activeSessions.get(session.eventName) !== session || session.cancelled ||
            session.playGeneration !== playGeneration) return;
        session.stopPlayback = null;
        session.plays += 1;
        if (!session.enabled ||
            (session.mode === 'fixed_count' &&
              session.plays >= session.additionalPlays + 1)) {
          finish(session);
          return;
        }
        session.state = 'waiting';
        publishState();
        session.timer = setTimer(() => {
          session.timer = null;
          void playNext();
        }, session.intervalSeconds * 1000);
      };

      session.playNext = playNext;
      void playNext();
      return session;
    }

    return { start, stop, snooze };
  }

  return { createNotificationRepeatController };
});
