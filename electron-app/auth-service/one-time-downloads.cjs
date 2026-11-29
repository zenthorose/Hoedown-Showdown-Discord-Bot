const crypto = require('node:crypto');

const DOWNLOAD_LINK_TTL_MS = 15 * 60 * 1000;
const DOWNLOAD_LINK_HISTORY_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DOWNLOAD_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function hashDownloadToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

async function createOneTimeDownloadLink(collection, download, now = new Date()) {
  if (!collection || typeof collection.insertOne !== 'function') {
    throw new TypeError('One-time download storage is not configured.');
  }
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + DOWNLOAD_LINK_TTL_MS);
  await collection.insertOne({
    tokenHash: hashDownloadToken(token),
    ...download,
    createdAt: now,
    expiresAt,
    historyExpiresAt: new Date(expiresAt.getTime() + DOWNLOAD_LINK_HISTORY_TTL_MS),
    status: 'active'
  });
  return {
    token,
    expiresAt,
    expiresInSeconds: DOWNLOAD_LINK_TTL_MS / 1000
  };
}

async function consumeOneTimeDownloadLink(collection, token, now = new Date()) {
  if (!collection || typeof collection.findOneAndUpdate !== 'function') {
    throw new TypeError('One-time download storage is not configured.');
  }
  if (typeof token !== 'string' || !DOWNLOAD_TOKEN_PATTERN.test(token)) return null;
  return collection.findOneAndUpdate(
    {
      tokenHash: hashDownloadToken(token),
      expiresAt: { $gt: now },
      status: { $ne: 'used' }
    },
    { $set: { status: 'used', usedAt: now } },
    { returnDocument: 'before', includeResultMetadata: false }
  );
}

async function readOneTimeDownloadLink(collection, token, now = new Date()) {
  if (!collection || typeof collection.findOne !== 'function') {
    throw new TypeError('One-time download storage is not configured.');
  }
  if (typeof token !== 'string' || !DOWNLOAD_TOKEN_PATTERN.test(token)) return null;
  return collection.findOne({
    tokenHash: hashDownloadToken(token),
    expiresAt: { $gt: now },
    status: { $ne: 'used' }
  });
}

module.exports = {
  DOWNLOAD_LINK_HISTORY_TTL_MS,
  DOWNLOAD_LINK_TTL_MS,
  consumeOneTimeDownloadLink,
  createOneTimeDownloadLink,
  readOneTimeDownloadLink
};
