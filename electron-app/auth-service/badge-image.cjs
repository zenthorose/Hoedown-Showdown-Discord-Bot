const BADGE_IMAGE_MAX_BYTES = 3 * 1024 * 1024;
const BADGE_ID_PATTERN = /^[a-f0-9]{24}$/;
const BADGE_IMAGE_KEY_PREFIX = 'Hoedown Showdown Badges';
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

function getBadgeImageKey(badgeId) {
  if (!BADGE_ID_PATTERN.test(badgeId || '')) throw new TypeError('A valid badge ID is required.');
  return `${BADGE_IMAGE_KEY_PREFIX}/${badgeId}/image`;
}

function getBadgeImageOrigin(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    const isLocalDevelopmentOrigin = url.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((!isLocalDevelopmentOrigin && url.protocol !== 'https:') ||
        url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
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

function getBadgeImageUrl(origin, badgeId, updatedAt) {
  const imageOrigin = getBadgeImageOrigin(origin);
  if (!imageOrigin || !BADGE_ID_PATTERN.test(badgeId || '')) return null;
  const version = updatedAt instanceof Date && Number.isFinite(updatedAt.getTime())
    ? updatedAt.getTime()
    : 0;
  return `${imageOrigin}/badges/${badgeId}/image?v=${version}`;
}

module.exports = {
  BADGE_IMAGE_MAX_BYTES,
  BADGE_ID_PATTERN,
  detectBadgeImageContentType,
  getBadgeImageKey,
  getBadgeImageOrigin,
  getBadgeImageUrl
};
