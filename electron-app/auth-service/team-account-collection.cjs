async function getTeamAccountsCollection(database) {
  const collections = await database.listCollections({
    name: { $in: ['users', 'teamAccounts'] }
  }, { nameOnly: true }).toArray();
  const names = new Set(collections.map((collection) => collection.name));
  const hasLegacyCollection = names.has('users');
  const hasTeamAccountsCollection = names.has('teamAccounts');

  if (hasLegacyCollection && hasTeamAccountsCollection) {
    throw new Error(
      'Both MONGODB_ADMIN.users and MONGODB_ADMIN.teamAccounts exist. ' +
      'Resolve the duplicate account collections before starting the service.'
    );
  }
  if (hasLegacyCollection) {
    await database.collection('users').rename('teamAccounts');
  }
  return database.collection('teamAccounts');
}

module.exports = { getTeamAccountsCollection };
