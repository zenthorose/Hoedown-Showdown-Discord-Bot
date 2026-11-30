const assert = require('node:assert/strict');
const test = require('node:test');
const {
  claimInviteForJoin,
  COLLECTION_NAME,
  migrateLegacyInviteCollection,
  saveInvite
} = require('./invites');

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
  await saveInvite(collection, {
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
  assert.equal(COLLECTION_NAME, 'Invites');
  assert.deepEqual(collection.indexes, [
    [{ guildId: 1, inviteCode: 1 }, { unique: true }],
    [{ requestedByDiscordId: 1, createdAt: -1 }],
    [{ joinedMemberDiscordId: 1 }]
  ]);
});

test('claims only the pending invite matching the joined member attribution', async () => {
  const collection = createCollection();
  const joinedAt = new Date('2026-01-02T03:04:05.000Z');
  const claimed = await claimInviteForJoin(collection, {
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

test('renames AlertMeInvites to Invites without replacing existing data', async () => {
  const collectionNames = new Set(['AlertMeInvites']);
  const database = {
    listCollections(filter, options) {
      assert.ok(filter.name instanceof RegExp);
      assert.equal(filter.name.test('AlertMeInvites'), true);
      assert.equal(filter.name.test('Invites'), true);
      assert.deepEqual(options, { nameOnly: true });
      return {
        toArray: async () => [...collectionNames]
          .filter((name) => filter.name.test(name))
          .map((name) => ({ name }))
      };
    },
    collection(name) {
      return {
        async rename(newName) {
          assert.equal(name, 'AlertMeInvites');
          assert.equal(newName, 'Invites');
          collectionNames.delete(name);
          collectionNames.add(newName);
        }
      };
    }
  };

  assert.equal(await migrateLegacyInviteCollection(database), true);
  assert.deepEqual([...collectionNames], ['Invites']);
});

test('does not overwrite either collection if both names already exist', async () => {
  const database = {
    listCollections: () => ({
      toArray: async () => [{ name: 'AlertMeInvites' }, { name: 'Invites' }]
    }),
    collection() {
      throw new Error('No collection should be renamed.');
    }
  };

  await assert.rejects(
    () => migrateLegacyInviteCollection(database),
    /migration stopped to avoid overwriting data/
  );
});
