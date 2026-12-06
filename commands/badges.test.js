const assert = require('node:assert/strict');
const test = require('node:test');
const {
  BADGES_PER_PAGE,
  autocompleteBadges,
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
  assert.equal(pages[0].data.footer.text, 'Page 1 of 3');
  assert.ok(pages.every((embed) => embed.data.image.url === 'attachment://badge-collage.png'));
  assert.equal(BADGES_PER_PAGE, 8);
  assert.deepEqual(data.toJSON().options.map((option) => ({
    name: option.name,
    required: option.required,
    autocomplete: option.autocomplete
  })), [{
    name: 'badge',
    required: false,
    autocomplete: true
  }]);
  const singleBadgePages = buildBadgeProfilePages({
    displayName: 'Test Member',
    badges: [{ name: 'Founding Member' }],
    singleBadgeImageUrl: 'https://badges.example.test/founding-member.png'
  });
  assert.equal(
    singleBadgePages[0].data.image.url,
    'https://badges.example.test/founding-member.png'
  );
});

test('/badges defaults to the caller, validates roster membership, and responds publicly', async () => {
  const replies = [];
  const interaction = {
    user: { id: '123456789012345678', username: 'test.player' },
    options: { getString: () => null },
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
  assert.equal(replies[0].embeds[0].data.footer, undefined);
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
    options: {
      getString(name) {
        assert.equal(name, 'badge');
        return '0123456789abcdef01234567';
      }
    },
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
              }, {
                _id: { toHexString: () => '1123456789abcdef01234567' },
                name: 'Community Helper',
                description: 'Helped the community.',
                imageKey: null,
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
    async createBadgeCollage() {
      assert.fail('A single badge image should not be resized into a collage tile.');
    }
  });

  assert.equal(replies[0].embeds.length, 1);
  assert.equal(replies[0].embeds[0].data.title, "Test Player's Badges");
  assert.equal(replies[0].embeds[0].data.fields.length, 1);
  assert.equal(replies[0].embeds[0].data.fields[0].name, 'Founding Member');
  assert.equal(replies[0].embeds[0].data.image.url,
    'https://service.example.test/badges/0123456789abcdef01234567/image?v=5000');
  assert.equal(replies[0].files, undefined);
});

test('/badges autocomplete suggests only the caller’s matching badges', async () => {
  const callerId = '123456789012345678';
  const records = [{
    _id: { toHexString: () => '0123456789abcdef01234567' },
    name: 'Founding Member',
    nameNormalized: 'founding member',
    holders: [{ discordId: callerId }]
  }, {
    _id: { toHexString: () => '1123456789abcdef01234567' },
    name: 'Community Helper',
    nameNormalized: 'community helper',
    holders: [{ discordId: callerId }]
  }, {
    _id: { toHexString: () => '2123456789abcdef01234567' },
    name: 'Founding Member',
    nameNormalized: 'founding member',
    holders: [{ discordId: '223456789012345678' }]
  }];
  const choices = [];
  const database = {
    listCollections() {
      return { toArray: async () => [{ name: 'Badges' }] };
    },
    collection(name) {
      assert.equal(name, 'Badges');
      return {
        find(filter) {
          assert.deepEqual(filter, { 'holders.discordId': callerId });
          return {
            sort() { return this; },
            async toArray() { return records; }
          };
        }
      };
    }
  };
  await autocompleteBadges({
    user: { id: callerId },
    options: { getFocused: () => 'found' },
    async respond(results) { choices.push(...results); }
  }, {
    async connectHoedownInfoDatabase() { return database; }
  });

  assert.deepEqual(choices, [{
    name: 'Founding Member',
    value: '0123456789abcdef01234567'
  }]);
});

test('/badges rejects a selected badge that is not owned by the caller', async () => {
  const callerId = '123456789012345678';
  const replies = [];
  const database = {
    listCollections() {
      return { toArray: async () => [{ name: 'Badges' }] };
    },
    collection() {
      return {
        find(filter) {
          assert.deepEqual(filter, { 'holders.discordId': callerId });
          return {
            sort() { return this; },
            async toArray() {
              return [{
                _id: { toHexString: () => '2123456789abcdef01234567' },
                name: "Someone Else's Badge",
                holders: [{ discordId: '223456789012345678' }]
              }];
            }
          };
        }
      };
    }
  };
  await executeBadgesCommand({
    user: { id: callerId, username: 'test.player' },
    options: { getString: () => '2123456789abcdef01234567' },
    async deferReply() {},
    async editReply(response) {
      replies.push(response);
      return response;
    }
  }, {
    async connectHoedownInfoDatabase() { return database; },
    async findMemberProfile() { return { username: 'test.player' }; },
    async createBadgeCollage() {
      assert.fail('The collage must not be built for an unowned badge.');
    }
  });

  assert.equal(replies[0].content, "That badge isn't among your awarded badges.");
});
