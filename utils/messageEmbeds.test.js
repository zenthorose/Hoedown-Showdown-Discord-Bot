const assert = require('node:assert/strict');
const test = require('node:test');
const { buildMessageEmbeds } = require('./messageEmbeds');

test('message embeds preserve main fields and image embeds for up to nine images', () => {
  const embeds = buildMessageEmbeds({
    title: 'Hoedown',
    description: '  Announcement  ',
    color: 'Blue',
    imageUrls: ['https://example.test/one.png', 'https://example.test/two.png']
  }).map((embed) => embed.toJSON());

  assert.equal(embeds.length, 3);
  assert.equal(embeds[0].title, 'Hoedown');
  assert.equal(embeds[0].description, 'Announcement');
  assert.equal(embeds[0].color, 0x0000ff);
  assert.equal(embeds[1].title, 'Image 1');
  assert.equal(embeds[2].image.url, 'https://example.test/two.png');
});

test('ten images fit within Discord embed limit while retaining every image', () => {
  const images = Array.from({ length: 10 }, (_, index) =>
    `attachment://image-${index + 1}.png`);
  const embeds = buildMessageEmbeds({ imageUrls: images }).map((embed) => embed.toJSON());

  assert.equal(embeds.length, 10);
  assert.equal(embeds[0].image.url, images[0]);
  assert.deepEqual(embeds.slice(1).map((embed) => embed.image.url), images.slice(1));
  assert.deepEqual(embeds.slice(1).map((embed) => embed.title),
    Array.from({ length: 9 }, (_, index) => `Image ${index + 2}`));
});

test('message embed builder rejects unknown colors and more than ten images', () => {
  assert.throws(() => buildMessageEmbeds({ color: 'Rainbow' }), /supported embed color/);
  assert.throws(() => buildMessageEmbeds({ imageUrls: Array(11).fill('image.png') }),
    /up to 10 valid image URLs/);
});
