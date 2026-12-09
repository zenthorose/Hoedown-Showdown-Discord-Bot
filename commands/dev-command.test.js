const assert = require('node:assert/strict');
const test = require('node:test');
const config = require('../config.json');
const command = require('./dev-command');

test('exposes an option-free developer welcome-card command', () => {
  const commandData = command.data.toJSON();
  assert.equal(commandData.name, 'dev-command');
  assert.deepEqual(commandData.options, []);
});

test('denies access to users other than the configured developer', async () => {
  let replied;
  let deferred = false;
  const interaction = {
    user: { id: 'unauthorized-user' },
    commandName: 'dev-command',
    async reply(response) { replied = response; },
    async deferReply() { deferred = true; }
  };

  await command.execute(interaction);

  assert.equal(config.devID, '144747826981765120');
  assert.equal(replied.ephemeral, true);
  assert.equal(deferred, false);
});

test('posts the generated card using the caller avatar and display name', async () => {
  const avatarBuffer = Buffer.from('mock-avatar');
  const cardBuffer = Buffer.from('mock-card');
  let deferOptions;
  let reply;
  const interaction = {
    user: {
      id: config.devID,
      username: 'developer',
      displayAvatarURL() {
        return 'https://cdn.discordapp.com/avatars/developer/avatar.png';
      }
    },
    member: {
      displayName: 'Developer Nickname',
      user: {
        displayAvatarURL() {
          return 'https://cdn.discordapp.com/avatars/developer/avatar.png';
        }
      }
    },
    deferred: false,
    async deferReply(options) {
      deferOptions = options;
      this.deferred = true;
    },
    async editReply(response) {
      reply = response;
    }
  };

  await command.execute(interaction, {
    async fetch() {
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
        displayName: 'Developer Nickname'
      });
      return cardBuffer;
    }
  });

  assert.deepEqual(deferOptions, { ephemeral: false });
  assert.equal(reply.files[0].name, 'welcome-card.png');
  assert.deepEqual(reply.files[0].attachment, cardBuffer);
  assert.deepEqual(reply.allowedMentions, { parse: [] });
});
