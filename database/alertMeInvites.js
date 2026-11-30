const COLLECTION_NAME = 'AlertMeInvites';
const indexPromises = new WeakMap();
const ID_PATTERN = /^\d{17,20}$/;
const INVITE_CODE_PATTERN = /^[A-Za-z0-9-]{2,64}$/;
const SOURCES = new Set(['discord-slash-command', 'team-app-members-button']);

async function ensureAlertMeInviteIndexes(collection) {
  let indexPromise = indexPromises.get(collection);
  if (!indexPromise) {
    indexPromise = Promise.all([
      collection.createIndex({ guildId: 1, inviteCode: 1 }, { unique: true }),
      collection.createIndex({ requestedByDiscordId: 1, createdAt: -1 }),
      collection.createIndex({ joinedMemberDiscordId: 1 })
    ]).catch((error) => {
      indexPromises.delete(collection);
      throw error;
    });
    indexPromises.set(collection, indexPromise);
  }
  await indexPromise;
}

async function saveAlertMeInvite(collection, invite) {
  if (!ID_PATTERN.test(String(invite?.guildId || ''))) {
    throw new TypeError('A valid guild ID is required to save an Alert Me! invite.');
  }
  if (!INVITE_CODE_PATTERN.test(String(invite?.inviteCode || ''))) {
    throw new TypeError('A valid invite code is required to save an Alert Me! invite.');
  }
  if (!ID_PATTERN.test(String(invite?.requestedByDiscordId || ''))) {
    throw new TypeError('A valid requesting member ID is required to save an Alert Me! invite.');
  }
  if (!ID_PATTERN.test(String(invite?.createdByDiscordId || ''))) {
    throw new TypeError('A valid creator ID is required to save an Alert Me! invite.');
  }
  if (!SOURCES.has(invite?.source)) {
    throw new TypeError('A valid invite creation source is required.');
  }
  if (!ID_PATTERN.test(String(invite?.channelId || '')) ||
      !ID_PATTERN.test(String(invite?.roleId || ''))) {
    throw new TypeError('Valid invite channel and role IDs are required.');
  }

  await ensureAlertMeInviteIndexes(collection);
  const createdAt = invite.createdAt instanceof Date ? invite.createdAt : new Date();
  return collection.insertOne({
    guildId: String(invite.guildId),
    inviteCode: String(invite.inviteCode),
    requestedByDiscordId: String(invite.requestedByDiscordId),
    requestedByUsername: String(invite.requestedByUsername || '').slice(0, 100),
    createdByDiscordId: String(invite.createdByDiscordId),
    createdByUsername: String(invite.createdByUsername || '').slice(0, 100),
    source: invite.source,
    channelId: String(invite.channelId),
    roleId: String(invite.roleId),
    maxAgeSeconds: 24 * 60 * 60,
    maxUses: 3,
    status: 'pending',
    createdAt,
    expiresAt: new Date(createdAt.getTime() + 24 * 60 * 60 * 1000)
  });
}

async function claimAlertMeInviteForJoin(collection, {
  guildId,
  inviteCode,
  joinedMemberDiscordId,
  joinedMemberUsername,
  joinedAt
}) {
  await ensureAlertMeInviteIndexes(collection);
  const result = await collection.findOneAndUpdate(
    { guildId: String(guildId), inviteCode: String(inviteCode), status: 'pending' },
    {
      $set: {
        status: 'announcing',
        joinedMemberDiscordId: String(joinedMemberDiscordId),
        joinedMemberUsername: String(joinedMemberUsername || '').slice(0, 100),
        joinedAt: joinedAt instanceof Date ? joinedAt : null,
        matchedAt: new Date()
      }
    },
    { returnDocument: 'after' }
  );
  return result.value || (result._id ? result : null);
}

async function updateAlertMeInvite(collection, id, fields) {
  return collection.updateOne(
    { _id: id },
    { $set: fields }
  );
}

module.exports = {
  COLLECTION_NAME,
  claimAlertMeInviteForJoin,
  ensureAlertMeInviteIndexes,
  saveAlertMeInvite,
  updateAlertMeInvite
};
