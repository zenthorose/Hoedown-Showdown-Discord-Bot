const assert = require('node:assert/strict');
const test = require('node:test');
const {
  BADGE_IMAGE_MAX_BYTES,
  BADGE_ID_PATTERN,
  detectBadgeImageContentType,
  getBadgeImageKey,
  getBadgeImageOrigin,
  getBadgeImageUrl,
  isBadgeImageKey
} = require('../badge-image.cjs');

const BADGE_ID = '0123456789abcdef01234567';

test('badge image origin accepts secure service origins and local development', () => {
  assert.equal(getBadgeImageOrigin('https://service.example.test'), 'https://service.example.test');
  assert.equal(getBadgeImageOrigin('http://localhost:3000'), 'http://localhost:3000');
  assert.equal(getBadgeImageOrigin('http://service.example.test'), null);
  assert.equal(getBadgeImageOrigin('https://service.example.test/path'), null);
});

test('badge image validation accepts only supported image signatures and IDs', () => {
  assert.equal(BADGE_ID_PATTERN.test(BADGE_ID), true);
  assert.equal(
    getBadgeImageKey('Hoedown Helper', 'image/png'),
    'Hoedown Showdown Badges/hoedown helper.png'
  );
  assert.equal(isBadgeImageKey(BADGE_ID, `Hoedown Showdown Badges/${BADGE_ID}/image`), true);
  assert.equal(isBadgeImageKey(BADGE_ID,
    `Hoedown Showdown Badges/hoedown-helper-${BADGE_ID}/image`), true);
  assert.equal(isBadgeImageKey(BADGE_ID, 'Hoedown Showdown Badges/hoedown helper.png'), true);
  assert.equal(isBadgeImageKey(BADGE_ID, 'Hoedown Showdown Badges/hoedown helper'), false);
  assert.equal(isBadgeImageKey(BADGE_ID, 'Hoedown Showdown Badges/hoedown%20helper'), false);
  assert.equal(isBadgeImageKey(BADGE_ID, 'Hoedown Showdown Badges/hoedown%20helper.png'), false);
  assert.equal(isBadgeImageKey(BADGE_ID, 'Hoedown Showdown Badges/other/image'), false);
  assert.notEqual(
    getBadgeImageKey('A/B', 'image/png'),
    getBadgeImageKey('A B', 'image/png')
  );
  assert.throws(() => getBadgeImageKey(''), /badge name is required/);
  assert.throws(() => getBadgeImageKey('Badge', 'image/svg+xml'), /supported badge image type/);
  assert.equal(detectBadgeImageContentType(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), 'image/png');
  assert.equal(detectBadgeImageContentType(Buffer.from([0xff, 0xd8, 0xff])), 'image/jpeg');
  assert.equal(detectBadgeImageContentType(Buffer.from('GIF89a')), 'image/gif');
  assert.equal(detectBadgeImageContentType(Buffer.from('RIFF0000WEBP')), 'image/webp');
  assert.equal(detectBadgeImageContentType(Buffer.from('<svg></svg>')), null);
  assert.equal(BADGE_IMAGE_MAX_BYTES, 3 * 1024 * 1024);
});

test('badge image URLs use the public service route and version cached artwork', () => {
  assert.equal(
    getBadgeImageUrl('https://service.example.test', BADGE_ID, new Date(5000)),
    `https://service.example.test/badges/${BADGE_ID}/image?v=5000`
  );
  assert.equal(getBadgeImageUrl('https://service.example.test', 'invalid', new Date()), null);
});
