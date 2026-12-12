const assert = require('node:assert/strict');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { gunzipSync, gzipSync } = require('node:zlib');
const { Readable } = require('node:stream');
const test = require('node:test');
const {
  ARCHIVE_CONTENT_OVERHEAD,
  createArchiveDecryptionTransform,
  createArchiveEncryptionTransform,
  detectDatabaseArchiveFormat,
  generateRecoveryKey,
  isValidRecoveryKey
} = require('../backup-archive.cjs');

async function collect(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

test('generated recovery keys have 256 bits and a strict portable format', () => {
  const key = generateRecoveryKey();
  assert.equal(key.length, 43);
  assert.equal(isValidRecoveryKey(key), true);
  assert.equal(isValidRecoveryKey(`${key}x`), false);
  assert.equal(isValidRecoveryKey('not a recovery key'), false);
});

test('encrypted archives round-trip and expose no plaintext bytes', async () => {
  const key = generateRecoveryKey();
  const plaintext = Buffer.from('sensitive database export payload');
  const archive = await collect(
    Readable.from([plaintext]).pipe(createArchiveEncryptionTransform(key))
  );

  assert.equal(archive.length, plaintext.length + ARCHIVE_CONTENT_OVERHEAD);
  assert.equal(archive.includes(plaintext), false);
  const decrypted = await collect(
    Readable.from([archive]).pipe(createArchiveDecryptionTransform(key))
  );
  assert.deepEqual(decrypted, plaintext);
});

test('decrypting an encrypted export restores the gzip stream expected by Render', async () => {
  const key = generateRecoveryKey();
  const archivePayload = gzipSync(Buffer.from('database export records'));
  const encrypted = await collect(
    Readable.from([archivePayload]).pipe(createArchiveEncryptionTransform(key))
  );
  const decrypted = await collect(
    Readable.from([encrypted]).pipe(createArchiveDecryptionTransform(key))
  );

  assert.deepEqual(gunzipSync(decrypted), Buffer.from('database export records'));
});

test('encrypted archives reject a wrong recovery key and modified ciphertext', async () => {
  const key = generateRecoveryKey();
  const wrongKey = generateRecoveryKey();
  const archive = await collect(
    Readable.from([Buffer.from('sensitive payload')]).pipe(createArchiveEncryptionTransform(key))
  );

  await assert.rejects(
    collect(Readable.from([archive]).pipe(createArchiveDecryptionTransform(wrongKey)))
  );
  const modified = Buffer.from(archive);
  modified[20] ^= 0x01;
  await assert.rejects(
    collect(Readable.from([modified]).pipe(createArchiveDecryptionTransform(key)))
  );
});

test('archive format detection distinguishes encrypted exports from legacy gzip files', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'hoedown-backup-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const encryptedPath = path.join(directory, 'encrypted.hdsbackup');
  const legacyPath = path.join(directory, 'legacy.jsonl.gz');
  await writeFile(encryptedPath, Buffer.from('HDSDBK01encrypted'));
  await writeFile(legacyPath, Buffer.from([0x1f, 0x8b, 0x08, 0x00]));

  assert.equal(await detectDatabaseArchiveFormat(encryptedPath), 'encrypted');
  assert.equal(await detectDatabaseArchiveFormat(legacyPath), 'legacy');
  await assert.rejects(detectDatabaseArchiveFormat(path.join(directory, 'missing.gz')));
});
