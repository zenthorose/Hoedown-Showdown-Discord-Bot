const assert = require('node:assert/strict');
const test = require('node:test');
const { generateWelcomeCardForMember } = require('./welcome');

test('generates a welcome card using the joining member name and avatar', async () => {
  const avatarBuffer = Buffer.from('mock-avatar');
  const cardBuffer = Buffer.from('mock-card');
  let cardOptions;
  const member = {
    displayName: 'New Member',
    user: {
      username: 'new.member',
      displayAvatarURL(options) {
        assert.deepEqual(options, { extension: 'png', size: 512 });
        return 'https://cdn.discordapp.com/avatars/member/avatar.png';
      }
    }
  };

  const card = await generateWelcomeCardForMember(member, {
    async fetch(url, options) {
      assert.equal(url, 'https://cdn.discordapp.com/avatars/member/avatar.png');
      assert.ok(options.signal instanceof AbortSignal);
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
      cardOptions = options;
      return cardBuffer;
    }
  });

  assert.deepEqual(cardOptions, { avatarBuffer, displayName: 'New Member' });
  assert.equal(card, cardBuffer);
});
