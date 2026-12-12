const sharp = require('sharp');

const BADGE_COLLAGE_FILENAME = 'badge-collage.png';
const IMAGE_TILE_SIZE = 128;
const SMALL_IMAGE_TILE_SIZE = 64;
const MAX_BADGE_IMAGES = 512;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const MAX_INPUT_PIXELS = 16_000_000;
const ALLOWED_IMAGE_TYPES = new Set([
  'image/gif',
  'image/jpeg',
  'image/png',
  'image/webp'
]);

function createBadgeNumberOverlay(number, tileSize) {
  const label = `#${number}`;
  const fontSize = tileSize >= 128 ? 14 : 10;
  const labelHeight = tileSize >= 128 ? 22 : 16;
  const labelWidth = Math.ceil(label.length * fontSize * 0.62 + 12);
  const textY = 4 + labelHeight / 2;
  return Buffer.from(
    `<svg width="${tileSize}" height="${tileSize}" xmlns="http://www.w3.org/2000/svg">` +
    `<rect x="4" y="4" width="${labelWidth}" height="${labelHeight}" rx="${labelHeight / 2}" fill="#111" fill-opacity="0.82"/>` +
    `<text x="${4 + labelWidth / 2}" y="${textY}" fill="#fff" font-family="Arial,sans-serif" ` +
    `font-size="${fontSize}" font-weight="700" text-anchor="middle" dominant-baseline="middle">${label}</text>` +
    '</svg>'
  );
}

async function readImageResponse(response) {
  if (!response.ok) {
    throw new Error(`Badge image request failed with status ${response.status}.`);
  }

  const contentType = response.headers?.get?.('content-type')
    ?.split(';', 1)[0]
    .trim()
    .toLowerCase();
  if (!ALLOWED_IMAGE_TYPES.has(contentType)) {
    throw new Error(`Badge image has an unsupported content type: ${contentType || 'unknown'}.`);
  }

  const declaredLength = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_IMAGE_BYTES) {
    throw new Error('Badge image exceeds the maximum download size.');
  }

  if (typeof response.body?.getReader !== 'function') {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_IMAGE_BYTES) {
      throw new Error('Badge image exceeds the maximum download size.');
    }
    return buffer;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > MAX_IMAGE_BYTES) {
      await reader.cancel();
      throw new Error('Badge image exceeds the maximum download size.');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, length);
}

async function createImageTile(imageUrl, fetchImpl, tileSize) {
  const response = await fetchImpl(imageUrl, {
    signal: AbortSignal.timeout(10_000)
  });
  const image = await readImageResponse(response);
  const imagePadding = tileSize === IMAGE_TILE_SIZE ? 8 : 4;
  const imageSize = tileSize - imagePadding * 2;
  return sharp(image, {
    animated: false,
    limitInputPixels: MAX_INPUT_PIXELS
  })
    .rotate()
    .resize({
      width: imageSize,
      height: imageSize,
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    })
    .png()
    .toBuffer();
}

async function createBadgeCollage(badges, { fetchImpl = globalThis.fetch } = {}) {
  const images = badges
    .map((badge, index) => ({
      imageUrl: badge.imageUrl,
      number: Number.isInteger(badge.collageNumber) ? badge.collageNumber : index + 1
    }))
    .filter((image) => typeof image.imageUrl === 'string' && /^https:\/\//.test(image.imageUrl));
  if (images.length === 0) return null;
  if (images.length > MAX_BADGE_IMAGES) {
    throw new Error(`A badge collage cannot contain more than ${MAX_BADGE_IMAGES} images.`);
  }
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('A fetch implementation is required to load badge artwork.');
  }

  const tileSize = images.length > 128 ? SMALL_IMAGE_TILE_SIZE : IMAGE_TILE_SIZE;
  const imagePadding = tileSize === IMAGE_TILE_SIZE ? 8 : 4;
  const imageSize = tileSize - imagePadding * 2;
  const columnLimit = tileSize === IMAGE_TILE_SIZE ? 4 : 8;
  const columns = Math.min(columnLimit, images.length);
  const rows = Math.ceil(images.length / columns);
  const width = columns * tileSize;
  const height = rows * tileSize;
  const tiles = new Array(images.length);
  let nextIndex = 0;

  async function loadTiles() {
    while (nextIndex < images.length) {
      const index = nextIndex++;
      tiles[index] = await createImageTile(images[index].imageUrl, fetchImpl, tileSize);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(4, images.length) }, () => loadTiles())
  );

  const tileComposites = tiles.map((input, index) => ({
    input,
    left: (index % columns) * tileSize + imagePadding,
    top: Math.floor(index / columns) * tileSize + imagePadding
  }));
  const labelComposites = images.map((image, index) => ({
    input: createBadgeNumberOverlay(image.number, tileSize),
    left: (index % columns) * tileSize,
    top: Math.floor(index / columns) * tileSize
  }));

  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    }
  })
    .composite([...tileComposites, ...labelComposites])
    .png()
    .toBuffer();
}

module.exports = {
  BADGE_COLLAGE_FILENAME,
  createBadgeCollage
};
