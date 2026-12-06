const BADGES_COLLECTION_NAME = 'Badges';
const LEGACY_BADGES_COLLECTION_NAME = 'badges';
const migrationPromises = new WeakMap();

async function renameLegacyBadgesCollection(database) {
  const collections = await database.listCollections({}, { nameOnly: true }).toArray();
  const names = new Set(collections.map((collection) => collection.name));
  const hasLegacyCollection = names.has(LEGACY_BADGES_COLLECTION_NAME);
  const hasBadgesCollection = names.has(BADGES_COLLECTION_NAME);

  if (hasLegacyCollection && hasBadgesCollection) {
    throw new Error(
      'Both MONGODB_HOEDOWNINFO.badges and MONGODB_HOEDOWNINFO.Badges exist. ' +
      'Resolve the duplicate badge collections before starting the service.'
    );
  }
  if (hasLegacyCollection) {
    try {
      await database.collection(LEGACY_BADGES_COLLECTION_NAME).rename(BADGES_COLLECTION_NAME);
    } catch (error) {
      const collectionsAfterRename = await database.listCollections({}, { nameOnly: true }).toArray();
      const namesAfterRename = new Set(collectionsAfterRename.map((collection) => collection.name));
      if (namesAfterRename.has(LEGACY_BADGES_COLLECTION_NAME) ||
          !namesAfterRename.has(BADGES_COLLECTION_NAME)) {
        throw error;
      }
    }
  }
  return database.collection(BADGES_COLLECTION_NAME);
}

function getBadgesCollection(database) {
  if (!database || typeof database !== 'object') {
    throw new TypeError('A Hoedown Info database is required to load badges.');
  }
  let migrationPromise = migrationPromises.get(database);
  if (!migrationPromise) {
    migrationPromise = renameLegacyBadgesCollection(database);
    migrationPromises.set(database, migrationPromise);
    migrationPromise.catch(() => migrationPromises.delete(database));
  }
  return migrationPromise;
}

module.exports = {
  BADGES_COLLECTION_NAME,
  getBadgesCollection
};
