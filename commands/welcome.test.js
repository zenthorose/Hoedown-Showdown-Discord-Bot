const assert = require('node:assert/strict');
const test = require('node:test');
const config = require('../config.json');
const { data, executeWelcomeCommand } = require('./welcome');

test('/welcome is a slash command with no options', () => {
  assert.equal(data.toJSON().name, 'welcome');
  assert.deepEqual(data.toJSON().options, []);
});

test('/welcome is restricted to the configured developer ID', async () => {
  let replied;
  let deferred = false;
  let fetchCalls = 0;
  const interaction = {
    user: { id: '000000000000000000' },
    async reply(response) { replied = response; },
    async deferReply() { deferred = true; }
  };
  await executeWelcomeCommand(interaction, {
    async fetch() { fetchCalls += 1; }
  });

  assert.equal(config.devID, '144747826981765120');
  assert.equal(deferred, false);
  assert.equal(fetchCalls, 0);
  assert.equal(replied.ephemeral, true);
});

test('/welcome uses the caller avatar and attaches the generated card', async () => {
  const avatarBuffer = Buffer.from('mock-avatar');
  const cardBuffer = Buffer.from('mock-card');
  const replies = [];
  let deferOptions;
  const interaction = {
    user: {
      id: config.devID,
      username: 'zenthorose',
      displayAvatarURL(options) {
        assert.deepEqual(options, { extension: 'png', size: 512 });
        return 'https://cdn.discordapp.com/avatars/owner/avatar.png';
      }
    },
    member: { displayName: 'Hoedown Partner' },
    deferred: false,
    async deferReply(options) {
      deferOptions = options;
      this.deferred = true;
    },
    async editReply(response) {
      replies.push(response);
      return response;
    }
  };
  await executeWelcomeCommand(interaction, {
    async fetch(url) {
      assert.equal(url, 'https://cdn.discordapp.com/avatars/owner/avatar.png');
      return {
        ok: true,
        async arrayBuffer() {
          return avatarBuffer.buffer.slice(
            avatarBuffer.byteOffset,
            avatarBuffer.byteOffset + avatarBuffer.byteLength
          );
        }
      };
    },
    async createWelcomeCard(options) {
      assert.deepEqual(options, {
        avatarBuffer,
        displayName: 'Hoedown Partner'
      });
      return cardBuffer;
    }
  });

  assert.equal(replies.length, 1);
  assert.deepEqual(deferOptions, { ephemeral: false });
  assert.equal(replies[0].embeds[0].data.image.url, 'attachment://welcome-card.png');
  assert.equal(replies[0].files[0].name, 'welcome-card.png');
  assert.deepEqual(replies[0].files[0].attachment, cardBuffer);
  assert.deepEqual(replies[0].allowedMentions, { parse: [] });
});
