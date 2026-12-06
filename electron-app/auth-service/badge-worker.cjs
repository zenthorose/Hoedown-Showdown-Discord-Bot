const crypto = require('node:crypto');

const BADGE_IMAGE_MAX_BYTES = 3 * 1024 * 1024;
const BADGE_ID_PATTERN = /^[a-f0-9]{24}$/;
const IMAGE_SIGNATURES = [
  { contentType: 'image/png', matches: (bytes) =>
    bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) },
  { contentType: 'image/jpeg', matches: (bytes) =>
    bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff },
  { contentType: 'image/gif', matches: (bytes) =>
    bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii')) },
  { contentType: 'image/webp', matches: (bytes) =>
    bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP' }
];

function getBadgeWorkerOrigin(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password ||
        url.pathname !== '/' || url.search || url.hash) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

function detectBadgeImageContentType(bytes) {
  if (!Buffer.isBuffer(bytes)) return null;
  return IMAGE_SIGNATURES.find(({ matches }) => matches(bytes))?.contentType || null;
}

function createBadgeWorkerToken({
  action = 'upload',
  badgeId,
  contentType,
  secret,
  now = Date.now()
}) {
  const validUpload = action === 'upload' &&
    IMAGE_SIGNATURES.some((image) => image.contentType === contentType);
  const validDelete = action === 'delete' && contentType === undefined;
  if (!BADGE_ID_PATTERN.test(badgeId || '') ||
      typeof secret !== 'string' || secret.length < 32 ||
      (!validUpload && !validDelete)) {
    throw new Error('Badge Worker token parameters are invalid.');
  }
  const payload = Buffer.from(JSON.stringify({
    action,
    badgeId,
    ...(contentType ? { contentType } : {}),
    exp: Math.floor(now / 1000) + 60
  })).toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function getBadgeImageUrl(origin, badgeId, updatedAt) {
  if (!origin || !BADGE_ID_PATTERN.test(badgeId || '')) return null;
  const version = updatedAt instanceof Date && Number.isFinite(updatedAt.getTime())
    ? updatedAt.getTime()
    : 0;
  return `${origin}/badges/${badgeId}/image?v=${version}`;
}

async function callBadgeWorker({
  action = 'upload',
  badgeId,
  contentType,
  secret,
  origin,
  body,
  fetchImpl = fetch
}) {
  const token = createBadgeWorkerToken({ action, badgeId, contentType, secret });
  const isDelete = action === 'delete';
  const response = await fetchImpl(new URL(
    isDelete ? `/badges/${badgeId}/image` : `/upload/${badgeId}`,
    origin
  ), {
    method: isDelete ? 'DELETE' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(!isDelete ? { 'Content-Type': contentType } : {})
    },
    ...(!isDelete ? { body } : {})
  });
  if (!response.ok) {
    let responseError = '';
    try {
      const data = await response.json();
      responseError = typeof data.error === 'string' ? data.error : '';
    } catch {}
    throw new Error(responseError || `Badge image Worker returned HTTP ${response.status}.`);
  }
}

module.exports = {
  BADGE_IMAGE_MAX_BYTES,
  BADGE_ID_PATTERN,
  callBadgeWorker,
  createBadgeWorkerToken,
  detectBadgeImageContentType,
  getBadgeImageUrl,
  getBadgeWorkerOrigin
};
