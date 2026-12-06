const BADGE_IMAGE_MAX_BYTES = 3 * 1024 * 1024;
const BADGE_ID_PATTERN = /^[a-f0-9]{24}$/;
const BADGE_IMAGE_KEY_PREFIX = 'Hoedown Showdown Badges';
const BADGE_IMAGE_EXTENSIONS = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp'
};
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

function encodeBadgeName(badgeName) {
  if (typeof badgeName !== 'string' || !badgeName.trim()) {
    throw new TypeError('A badge name is required.');
  }
  const encoded = encodeURIComponent(badgeName.trim().toLowerCase())
    .replace(/%20/g, ' ')
    .replace(/[!'()*]/g, (character) =>
      `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  return encoded === '.' || encoded === '..'
    ? encoded.replace(/\./g, '%2E')
    : encoded;
}

function getBadgeImageKey(badgeName, contentType) {
  const nameSegment = encodeBadgeName(badgeName);
  const extension = Object.prototype.hasOwnProperty.call(BADGE_IMAGE_EXTENSIONS, contentType)
    ? BADGE_IMAGE_EXTENSIONS[contentType]
    : null;
  if (!extension) throw new TypeError('A supported badge image type is required.');
  return `${BADGE_IMAGE_KEY_PREFIX}/${nameSegment}.${extension}`;
}

function isBadgeNameSegment(value) {
  if (!value) return false;
  try {
    const badgeName = decodeURIComponent(value);
    return encodeBadgeName(badgeName) === value;
  } catch {
    return false;
  }
}

function isBadgeImageKey(badgeId, imageKey) {
  if (!BADGE_ID_PATTERN.test(badgeId || '') || typeof imageKey !== 'string') return false;
  if (imageKey === `${BADGE_IMAGE_KEY_PREFIX}/${badgeId}/image`) return true;
  const prefix = `${BADGE_IMAGE_KEY_PREFIX}/`;
  if (!imageKey.startsWith(prefix)) return false;
  const nameSegment = imageKey.slice(prefix.length);
  if (!nameSegment.includes('/')) {
    return Object.values(BADGE_IMAGE_EXTENSIONS).some((extension) =>
      nameSegment.endsWith(`.${extension}`) &&
      isBadgeNameSegment(nameSegment.slice(0, -(extension.length + 1)))
    );
  }
  const suffix = `-${badgeId}/image`;
  if (!imageKey.endsWith(suffix)) return false;
  const slug = imageKey.slice(prefix.length, -suffix.length);
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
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
  BADGE_IMAGE_EXTENSIONS,
  getBadgeImageOrigin,
  getBadgeImageUrl,
  isBadgeImageKey
};
