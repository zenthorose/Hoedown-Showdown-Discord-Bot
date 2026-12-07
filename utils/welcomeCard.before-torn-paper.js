const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const CARD_WIDTH = 1200;
const CARD_HEIGHT = 600;
const AVATAR_SIZE = 224;
const AVATAR_LEFT = (CARD_WIDTH - AVATAR_SIZE) / 2;
const AVATAR_TOP = 124;
const MAX_AVATAR_PIXELS = 16_000_000;
const ICON_SIZE = 78;
const ICON_DIRECTORY = path.join(__dirname, '..', 'assets', 'welcome-card');
const WELCOME_ICONS = {
  cashRegister: fs.readFileSync(path.join(ICON_DIRECTORY, 'cash-register-solid.svg')),
  gun: fs.readFileSync(path.join(ICON_DIRECTORY, 'gun.svg')),
  wanted: fs.readFileSync(path.join(ICON_DIRECTORY, 'wanted.svg'))
};

// Skull by Icooon Mono, from SVG Repo, released under the PD license:
// https://www.svgrepo.com/svg/477323/skull
const SKULL_PATHS = [
  'M186.521,265.189v27.578c0,4.969,4.219,9.016,9.438,9.016h23.016c5.203,0,9.422-4.047,9.422-9.016v-23.094h7.859v23.094c0,4.969,4.219,9.016,9.422,9.016h23.031c5.203,0,9.438-4.047,9.438-9.016v-23.094h7.844v23.094c0,4.969,4.219,9.016,9.438,9.016h23.016c5.203,0,9.422-4.047,9.422-9.016v-27.578c23.984-6.969,64.031-23.141,77.656-55.828c9.891-23.766,6.016-55.047-8.797-115.344C381.88,33.689,338.755,0.001,257.177,0.001S132.489,33.689,117.661,94.017c-14.828,60.297-18.719,91.578-8.797,115.344C122.474,242.048,162.521,258.205,186.521,265.189z M314.114,108.83c21.688-3.547,42.844,13.547,47.25,38.156c4.391,24.625-9.625,47.453-31.297,51.016c-21.719,3.531-42.891-13.531-47.281-38.172C278.396,135.22,292.427,112.392,314.114,108.83z M287.724,221.314h-30.547h-30.516l30.516-36.5L287.724,221.314z M153.005,146.986c4.438-24.609,25.563-41.703,47.25-38.156c21.703,3.563,35.75,26.391,31.328,51c-4.391,24.641-25.531,41.703-47.234,38.172C162.63,194.439,148.614,171.611,153.005,146.986z',
  'M450.208,397.83c-16.391-7.25-35.656-1.156-44.484,13.516c-6.484,8.063-16.563,4.906-21.188,2.875c-3.438-1.516-39.281-17.36-81.844-36.157c36.578-16.75,66.781-30.578,72.828-33.344c16.703-7.641,28.703-11.813,39.719-2.781c9.609,12.813,27.703,17.609,43.078,10.578c17.266-7.891,24.563-27.688,16.297-44.203c-4.984-10-14.547-16.469-25.125-18.297c5.156-9.031,5.891-20.188,0.875-30.203c-8.25-16.516-28.938-23.484-46.203-15.594c-14.953,6.844-22.406,22.594-18.781,37.422c0.859,11.156-15.75,20.094-26.766,25.141c-7.688,3.516-55.188,25.672-105.969,49.172c-47.75-21.094-91.875-40.578-99.359-43.875c-16.828-7.438-27.844-13.609-27.609-27.469c4.188-15.25-3.484-31.641-18.969-38.5c-17.359-7.656-37.953-0.406-45.984,16.219c-4.859,10.063-3.969,21.219,1.328,30.203c-10.563,1.953-20.031,8.531-24.875,18.594c-8.016,16.641-0.438,36.328,16.938,44c15.047,6.641,32.484,2.078,42.094-10.047c8.453-7.766,26.234-1.234,37.297,3.688c5.781,2.547,34.063,14.813,69.359,30.172c-42.5,19.531-78.5,35.86-84.156,37.657c-3.359,1.078-6.375,1.203-9.031,0.813c-0.203-0.453-0.375-0.938-0.609-1.375c-8.234-16.516-28.938-23.5-46.203-15.594c-17.266,7.891-24.563,27.704-16.297,44.219c5,9.969,14.547,16.453,25.125,18.281c-5.141,9.031-5.875,20.203-0.891,30.203c8.281,16.516,28.953,23.5,46.219,15.609c16.313-7.484,23.703-25.531,17.531-41.406c-2.344-9.906,6.609-15.344,11.203-17.453c4.109-1.859,54.563-24.969,107.266-49.094c57.578,25.172,115.453,50.719,121.984,54.61c3,1.781,5.031,3.922,6.406,6.125c-0.25,0.438-0.5,0.859-0.719,1.313c-8.016,16.625-0.453,36.297,16.938,44c17.375,7.656,37.953,0.406,45.984-16.219c4.844-10.047,3.953-21.219-1.328-30.188c10.563-1.969,20.016-8.563,24.875-18.594C475.177,425.205,467.599,405.501,450.208,397.83z'
];

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;'
  })[character]);
}

function createSkull(x, y) {
  const scale = ICON_SIZE / 512;
  return `<g transform="translate(${x - ICON_SIZE / 2} ${y - ICON_SIZE / 2}) scale(${scale})" fill="#5e3e22" opacity=".9">` +
    SKULL_PATHS.map((path) => `<path d="${path}"/>`).join('') +
    '</g>';
}

function createWelcomeBackground(displayName) {
  const greeting = `Wanted ${displayName}`;
  const titleFontSize = Math.max(
    30,
    Math.min(48, Math.floor(1100 / (greeting.length * 0.58)))
  );
  const safeGreeting = escapeXml(greeting);
  return Buffer.from(
    `<svg width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}" xmlns="http://www.w3.org/2000/svg">` +
    '<defs>' +
    '<linearGradient id="background" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0" stop-color="#a77a4c"/><stop offset=".15" stop-color="#d7bd8e"/><stop offset=".5" stop-color="#efe0bd"/><stop offset=".85" stop-color="#dbc295"/><stop offset="1" stop-color="#a77a4c"/>' +
    '</linearGradient>' +
    '<radialGradient id="wear" cx=".5" cy=".48" r=".72">' +
    '<stop offset=".58" stop-color="#56361f" stop-opacity="0"/><stop offset="1" stop-color="#56361f" stop-opacity=".34"/>' +
    '</radialGradient>' +
    '<pattern id="paperGrain" width="72" height="64" patternUnits="userSpaceOnUse">' +
    '<path d="M4 10h6M38 17h3M20 43h4M55 56h5M62 7h3" stroke="#704c2d" stroke-opacity=".09" stroke-width=".8"/>' +
    '<circle cx="15" cy="26" r=".8" fill="#704c2d" fill-opacity=".12"/><circle cx="49" cy="36" r=".7" fill="#704c2d" fill-opacity=".1"/>' +
    '</pattern>' +
    '</defs>' +
    `<rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="url(#background)"/>` +
    `<rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="url(#paperGrain)"/>` +
    `<rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="url(#wear)"/>` +
    '<rect x="18" y="18" width="1164" height="564" rx="10" fill="none" stroke="#684629" stroke-width="5"/>' +
    '<rect x="32" y="32" width="1136" height="536" rx="5" fill="none" stroke="#96724a" stroke-width="1.5" stroke-dasharray="5 7" opacity=".9"/>' +
    createSkull(1100, 494) +
    '<circle cx="600" cy="236" r="128" fill="#715638" stroke="#5e3e22" stroke-width="6"/>' +
    '<circle cx="600" cy="236" r="119" fill="none" stroke="#e4d2ad" stroke-opacity=".8" stroke-width="2"/>' +
    `<text x="600" y="421" text-anchor="middle" fill="#3f2a1b" font-family="Georgia, 'Times New Roman', serif" font-size="${titleFontSize}" font-weight="700">${safeGreeting}</text>` +
    '<path d="M365 450h170m130 0h170" stroke="#7b542e" stroke-width="2" opacity=".8"/>' +
    '<path d="M590 450l10-7 10 7-10 7z" fill="#7b542e"/>' +
    '<text x="600" y="500" text-anchor="middle" fill="#674323" font-family="Georgia, \'Times New Roman\', serif" font-size="31" letter-spacing="1.2">For the Hoedown Showdown Do-si-do</text>' +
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
  const iconPlacements = [
    { source: WELCOME_ICONS.cashRegister, centerX: 97, centerY: 99 },
    { source: WELCOME_ICONS.gun, centerX: 1094, centerY: 103 },
    { source: WELCOME_ICONS.wanted, centerX: 100, centerY: 494 }
  ];
  const iconOverlays = await Promise.all(iconPlacements.map(async ({ source, centerX, centerY }) => ({
    input: await sharp(Buffer.from(
      source.toString('utf8')
        .replace('fill="#c6a665"', 'fill="#5e3e22"')
        .replace('opacity=".72"', 'opacity=".9"')
    ))
      .resize(ICON_SIZE, ICON_SIZE, { fit: 'contain' })
      .png()
      .toBuffer(),
    left: Math.round(centerX - ICON_SIZE / 2),
    top: Math.round(centerY - ICON_SIZE / 2)
  })));
  return sharp(background)
    .composite([
      { input: circularAvatar, left: AVATAR_LEFT, top: AVATAR_TOP },
      ...iconOverlays
    ])
    .png()
    .toBuffer();
}

module.exports = {
  CARD_HEIGHT,
  CARD_WIDTH,
  createWelcomeCard
};
