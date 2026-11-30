const COLLECTION_NAME = 'MemberJoinHistory';
const indexPromises = new WeakMap();
const ATTRIBUTION_STATUSES = new Set([
  'matched',
  'unmatched',
  'ambiguous',
  'baseline-unavailable',
  'fetch-failed'
]);

async function ensureMemberJoinHistoryIndexes(database) {
  return ensureMemberJoinHistoryCollectionIndexes(database.collection(COLLECTION_NAME));
}

async function ensureMemberJoinHistoryCollectionIndexes(collection) {
  let indexPromise = indexPromises.get(collection);
  if (!indexPromise) {
    indexPromise = Promise.all([
      collection.createIndex({ discordId: 1, joinedAt: -1 }),
      collection.createIndex({ inviteCode: 1, joinedAt: -1 }),
      collection.createIndex({ guildId: 1, discordId: 1, joinedAt: -1 }),
      collection.createIndex(
        { guildId: 1, discordId: 1, source: 1 },
        {
          unique: true,
          partialFilterExpression: { source: 'guild-member-backfill' }
        }
      )
    ]).catch((error) => {
      indexPromises.delete(collection);
      throw error;
    });
    indexPromises.set(collection, indexPromise);
  }
  await indexPromise;
}

async function recordMemberJoin(database, record) {
  if (!/^\d{17,20}$/.test(String(record?.guildId || ''))) {
    throw new TypeError('A valid guild ID is required to record a member join.');
  }
  if (!/^\d{17,20}$/.test(String(record?.discordId || ''))) {
    throw new TypeError('A valid Discord ID is required to record a member join.');
  }
  if (!ATTRIBUTION_STATUSES.has(record?.attributionStatus)) {
    throw new TypeError('A valid invite attribution status is required.');
  }

  await ensureMemberJoinHistoryIndexes(database);
  return database.collection(COLLECTION_NAME).insertOne(record);
}

async function backfillMemberJoinDates(database, guildId, members) {
  if (!/^\d{17,20}$/.test(String(guildId || ''))) {
    throw new TypeError('A valid guild ID is required to backfill member join dates.');
  }
  if (!Array.isArray(members)) {
    throw new TypeError('Guild members must be provided as an array.');
  }

  const recordedAt = new Date();
  const records = members.flatMap((member) => {
    const discordId = String(member?.discordId || member?.id || '');
    const joinedAt = member?.joinedAt;
    if (!/^\d{17,20}$/.test(discordId) ||
        !(joinedAt instanceof Date) ||
        !Number.isFinite(joinedAt.getTime())) {
      return [];
    }
    return [{
      guildId: String(guildId),
      discordId,
      joinedAt,
      recordedAt,
      attributionStatus: 'baseline-unavailable',
      source: 'guild-member-backfill',
      username: String(member.username || member.user?.username || '').slice(0, 100) || null,
      displayName: String(member.displayName || '').slice(0, 100) || null
    }];
  });

  if (records.length === 0) {
    return { processedCount: 0, skippedCount: members.length, result: null };
  }

  await ensureMemberJoinHistoryIndexes(database);
  const result = await database.collection(COLLECTION_NAME).bulkWrite(
    records.map((record) => ({
      updateOne: {
        filter: {
          guildId: record.guildId,
          discordId: record.discordId,
          source: 'guild-member-backfill'
        },
        update: { $set: record },
        upsert: true
      }
    })),
    { ordered: false }
  );
  return {
    processedCount: records.length,
    skippedCount: members.length - records.length,
    result
  };
}

module.exports = {
  COLLECTION_NAME,
  backfillMemberJoinDates,
  ensureMemberJoinHistoryCollectionIndexes,
  ensureMemberJoinHistoryIndexes,
  recordMemberJoin
};
