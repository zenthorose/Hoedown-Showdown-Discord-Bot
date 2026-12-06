const assert = require('node:assert/strict');
const test = require('node:test');
const {
  BADGE_IMAGE_MAX_BYTES,
  BADGE_ID_PATTERN,
  callBadgeWorker,
  createBadgeWorkerToken,
  detectBadgeImageContentType,
  getBadgeImageUrl,
  getBadgeWorkerOrigin
} = require('../badge-worker.cjs');

test('badge worker origin accepts only HTTPS origins without a path', () => {
  assert.equal(getBadgeWorkerOrigin('https://badges.example.test'), 'https://badges.example.test');
  assert.equal(getBadgeWorkerOrigin('https://badges.example.test/'), 'https://badges.example.test');
  assert.equal(getBadgeWorkerOrigin('http://badges.example.test'), null);
  assert.equal(getBadgeWorkerOrigin('https://badges.example.test/path'), null);
});

test('badge image signature detection rejects spoofed and oversized payloads', () => {
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  assert.equal(detectBadgeImageContentType(png), 'image/png');
  assert.equal(detectBadgeImageContentType(Buffer.from([0xff, 0xd8, 0xff])), 'image/jpeg');
  assert.equal(detectBadgeImageContentType(Buffer.from('GIF89a')), 'image/gif');
  assert.equal(detectBadgeImageContentType(Buffer.from('RIFF0000WEBP')), 'image/webp');
  assert.equal(detectBadgeImageContentType(Buffer.from('<svg></svg>')), null);
  assert.equal(BADGE_IMAGE_MAX_BYTES, 3 * 1024 * 1024);
});

test('badge worker tokens are limited to valid badge actions and IDs', () => {
  const badgeId = '0123456789abcdef01234567';
  assert.equal(BADGE_ID_PATTERN.test(badgeId), true);
  assert.match(createBadgeWorkerToken({
    badgeId,
    contentType: 'image/png',
    secret: 'a-secret-that-is-long-enough-for-tests',
    now: 1000
  }), /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  const deleteToken = createBadgeWorkerToken({
    action: 'delete',
    badgeId,
    secret: 'a-secret-that-is-long-enough-for-tests',
    now: 1000
  });
  assert.equal(JSON.parse(Buffer.from(deleteToken.split('.')[0], 'base64url')).action, 'delete');
  assert.throws(() => createBadgeWorkerToken({
    badgeId: '../outside',
    contentType: 'image/png',
    secret: 'a-secret-that-is-long-enough-for-tests'
  }), /parameters are invalid/);
  assert.throws(() => createBadgeWorkerToken({
    badgeId,
    contentType: 'image/svg+xml',
    secret: 'a-secret-that-is-long-enough-for-tests'
  }), /parameters are invalid/);
});

test('badge worker image deletion uses a scoped signed request', async () => {
  const badgeId = '0123456789abcdef01234567';
  let requestUrl;
  let requestOptions;
  await callBadgeWorker({
    action: 'delete',
    badgeId,
    secret: 'a-secret-that-is-long-enough-for-tests',
    origin: 'https://badges.example.test',
    async fetchImpl(url, options) {
      requestUrl = url.href;
      requestOptions = options;
      return new Response('{"ok":true}', { status: 200 });
    }
  });
  assert.equal(requestUrl, `https://badges.example.test/badges/${badgeId}/image`);
  assert.equal(requestOptions.method, 'DELETE');
  assert.match(requestOptions.headers.Authorization, /^Bearer [A-Za-z0-9_.-]+$/);
  assert.equal('body' in requestOptions, false);
});

test('badge image URLs use only valid badge IDs and version the cached image', () => {
  assert.equal(
    getBadgeImageUrl('https://badges.example.test', '0123456789abcdef01234567', new Date(5000)),
    'https://badges.example.test/badges/0123456789abcdef01234567/image?v=5000'
  );
  assert.equal(getBadgeImageUrl('https://badges.example.test', 'invalid', new Date()), null);
});
