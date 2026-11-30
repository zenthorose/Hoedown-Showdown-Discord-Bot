const assert = require('node:assert/strict');
const test = require('node:test');
const { PermissionsBitField } = require('discord.js');
const config = require('../config.json');
const { createAlertMeInvite } = require('./alertMeInvite');

function createDiscordFixture({
  allowed = true,
  canManageRoles = true,
  canDeleteInvites = true,
  aboveAlertRole = true,
  roleId = config.ALERT_ME_ROLE_ID
} = {}) {
  const inviteOptions = [];
  const alertRole = { id: config.ALERT_ME_ROLE_ID, managed: false };
  const fillInRole = { id: config.FILL_IN_ROLE_ID, managed: false };
  const selectedRole = new Map([
    [alertRole.id, alertRole],
    [fillInRole.id, fillInRole]
  ]).get(roleId);
  const actorDiscordId = '123456789012345678';
  const requestedByDiscordId = '234567890123456789';
  const actor = {
    user: { username: 'staff-username' },
    roles: {
      cache: {
        some: (callback) => (allowed ? [{ id: config.allowedRoles[0] }] : []).some(callback)
      }
    }
  };
  const requestedBy = {
    displayName: 'Requesting Member',
    user: { username: 'requester', bot: false }
  };
  const botMember = {
    permissions: {
      has: (permission) => permission === PermissionsBitField.Flags.ManageRoles
        ? canManageRoles
        : permission === PermissionsBitField.Flags.ManageGuild && canDeleteInvites
    },
    roles: {
      highest: {
        comparePositionTo: () => aboveAlertRole ? 1 : 0
      }
    }
  };
  const channel = {
    id: config.ALERT_ME_INVITE_CHANNEL_ID,
    permissionsFor(subject) {
      if (subject === alertRole || subject === fillInRole) return { has: () => false };
      return {
        has: (permission) => permission === PermissionsBitField.Flags.CreateInstantInvite ||
          (permission === PermissionsBitField.Flags.ManageChannels && canDeleteInvites)
      };
    },
    async createInvite(options) {
      inviteOptions.push(options);
      return { url: 'https://discord.gg/example', code: 'exampleCode' };
    }
  };
  const guild = {
    id: '345678901234567890',
    members: {
      fetch: async (id) => id === actorDiscordId ? actor : requestedBy,
      fetchMe: async () => botMember
    },
    channels: { fetch: async () => channel },
    roles: { fetch: async () => selectedRole || null }
  };
  const discordClient = { isReady: () => true };

  return { guild, discordClient, inviteOptions, actorDiscordId, requestedByDiscordId };
}

test('invite records the selected requester and creates a three-use attribution buffer', async () => {
  const fixture = createDiscordFixture();

  const result = await createAlertMeInvite({
    ...fixture,
    actorDiscordId: '123456789012345678',
    actorLabel: 'Staff User',
    requestedByDiscordId: fixture.requestedByDiscordId
  });

  assert.deepEqual(result, {
    inviteUrl: 'https://discord.gg/example',
    inviteCode: 'exampleCode',
    guildId: fixture.guild.id,
    requestedByDiscordId: fixture.requestedByDiscordId,
    requestedByName: 'Requesting Member',
    createdByUsername: 'staff-username',
    channelId: config.ALERT_ME_INVITE_CHANNEL_ID,
    roleId: config.ALERT_ME_ROLE_ID
  });
  assert.equal(fixture.inviteOptions.length, 1);
  assert.equal(fixture.inviteOptions[0].maxAge, 86400);
  assert.equal(fixture.inviteOptions[0].maxUses, 3);
  assert.deepEqual(fixture.inviteOptions[0].roles, [{ id: config.ALERT_ME_ROLE_ID, managed: false }]);
});

test('invite denies users without an allowed staff role', async () => {
  const fixture = createDiscordFixture({ allowed: false });

  await assert.rejects(
    createAlertMeInvite({
      ...fixture,
      actorDiscordId: '123456789012345678',
      actorLabel: 'Unapproved User',
      requestedByDiscordId: fixture.requestedByDiscordId
    }),
    { statusCode: 403, message: 'You do not have permission to create this invite.' }
  );
  assert.equal(fixture.inviteOptions.length, 0);
});

test('invite rejects role assignment without Manage Roles and hierarchy access', async () => {
  for (const options of [{ canManageRoles: false }, { aboveAlertRole: false }]) {
    const fixture = createDiscordFixture(options);
    await assert.rejects(createAlertMeInvite({
      ...fixture,
      actorDiscordId: '123456789012345678',
      actorLabel: 'Staff User',
      requestedByDiscordId: fixture.requestedByDiscordId
    }));
    assert.equal(fixture.inviteOptions.length, 0);
  }
});

test('invite requires permission to delete the invite after its join is announced', async () => {
  const fixture = createDiscordFixture({ canDeleteInvites: false });

  await assert.rejects(createAlertMeInvite({
    ...fixture,
    actorDiscordId: fixture.actorDiscordId,
    actorLabel: 'Staff User',
    requestedByDiscordId: fixture.requestedByDiscordId
  }), /Manage Channels permission/);
  assert.equal(fixture.inviteOptions.length, 0);
});

test('invite can grant the configured Fill In role', async () => {
  const fixture = createDiscordFixture({ roleId: config.FILL_IN_ROLE_ID });
  const result = await createAlertMeInvite({
    ...fixture,
    actorDiscordId: fixture.actorDiscordId,
    actorLabel: 'Staff User',
    requestedByDiscordId: fixture.requestedByDiscordId,
    roleId: config.FILL_IN_ROLE_ID
  });

  assert.equal(result.roleId, config.FILL_IN_ROLE_ID);
  assert.deepEqual(fixture.inviteOptions[0].roles, [{ id: config.FILL_IN_ROLE_ID, managed: false }]);
});

test('invite rejects roles outside the configured choices', async () => {
  const fixture = createDiscordFixture();

  await assert.rejects(createAlertMeInvite({
    ...fixture,
    actorDiscordId: fixture.actorDiscordId,
    actorLabel: 'Staff User',
    requestedByDiscordId: fixture.requestedByDiscordId,
    roleId: '123456789012345678'
  }), { statusCode: 400, message: 'Select either the Alert Me! or Fill In role.' });
  assert.equal(fixture.inviteOptions.length, 0);
});
