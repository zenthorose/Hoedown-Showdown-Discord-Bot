const assert = require('node:assert/strict');
const test = require('node:test');
const {
  BADGES_COLLECTION_NAME,
  getBadgesCollection
} = require('./badges');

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
    listCollections() {
      return {
        toArray: async () => [...collections.values()].map(({ name }) => ({ name }))
      };
    }
  };
}

test('renames badges to Badges without replacing existing badge documents', async () => {
  const badge = { name: 'Founding Member', holders: [{ discordId: '123' }] };
  const database = createDatabase([{ name: 'badges', documents: [badge] }]);

  const collection = await getBadgesCollection(database);

  assert.equal(BADGES_COLLECTION_NAME, 'Badges');
  assert.equal(collection.name, 'Badges');
  assert.deepEqual(collection.documents, [badge]);
});

test('refuses to choose between badges and Badges when both collections exist', async () => {
  const database = createDatabase([
    { name: 'badges', documents: [{ name: 'Legacy' }] },
    { name: 'Badges', documents: [{ name: 'New' }] }
  ]);

  await assert.rejects(
    getBadgesCollection(database),
    /Both MONGODB_HOEDOWNINFO\.badges and MONGODB_HOEDOWNINFO\.Badges exist/
  );
});

test('uses Badges directly when the legacy collection does not exist', async () => {
  const database = createDatabase([{ name: 'Badges', documents: [] }]);

  const collection = await getBadgesCollection(database);

  assert.equal(collection.name, 'Badges');
});
