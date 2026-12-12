const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const test = require('node:test');
const { gzipSync } = require('node:zlib');
const {
  DatabaseExportSizeLimitError,
  getDatabaseRestoreLimits,
  restoreDatabaseExport
} = require('../database-export-restore.cjs');

const databaseTargets = [{ databaseName: 'HoedownInfo', database: {} }];

test('database restore limits default safely and accept positive byte overrides', () => {
  assert.deepEqual(getDatabaseRestoreLimits({}), {
    maxCompressedBytes: 1024 * 1024 * 1024,
    maxDecompressedBytes: 5 * 1024 * 1024 * 1024
  });
  assert.deepEqual(getDatabaseRestoreLimits({
    DATABASE_RESTORE_MAX_COMPRESSED_BYTES: '1048576',
    DATABASE_RESTORE_MAX_DECOMPRESSED_BYTES: '5242880'
  }), {
    maxCompressedBytes: 1048576,
    maxDecompressedBytes: 5242880
  });
  assert.throws(() => getDatabaseRestoreLimits({
    DATABASE_RESTORE_MAX_COMPRESSED_BYTES: 'unlimited'
  }), TypeError);
});

test('database restore rejects compressed and expanded streams above configured limits', async () => {
  const compressed = gzipSync(Buffer.from('x'.repeat(1024)));

  await assert.rejects(
    restoreDatabaseExport(
      Readable.from([compressed]),
      databaseTargets,
      { maxCompressedBytes: compressed.length - 1, maxDecompressedBytes: 2048 }
    ),
    DatabaseExportSizeLimitError
  );
  await assert.rejects(
    restoreDatabaseExport(
      Readable.from([compressed]),
      databaseTargets,
      { maxCompressedBytes: compressed.length + 1, maxDecompressedBytes: 512 }
    ),
    DatabaseExportSizeLimitError
  );
});
