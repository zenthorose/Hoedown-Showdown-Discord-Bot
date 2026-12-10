const assert = require('node:assert/strict');
const test = require('node:test');
const {
  getConfiguredTempVoiceChannels,
  grantTempVoiceAccess
} = require('./tempVoiceChat');

const voiceChannelId = '123456789012345678';
const logChannelId = '234567890123456789';
const userId = '345678901234567890';
const fillInRoleId = '456789012345678901';

function createChannel(name, id, voice = true) {
  return {
    id,
    name,
    isVoiceBased: () => voice,
    permissionOverwrites: {
      edits: [],
      edit(targetId, permissions) {
        this.edits.push({ targetId, permissions });
        return Promise.resolve();
      }
    }
  };
}

test('configured voice-channel choices only include existing configured voice channels', async () => {
  const voice = createChannel('Team A Voice', voiceChannelId);
  const text = createChannel('Round 1 Chat', logChannelId, false);
  const channels = new Map([[voiceChannelId, voice], [logChannelId, text]]);
  let fetched = false;
  const result = await getConfiguredTempVoiceChannels({
    channels: {
      cache: channels,
      fetch: async () => { fetched = true; }
    }
  }, {
    teamChannels: { 'Team A': voiceChannelId },
    roundChannels: { '1': logChannelId }
  });

  assert.equal(fetched, true);
  assert.deepEqual(result, [{ key: 'Team A', name: 'Team A Voice' }]);
});

test('temporary voice access grants selected members and the Fill In role and logs the action', async () => {
  const voice = createChannel('Team A Voice', voiceChannelId);
  const logMessages = [];
  const logChannel = { send: async (message) => logMessages.push(message) };
  const guild = {
    channels: {
      cache: new Map([[voiceChannelId, voice]]),
      fetch: async () => voice
    },
    members: {
      cache: new Map([[userId, { user: { tag: 'member#0001' } }]]),
      fetch: async () => null
    },
    roles: {
      cache: {
        find: (predicate) => {
          const role = { id: fillInRoleId, name: 'Fill In' };
          return predicate(role) ? role : null;
        }
      }
    }
  };
  const result = await grantTempVoiceAccess({
    client: { channels: { fetch: async () => logChannel } },
    guild,
    config: {
      teamChannels: { 'Team A': voiceChannelId },
      roundChannels: {},
      LOG_CHANNEL_ID: logChannelId
    },
    channelKey: 'a',
    userIds: [userId],
    actorLabel: 'staff#0001',
    configuredOnly: true
  });

  assert.deepEqual(result, {
    channelName: 'Team A Voice',
    userGrantedCount: 1,
    fillInGranted: true,
    grantedCount: 2,
    failedCount: 0
  });
  assert.deepEqual(voice.permissionOverwrites.edits.map((edit) => edit.targetId), [userId, fillInRoleId]);
  assert.deepEqual(voice.permissionOverwrites.edits[0].permissions, {
    ViewChannel: true,
    SendMessages: true,
    ReadMessageHistory: true,
    Connect: true,
    Speak: true
  });
  assert.equal(logMessages.length, 1);
  assert.match(logMessages[0], /\/temp-vc\*\* used by \*\*staff#0001\*\* -> VC: \*\*Team A Voice\*\*/);
});

test('configured-only temporary voice access rejects unconfigured channel keys', async () => {
  await assert.rejects(
    grantTempVoiceAccess({
      client: {},
      guild: { channels: { cache: new Map(), fetch: async () => null } },
      config: { teamChannels: {}, roundChannels: {} },
      channelKey: 'Other VC',
      userIds: [],
      actorLabel: 'staff',
      configuredOnly: true
    }),
    /Choose a configured voice channel/
  );
});
