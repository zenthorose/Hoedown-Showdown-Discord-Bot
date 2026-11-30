const assert = require('node:assert/strict');
const test = require('node:test');
const {
  findLatestRoundOptInMessage,
  removeOptInReactions
} = require('./optInReactions');

function collection(messages) {
  const result = new Map(messages.map((message) => [message.id, message]));
  Object.defineProperty(result, 'last', {
    value: () => messages[messages.length - 1]
  });
  return result;
}

test('round opt-in lookup matches the requested embed title and selects the newest bot post', async () => {
  const olderMatch = {
    id: '100',
    author: { id: 'bot' },
    embeds: [{ title: 'Round 2!' }],
    createdTimestamp: 100
  };
  const newestMatch = {
    id: '200',
    author: { id: 'bot' },
    embeds: [{ title: 'Round 2!' }],
    createdTimestamp: 200
  };
  const channel = {
    guildId: 'guild',
    isTextBased: () => true,
    messages: {
      fetch: async () => collection([
        {
          id: '300',
          author: { id: 'bot' },
          embeds: [{ title: 'Round 1!' }],
          createdTimestamp: 300
        },
        olderMatch,
        newestMatch,
        {
          id: '400',
          author: { id: 'someone-else' },
          embeds: [{ title: 'Round 2!' }],
          createdTimestamp: 400
        }
      ])
    }
  };

  const result = await findLatestRoundOptInMessage({
    client: {
      user: { id: 'bot' },
      channels: { fetch: async () => channel }
    },
    channelId: 'opt-in',
    guildId: 'guild',
    roundNumber: 2
  });

  assert.equal(result, newestMatch);
});

test('removes a selected member reaction using the configured Opt-In channel', async () => {
  const targetId = '123456789012345678';
  const removedIds = [];
  let fetchedChannelId = '';
  const reaction = {
    users: {
      fetch: async () => new Map([[targetId, { id: targetId }]]),
      remove: async (userId) => removedIds.push(userId)
    }
  };
  const slotMessage = {
    id: 'slot-message',
    author: { id: 'bot' },
    embeds: [{ title: 'Round 1!' }],
    reactions: { cache: new Map([['👍', reaction]]) }
  };
  const channel = {
    guildId: 'guild',
    isTextBased: () => true,
    permissionsFor: () => ({ has: (permissions) => permissions.length === 3 }),
    messages: { fetch: async () => collection([slotMessage]) }
  };

  const result = await removeOptInReactions({
    user: { id: 'bot' },
    channels: {
      fetch: async (channelId) => {
        fetchedChannelId = channelId;
        return channel;
      }
    }
  }, {
    id: 'guild',
    members: { me: { id: 'bot' } }
  }, { id: targetId }, 'managed-optin-channel');

  assert.equal(fetchedChannelId, 'managed-optin-channel');
  assert.deepEqual(result, { removedCount: 1, failedCount: 0, slotCount: 1 });
  assert.deepEqual(removedIds, [targetId]);
});
