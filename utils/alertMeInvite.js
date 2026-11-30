const { PermissionsBitField } = require('discord.js');
const config = require('../config.json');
const INVITE_ROLE_IDS = new Set([config.ALERT_ME_ROLE_ID, config.FILL_IN_ROLE_ID]);

class AlertMeInviteError extends Error {
  constructor(message, statusCode = 503) {
    super(message);
    this.name = 'AlertMeInviteError';
    this.statusCode = statusCode;
  }
}

async function createAlertMeInvite({
  discordClient,
  guild,
  actorDiscordId,
  actorLabel,
  requestedByDiscordId,
  requestedByLabel,
  roleId = config.ALERT_ME_ROLE_ID
}) {
  if (!discordClient?.isReady()) {
    throw new AlertMeInviteError('The Discord bot is not ready to create an invite.');
  }
  if (!guild) {
    throw new AlertMeInviteError('This command must be used in a server.', 400);
  }
  if (typeof actorDiscordId !== 'string' || !/^\d{17,20}$/.test(actorDiscordId)) {
    throw new AlertMeInviteError('Link your Discord account before creating an invite.', 403);
  }

  const member = await guild.members.fetch(actorDiscordId);
  if (typeof requestedByDiscordId !== 'string' || !/^\d{17,20}$/.test(requestedByDiscordId)) {
    throw new AlertMeInviteError('Select the member who requested or vouched for this invite.', 400);
  }
  let requestedBy;
  try {
    requestedBy = await guild.members.fetch(requestedByDiscordId);
  } catch (error) {
    if (error?.code === 10007) {
      throw new AlertMeInviteError('The selected requesting member is not currently in this server.', 400);
    }
    throw error;
  }
  if (requestedBy.user?.bot) {
    throw new AlertMeInviteError('The selected requesting member must be a person, not a bot.', 400);
  }
  if (!INVITE_ROLE_IDS.has(roleId)) {
    throw new AlertMeInviteError('Select either the Alert Me! or Fill In role.', 400);
  }
  const allowedRoles = Array.isArray(config.allowedRoles) ? config.allowedRoles : [];
  if (!member.roles.cache.some((role) => allowedRoles.includes(role.id))) {
    throw new AlertMeInviteError('You do not have permission to create this invite.', 403);
  }

  const [channel, role] = await Promise.all([
    guild.channels.fetch(config.ALERT_ME_INVITE_CHANNEL_ID),
    guild.roles.fetch(roleId)
  ]);
  if (!channel) throw new AlertMeInviteError('The configured Alert Me! invite channel was not found.');
  if (!role) throw new AlertMeInviteError('The selected invite role was not found.');
  if (typeof channel.createInvite !== 'function') {
    throw new AlertMeInviteError('The configured Alert Me! channel cannot create invites.');
  }

  const botMember = await guild.members.fetchMe();
  if (!botMember.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
    throw new AlertMeInviteError('I need the Manage Roles permission to assign the selected role through the invite.');
  }
  if (role.managed || botMember.roles.highest.comparePositionTo(role) <= 0) {
    throw new AlertMeInviteError('The selected invite role must be unmanaged and below my highest role.');
  }

  const botPermissions = channel.permissionsFor(botMember);
  if (!botPermissions?.has(PermissionsBitField.Flags.CreateInstantInvite)) {
    throw new AlertMeInviteError('I need the Create Instant Invite permission in the configured channel.');
  }
  if (!botPermissions.has(PermissionsBitField.Flags.ManageChannels)) {
    throw new AlertMeInviteError(
      'I need Manage Channels permission in the invite channel to track and remove invites after joins are logged.'
    );
  }

  const actor = typeof actorLabel === 'string' && actorLabel.trim()
    ? actorLabel.trim().slice(0, 100)
    : actorDiscordId;
  const requestedByName = typeof requestedByLabel === 'string' && requestedByLabel.trim()
    ? requestedByLabel.trim().slice(0, 100)
    : requestedBy.displayName || requestedBy.user?.username || requestedByDiscordId;
  console.info(
    `[alert-me-invite] create attempt guild=${guild.id} channel=${channel.id} ` +
    `actor=${actorDiscordId} requestedBy=${requestedByDiscordId} role=${role.id}`
  );
  const invite = await channel.createInvite({
    maxAge: 24 * 60 * 60,
    maxUses: 3,
    unique: true,
    roles: [role],
    reason: `Created by ${actor} (${actorDiscordId}) for a request from ${requestedByName} (${requestedByDiscordId}) with role ${role.name || role.id}`
  });
  console.info(
    `[alert-me-invite] created guild=${guild.id} channel=${channel.id} ` +
    `actor=${actorDiscordId} requestedBy=${requestedByDiscordId} role=${role.id}`
  );
  if (typeof discordClient.trackAlertMeInviteCreated === 'function') {
    discordClient.trackAlertMeInviteCreated({
      ...invite,
      guild,
      channel,
      uses: invite.uses ?? 0
    });
  }

  return {
    inviteUrl: invite.url,
    inviteCode: invite.code,
    guildId: guild.id,
    requestedByDiscordId,
    requestedByName,
    createdByUsername: member.user?.username || actorLabel || actorDiscordId,
    channelId: channel.id,
    roleId: role.id
  };
}

async function deleteAlertMeInvite({ guild, inviteCode, reason }) {
  if (!guild || typeof inviteCode !== 'string' || !/^[A-Za-z0-9-]{2,64}$/.test(inviteCode)) {
    throw new TypeError('A guild and valid invite code are required to delete an Alert Me! invite.');
  }
  return guild.invites.delete(inviteCode, reason || 'Alert Me! invite join was logged');
}

module.exports = { AlertMeInviteError, createAlertMeInvite, deleteAlertMeInvite };
