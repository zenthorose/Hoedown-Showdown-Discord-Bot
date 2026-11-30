const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  BUILT_IN_SOUND_IDS,
  DEFAULT_SOUND_ID,
  createNotificationSoundStore
} = require('./notification-sound-store.cjs');

async function withStore(run) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'notification-sounds-'));
  try {
    await run(createNotificationSoundStore(directory));
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

test('stores, reads, selects, and removes profile-local custom sounds', async () => {
  await withStore(async (store) => {
    const wav = Buffer.alloc(16);
    wav.write('RIFF', 0, 'ascii');
    wav.write('WAVE', 8, 'ascii');
    const saved = await store.save('team-alert.wav', wav);

    assert.deepEqual(await store.list(), [saved]);
    assert.equal((await store.read(saved.id)).dataUrl, `data:audio/wav;base64,${wav.toString('base64')}`);
    assert.equal(await store.setSelectedId(saved.id), saved.id);
    assert.equal(await store.getSelectedId(), saved.id);
    assert.equal(await store.remove(saved.id), true);
    assert.equal(await store.getSelectedId(), DEFAULT_SOUND_ID);
    assert.deepEqual(await store.list(), []);
  });
});

test('defaults to a built-in sound and rejects invalid uploads or selections', async () => {
  await withStore(async (store) => {
    assert.equal(await store.getSelectedId(), DEFAULT_SOUND_ID);
    assert.ok(BUILT_IN_SOUND_IDS.includes(DEFAULT_SOUND_ID));
    await assert.rejects(store.save('../bad.wav', Buffer.from('not audio')), /valid MP3, OGG, or WAV/);
    await assert.rejects(store.save('bad.exe', Buffer.from('not audio')), /valid MP3, OGG, or WAV/);
    await assert.rejects(store.setSelectedId('..\\outside'), /selected custom sound is invalid/);
  });
});
