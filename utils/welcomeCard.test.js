const assert = require('node:assert/strict');
const test = require('node:test');
const sharp = require('sharp');
const { CARD_HEIGHT, CARD_WIDTH, createWelcomeCard } = require('./welcomeCard');

test('welcome card renders a landscape PNG with a circular avatar', async () => {
  const avatarBuffer = await sharp({
    create: {
      width: 80,
      height: 50,
      channels: 4,
      background: '#8a5731'
    }
  }).png().toBuffer();
  const card = await createWelcomeCard({
    avatarBuffer,
    displayName: "Partner <One> & 'Two'"
  });
  const metadata = await sharp(card).metadata();
  const { data: pixels, info } = await sharp(card).raw().toBuffer({ resolveWithObject: true });
  const pixelAt = (x, y) => Array.from(
    pixels.slice((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)
  );

  assert.equal(metadata.format, 'png');
  assert.equal(metadata.width, CARD_WIDTH);
  assert.equal(metadata.height, CARD_HEIGHT);
  assert.notDeepEqual(pixelAt(488, 124), pixelAt(600, 150));
});
