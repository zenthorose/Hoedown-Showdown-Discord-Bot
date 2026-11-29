const assert = require('node:assert/strict');
const test = require('node:test');
const { announceMatchedAlertMeInvite } = require('./alertMeInviteJoin');

function createFixture({
  channelSend = async () => ({ id: 'announcement-id' }),
  deleteInvite = async () => {},
  leaveInviteActive = false
} = {}) {
  const invite = {
    _id: 'stored-invite-id',
    guildId: '345678901234567890',
    inviteCode: 'exampleCode',
    channelId: '567890123456789012',
    requestedByDiscordId: '123456789012345678',
    createdByDiscordId: '234567890123456789',
    createdByUsername: 'creator-name'
  };
  const updates = [];
  const deletes = [];
  const inviteFetches = [];
  const sentMessages = [];
  const activeInvites = new Map([[invite.inviteCode, invite]]);
  const collection = {
    async createIndex() {},
    async findOneAndUpdate() {
      return { value: invite };
    },
    async updateOne(filter, update) {
      updates.push({ filter, update });
    }
  };
  const guild = {
    invites: {
      async delete(...args) {
        deletes.push(args);
        await deleteInvite(...args);
        if (!leaveInviteActive) activeInvites.delete(args[0]);
      },
      async fetch(options) {
        inviteFetches.push(options);
        return activeInvites;
      }
    }
  };
  const client = {
    channels: {
      async fetch(id) {
        return {
          id,
          async send(message) {
            sentMessages.push(message);
            return channelSend(message);
          }
        };
      }
    }
  };
  const record = {
    guildId: '345678901234567890',
    discordId: '456789012345678901',
    username: 'new.member',
    joinedAt: new Date('2026-01-02T03:04:05.000Z'),
    inviteCode: 'exampleCode'
  };

  return {
    activeInvites,
    client,
    collection,
    deletes,
    guild,
    invite,
    inviteFetches,
    record,
    sentMessages,
    updates
  };
}

test('announces the selected member, joiner, invite code and command creator, then deletes the invite', async () => {
  const fixture = createFixture();

  await announceMatchedAlertMeInvite({
    ...fixture,
    channelId: '567890123456789012'
  });

  assert.deepEqual(fixture.sentMessages[0], {
    content: '<@123456789012345678> invited <@456789012345678901> with invite code `exampleCode`, created by creator-name.',
    allowedMentions: {
      parse: [],
      users: ['123456789012345678', '456789012345678901']
    }
  });
  assert.deepEqual(fixture.deletes, [[
    'exampleCode',
    'Alert Me! join attribution was announced'
  ]]);
  assert.deepEqual(fixture.inviteFetches, [{
    channelId: '567890123456789012',
    cache: false
  }]);
  assert.equal(fixture.activeInvites.has('exampleCode'), false);
  assert.deepEqual(
    fixture.updates.map(({ update }) => update.$set.status),
    ['announced', 'completed']
  );
});

test('does not duplicate allowed mentions when requester and joiner IDs overlap', async () => {
  const fixture = createFixture();
  fixture.record.discordId = fixture.invite.requestedByDiscordId;

  await announceMatchedAlertMeInvite({
    ...fixture,
    channelId: '567890123456789012'
  });

  assert.deepEqual(fixture.sentMessages[0].allowedMentions.users, [
    '123456789012345678'
  ]);
  assert.equal(fixture.deletes.length, 1);
});

test('deletes the invite after a matched join even if the announcement cannot be posted', async () => {
  const fixture = createFixture({
    channelSend: async () => { throw new Error('Channel unavailable'); }
  });

  await assert.rejects(
    announceMatchedAlertMeInvite({
      ...fixture,
      channelId: '567890123456789012'
    }),
    /Channel unavailable/
  );

  assert.deepEqual(fixture.deletes, [[
    'exampleCode',
    'Alert Me! invite was used and its join was recorded'
  ]]);
  assert.equal(fixture.updates[0].update.$set.status, 'announcement-failed');
  assert.ok(fixture.updates[0].update.$set.deletedAt instanceof Date);
});

test('reports when Discord still lists an invite after deletion', async () => {
  const fixture = createFixture({ leaveInviteActive: true });

  await assert.rejects(
    announceMatchedAlertMeInvite({
      ...fixture,
      channelId: '567890123456789012',
      logger: { info() {}, error() {} }
    }),
    /still lists invite exampleCode after deletion/
  );

  assert.equal(fixture.updates[1].update.$set.status, 'announced-delete-failed');
  assert.equal(fixture.activeInvites.has('exampleCode'), true);
});
