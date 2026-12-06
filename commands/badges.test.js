const assert = require('node:assert/strict');
const test = require('node:test');
const { BADGES_PER_PAGE, buildBadgeProfilePages, executeBadgesCommand } = require('./badges');

test('/badges profile pages include every badge and cap each response at Discord embed limits', () => {
  const badges = Array.from({ length: 19 }, (_, index) => ({
    name: `Badge ${index + 1}`,
    description: `Description ${index + 1}`,
    imageUrl: `https://badges.example.test/badges/${String(index).padStart(24, '0')}/image?v=1`
  }));
  const pages = buildBadgeProfilePages({
    displayName: 'Test Member',
    avatarUrl: 'https://cdn.discordapp.com/avatars/123/avatar.png',
    badges
  });

  assert.equal(pages.length, 3);
  assert.ok(pages.every((page) => page.length <= 10));
  assert.equal(pages.flat().filter((embed) => embed.data.title?.startsWith('Badge ')).length, 19);
  assert.equal(BADGES_PER_PAGE, 9);
});

test('/badges defaults to the caller, validates roster membership, and responds publicly', async () => {
  const replies = [];
  const interaction = {
    user: { id: '123456789012345678', username: 'test.player' },
    options: { getUser: () => null },
    async deferReply() {},
    async editReply(response) {
      replies.push(response);
      return response;
    }
  };
  const database = {
    listCollections() {
      return { toArray: async () => [{ name: 'Badges' }] };
    },
    collection(name) {
      assert.equal(name, 'Badges');
      return {
        find(filter) {
          assert.deepEqual(filter, { 'holders.discordId': '123456789012345678' });
          return {
            sort() { return this; },
            async toArray() { return []; }
          };
        }
      };
    }
  };
  await executeBadgesCommand(interaction, {
    async connectHoedownInfoDatabase() { return database; },
    async findMemberProfile(_database, discordId) {
      assert.equal(discordId, '123456789012345678');
      return { nickname: 'Test Player', username: 'test.player' };
    }
  });

  assert.equal(replies.length, 1);
  assert.equal(replies[0].embeds[0].data.title, "Test Player's Badges");
  assert.equal(replies[0].embeds[0].data.description, 'No badges have been awarded yet.');
  assert.deepEqual(replies[0].allowedMentions, { parse: [] });
});

test('/badges supports an optional member and retains archived awarded badges', async () => {
  const replies = [];
  const target = {
    id: '223456789012345678',
    username: 'other.player',
    displayAvatarURL: () => 'https://cdn.discordapp.com/avatars/223/avatar.png'
  };
  const interaction = {
    user: { id: '123456789012345678' },
    options: { getUser: (name) => {
      assert.equal(name, 'member');
      return target;
    } },
    async deferReply() {},
    async editReply(response) {
      replies.push(response);
      return response;
    }
  };
  const database = {
    listCollections() {
      return { toArray: async () => [{ name: 'Badges' }] };
    },
    collection(name) {
      assert.equal(name, 'Badges');
      return {
        find(filter) {
          assert.deepEqual(filter, { 'holders.discordId': target.id });
          return {
            sort() { return this; },
            async toArray() {
              return [{
                _id: { toHexString: () => '0123456789abcdef01234567' },
                name: 'Founding Member',
                description: 'Recognized early community member.',
                active: false,
                imageKey: 'Hoedown Showdown Badges/0123456789abcdef01234567/image',
                imageUpdatedAt: new Date(5000),
                holders: [{ discordId: target.id }]
              }];
            }
          };
        }
      };
    }
  };
  await executeBadgesCommand(interaction, {
    env: { ADMIN_PUBLIC_ORIGIN: 'https://service.example.test' },
    async connectHoedownInfoDatabase() { return database; },
    async findMemberProfile(_database, discordId) {
      assert.equal(discordId, target.id);
      return { nickname: 'Target Member', username: target.username };
    }
  });

  assert.equal(replies[0].embeds[0].data.title, "Target Member's Badges");
  assert.equal(replies[0].embeds[1].data.title, 'Founding Member');
  assert.equal(
    replies[0].embeds[1].data.image.url,
    'https://service.example.test/badges/0123456789abcdef01234567/image?v=5000'
  );
});
