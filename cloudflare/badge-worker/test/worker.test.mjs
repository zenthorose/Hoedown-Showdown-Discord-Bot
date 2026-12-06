import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import worker from '../src/index.mjs';

const SECRET = 'a-secret-that-is-long-enough-for-worker-tests';
const BADGE_ID = '0123456789abcdef01234567';
const PNG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);

function token(payload) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', SECRET).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}

function environment() {
  const items = new Map();
  return {
    items,
    BADGE_UPLOAD_TOKEN_SECRET: SECRET,
    BADGES_BUCKET: {
      async put(key, value, options) {
        items.set(key, { value, httpMetadata: options.httpMetadata, size: value.byteLength });
      },
      async get(key) {
        const item = items.get(key);
        return item ? { ...item, body: item.value } : null;
      },
      async delete(key) {
        items.delete(key);
      }
    }
  };
}

test('worker stores and serves only a validated, authorized badge image', async () => {
  const env = environment();
  const authorization = token({
    action: 'upload',
    badgeId: BADGE_ID,
    contentType: 'image/png',
    exp: Math.floor(Date.now() / 1000) + 60
  });
  const upload = await worker.fetch(new Request(`https://badges.test/upload/${BADGE_ID}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${authorization}`, 'Content-Type': 'image/png' },
    body: PNG
  }), env);
  assert.equal(upload.status, 200);
  assert.ok(env.items.has(`Hoedown Showdown Badges/${BADGE_ID}/image`));
  const image = await worker.fetch(new Request(`https://badges.test/badges/${BADGE_ID}/image`), env);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('Content-Type'), 'image/png');
  assert.deepEqual(new Uint8Array(await image.arrayBuffer()), PNG);
});

test('worker rejects expired, invalid, oversized, and out-of-prefix requests', async () => {
  const env = environment();
  const expired = token({
    action: 'upload',
    badgeId: BADGE_ID,
    contentType: 'image/png',
    exp: Math.floor(Date.now() / 1000) - 1
  });
  const expiredResponse = await worker.fetch(new Request(`https://badges.test/upload/${BADGE_ID}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${expired}`, 'Content-Type': 'image/png' },
    body: PNG
  }), env);
  assert.equal(expiredResponse.status, 401);

  const valid = token({
    action: 'upload',
    badgeId: BADGE_ID,
    contentType: 'image/png',
    exp: Math.floor(Date.now() / 1000) + 60
  });
  const spoofed = await worker.fetch(new Request(`https://badges.test/upload/${BADGE_ID}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${valid}`, 'Content-Type': 'image/png' },
    body: '<svg></svg>'
  }), env);
  assert.equal(spoofed.status, 415);

  const oversized = await worker.fetch(new Request(`https://badges.test/upload/${BADGE_ID}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${valid}`,
      'Content-Type': 'image/png',
      'Content-Length': String(3 * 1024 * 1024 + 1)
    },
    body: PNG
  }), env);
  assert.equal(oversized.status, 413);
  const oversizedStream = await worker.fetch(new Request(`https://badges.test/upload/${BADGE_ID}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${valid}`, 'Content-Type': 'image/png' },
    body: new Uint8Array(3 * 1024 * 1024 + 1)
  }), env);
  assert.equal(oversizedStream.status, 413);
  assert.equal((await worker.fetch(new Request('https://badges.test/badges/../secret/image'), env)).status, 404);
  assert.equal(env.items.size, 0);
});

test('worker deletes only the authenticated badge image and rejects arbitrary R2 paths', async () => {
  const env = environment();
  env.items.set(`Hoedown Showdown Badges/${BADGE_ID}/image`, { value: PNG });
  const unauthorized = await worker.fetch(new Request(`https://badges.test/badges/${BADGE_ID}/image`, {
    method: 'DELETE',
  }), env);
  assert.equal(unauthorized.status, 401);
  assert.equal(env.items.size, 1);

  const authorization = token({
    action: 'delete',
    badgeId: BADGE_ID,
    exp: Math.floor(Date.now() / 1000) + 60
  });
  const deleted = await worker.fetch(new Request(`https://badges.test/badges/${BADGE_ID}/image`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${authorization}` }
  }), env);
  assert.equal(deleted.status, 200);
  assert.equal(env.items.size, 0);

  const arbitrary = await worker.fetch(new Request(`https://badges.test/objects/${BADGE_ID}`, {
    method: 'DELETE'
  }), env);
  assert.equal(arbitrary.status, 404);
  assert.equal(env.items.size, 0);
});
