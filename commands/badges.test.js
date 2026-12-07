const assert = require('node:assert/strict');
const test = require('node:test');
const {
  BADGES_PER_PAGE,
  BADGES_PER_SELECTION_PAGE,
  buildBadgeProfilePages,
  createBadgeSelectionComponents,
  data,
  executeBadgesCommand
} = require('./badges');

function createInteractionHarness(user) {
  const replies = [];
  const handlers = {};
  const collector = {
    on(event, handler) {
      handlers[event] = handler;
      return this;
    },
    stop(reason) {
      if (handlers.end) handlers.end([], reason);
    }
  };
  const message = {
    createMessageComponentCollector() {
      return collector;
    }
  };
  const interaction = {
    user,
    async deferReply() {},
    async editReply(response) {
      replies.push(response);
      return message;
    }
  };
  return { interaction, replies, handlers };
}

function createBadgeDatabase(records, expectedDiscordId) {
  return {
    listCollections() {
      return { toArray: async () => [{ name: 'Badges' }] };
    },
    collection(name) {
      assert.equal(name, 'Badges');
      return {
        find(filter) {
          assert.deepEqual(filter, { 'holders.discordId': expectedDiscordId });
          return {
            sort() { return this; },
            async toArray() { return records; }
          };
        }
      };
    }
  };
}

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
    collageAttachmentName: 'badge-collage.png',
    includeDescriptions: false
  });

  assert.equal(pages.length, 3);
  assert.ok(pages.every((embed) => embed.data.fields.length <= BADGES_PER_PAGE));
  assert.equal(pages.flatMap((embed) => embed.data.fields).length, 19);
  assert.equal(pages[0].data.description, undefined);
  assert.equal(pages[0].data.footer.text, 'Page 1 of 3');
  assert.equal(pages[0].data.fields[0].name, '#1');
  assert.equal(pages[0].data.fields[0].value, 'Badge 1');
  assert.equal(pages[2].data.fields[2].name, '#19');
  assert.ok(pages.every((embed) => embed.data.image.url === 'attachment://badge-collage.png'));
  assert.equal(BADGES_PER_PAGE, 8);
  assert.deepEqual(data.toJSON().options, []);
  const singleBadgePages = buildBadgeProfilePages({
    displayName: 'Test Member',
    badges: [{
      name: 'Founding Member',
      description: 'Recognized early community member.'
    }],
    singleBadgeImageUrl: 'https://badges.example.test/founding-member.png'
  });
  assert.equal(singleBadgePages[0].data.fields[0].name, 'Founding Member');
  assert.equal(
    singleBadgePages[0].data.fields[0].value,
    'Recognized early community member.'
  );
  assert.equal(
    singleBadgePages[0].data.image.url,
    'https://badges.example.test/founding-member.png'
  );
});

test('/badges selection menu includes All and paginates large badge lists', () => {
  const badges = Array.from({ length: 25 }, (_, index) => ({
    badgeId: `badge-${index + 1}`,
    name: `Badge ${index + 1}`
  }));
  const firstPage = createBadgeSelectionComponents(badges, 0);
  const secondPage = createBadgeSelectionComponents(badges, 1);
  const firstOptions = firstPage[0].toJSON().components[0].options;
  const secondOptions = secondPage[0].toJSON().components[0].options;

  assert.equal(BADGES_PER_SELECTION_PAGE, 24);
  assert.equal(firstOptions.length, 25);
  assert.equal(firstOptions[0].value, 'all');
  assert.equal(firstOptions[24].value, 'badge-24');
  assert.deepEqual(secondOptions.map((option) => option.value), ['all', 'badge-25']);
  assert.equal(secondPage[1].toJSON().components[0].disabled, false);
  assert.equal(secondPage[1].toJSON().components[1].disabled, true);
});

test('/badges defaults to the caller, validates roster membership, and responds publicly', async () => {
  const replies = [];
  const interaction = {
    user: { id: '123456789012345678', username: 'test.player' },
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

test('/badges opens one chooser and shows the selected owned badge', async () => {
  const caller = {
    id: '123456789012345678',
    username: 'test.player',
    displayAvatarURL: () => 'https://cdn.discordapp.com/avatars/123/avatar.png'
  };
  const { interaction, replies, handlers } = createInteractionHarness(caller);
  const database = createBadgeDatabase([{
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
  }, {
    _id: { toHexString: () => '2123456789abcdef01234567' },
    name: 'Other Member Badge',
    holders: [{ discordId: '223456789012345678' }]
  }], caller.id);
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

  assert.equal(replies[0].content, 'Choose a badge to show, or select All badges (collage).');
  const menuOptions = replies[0].components[0].toJSON().components[0].options;
  assert.deepEqual(menuOptions.map((option) => option.label), [
    'All badges (collage)',
    'Founding Member',
    'Community Helper'
  ]);
  await handlers.collect({
    user: caller,
    customId: 'badges-select',
    values: ['0123456789abcdef01234567'],
    async deferUpdate() {},
    async reply(response) { assert.fail(response.content); }
  });

  assert.equal(replies[2].embeds.length, 1);
  assert.equal(replies[2].embeds[0].data.title, "Test Player's Badges");
  assert.equal(replies[2].embeds[0].data.fields.length, 1);
  assert.equal(replies[2].embeds[0].data.fields[0].name, 'Founding Member');
  assert.equal(
    replies[2].embeds[0].data.fields[0].value,
    'Recognized early community member.'
  );
  assert.equal(replies[2].embeds[0].data.image.url,
    'https://service.example.test/badges/0123456789abcdef01234567/image?v=5000');
  assert.equal(replies[2].files, undefined);
});

test('/badges All choice builds a collage from every owned badge image', async () => {
  const caller = { id: '123456789012345678', username: 'test.player' };
  const { interaction, replies, handlers } = createInteractionHarness(caller);
  const database = createBadgeDatabase([{
    _id: { toHexString: () => '0123456789abcdef01234567' },
    name: 'Founding Member',
    imageKey: 'Hoedown Showdown Badges/founding member.png',
    holders: [{ discordId: caller.id }]
  }, {
    _id: { toHexString: () => '1123456789abcdef01234567' },
    name: 'Community Helper',
    imageKey: 'Hoedown Showdown Badges/community helper.png',
    holders: [{ discordId: caller.id }]
  }], caller.id);
  await executeBadgesCommand(interaction, {
    env: { ADMIN_PUBLIC_ORIGIN: 'https://service.example.test' },
    async connectHoedownInfoDatabase() { return database; },
    async findMemberProfile() { return { username: caller.username }; },
    async createBadgeCollage(badges) {
      assert.equal(badges.length, 2);
      assert.deepEqual(badges.map((badge) => badge.collageNumber), [1, 2]);
      return Buffer.from('mock-collage');
    }
  });
  await handlers.collect({
    user: caller,
    customId: 'badges-select',
    values: ['all'],
    async deferUpdate() {},
    async reply(response) { assert.fail(response.content); }
  });

  assert.deepEqual(replies[2].embeds[0].data.fields.map((field) => [
    field.name,
    field.value
  ]), [
    ['#1', 'Founding Member'],
    ['#2', 'Community Helper']
  ]);
  assert.equal(replies[2].embeds[0].data.image.url, 'attachment://badge-collage.png');
  assert.deepEqual(replies[2].files[0], {
    attachment: Buffer.from('mock-collage'),
    name: 'badge-collage.png'
  });
});

test('/badges chooser excludes badges owned by other members', async () => {
  const caller = { id: '123456789012345678', username: 'test.player' };
  const { interaction, replies, handlers } = createInteractionHarness(caller);
  const database = createBadgeDatabase([{
    _id: { toHexString: () => '0123456789abcdef01234567' },
    name: 'Caller Badge',
    holders: [{ discordId: caller.id }]
  }, {
    _id: { toHexString: () => '2123456789abcdef01234567' },
    name: 'Someone Else Badge',
    holders: [{ discordId: '223456789012345678' }]
  }], caller.id);
  await executeBadgesCommand(interaction, {
    async connectHoedownInfoDatabase() { return database; },
    async findMemberProfile() { return { username: caller.username }; }
  });

  const choices = replies[0].components[0].toJSON().components[0].options;
  assert.deepEqual(choices.map((option) => option.value), [
    'all',
    '0123456789abcdef01234567'
  ]);
  const componentReplies = [];
  await handlers.collect({
    user: caller,
    customId: 'badges-select',
    values: ['2123456789abcdef01234567'],
    async reply(response) { componentReplies.push(response); }
  });
  assert.equal(componentReplies[0].ephemeral, true);
});
