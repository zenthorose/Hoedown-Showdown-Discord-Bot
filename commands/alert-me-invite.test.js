const assert = require('node:assert/strict');
const test = require('node:test');
const config = require('../config.json');
const adminDatabase = require('../database/hoedownInfo');
const command = require('./alert-me-invite');

function createInteraction({
  roleCanView = true,
  userIsAdmin = true,
  botCanManageRoles = true,
  botIsAboveAlertRole = true
} = {}) {
  const inviteOptions = [];
  const replies = [];
  let channelFetchCount = 0;
  const role = { id: config.ALERT_ME_ROLE_ID, managed: false };
  const channel = {
    id: config.ALERT_ME_INVITE_CHANNEL_ID,
    permissionsFor(subject) {
      if (subject === role) {
        return { has: () => roleCanView };
      }
      return { has: () => true };
    },
    async createInvite(options) {
      inviteOptions.push(options);
      return { url: 'https://discord.gg/example', code: 'exampleCode' };
    }
  };
  const requester = {
    displayName: 'Requesting Member',
    user: { username: 'requester', tag: 'requester#0001', bot: false }
  };
  const interaction = {
    user: { id: '123456789012345678', tag: 'Admin#0001' },
    options: { getUser: () => ({ id: '234567890123456789', tag: 'requester#0001', username: 'requester' }) },
    client: {
      isReady: () => true,
      user: { id: 'bot-user-id' },
      channels: { fetch: async () => ({ send: async () => {} }) }
    },
    guild: {
      id: '345678901234567890',
      members: {
        fetch: async (id) => id === '234567890123456789' ? requester : ({
          roles: {
            cache: {
              some: callback => (userIsAdmin ? [{ id: config.allowedRoles[0] }] : []).some(callback)
            }
          }
        }),
        fetchMe: async () => ({
          permissions: { has: () => botCanManageRoles },
          roles: {
            highest: {
              comparePositionTo: () => botIsAboveAlertRole ? 1 : 0
            }
          }
        })
      },
      channels: {
        fetch: async () => {
          channelFetchCount += 1;
          return channel;
        }
      },
      roles: { fetch: async () => role },
      invites: { delete: async () => {} }
    },
    async deferReply() {
      interaction.deferred = true;
    },
    async editReply(content) {
      replies.push(content);
    }
  };

  return { interaction, inviteOptions, replies, getChannelFetchCount: () => channelFetchCount };
}

test('/alert-me-invite creates a tracked invite and stores its audit event', async (t) => {
  const auditEvents = [];
  const inviteRecords = [];
  t.mock.method(adminDatabase, 'connectHoedownInfoDatabase', async () => ({
    collection: (name) => {
      assert.equal(name, 'AlertMeInvites');
      return {
        createIndex: async () => {},
        insertOne: async (record) => inviteRecords.push(record)
      };
    }
  }));
  t.mock.method(adminDatabase, 'connectAdminDatabase', async () => ({
    collection: (name) => {
      assert.equal(name, 'adminAudit');
      return { insertOne: async (event) => auditEvents.push(event) };
    }
  }));
  const { interaction, inviteOptions, replies } = createInteraction();

  await command.execute(interaction);

  assert.equal(inviteOptions.length, 1);
  assert.equal(inviteOptions[0].maxAge, 86400);
  assert.equal(inviteOptions[0].maxUses, 3);
  assert.equal(inviteOptions[0].unique, true);
  assert.deepEqual(inviteOptions[0].roles.map(role => role.id), [config.ALERT_ME_ROLE_ID]);
  assert.match(replies[0], /https:\/\/discord\.gg\/example/);
  assert.match(replies[0], /intended for 1 join/);
  assert.match(replies[0], /receive <@&1183686835130601487>/);
  assert.equal(auditEvents[0].action, 'create-alert-me-invite');
  assert.equal(auditEvents[0].details.source, 'discord-slash-command');
  assert.equal(auditEvents[0].details.inviteCode, 'exampleCode');
  assert.equal(auditEvents[0].details.requestedByDiscordId, '234567890123456789');
  assert.equal(JSON.stringify(auditEvents[0]).includes('discord.gg/example'), false);
  assert.equal(inviteRecords[0].inviteCode, 'exampleCode');
  assert.equal(inviteRecords[0].requestedByDiscordId, '234567890123456789');
  assert.equal(inviteRecords[0].createdByDiscordId, '123456789012345678');
  assert.equal(inviteRecords[0].maxUses, 3);
});

test('/alert-me-invite checks admin permission before fetching the target channel', async () => {
  const { interaction, inviteOptions, replies, getChannelFetchCount } =
    createInteraction({ userIsAdmin: false });

  await command.execute(interaction);

  assert.equal(getChannelFetchCount(), 0);
  assert.equal(inviteOptions.length, 0);
  assert.match(replies[0], /do not have permission/);
});

test('/alert-me-invite does not require the Alert Me! role to view the channel', async (t) => {
  t.mock.method(adminDatabase, 'connectHoedownInfoDatabase', async () => ({
    collection: () => ({
      createIndex: async () => {},
      insertOne: async () => {}
    })
  }));
  t.mock.method(adminDatabase, 'connectAdminDatabase', async () => ({
    collection: () => ({ insertOne: async () => {} })
  }));
  const { interaction, inviteOptions, replies } = createInteraction({ roleCanView: false });

  await command.execute(interaction);

  assert.equal(inviteOptions.length, 1);
  assert.match(replies[0], /https:\/\/discord\.gg\/example/);
});

test('/alert-me-invite requires Manage Roles and role hierarchy access', async () => {
  const missingPermission = createInteraction({ botCanManageRoles: false });
  await command.execute(missingPermission.interaction);
  assert.equal(missingPermission.inviteOptions.length, 0);
  assert.match(missingPermission.replies[0], /Manage Roles permission/);

  const roleTooHigh = createInteraction({ botIsAboveAlertRole: false });
  await command.execute(roleTooHigh.interaction);
  assert.equal(roleTooHigh.inviteOptions.length, 0);
  assert.match(roleTooHigh.replies[0], /below my highest role/);
});
