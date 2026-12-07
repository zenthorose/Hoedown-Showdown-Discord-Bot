const sharp = require('sharp');

const CARD_WIDTH = 1200;
const CARD_HEIGHT = 600;
const AVATAR_SIZE = 224;
const AVATAR_LEFT = (CARD_WIDTH - AVATAR_SIZE) / 2;
const AVATAR_TOP = 124;
const MAX_AVATAR_PIXELS = 16_000_000;

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;'
  })[character]);
}

function createWelcomeBackground(displayName) {
  const greeting = `Welcome, ${displayName}`;
  const titleFontSize = Math.max(
    30,
    Math.min(48, Math.floor(1100 / (greeting.length * 0.58)))
  );
  const safeGreeting = escapeXml(greeting);
  return Buffer.from(
    `<svg width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}" xmlns="http://www.w3.org/2000/svg">` +
    '<defs>' +
    '<linearGradient id="background" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0" stop-color="#11120f"/><stop offset="0.5" stop-color="#292116"/><stop offset="1" stop-color="#11120f"/>' +
    '</linearGradient>' +
    '<radialGradient id="glow"><stop offset="0" stop-color="#8f6c37" stop-opacity=".24"/><stop offset="1" stop-color="#8f6c37" stop-opacity="0"/></radialGradient>' +
    '<pattern id="grain" width="46" height="46" patternUnits="userSpaceOnUse">' +
    '<path d="M0 12h46M0 35h46" stroke="#d3b77b" stroke-opacity=".035"/>' +
    '<circle cx="9" cy="7" r="1" fill="#d3b77b" fill-opacity=".08"/><circle cx="34" cy="28" r="1" fill="#d3b77b" fill-opacity=".06"/>' +
    '</pattern>' +
    '</defs>' +
    `<rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="url(#background)"/>` +
    `<ellipse cx="600" cy="250" rx="520" ry="320" fill="url(#glow)"/>` +
    `<rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="url(#grain)"/>` +
    '<rect x="18" y="18" width="1164" height="564" rx="28" fill="none" stroke="#bd9b5b" stroke-width="3"/>' +
    '<rect x="31" y="31" width="1138" height="538" rx="22" fill="none" stroke="#84683e" stroke-width="1" stroke-dasharray="3 9" opacity=".8"/>' +
    '<path d="M80 105h130m-130 0 24-24m-24 24 24 24M1120 105H990m130 0-24-24m24 24-24 24" fill="none" stroke="#c6a665" stroke-width="2" opacity=".55"/>' +
    '<path d="M80 515h130m-130 0 24-24m-24 24 24 24M1120 515H990m130 0-24-24m24 24-24 24" fill="none" stroke="#c6a665" stroke-width="2" opacity=".55"/>' +
    '<circle cx="600" cy="236" r="128" fill="#17140f" stroke="#d4b16a" stroke-width="6"/>' +
    '<circle cx="600" cy="236" r="119" fill="none" stroke="#f1dfb8" stroke-opacity=".7" stroke-width="2"/>' +
    `<text x="600" y="421" text-anchor="middle" fill="#f4ead6" font-family="Georgia, 'Times New Roman', serif" font-size="${titleFontSize}" font-weight="700">${safeGreeting}</text>` +
    '<path d="M365 450h170m130 0h170" stroke="#b48b4e" stroke-width="2" opacity=".7"/>' +
    '<path d="M590 450l10-7 10 7-10 7z" fill="#d4b16a"/>' +
    '<text x="600" y="500" text-anchor="middle" fill="#d4b16a" font-family="Georgia, \'Times New Roman\', serif" font-size="31" letter-spacing="1.2">to the Hoedown Showdown Do-si-do</text>' +
    '</svg>'
  );
}

async function createWelcomeCard({ avatarBuffer, displayName }) {
  if (!Buffer.isBuffer(avatarBuffer) || avatarBuffer.length === 0) {
    throw new TypeError('A non-empty avatar image buffer is required.');
  }
  const safeDisplayName = String(displayName || '').trim() || 'Partner';
  const avatarMask = Buffer.from(
    `<svg width="${AVATAR_SIZE}" height="${AVATAR_SIZE}" xmlns="http://www.w3.org/2000/svg">` +
    `<circle cx="${AVATAR_SIZE / 2}" cy="${AVATAR_SIZE / 2}" r="${AVATAR_SIZE / 2}" fill="#fff"/>` +
    '</svg>'
  );
  const circularAvatar = await sharp(avatarBuffer, {
    limitInputPixels: MAX_AVATAR_PIXELS
  })
    .rotate()
    .resize(AVATAR_SIZE, AVATAR_SIZE, { fit: 'cover' })
    .ensureAlpha()
    .composite([{ input: avatarMask, blend: 'dest-in' }])
    .png()
    .toBuffer();
  const background = await sharp(createWelcomeBackground(safeDisplayName))
    .png()
    .toBuffer();
  return sharp(background)
    .composite([{ input: circularAvatar, left: AVATAR_LEFT, top: AVATAR_TOP }])
    .png()
    .toBuffer();
}

module.exports = {
  CARD_HEIGHT,
  CARD_WIDTH,
  createWelcomeCard
};
