const assert = require('node:assert/strict');
const test = require('node:test');
const {
  executeHoedownReset,
  getHoedownResetImpact,
  getHoedownResetImpactId,
  summarizeHoedownResetImpact
} = require('./hoedownReset');

const optInId = '123456789012345678';
const roundId = '234567890123456789';
const teamId = '345678901234567890';

const resetConfig = {
  OptInChannelID: optInId,
  roundChannels: { '1': roundId },
  teamChannels: { 'Team A': teamId }
};

function enabledSettings(overrides = {}) {
  return {
    ENABLE_WIPE_OPTIN: true,
    ENABLE_SET_EVERYONE_VIEW_DENY: true,
    ENABLE_WIPE_ROUND_CHANNELS: true,
    ENABLE_SET_EVERYONE_VIEW_DENY_ROUNDS: true,
    ENABLE_WIPE_TEAM_CHANNELS: true,
    ENABLE_SET_EVERYONE_VIEW_DENY_TEAMS: true,
    ENABLE_REMOVE_MEMBER_OVERWRITES: true,
    ...overrides
  };
}

test('Hoedown Reset impact includes only actions enabled by current settings', () => {
  const allActions = getHoedownResetImpact(resetConfig, enabledSettings());
  assert.equal(allActions.length, 8);
  assert.ok(allActions.some((action) => action.description.includes('older than 14 days')));
  const limitedActions = getHoedownResetImpact(resetConfig, enabledSettings({
    ENABLE_WIPE_OPTIN: false,
    ENABLE_WIPE_ROUND_CHANNELS: false,
    ENABLE_SET_EVERYONE_VIEW_DENY_ROUNDS: false,
    ENABLE_REMOVE_MEMBER_OVERWRITES: false
  }));
  assert.deepEqual(limitedActions.map((action) => action.action), ['deny-everyone-view', 'wipe-messages', 'deny-everyone-view']);
  assert.equal(getHoedownResetImpactId(allActions), getHoedownResetImpactId(allActions));
  assert.notEqual(getHoedownResetImpactId(allActions), getHoedownResetImpactId(limitedActions));
});

test('Hoedown Reset impact summary groups rounds and letter voice channels into ranges', () => {
  const fakeChannelId = (index) => `${String(index).padStart(3, '0')}123456789012345`;
  const rounds = Object.fromEntries(
    Array.from({ length: 16 }, (_, index) => [
      String(index + 1),
      fakeChannelId(index + 1)
    ])
  );
  const teamChannels = {};
  for (let length = 1; length <= 3; length += 1) {
    for (let code = 65; code <= 90; code += 1) {
      const letter = String.fromCharCode(code);
      teamChannels[`Team ${letter.repeat(length)}`] =
        fakeChannelId(Object.keys(teamChannels).length + 20);
    }
  }
  const actions = getHoedownResetImpact({
    OptInChannelID: optInId,
    roundChannels: rounds,
    teamChannels
  }, enabledSettings());

  assert.deepEqual(summarizeHoedownResetImpact(actions), [
    {
      action: 'wipe-messages',
      description: 'Delete recent messages from the Opt-In channel, Rounds 1–16, Letter VCs A–Z, AA–ZZ, AAA–ZZZ; Discord bulk deletion skips messages older than 14 days.'
    },
    {
      action: 'deny-everyone-view',
      description: 'Deny @everyone the ability to view the Opt-In channel, Rounds 1–16, Letter VCs A–Z, AA–ZZ, AAA–ZZZ.'
    },
    {
      action: 'remove-member-overwrites',
      description: 'Remove member-specific permission overrides from Rounds 1–16, Letter VCs A–Z, AA–ZZ, AAA–ZZZ.'
    }
  ]);
});

test('Hoedown Reset executes enabled actions and reports failures without stopping later actions', async () => {
  const optInMessages = new Map([
    ['recent-1', { id: 'recent-1' }],
    ['recent-2', { id: 'recent-2' }]
  ]);
  const permissionEdits = [];
  const overwriteDeletes = [];
  const optInChannel = {
    messages: {
      fetch: async () => new Map(optInMessages)
    },
    isTextBased: () => true,
    bulkDelete: async (messages) => {
      messages.forEach((message, id) => optInMessages.delete(id));
      return messages;
    },
    permissionOverwrites: {
      edit: async (role, permissions) => {
        permissionEdits.push({ role, permissions });
      }
    }
  };
  const roundChannel = {
    messages: { fetch: async () => new Map() },
    isTextBased: () => true,
    bulkDelete: async () => new Map(),
    permissionOverwrites: {
      cache: new Map([
        ['user-1', { id: 'user-1', type: 1 }],
        ['user-2', { id: 'user-2', type: 1 }],
        ['role-1', { id: 'role-1', type: 0 }]
      ]),
      edit: async () => { throw new Error('simulated permission error'); },
      delete: async (id) => {
        overwriteDeletes.push(id);
        if (id === 'user-2') throw new Error('simulated overwrite removal error');
      }
    }
  };
  const teamChannel = {
    isTextBased: () => false,
    permissionOverwrites: {
      cache: new Map(),
      edit: async () => {}
    }
  };
  const channels = new Map([
    [optInId, optInChannel],
    [roundId, roundChannel],
    [teamId, teamChannel]
  ]);
  const onAction = [];

  const result = await executeHoedownReset({
    client: { channels: { fetch: async (id) => channels.get(id) } },
    guild: { roles: { everyone: 'everyone-role' } },
    config: resetConfig,
    settings: enabledSettings(),
    onAction: async (action) => onAction.push(action)
  });

  assert.equal(result.plannedCount, 8);
  assert.equal(result.failedCount, 3);
  assert.equal(result.completedCount, 5);
  assert.equal(optInMessages.size, 0);
  assert.deepEqual(permissionEdits, [{
    role: 'everyone-role',
    permissions: { ViewChannel: false }
  }]);
  assert.deepEqual(overwriteDeletes, ['user-1', 'user-2']);
  assert.equal(onAction.length, 8);
  assert.match(result.failed[0].error, /could not be removed/);
  assert.match(result.failed[1].error, /simulated permission error/);
  assert.match(result.failed[2].error, /not text-based/);
});

test('Hoedown Reset stops message deletion when older messages cannot be bulk deleted', async () => {
  let fetchCount = 0;
  const channel = {
    isTextBased: () => true,
    messages: {
      fetch: async () => {
        fetchCount += 1;
        return new Map([['old-1', { id: 'old-1' }], ['old-2', { id: 'old-2' }]]);
      }
    },
    bulkDelete: async () => new Map()
  };
  const result = await executeHoedownReset({
    client: { channels: { fetch: async () => channel } },
    guild: { roles: { everyone: 'everyone-role' } },
    config: { OptInChannelID: optInId, roundChannels: {}, teamChannels: {} },
    settings: enabledSettings({
      ENABLE_SET_EVERYONE_VIEW_DENY: false,
      ENABLE_WIPE_ROUND_CHANNELS: false,
      ENABLE_SET_EVERYONE_VIEW_DENY_ROUNDS: false,
      ENABLE_WIPE_TEAM_CHANNELS: false,
      ENABLE_SET_EVERYONE_VIEW_DENY_TEAMS: false,
      ENABLE_REMOVE_MEMBER_OVERWRITES: false
    })
  });

  assert.equal(result.completedCount, 1);
  assert.equal(result.failedCount, 0);
  assert.equal(fetchCount, 1);
});
