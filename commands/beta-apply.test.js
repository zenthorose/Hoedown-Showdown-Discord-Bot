const assert = require('node:assert/strict');
const test = require('node:test');
const command = require('./beta-apply');

const DISCORD_ID = '123456789012345678';
const GUILD_ID = '234567890123456789';

function createFixture({ existingApplication = null, guildId = GUILD_ID } = {}) {
  const replies = [];
  const calls = [];
  const logs = [];
  const fetchedLogChannelIds = [];
  const applications = new Map(
    existingApplication ? [[existingApplication._id, { ...existingApplication }]] : []
  );
  const collection = {
    async updateOne(filter, update, options) {
      calls.push(['updateOne', filter, update, options]);
      const current = applications.get(filter._id);
      if (current) Object.assign(current, update.$set);
      else if (options.upsert) {
        applications.set(filter._id, {
          ...filter,
          ...update.$setOnInsert,
          ...update.$set
        });
      }
    },
    async findOne(filter) {
      calls.push(['findOne', filter]);
      return applications.get(filter._id) || null;
    }
  };
  const interaction = {
    client: {
      channels: {
        async fetch(channelId) {
          fetchedLogChannelIds.push(channelId);
          return {
            async send(message) {
              logs.push(message);
            }
          };
        }
      }
    },
    guild: { id: guildId },
    user: { id: DISCORD_ID, username: 'Beta.Player' },
    member: { displayName: 'Beta Nickname' },
    async deferReply(options) {
      assert.deepEqual(options, { flags: 64 });
      interaction.deferred = true;
    },
    async editReply(message) {
      replies.push(message);
      return message;
    },
    async reply(options) {
      replies.push(options.content);
      return options;
    }
  };
  const dependencies = {
    env: { GUILD_ID },
    async getBotSettings() {
      return { channels: { LOG_CHANNEL_ID: '345678901234567890' } };
    },
    async connectHoedownInfoDatabase() {
      return {
        collection(name) {
          assert.equal(name, 'BetaTesters');
          return collection;
        }
      };
    }
  };
  return { interaction, dependencies, replies, calls, applications, logs, fetchedLogChannelIds };
}

test('/beta-apply is a no-option slash command', () => {
  const data = command.data.toJSON();
  assert.equal(data.name, 'beta-apply');
  assert.deepEqual(data.options, []);
});

test('/beta-apply stores Discord identity and creates one pending application', async () => {
  const fixture = createFixture();

  await command.executeBetaApplyCommand(fixture.interaction, fixture.dependencies);

  const application = fixture.applications.get(DISCORD_ID);
  assert.equal(application.username, 'Beta.Player');
  assert.equal(application.nickname, 'Beta Nickname');
  assert.equal(application.discordId, DISCORD_ID);
  assert.equal(application.status, 'pending');
  assert.ok(application.appliedAt instanceof Date);
  assert.match(fixture.replies[0], /pending review/);
  assert.equal(fixture.calls.filter(([name]) => name === 'updateOne').length, 1);
  assert.match(fixture.logs[0].content, /\/beta-apply/);
  assert.match(fixture.logs[0].content, /Beta\.Player\*\* \(123456789012345678\)/);
  assert.match(fixture.logs[0].content, /Status: \*\*pending\*\*/);
  assert.deepEqual(fixture.logs[0].allowedMentions, { parse: [] });
  assert.deepEqual(fixture.fetchedLogChannelIds, ['345678901234567890']);
});

test('/beta-apply refreshes identity without resetting a denied application', async () => {
  const fixture = createFixture({
    existingApplication: {
      _id: DISCORD_ID,
      discordId: DISCORD_ID,
      username: 'Old.Username',
      nickname: 'Old Nickname',
      status: 'denied',
      appliedAt: new Date('2026-01-01T00:00:00.000Z')
    }
  });

  await command.executeBetaApplyCommand(fixture.interaction, fixture.dependencies);

  const application = fixture.applications.get(DISCORD_ID);
  assert.equal(application.username, 'Beta.Player');
  assert.equal(application.nickname, 'Beta Nickname');
  assert.equal(application.status, 'denied');
  assert.equal(application.appliedAt.toISOString(), '2026-01-01T00:00:00.000Z');
  assert.match(fixture.replies[0], /marked denied/);
  assert.match(fixture.logs[0].content, /Status: \*\*denied\*\*/);
});

test('/beta-apply rejects requests outside the configured Hoedown server', async () => {
  const fixture = createFixture({ guildId: '345678901234567890' });

  await command.executeBetaApplyCommand(fixture.interaction, fixture.dependencies);

  assert.match(fixture.replies[0], /only available in the configured Hoedown server/);
  assert.equal(fixture.calls.length, 0);
  assert.equal(fixture.applications.size, 0);
  assert.equal(fixture.logs.length, 0);
});
