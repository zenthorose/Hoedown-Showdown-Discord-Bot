const assert = require('node:assert/strict');
const test = require('node:test');
const {
  BADGES_PER_PAGE,
  buildBadgeProfilePages,
  data,
  executeBadgesCommand
} = require('./badges');

test('/badges profile pages put a consistent collage and badge details in one embed', () => {
  const badges = Array.from({ length: 19 }, (_, index) => ({
    name: `Badge ${index + 1}`,
    description: `Description ${index + 1}`,
    imageUrl: `https://badges.example.test/badges/${String(index).padStart(24, '0')}/image?v=1`
  }));
  const pages = buildBadgeProfilePages({
    displayName: 'Test Member',
    avatarUrl: 'https://cdn.discordapp.com/avatars/123/avatar.png',
    badges,
    collageAttachmentName: 'badge-collage.png'
  });

  assert.equal(pages.length, 3);
  assert.ok(pages.every((embed) => embed.data.fields.length <= BADGES_PER_PAGE));
  assert.equal(pages.flatMap((embed) => embed.data.fields).length, 19);
  assert.ok(pages.every((embed) => embed.data.image.url === 'attachment://badge-collage.png'));
  assert.equal(BADGES_PER_PAGE, 8);
  assert.deepEqual(data.toJSON().options, []);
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

test('/badges always uses the caller and retains archived awarded badges', async () => {
  const replies = [];
  const caller = {
    id: '123456789012345678',
    username: 'test.player',
    displayAvatarURL: () => 'https://cdn.discordapp.com/avatars/123/avatar.png'
  };
  const interaction = {
    user: caller,
    options: { getUser() { throw new Error('The command must not inspect member options.'); } },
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
          assert.deepEqual(filter, { 'holders.discordId': caller.id });
          return {
            sort() { return this; },
            async toArray() {
              return [{
                _id: { toHexString: () => '0123456789abcdef01234567' },
                name: 'Founding Member',
                description: 'Recognized early community member.',
                active: false,
                imageKey: 'Hoedown Showdown Badges/founding member.png',
                imageUpdatedAt: new Date(5000),
                holders: [{ discordId: caller.id }]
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
      assert.equal(discordId, caller.id);
      return { nickname: 'Test Player', username: caller.username };
    },
    async createBadgeCollage(badges) {
      assert.equal(badges.length, 1);
      return Buffer.from('mock-collage');
    }
  });

  assert.equal(replies[0].embeds.length, 1);
  assert.equal(replies[0].embeds[0].data.title, "Test Player's Badges");
  assert.equal(replies[0].embeds[0].data.fields[0].name, 'Founding Member');
  assert.equal(
    replies[0].embeds[0].data.image.url,
    'attachment://badge-collage.png'
  );
  assert.deepEqual(replies[0].files[0], {
    attachment: Buffer.from('mock-collage'),
    name: 'badge-collage.png'
  });
});
