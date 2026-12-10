const { EmbedBuilder } = require('discord.js');

const MESSAGE_COLOR_MAP = Object.freeze({
  Red: '#FF0000',
  Blue: '#0000FF',
  Green: '#00FF00',
  Yellow: '#FFFF00',
  Purple: '#800080',
  Orange: '#FFA500',
  Gray: '#808080'
});
const MAX_MESSAGE_IMAGES = 10;
const MAX_MESSAGE_IMAGE_FILE_BYTES = 8 * 1024 * 1024;
const MAX_MESSAGE_IMAGE_TOTAL_BYTES = 20 * 1024 * 1024;
const MAX_MESSAGE_TEXT_FILE_BYTES = 1024 * 1024;
const MESSAGE_UPLOAD_CONTENT_TYPE = 'application/vnd.hoedown.message+json';
const MESSAGE_IMAGE_CONTENT_TYPES = Object.freeze({
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp'
});

function buildMessageEmbeds({ title = '', description = '', color = 'Gray', imageUrls = [] }) {
  if (!Object.prototype.hasOwnProperty.call(MESSAGE_COLOR_MAP, color)) {
    throw new TypeError('Choose a supported embed color.');
  }
  if (!Array.isArray(imageUrls) || imageUrls.length > MAX_MESSAGE_IMAGES ||
      imageUrls.some((url) => typeof url !== 'string' || !url.trim())) {
    throw new TypeError('Provide up to 10 valid image URLs.');
  }

  const mainEmbed = new EmbedBuilder()
    .setColor(MESSAGE_COLOR_MAP[color])
    .setTimestamp()
    .setDescription(description.trim() || '\u200B');
  if (title.trim()) mainEmbed.setTitle(title.trim());

  const mainHasFirstImage = imageUrls.length === MAX_MESSAGE_IMAGES;
  if (mainHasFirstImage) mainEmbed.setImage(imageUrls[0]);
  const imageEmbeds = imageUrls.slice(mainHasFirstImage ? 1 : 0).map((url, index) =>
    new EmbedBuilder()
      .setColor(MESSAGE_COLOR_MAP[color])
      .setTitle(`Image ${index + (mainHasFirstImage ? 2 : 1)}`)
      .setImage(url)
  );
  return [mainEmbed, ...imageEmbeds];
}

module.exports = {
  MAX_MESSAGE_IMAGE_FILE_BYTES,
  MAX_MESSAGE_IMAGE_TOTAL_BYTES,
  MAX_MESSAGE_IMAGES,
  MAX_MESSAGE_TEXT_FILE_BYTES,
  MESSAGE_COLOR_MAP,
  MESSAGE_IMAGE_CONTENT_TYPES,
  MESSAGE_UPLOAD_CONTENT_TYPE,
  buildMessageEmbeds
};
