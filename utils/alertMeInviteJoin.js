const { claimAlertMeInviteForJoin, updateAlertMeInvite } = require('../database/alertMeInvites');

function inviteCodeReference(code) {
  const value = String(code || '');
  return value.length > 4 ? `***${value.slice(-4)}` : '***';
}

async function deleteAndVerifyInvite(guild, invite, reason, logger) {
  logger.info(
    `[alert-me-invite] delete attempt guild=${invite.guildId || guild.id} ` +
    `channel=${invite.channelId} inviteRef=${inviteCodeReference(invite.inviteCode)}`
  );
  const pendingLogTimer = setTimeout(() => {
    logger.warn(
      `[alert-me-invite] delete request still pending guild=${invite.guildId || guild.id} ` +
      `inviteRef=${inviteCodeReference(invite.inviteCode)}`
    );
  }, 20000);
  try {
    await guild.invites.delete(invite.inviteCode, reason);
  } finally {
    clearTimeout(pendingLogTimer);
  }
  logger.info(
    `[alert-me-invite] delete API returned guild=${invite.guildId || guild.id} ` +
    `inviteRef=${inviteCodeReference(invite.inviteCode)}`
  );
  logger.info(
    `[alert-me-invite] delete verification attempt guild=${invite.guildId || guild.id} ` +
    `channel=${invite.channelId} inviteRef=${inviteCodeReference(invite.inviteCode)}`
  );
  const remainingInvites = await guild.invites.fetch({
    channelId: invite.channelId,
    cache: false
  });
  logger.info(
    `[alert-me-invite] delete verification result guild=${invite.guildId || guild.id} ` +
    `inviteRef=${inviteCodeReference(invite.inviteCode)} ` +
    `stillListed=${remainingInvites.has(invite.inviteCode)}`
  );
  if (remainingInvites.has(invite.inviteCode)) {
    throw new Error(`Discord still lists invite ${invite.inviteCode} after deletion.`);
  }
  logger.info(
    `[alert-me-invite] deleted guild=${invite.guildId || guild.id} ` +
    `channel=${invite.channelId} inviteRef=${inviteCodeReference(invite.inviteCode)}`
  );
}

async function announceMatchedAlertMeInvite({
  client,
  guild,
  collection,
  record,
  channelId,
  logger = console
}) {
  const invite = await claimAlertMeInviteForJoin(collection, {
    guildId: record.guildId,
    inviteCode: record.inviteCode,
    joinedMemberDiscordId: record.discordId,
    joinedMemberUsername: record.username,
    joinedAt: record.joinedAt
  });
  if (!invite) {
    logger.warn(
      `[alert-me-invite] no pending attribution record guild=${record.guildId} ` +
      `inviteRef=${inviteCodeReference(record.inviteCode)} member=${record.discordId}`
    );
    return null;
  }

  let announcement;
  try {
    logger.info(
      `[alert-me-invite] announcement attempt guild=${record.guildId} ` +
      `inviteRef=${inviteCodeReference(invite.inviteCode)} member=${record.discordId} channel=${channelId}`
    );
    const channel = await client.channels.fetch(channelId);
    if (!channel || typeof channel.send !== 'function') {
      throw new Error('The configured who-invited channel is not a sendable text channel.');
    }
    announcement = await channel.send({
      content:
        `<@${invite.requestedByDiscordId}> invited <@${record.discordId}> ` +
        `with invite code \`${invite.inviteCode}\`, created by ` +
        `${invite.createdByUsername || invite.createdByDiscordId || 'unknown'}.`,
      allowedMentions: {
        parse: [],
        users: [...new Set([
          invite.requestedByDiscordId,
          record.discordId
        ])]
      }
    });
    logger.info(
      `[alert-me-invite] announcement posted guild=${record.guildId} ` +
      `inviteRef=${inviteCodeReference(invite.inviteCode)} message=${announcement.id}`
    );
    await updateAlertMeInvite(collection, invite._id, {
      status: 'announced',
      announcedAt: new Date(),
      announcementChannelId: channel.id,
      announcementMessageId: announcement.id
    });
  } catch (error) {
    let deleteError;
    try {
      await deleteAndVerifyInvite(
        guild,
        invite,
        'Alert Me! invite was used and its join was recorded',
        logger
      );
    } catch (inviteDeleteError) {
      deleteError = inviteDeleteError;
      logger.error('Failed to delete the used Alert Me! invite after announcement failure:', inviteDeleteError);
    }

    try {
      await updateAlertMeInvite(collection, invite._id, {
        status: deleteError ? 'announcement-failed-delete-failed' : 'announcement-failed',
        announcementError: String(error.message || error).slice(0, 500),
        ...(deleteError
          ? { deleteError: String(deleteError.message || deleteError).slice(0, 500) }
          : { deletedAt: new Date() })
      });
    } catch (updateError) {
      logger.error('Failed to save the Alert Me! announcement failure state:', updateError);
    }
    throw error;
  }

  try {
    await deleteAndVerifyInvite(
      guild,
      invite,
      'Alert Me! join attribution was announced',
      logger
    );
  } catch (error) {
    logger.error(
      `[alert-me-invite] delete or verification failed guild=${invite.guildId || guild.id} ` +
      `channel=${invite.channelId} inviteRef=${inviteCodeReference(invite.inviteCode)}:`,
      error
    );
    try {
      await updateAlertMeInvite(collection, invite._id, {
        status: 'announced-delete-failed',
        deleteError: String(error.message || error).slice(0, 500)
      });
    } catch (updateError) {
      logger.error('Failed to save the Alert Me! invite deletion error:', updateError);
    }
    throw error;
  }

  try {
    await updateAlertMeInvite(collection, invite._id, {
      status: 'completed',
      deletedAt: new Date()
    });
  } catch (error) {
    logger.error('Alert Me! invite was deleted, but its final status could not be saved:', error);
    throw error;
  }

  return { invite, announcement };
}

module.exports = { announceMatchedAlertMeInvite };
