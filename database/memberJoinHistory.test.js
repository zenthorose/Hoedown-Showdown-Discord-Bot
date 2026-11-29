const assert = require('node:assert/strict');
const test = require('node:test');
const {
  COLLECTION_NAME,
  recordMemberJoin
} = require('./memberJoinHistory');

function createDatabase() {
  const indexes = [];
  const inserts = [];
  const collection = {
    async createIndex(...args) {
      indexes.push(args);
    },
    async insertOne(record) {
      inserts.push(record);
      return { insertedId: 'join-record-id' };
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
    inserts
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
    [{ inviteCode: 1, joinedAt: -1 }]
  ]);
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
