const assert = require('node:assert/strict');
const test = require('node:test');
const command = require('./member-app');

const OWNER_DISCORD_ID = '144747826981765120';
const ENV = {
  APP_UPDATE_CHANNEL: 'beta',
  ADMIN_PUBLIC_ORIGIN: 'https://bot.example.com'
};

function createFixture({
  existingAccount = null,
  rosterMember = { _id: OWNER_DISCORD_ID },
  insertError = null
} = {}) {
  const replies = [];
  const insertedAccounts = [];
  const auditEvents = [];
  const downloadLinks = [];
  const calls = [];
  const interaction = {
    guild: { id: '999999999999999999' },
    user: {
      id: OWNER_DISCORD_ID,
      username: 'Hoedown.Member',
      displayAvatarURL: (options) => {
        assert.deepEqual(options, { extension: 'png', size: 64 });
        return `https://cdn.discordapp.com/avatars/${OWNER_DISCORD_ID}/avatar.png`;
      }
    },
    async deferReply(options) {
      assert.deepEqual(options, { flags: 64 });
      interaction.deferred = true;
    },
    async editReply(content) {
      replies.push(content);
      return content;
    },
    async reply(options) {
      replies.push(options.content);
      return options;
    }
  };
  const memberAccounts = {
    async findOne(query) {
      calls.push(['find-account', query]);
      if (query.discordId) return existingAccount;
      if (query.username) return null;
      return null;
    },
    async insertOne(account) {
      if (insertError) throw insertError;
      insertedAccounts.push(account);
    }
  };
  const adminDatabase = {
    collection(name) {
      if (name === 'memberAccounts') return memberAccounts;
      if (name === 'appDownloadLinks') return {
        async insertOne(link) {
          downloadLinks.push(link);
        }
      };
      if (name === 'adminAudit') return {
        async insertOne(event) {
          auditEvents.push(event);
        }
      };
      throw new Error(`Unexpected collection: ${name}`);
    }
  };
  const dependencies = {
    env: ENV,
    connectAdminDatabase: async () => adminDatabase,
    connectHoedownInfoDatabase: async () => ({}),
    findMemberProfile: async (_database, discordId) => {
      calls.push(['find-member', discordId]);
      return rosterMember;
    },
    createMemberAccount: async (collection, identity) => {
      calls.push(['create-account', identity]);
      await collection.insertOne({
        ...identity,
        username: identity.discordUsername.toLowerCase(),
        passwordHash: 'secret-hash',
        tokenVersion: 0,
        mustChangePassword: true
      });
      return { username: identity.discordUsername.toLowerCase(), password: 'temporary-password' };
    },
    createUpdateFeed: (env) => {
      assert.equal(env, ENV);
      return {
        async installerDownloadLink(application, channel, collection) {
          calls.push(['create-download-link', application, channel, collection]);
          await collection.insertOne({ application, channel });
          return {
            token: 'secure-one-time-token',
            version: '0.1.0-beta.1'
          };
        }
      };
    }
  };

  return {
    interaction,
    dependencies,
    replies,
    insertedAccounts,
    auditEvents,
    downloadLinks,
    calls
  };
}

test('/member-app is a no-option slash command', () => {
  const data = command.data.toJSON();
  assert.equal(data.name, 'member-app');
  assert.deepEqual(data.options, []);
});

test('/member-app creates a roster-eligible account and private one-time installer link', async () => {
  const fixture = createFixture();

  await command.executeMemberAppCommand(fixture.interaction, fixture.dependencies);

  assert.equal(fixture.insertedAccounts.length, 1);
  assert.equal(fixture.insertedAccounts[0].username, 'hoedown.member');
  assert.equal(fixture.insertedAccounts[0].discordId, OWNER_DISCORD_ID);
  assert.equal(fixture.insertedAccounts[0].discordUsername, 'Hoedown.Member');
  assert.equal(fixture.insertedAccounts[0].mustChangePassword, true);
  assert.deepEqual(fixture.calls.filter(([name]) => name === 'create-download-link').map(([, app, channel]) => [app, channel]), [
    ['member-app', 'beta']
  ]);
  assert.match(fixture.replies[0], /Username: `hoedown\.member`/);
  assert.match(fixture.replies[0], /temporary-password/);
  assert.match(fixture.replies[0], /https:\/\/bot\.example\.com\/api\/app-downloads\/secure-one-time-token/);
  assert.match(fixture.replies[0], /expires in 15 minutes and can be used once/);
  assert.equal(fixture.auditEvents[0].action, 'provision-member-account');
  assert.equal(JSON.stringify(fixture.auditEvents[0]).includes('temporary-password'), false);
});

test('/member-app rejects non-roster users without creating a link or account', async () => {
  const fixture = createFixture({ rosterMember: null });

  await command.executeMemberAppCommand(fixture.interaction, fixture.dependencies);

  assert.match(fixture.replies[0], /not listed in the Hoedown Members database/);
  assert.equal(fixture.downloadLinks.length, 0);
  assert.equal(fixture.insertedAccounts.length, 0);
});

test('/member-app blocks Discord accounts outside its temporary allowlist before accessing databases', async () => {
  const fixture = createFixture();
  fixture.interaction.user.id = '234567890123456789';

  await command.executeMemberAppCommand(fixture.interaction, fixture.dependencies);

  assert.match(fixture.replies[0], /currently restricted/);
  assert.equal(fixture.calls.length, 0);
  assert.equal(fixture.downloadLinks.length, 0);
  assert.equal(fixture.insertedAccounts.length, 0);
});

test('/member-app leaves an existing account unchanged and directs the member to support', async () => {
  const fixture = createFixture({ existingAccount: { discordId: OWNER_DISCORD_ID } });

  await command.executeMemberAppCommand(fixture.interaction, fixture.dependencies);

  assert.match(fixture.replies[0], /already have a Member App account/);
  assert.match(fixture.replies[0], /contact the Hoedown bot/);
  assert.equal(fixture.downloadLinks.length, 0);
  assert.equal(fixture.insertedAccounts.length, 0);
});

test('/member-app does not create an account when no published installer is available', async () => {
  const fixture = createFixture();
  fixture.dependencies.createUpdateFeed = () => ({
    installerDownloadLink: async () => {
      throw new Error('No published Member App installer.');
    }
  });

  await command.executeMemberAppCommand(fixture.interaction, fixture.dependencies);

  assert.match(fixture.replies[0], /temporarily unavailable/);
  assert.equal(fixture.insertedAccounts.length, 0);
});

test('/member-app reports duplicate-key races without replacing account data', async () => {
  const duplicateError = new Error('duplicate key');
  duplicateError.code = 11000;
  const fixture = createFixture({ insertError: duplicateError });

  await command.executeMemberAppCommand(fixture.interaction, fixture.dependencies);

  assert.match(fixture.replies[0], /account already exists or could not be created/);
  assert.equal(fixture.auditEvents.length, 0);
});
