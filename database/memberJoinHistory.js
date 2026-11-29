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
  let indexPromise = indexPromises.get(database);
  if (!indexPromise) {
    const collection = database.collection(COLLECTION_NAME);
    indexPromise = Promise.all([
      collection.createIndex({ discordId: 1, joinedAt: -1 }),
      collection.createIndex({ inviteCode: 1, joinedAt: -1 })
    ]).catch((error) => {
      indexPromises.delete(database);
      throw error;
    });
    indexPromises.set(database, indexPromise);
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

module.exports = {
  COLLECTION_NAME,
  ensureMemberJoinHistoryIndexes,
  recordMemberJoin
};
