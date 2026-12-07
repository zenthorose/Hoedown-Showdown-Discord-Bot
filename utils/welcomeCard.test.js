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

test('welcome card darkens the paper toward the corners', async () => {
  const avatarBuffer = await sharp({
    create: {
      width: 8,
      height: 8,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    }
  }).png().toBuffer();
  const card = await createWelcomeCard({ avatarBuffer, displayName: 'Preview' });
  const { data: pixels, info } = await sharp(card).raw().toBuffer({ resolveWithObject: true });
  const luminanceAt = (x, y) => {
    const offset = (y * info.width + x) * info.channels;
    return pixels[offset] * 0.2126 + pixels[offset + 1] * 0.7152 + pixels[offset + 2] * 0.0722;
  };

  assert.ok(luminanceAt(180, 90) + 10 < luminanceAt(300, 300));
});

test('welcome card shows the member name below the Wanted heading', async () => {
  const avatarBuffer = await sharp({
    create: {
      width: 8,
      height: 8,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    }
  }).png().toBuffer();
  const firstCard = await createWelcomeCard({ avatarBuffer, displayName: 'Alex' });
  const secondCard = await createWelcomeCard({ avatarBuffer, displayName: 'Morgan' });
  const titlePixels = (card) => sharp(card)
    .extract({ left: 250, top: 375, width: 700, height: 65 })
    .raw()
    .toBuffer();
  const namePixels = (card) => sharp(card)
    .extract({ left: 150, top: 470, width: 900, height: 60 })
    .raw()
    .toBuffer();

  assert.deepEqual(await titlePixels(firstCard), await titlePixels(secondCard));
  assert.notDeepEqual(await namePixels(firstCard), await namePixels(secondCard));
});

test('welcome card prints Dead or Alive below the member name', async () => {
  const avatarBuffer = await sharp({
    create: {
      width: 8,
      height: 8,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    }
  }).png().toBuffer();
  const card = await createWelcomeCard({ avatarBuffer, displayName: 'Preview' });
  const { data: pixels, info } = await sharp(card).raw().toBuffer({ resolveWithObject: true });
  const countWantedColorPixels = (left, top, width, height) => {
    let count = 0;
    for (let y = top; y < top + height; y += 1) {
      for (let x = left; x < left + width; x += 1) {
        const offset = (y * info.width + x) * info.channels;
        if (pixels[offset] === 63 && pixels[offset + 1] === 42 && pixels[offset + 2] === 27) {
          count += 1;
        }
      }
    }
    return count;
  };
  let darkInkPixels = 0;

  assert.ok(countWantedColorPixels(300, 360, 600, 80) > 0);
  assert.ok(countWantedColorPixels(350, 505, 500, 50) > 0);

  for (let y = 510; y < 555; y += 1) {
    for (let x = 350; x < 850; x += 1) {
      const offset = (y * info.width + x) * info.channels;
      if (pixels[offset] < 130 && pixels[offset + 1] < 100 && pixels[offset + 2] < 70) {
        darkInkPixels += 1;
      }
    }
  }

  assert.ok(darkInkPixels > 40);
});

test('welcome card renders the three corner icons and the remaining skull', async () => {
  const avatarBuffer = await sharp({
    create: {
      width: 8,
      height: 8,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    }
  }).png().toBuffer();
  const card = await createWelcomeCard({ avatarBuffer, displayName: 'Preview' });
  const { data: pixels, info } = await sharp(card).raw().toBuffer({ resolveWithObject: true });
  const countGoldPixels = (left, top, width, height) => {
    let count = 0;
    for (let y = top; y < top + height; y += 1) {
      for (let x = left; x < left + width; x += 1) {
        const offset = (y * info.width + x) * info.channels;
        const red = pixels[offset];
        const green = pixels[offset + 1];
        const blue = pixels[offset + 2];
        if (red > 90 && green > 70 && blue > 40 && red - green > 15 && green - blue > 15) {
          count += 1;
        }
      }
    }
    return count;
  };

  assert.ok(countGoldPixels(50, 50, 110, 110) > 20);
  assert.ok(countGoldPixels(1040, 50, 110, 110) > 20);
  assert.ok(countGoldPixels(50, 440, 110, 110) > 20);
  assert.ok(countGoldPixels(1040, 440, 110, 110) > 20);
});

test('welcome card rounds the outer board corners transparently', async () => {
  const avatarBuffer = await sharp({
    create: {
      width: 8,
      height: 8,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    }
  }).png().toBuffer();
  const card = await createWelcomeCard({ avatarBuffer, displayName: 'Preview' });
  const { data: pixels, info } = await sharp(card).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const alphaAt = (x, y) => pixels[(y * info.width + x) * info.channels + 3];

  assert.equal(alphaAt(0, 0), 0);
  assert.equal(alphaAt(40, 40), 255);
});
