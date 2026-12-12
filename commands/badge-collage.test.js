const assert = require('node:assert/strict');
const test = require('node:test');
const sharp = require('sharp');
const { createBadgeCollage } = require('../utils/badgeCollage');

async function createPng(width, height, color) {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: color
    }
  }).png().toBuffer();
}

function createImageResponse(buffer, contentType = 'image/png') {
  return {
    ok: true,
    status: 200,
    headers: {
      get(name) {
        if (name === 'content-type') return contentType;
        if (name === 'content-length') return String(buffer.length);
        return null;
      }
    },
    async arrayBuffer() {
      return buffer.buffer.slice(
        buffer.byteOffset,
        buffer.byteOffset + buffer.byteLength
      );
    }
  };
}

test('badge collage scales differently shaped images into equally sized tiles', async () => {
  const images = [
    await createPng(200, 50, '#ff0000'),
    await createPng(50, 200, '#0000ff')
  ];
  const collage = await createBadgeCollage([
    { imageUrl: 'https://images.example.test/wide.png' },
    { imageUrl: 'https://images.example.test/tall.png' }
  ], {
    async fetchImpl(url) {
      return createImageResponse(images[url.includes('wide') ? 0 : 1]);
    }
  });
  const metadata = await sharp(collage).metadata();
  const { data, info } = await sharp(collage).raw().toBuffer({ resolveWithObject: true });

  assert.equal(metadata.format, 'png');
  assert.equal(metadata.width, 256);
  assert.equal(metadata.height, 128);
  assert.equal(info.channels, 4);
  assert.equal(data[3], 0);
  assert.ok(data[(8 * info.width + 8) * info.channels + 3] > 0);
});

test('badge collage rejects non-image responses', async () => {
  await assert.rejects(
    createBadgeCollage([{ imageUrl: 'https://images.example.test/not-an-image' }], {
      async fetchImpl() {
        return createImageResponse(Buffer.from('not an image'), 'text/html');
      }
    }),
    /unsupported content type/
  );
});
