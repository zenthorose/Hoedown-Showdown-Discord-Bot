const { withPermanentAuditTimestamp } = require('../database/auditRetention');

async function recordAlertMeInviteAudit(audit, {
  actor,
  username,
  discordId,
  source,
  inviteCode,
  requestedByDiscordId,
  channelId,
  roleId
}) {
  await audit.insertOne(withPermanentAuditTimestamp({
    actor,
    action: 'create-alert-me-invite',
    username,
    at: new Date(),
    details: {
      discordId,
      source,
      inviteCode,
      requestedByDiscordId,
      channelId,
      roleId,
      maxAgeSeconds: 24 * 60 * 60,
      maxUses: 3
    }
  }));
}

module.exports = { recordAlertMeInviteAudit };
