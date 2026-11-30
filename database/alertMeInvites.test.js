const assert = require('node:assert/strict');
const test = require('node:test');
const {
  claimAlertMeInviteForJoin,
  saveAlertMeInvite
} = require('./alertMeInvites');

function createCollection() {
  const indexes = [];
  const inserted = [];
  const updates = [];
  const record = {
    _id: 'invite-record-id',
    guildId: '123456789012345678',
    inviteCode: 'inviteCode1',
    requestedByDiscordId: '234567890123456789',
    createdByDiscordId: '345678901234567890',
    status: 'pending'
  };
  return {
    indexes,
    inserted,
    updates,
    record,
    async createIndex(...args) {
      indexes.push(args);
    },
    async insertOne(document) {
      inserted.push(document);
    },
    async findOneAndUpdate(filter, update, options) {
      updates.push({ filter, update, options });
      return { value: record };
    }
  };
}

test('stores invite requester, creator and code without a TTL index', async () => {
  const collection = createCollection();
  await saveAlertMeInvite(collection, {
    guildId: '123456789012345678',
    inviteCode: 'inviteCode1',
    requestedByDiscordId: '234567890123456789',
    requestedByUsername: 'requester',
    createdByDiscordId: '345678901234567890',
    createdByUsername: 'creator',
    source: 'team-app-members-button',
    channelId: '456789012345678901',
    roleId: '567890123456789012'
  });

  assert.equal(collection.inserted[0].requestedByDiscordId, '234567890123456789');
  assert.equal(collection.inserted[0].createdByDiscordId, '345678901234567890');
  assert.equal(collection.inserted[0].inviteCode, 'inviteCode1');
  assert.equal(collection.inserted[0].maxUses, 3);
  assert.equal(collection.inserted[0].status, 'pending');
  assert.deepEqual(collection.indexes, [
    [{ guildId: 1, inviteCode: 1 }, { unique: true }],
    [{ requestedByDiscordId: 1, createdAt: -1 }],
    [{ joinedMemberDiscordId: 1 }]
  ]);
});

test('claims only the pending invite matching the joined member attribution', async () => {
  const collection = createCollection();
  const joinedAt = new Date('2026-01-02T03:04:05.000Z');
  const claimed = await claimAlertMeInviteForJoin(collection, {
    guildId: '123456789012345678',
    inviteCode: 'inviteCode1',
    joinedMemberDiscordId: '678901234567890123',
    joinedMemberUsername: 'newcomer',
    joinedAt
  });

  assert.equal(claimed, collection.record);
  assert.deepEqual(collection.updates[0].filter, {
    guildId: '123456789012345678',
    inviteCode: 'inviteCode1',
    status: 'pending'
  });
  assert.equal(collection.updates[0].update.$set.status, 'announcing');
  assert.equal(collection.updates[0].update.$set.joinedMemberDiscordId, '678901234567890123');
  assert.equal(collection.updates[0].update.$set.joinedMemberUsername, 'newcomer');
  assert.equal(collection.updates[0].update.$set.joinedAt, joinedAt);
  assert.equal(collection.updates[0].options.returnDocument, 'after');
});
