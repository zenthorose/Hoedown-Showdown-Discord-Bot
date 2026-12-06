const assert = require('node:assert/strict');
const test = require('node:test');
const { createBadgeImageStorage } = require('../badge-storage.cjs');
const { getBadgeImageKey } = require('../badge-image.cjs');

const BADGE_ID = '0123456789abcdef01234567';
const ENV = {
  R2_ACCOUNT_ID: 'account-id',
  R2_BUCKET_NAME: 'zenthoroseapplications',
  R2_READ_ACCESS_KEY_ID: 'access-key',
  R2_READ_SECRET_ACCESS_KEY: 'secret-key'
};

test('badge storage targets only the configured badge image key for uploads and deletes', async () => {
  const commands = [];
  const storage = createBadgeImageStorage(ENV, {
    async send(command) {
      commands.push(command);
      if (command.constructor.name === 'HeadObjectCommand') return { ContentType: 'image/png' };
    }
  });
  const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const oldImageKey = `Hoedown Showdown Badges/${BADGE_ID}/image`;
  const newImageKey = getBadgeImageKey('Hoedown Helper', 'image/png');
  await storage.upload({
    badgeId: BADGE_ID,
    badgeName: 'Hoedown Helper',
    contentType: 'image/png',
    body: image
  });
  await storage.get({ badgeId: BADGE_ID, imageKey: newImageKey });
  await storage.copy({ badgeId: BADGE_ID, sourceKey: oldImageKey, destinationKey: newImageKey });
  await storage.delete({ badgeId: BADGE_ID, imageKey: oldImageKey });
  const spacedSourceKey = 'Hoedown Showdown Badges/old badge.png';
  await storage.copy({
    badgeId: BADGE_ID,
    sourceKey: spacedSourceKey,
    destinationKey: newImageKey
  });
  assert.equal(await storage.getContentType({ badgeId: BADGE_ID, imageKey: oldImageKey }), 'image/png');

  assert.equal(commands[0].input.Bucket, ENV.R2_BUCKET_NAME);
  assert.equal(commands[0].input.Key, newImageKey);
  assert.equal(commands[0].input.Body, image);
  assert.equal(commands[0].input.ContentType, 'image/png');
  assert.equal(commands[0].input.CacheControl, 'public, max-age=300');
  assert.equal(commands[1].input.Bucket, ENV.R2_BUCKET_NAME);
  assert.equal(commands[1].input.Key, newImageKey);
  assert.equal(commands[2].input.Bucket, ENV.R2_BUCKET_NAME);
  assert.equal(commands[2].input.Key, newImageKey);
  assert.equal(commands[2].input.CopySource,
    `zenthoroseapplications/${oldImageKey.split('/').map(encodeURIComponent).join('/')}`);
  assert.equal(commands[3].input.Key, oldImageKey);
  assert.equal(commands[4].input.CopySource,
    `zenthoroseapplications/${spacedSourceKey.split('/').map(encodeURIComponent).join('/')}`);
  assert.equal(commands[5].constructor.name, 'HeadObjectCommand');
  assert.equal(commands[5].input.Bucket, ENV.R2_BUCKET_NAME);
  assert.equal(commands[5].input.Key, oldImageKey);
});

test('badge storage requires credentials and rejects invalid object keys or image data', async () => {
  assert.equal(createBadgeImageStorage({}), null);
  assert.throws(() => getBadgeImageKey(''), /badge name is required/);
  const storage = createBadgeImageStorage(ENV, { async send() {} });
  await assert.rejects(
    storage.upload({
      badgeId: BADGE_ID,
      badgeName: 'Name',
      contentType: 'image/svg+xml',
      body: Buffer.from('svg')
    }),
    /image data is invalid/
  );
  await assert.rejects(
    storage.delete({ badgeId: '../outside', imageKey: 'invalid' }),
    /image key is invalid/
  );
});
