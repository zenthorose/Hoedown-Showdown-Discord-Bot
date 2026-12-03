const assert = require('node:assert/strict');
const test = require('node:test');
const { getTeamAccountsCollection } = require('../team-account-collection.cjs');

function createDatabase(initialCollections = []) {
  const collections = new Map(initialCollections.map((collection) => [collection.name, collection]));
  return {
    collection(name) {
      if (!collections.has(name)) collections.set(name, { name, documents: [] });
      return {
        ...collections.get(name),
        async rename(nextName) {
          if (collections.has(nextName)) throw new Error(`Collection ${nextName} already exists.`);
          const current = collections.get(name);
          collections.delete(name);
          current.name = nextName;
          collections.set(nextName, current);
        }
      };
    },
    listCollections(filter = {}) {
      if (filter.name && typeof filter.name !== 'string' && !(filter.name instanceof RegExp)) {
        throw new Error('Collection name filters must be strings or regular expressions.');
      }
      const requestedNames = typeof filter.name === 'string' ? [filter.name] : null;
      const matching = [...collections.values()].filter((collection) =>
        !requestedNames || requestedNames.includes(collection.name)
      );
      return { toArray: async () => matching.map(({ name }) => ({ name })) };
    }
  };
}

test('renames the legacy users collection without replacing account documents', async () => {
  const legacyAccount = { username: 'team.member' };
  const database = createDatabase([{ name: 'users', documents: [legacyAccount] }]);

  const teamAccounts = await getTeamAccountsCollection(database);

  assert.equal(teamAccounts.name, 'teamAccounts');
  assert.deepEqual(teamAccounts.documents, [legacyAccount]);
});

test('refuses to choose between users and teamAccounts when both collections exist', async () => {
  const database = createDatabase([
    { name: 'users', documents: [{ username: 'old.account' }] },
    { name: 'teamAccounts', documents: [{ username: 'new.account' }] }
  ]);

  await assert.rejects(
    getTeamAccountsCollection(database),
    /Both MONGODB_ADMIN\.users and MONGODB_ADMIN\.teamAccounts exist/
  );
  assert.equal(database.collection('users').documents[0].username, 'old.account');
  assert.equal(database.collection('teamAccounts').documents[0].username, 'new.account');
});

test('uses teamAccounts directly when no legacy collection exists', async () => {
  const existingAccounts = { name: 'teamAccounts', documents: [{ username: 'team.member' }] };
  const database = createDatabase([existingAccounts]);

  const teamAccounts = await getTeamAccountsCollection(database);

  assert.equal(teamAccounts.name, 'teamAccounts');
  assert.deepEqual(teamAccounts.documents, existingAccounts.documents);
});
