const assert = require('node:assert/strict');
const test = require('node:test');
const {
  COLLECTION_NAME,
  backfillMemberJoinDates,
  recordMemberJoin
} = require('./memberJoinHistory');

function createDatabase() {
  const indexes = [];
  const inserts = [];
  const bulkWrites = [];
  const collection = {
    async createIndex(...args) {
      indexes.push(args);
    },
    async insertOne(record) {
      inserts.push(record);
      return { insertedId: 'join-record-id' };
    },
    async bulkWrite(operations, options) {
      bulkWrites.push({ operations, options });
      return { upsertedCount: operations.length };
    }
  };

  return {
    database: {
      collection(name) {
        assert.equal(name, COLLECTION_NAME);
        return collection;
      }
    },
    indexes,
    inserts,
    bulkWrites
  };
}

test('stores join history with query indexes and no expiration policy', async () => {
  const fixture = createDatabase();
  const record = {
    guildId: '123456789012345678',
    discordId: '234567890123456789',
    joinedAt: new Date('2026-01-02T03:04:05.000Z'),
    recordedAt: new Date('2026-01-02T03:04:06.000Z'),
    attributionStatus: 'matched',
    inviteCode: '3ckz3UPBQ4',
    inviteUses: 63
  };

  const result = await recordMemberJoin(fixture.database, record);

  assert.equal(result.insertedId, 'join-record-id');
  assert.deepEqual(fixture.inserts, [record]);
  assert.deepEqual(fixture.indexes, [
    [{ discordId: 1, joinedAt: -1 }],
    [{ inviteCode: 1, joinedAt: -1 }],
    [{ guildId: 1, discordId: 1, joinedAt: -1 }],
    [
      { guildId: 1, discordId: 1, source: 1 },
      {
        unique: true,
        partialFilterExpression: { source: 'guild-member-backfill' }
      }
    ]
  ]);
});

test('backfills current member join dates with idempotent upserts and no invite attribution', async () => {
  const fixture = createDatabase();
  const joinedAt = new Date('2026-01-02T03:04:05.000Z');
  const result = await backfillMemberJoinDates(fixture.database, '123456789012345678', [
    {
      id: '234567890123456789',
      joinedAt,
      user: { username: 'new.member' },
      displayName: 'New Member'
    },
    { id: 'invalid', joinedAt }
  ]);
  const bulkWrite = fixture.bulkWrites[0];
  const operation = bulkWrite.operations[0].updateOne;

  assert.equal(result.processedCount, 1);
  assert.equal(result.skippedCount, 1);
  assert.equal(bulkWrite.options.ordered, false);
  assert.deepEqual(operation.filter, {
    guildId: '123456789012345678',
    discordId: '234567890123456789',
    source: 'guild-member-backfill'
  });
  assert.equal(operation.update.$set.joinedAt, joinedAt);
  assert.equal(operation.update.$set.attributionStatus, 'baseline-unavailable');
  assert.equal(operation.update.$set.username, 'new.member');
  assert.equal(operation.upsert, true);
});

test('rejects invalid IDs and attribution statuses before writing', async () => {
  const fixture = createDatabase();
  const valid = {
    guildId: '123456789012345678',
    discordId: '234567890123456789',
    attributionStatus: 'unmatched'
  };

  await assert.rejects(
    () => recordMemberJoin(fixture.database, { ...valid, guildId: 'invalid' }),
    /valid guild ID/
  );
  await assert.rejects(
    () => recordMemberJoin(fixture.database, { ...valid, attributionStatus: 'guessed' }),
    /valid invite attribution status/
  );
  assert.equal(fixture.inserts.length, 0);
});
