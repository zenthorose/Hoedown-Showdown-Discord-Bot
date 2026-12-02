const assert = require('node:assert/strict');
const test = require('node:test');
const {
  consumeOneTimeDownloadLink,
  createOneTimeDownloadLink,
  readOneTimeDownloadLink
} = require('../one-time-downloads.cjs');

class MemoryDownloadLinks {
  constructor() {
    this.items = [];
  }

  async insertOne(item) {
    this.items.push(item);
  }

  async findOneAndUpdate(filter, update) {
    const item = this.items.find((entry) =>
      entry.tokenHash === filter.tokenHash &&
      entry.expiresAt > filter.expiresAt.$gt &&
      entry.status !== 'used'
    );
    if (!item) return null;
    const before = { ...item };
    Object.assign(item, update.$set);
    return before;
  }

  async findOne(filter) {
    return this.items.find((item) =>
      item.tokenHash === filter.tokenHash && item.expiresAt > filter.expiresAt.$gt &&
      item.status !== 'used'
    ) || null;
  }
}

test('stores a token hash and retains link status metadata', async () => {
  const links = new MemoryDownloadLinks();
  const now = new Date('2026-11-28T12:00:00.000Z');
  const created = await createOneTimeDownloadLink(links, {
    application: 'desktop',
    channel: 'beta',
    version: '0.1.1-beta.1',
    fileName: 'Hoedown Showdown Team App (0.1.1-beta.1).exe',
    objectKey: 'Hoedown Showdown Team App/beta/Hoedown Showdown Team App (0.1.1-beta.1).exe'
  }, now);

  assert.match(created.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(created.expiresInSeconds, 900);
  assert.equal(created.expiresAt.getTime(), now.getTime() + 900000);
  assert.equal(links.items[0].status, 'active');
  assert.equal(links.items[0].historyExpiresAt.getTime(), created.expiresAt.getTime() + 30 * 24 * 60 * 60 * 1000);
  assert.equal(links.items.length, 1);
  assert.equal(Object.hasOwn(links.items[0], 'token'), false);
  assert.notEqual(links.items[0].tokenHash, created.token);
  assert.equal((await readOneTimeDownloadLink(links, created.token, now)).fileName,
    'Hoedown Showdown Team App (0.1.1-beta.1).exe');
});

test('atomically allows only one valid redemption and rejects expired or malformed tokens', async () => {
  const links = new MemoryDownloadLinks();
  const now = new Date('2026-11-28T12:00:00.000Z');
  const created = await createOneTimeDownloadLink(links, {
    application: 'account-manager',
    channel: 'stable',
    version: '0.1.1',
    fileName: 'Hoedown Showdown Admin App Setup.exe',
    objectKey: 'Hoedown Showdown Admin App/stable/Hoedown Showdown Admin App Setup.exe'
  }, now);

  const redemptions = await Promise.all([
    consumeOneTimeDownloadLink(links, created.token, now),
    consumeOneTimeDownloadLink(links, created.token, now)
  ]);
  assert.equal(redemptions.filter(Boolean).length, 1);
  assert.equal(links.items[0].status, 'used');
  assert.ok(links.items[0].usedAt instanceof Date);
  assert.equal(await consumeOneTimeDownloadLink(links, created.token, now), null);
  assert.equal(await readOneTimeDownloadLink(links, created.token, now), null);
  assert.equal(await consumeOneTimeDownloadLink(links, 'invalid', now), null);

  const expired = await createOneTimeDownloadLink(links, {
    application: 'desktop',
    channel: 'stable',
    version: '0.1.1',
    fileName: 'app.exe',
    objectKey: 'key'
  }, now);
  assert.equal(
    await consumeOneTimeDownloadLink(links, expired.token, new Date(now.getTime() + 900000)),
    null
  );
});

test('creates a one-time installer link for the Member App release identity', async () => {
  const links = new MemoryDownloadLinks();
  const created = await createOneTimeDownloadLink(links, {
    application: 'member-app',
    channel: 'beta',
    version: '0.1.0-beta.1',
    fileName: 'Hoedown Showdown Member App (0.1.0-beta.1).exe',
    objectKey: 'Hoedown Showdown Member App/beta/Hoedown Showdown Member App (0.1.0-beta.1).exe'
  });

  assert.equal((await readOneTimeDownloadLink(links, created.token)).application, 'member-app');
  assert.equal((await consumeOneTimeDownloadLink(links, created.token)).objectKey,
    'Hoedown Showdown Member App/beta/Hoedown Showdown Member App (0.1.0-beta.1).exe');
});
