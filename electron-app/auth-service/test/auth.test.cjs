const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { BSON, ObjectId } = require('mongodb');
const bcrypt = require('bcryptjs');
const test = require('node:test');
const { Readable } = require('node:stream');
const { gunzipSync, gzipSync } = require('node:zlib');
const {
  createApp,
  makeToken,
  normalizeUsername,
  readToken,
  resolveBackupDatabaseName,
  resolveGamesDatabaseName,
  sendBetaTesterWelcomeMessage,
  validPassword
} = require('../server.cjs');
const {
  consumeOneTimeDownloadLink,
  createOneTimeDownloadLink
} = require('../one-time-downloads.cjs');
const { DEFAULT_BOT_SETTINGS } = require('../../../database/botSettings');
const { getHoedownResetImpactId } = require('../../../utils/hoedownReset');
const { MESSAGE_UPLOAD_CONTENT_TYPE } = require('../../../utils/messageEmbeds');
const { getDefaultNotificationSettings } = require('../notification-settings.cjs');
const config = require('../../../config.json');

function cloneTransactionValue(value) {
  if (value instanceof ObjectId) return new ObjectId(value.toHexString());
  if (value instanceof Date) return new Date(value);
  if (Array.isArray(value)) return value.map(cloneTransactionValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) =>
      [key, cloneTransactionValue(entry)]));
  }
  return value;
}

class MemoryCollection {
  constructor(items = [], indexes = [{ name: '_id_', key: { _id: 1 } }]) {
    this.items = items;
    this.indexSpecifications = indexes;
  }

  matches(item, filter) {
    const readPath = (value, fields) => {
      if (!fields.length) return [value];
      if (Array.isArray(value)) {
        if (/^\d+$/.test(fields[0])) {
          return readPath(value[Number(fields[0])], fields.slice(1));
        }
        return value.flatMap((entry) => readPath(entry, fields));
      }
      if (!value || typeof value !== 'object') return [undefined];
      return readPath(value[fields[0]], fields.slice(1));
    };
    const valuesEqual = (left, right) => left instanceof ObjectId && right instanceof ObjectId
      ? left.equals(right)
      : left === right;
    return Object.entries(filter).every(([key, value]) => {
      if (key === '$expr' && Array.isArray(value.$lt)) {
        const [, right] = value.$lt;
        const maxLength = typeof right === 'number' ? right : Number.POSITIVE_INFINITY;
        return Array.isArray(item.holders) && item.holders.length < maxLength ||
          (!Array.isArray(item.holders) && maxLength > 0);
      }
      const actualValues = readPath(item, key.split('.'));
      if (value && typeof value === 'object' && '$ne' in value) {
        return actualValues.every((actual) => !valuesEqual(actual, value.$ne));
      }
      if (value && typeof value === 'object' && '$in' in value) {
        return actualValues.some((actual) => value.$in.some((candidate) => valuesEqual(actual, candidate)));
      }
      if (value && typeof value === 'object' && '$gt' in value) {
        return actualValues.some((actual) => actual > value.$gt);
      }
      if (value && typeof value === 'object' && '$exists' in value) {
        return actualValues.some((actual) => actual !== undefined) === value.$exists;
      }
      if (value instanceof ObjectId) {
        return actualValues.some((actual) => valuesEqual(actual, value));
      }
      return actualValues.some((actual) => Array.isArray(actual)
        ? actual.some((candidate) => valuesEqual(candidate, value))
        : valuesEqual(actual, value));
    });
  }

  async findOne(filter) {
    return this.items.find((item) => this.matches(item, filter)) || null;
  }

  async countDocuments(filter = {}) {
    return this.items.filter((item) => this.matches(item, filter)).length;
  }

  async insertOne(item) {
    this.items.push({ _id: new ObjectId(), ...item });
    return { insertedId: this.items[this.items.length - 1]._id };
  }

  async findOneAndDelete(filter) {
    const index = this.items.findIndex((item) => this.matches(item, filter));
    if (index < 0) return null;
    return this.items.splice(index, 1)[0];
  }

  async findOneAndUpdate(filter, update) {
    const item = this.items.find((entry) => this.matches(entry, filter));
    if (!item) return null;
    const before = { ...item };
    Object.assign(item, update.$set || {});
    return before;
  }

  async insertMany(items) {
    this.items.push(...items);
    return { insertedCount: items.length };
  }

  async deleteMany(filter = {}) {
    const remaining = this.items.filter((item) => !this.matches(item, filter));
    const deletedCount = this.items.length - remaining.length;
    this.items = remaining;
    return { deletedCount };
  }

  async deleteOne(filter = {}) {
    const index = this.items.findIndex((item) => this.matches(item, filter));
    if (index < 0) return { deletedCount: 0 };
    this.items.splice(index, 1);
    return { deletedCount: 1 };
  }

  async indexes() {
    return this.indexSpecifications;
  }

  async createIndex(key, options = {}) {
    if (this.failIndexCreation) throw new Error('Simulated index creation failure.');
    const name = options.name || Object.keys(key).map((field) => `${field}_${key[field]}`).join('_');
    this.indexSpecifications.push({ key, ...options, name });
    return name;
  }

  async rename(name, options = {}) {
    return this.onRename(name, options);
  }

  async drop() {
    if (this.onDrop) this.onDrop();
    return true;
  }

  async updateOne(filter, update, options = {}) {
    let item = this.items.find((entry) => this.matches(entry, filter));
    if (!item && options.upsert) {
      item = {};
      for (const [key, value] of Object.entries(filter)) {
        if (!(value && typeof value === 'object' && '$ne' in value)) item[key] = value;
      }
      this.items.push(item);
    }
    if (!item) return { matchedCount: 0 };
    let modifiedCount = 0;
    for (const [key, value] of Object.entries(update.$set || {})) {
      if (key.startsWith('messages.$[message].')) {
        const field = key.slice('messages.$[message].'.length);
        const arrayFilter = options.arrayFilters && options.arrayFilters[0] || {};
        const target = Array.isArray(item.messages)
          ? item.messages.find((message) => Object.entries(arrayFilter).every(([filterKey, filterValue]) =>
            message[filterKey.replace(/^message\./, '')] === filterValue))
          : null;
        if (target && target[field] !== value) {
          target[field] = value;
          modifiedCount += 1;
        }
      } else {
        const path = key.split('.');
        let target = item;
        for (const field of path.slice(0, -1)) {
          if (!target[field] || typeof target[field] !== 'object') target[field] = {};
          target = target[field];
        }
        if (target[path[path.length - 1]] !== value) modifiedCount += 1;
        target[path[path.length - 1]] = value;
      }
    }
    for (const key of Object.keys(update.$unset || {})) {
      const path = key.split('.');
      let target = item;
      for (const field of path.slice(0, -1)) {
        target = target[field];
        if (!target || typeof target !== 'object') break;
      }
      if (target) delete target[path[path.length - 1]];
    }
    for (const [key, value] of Object.entries(update.$inc || {})) {
      item[key] = (item[key] || 0) + value;
      modifiedCount += 1;
    }
    for (const [key, value] of Object.entries(update.$push || {})) {
      if (!Array.isArray(item[key])) item[key] = [];
      item[key].push(value);
      modifiedCount += 1;
    }
    for (const [key, value] of Object.entries(update.$pull || {})) {
      if (!Array.isArray(item[key])) continue;
      const before = item[key].length;
      item[key] = item[key].filter((entry) =>
        !Object.entries(value).every(([field, expected]) => entry[field] === expected));
      if (item[key].length !== before) modifiedCount += 1;
    }
    return { matchedCount: 1, modifiedCount };
  }

  async deleteOne(filter = {}) {
    const index = this.items.findIndex((item) => this.matches(item, filter));
    if (index < 0) return { deletedCount: 0 };
    this.items.splice(index, 1);
    return { deletedCount: 1 };
  }

  find(filter = {}) {
    this.lastFindFilter = filter;
    let items = this.items.filter((item) => this.matches(item, filter));
    const cursor = {
      sort: () => cursor,
      limit: (count) => { items = items.slice(0, count); return cursor; },
      skip: (count) => { items = items.slice(count); return cursor; },
      batchSize: () => cursor,
      toArray: async () => items,
      [Symbol.asyncIterator]: async function* () {
        for (const item of items) yield item;
      }
    };
    return cursor;
  }
}

class MemoryTicketDatabase {
  constructor(collections = {}) {
    this.collections = new Map();
    for (const [name, items] of Object.entries(collections)) {
      this.collection(name).items = items;
    }
  }

  listCollections(filter = {}) {
    const requestedName = filter.name;
    const matches = [...this.collections.keys()]
      .filter((name) => typeof requestedName === 'string'
        ? name === requestedName
        : requestedName instanceof RegExp
          ? requestedName.test(name)
        : requestedName && requestedName.$regex
          ? new RegExp(requestedName.$regex).test(name)
          : true)
      .map((name) => {
        const options = this.collections.get(name).options || {};
        return { name, options, type: options.viewOn ? 'view' : 'collection' };
      });
    return { toArray: async () => matches };
  }

  collection(name) {
    if (!this.collections.has(name)) {
      const collection = new MemoryCollection();
      collection.name = name;
      collection.onDrop = () => this.collections.delete(collection.name);
      collection.onRename = async (newName, options = {}) => {
        if (this.failInstallRename &&
            collection.name.startsWith('_restore_') &&
            !collection.name.startsWith('_restore_old_') &&
            newName === 'Members') {
          throw new Error('Simulated restore cutover failure.');
        }
        if (this.collections.has(newName) && !options.dropTarget) {
          throw new Error('Target collection already exists.');
        }
        if (options.dropTarget) this.collections.delete(newName);
        this.collections.delete(collection.name);
        collection.name = newName;
        this.collections.set(newName, collection);
        return collection;
      };
      this.collections.set(name, collection);
    }
    return this.collections.get(name);
  }

  async createCollection(name, options = {}) {
    if (this.collections.has(name)) throw new Error('Collection already exists.');
    const collection = this.collection(name);
    collection.options = options;
    collection.failIndexCreation = this.failIndexCreation || false;
    return collection;
  }
}

const deviceInfo = (deviceId, launchId) => ({
  deviceId,
  launchId,
  deviceName: 'Test device',
  platform: 'win32'
});
const memberTemporaryPassword = 'MemberTemporaryPass!2026';
async function memberAccount(overrides = {}) {
  return {
    _id: new ObjectId(),
    username: 'member.player',
    passwordHash: await bcrypt.hash(memberTemporaryPassword, 4),
    active: true,
    tokenVersion: 0,
    mustChangePassword: false,
    discordId: '123456789012345678',
    discordUsername: 'Hoedown Player',
    discordAvatarUrl: 'https://cdn.discordapp.com/avatars/123456789012345678/avatar.png',
    region: 'East',
    steamId: 'must-not-be-exposed',
    ...overrides
  };
}

async function withServer(run, options = {}) {
  const {
    memberChangeStream,
    avoidsChangeStream,
    badgeChangeStream,
    bingoPromptChangeStream
  } = options;
  const discordNicknameUpdates = [];
  const username = 'cowboy';
  const password = 'InitialPassword!123';
  const user = {
    _id: new ObjectId(),
    username,
    passwordHash: await bcrypt.hash(password, 4),
    active: true,
    tokenVersion: 0,
    mustChangePassword: false,
    ...(options.discordId ? { discordId: options.discordId } : {})
  };
  const users = new MemoryCollection([user]);
  const memberAccounts = new MemoryCollection(options.memberAccountDocuments || []);
  const betaTesters = new MemoryCollection(options.betaTesterDocuments || []);
  const betaTesterRoleChanges = [];
  const manageBetaTesterRole = options.manageBetaTesterRole || (async (change) => {
    betaTesterRoleChanges.push(change);
    return { changed: true };
  });
  const betaTesterWelcomeMessages = [];
  const sendBetaTesterWelcome = options.sendBetaTesterWelcome || (async ({ discordId }) => {
    betaTesterWelcomeMessages.push(discordId);
  });
  const memberTicTacToeLobbies = new MemoryCollection();
  const memberGameResults = new MemoryCollection(options.memberGameResultDocuments || []);
  const memberBingoLobbies = new MemoryCollection();
  const memberBingoPlayers = new MemoryCollection();
  const memberBingoCardHistory = new MemoryCollection(options.memberBingoCardHistoryDocuments || []);
  if (options.failBingoArchiveInsert) {
    memberBingoCardHistory.insertOne = async () => {
      throw new Error('Simulated Bingo archive insert failure.');
    };
  }
  const memberBingoPrompts = new MemoryCollection(options.bingoPrompts || []);
  if (bingoPromptChangeStream) memberBingoPrompts.watch = () => bingoPromptChangeStream;
  const bingoCardSuggestions = new MemoryCollection(options.bingoCardSuggestions || []);
  const bingoCardDenials = new MemoryCollection(options.bingoCardDenialDocuments || []);
  const bingoCardDelays = new MemoryCollection(options.bingoCardDelayDocuments || []);
  const mongoClient = {
    startSession: () => ({
      withTransaction: async (operation) => {
        const collections = [
          memberBingoPlayers,
          memberBingoCardHistory,
          memberBingoPrompts,
          bingoCardSuggestions,
          bingoCardDenials,
          bingoCardDelays,
          memberGameResults,
          users,
          memberAccounts,
          devices,
          audit,
          badges
        ];
        const snapshots = collections.map((collection) =>
          collection.items.map(cloneTransactionValue));
        try {
          return await operation();
        } catch (error) {
          collections.forEach((collection, index) => {
            collection.items = snapshots[index];
          });
          throw error;
        }
      },
      endSession: async () => {}
    })
  };
  const devices = new MemoryCollection(options.deviceDocuments || []);
  const audit = new MemoryCollection();
  const adminPasskeyCredentials = new MemoryCollection(options.passkeyCredentials || []);
  const adminPasskeyChallenges = new MemoryCollection();
  const adminPasskeyTickets = new MemoryCollection();
  const adminHandoffCodes = new MemoryCollection();
  const adminToken = 'test-admin-session-token-with-sufficient-randomness';
  const adminSessions = new MemoryCollection([{
    _id: new ObjectId(),
    tokenHash: crypto.createHash('sha256').update(adminToken).digest('hex'),
    deviceId: '01234567-89ab-42cd-8abc-0123456789ab',
    deviceName: 'Test Admin Device',
    platform: 'win32',
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000)
  }]);
  const adminPasskeyState = new MemoryCollection([{ _id: 'owner', bootstrapped: false }]);
  const appDownloadLinks = new MemoryCollection();
  const invites = new MemoryCollection(options.inviteDocuments || []);
  const memberJoinHistory = new MemoryCollection(options.memberJoinRecords || []);
  const botSettings = new MemoryCollection(options.botSettingsDocuments || []);
  const messageChannels = new MemoryCollection(options.messageChannelDocuments || []);
  const members = new MemoryCollection(options.memberRecords || [{
    _id: '123456789012345678',
    discordId: '123456789012345678',
    username: 'test.player',
    nickname: 'Test Player',
    region: 'East',
    steamId: 'steam-test',
    streamLink: 'https://example.test/player',
    gender: 'not exposed'
  }]);
  const pastHoedownTeams = new MemoryCollection(options.pastHoedownTeamDocuments || []);
  const hoedownDatabase = options.hoedownDatabase || {
    collection: (name) => {
      if (name !== 'PastHoedownTeams') throw new Error(`Unexpected Hoedown collection: ${name}`);
      return pastHoedownTeams;
    }
  };
  const badges = new MemoryCollection(options.badgeDocuments || []);
  if (badgeChangeStream) badges.watch = () => badgeChangeStream;
  const avoids = new MemoryCollection(options.avoidDocuments || []);
  if (avoidsChangeStream) avoids.watch = () => avoidsChangeStream;
  const ticketDatabase = options.ticketDatabase || new MemoryTicketDatabase();
  const mongoAvoidUpdates = [];
  const saveAvoidRelationships = options.saveAvoidRelationships || (async (users) => {
    mongoAvoidUpdates.push(users);
    return { collectionName: 'Avoids', relationshipCount: users.length - 1 };
  });
  if (memberChangeStream) members.watch = () => memberChangeStream;
  const updateDiscordNickname = options.updateDiscordNickname || (async (discordId, nickname) => {
    discordNicknameUpdates.push({ discordId, nickname });
  });
  const jwtSecret = 'test-secret-that-is-long-enough-to-sign-test-tokens';
  const app = createApp({
    mongoClient,
    teamAccounts: users,
    memberAccounts,
    betaTesters,
    manageBetaTesterRole,
    sendBetaTesterWelcome,
    memberTicTacToeLobbies,
    memberGameResults,
    memberBingoLobbies,
    memberBingoPlayers,
    memberBingoCardHistory,
    memberBingoPrompts,
    bingoCardSuggestions,
    bingoCardDenials,
    bingoCardDelays,
    devices,
    audit,
    members,
    badges,
    badgeImageStorage: options.badgeImageStorage,
    avoids,
    hoedownDatabase,
    ticketDatabase,
    botSettings,
    backupDatabase: options.backupDatabase,
    exportDatabases: options.exportDatabases,
    backupSources: options.backupSources,
    removeAvoidRelationship: options.removeAvoidRelationship,
    adminDatabaseName: 'Admin',
    hoedownInfoDatabaseName: options.hoedownInfoDatabaseName || 'HoedownInfo',
    roundDraftCollection: options.roundDraftCollection,
    roundAvoidsCollection: options.roundAvoidsCollection,
    previousPairingsCollection: options.previousPairingsCollection,
    approveCurrentRound: options.approveCurrentRound,
    createInvite: options.createInvite,
    deleteInvite: options.deleteInvite,
    invites,
    memberJoinHistory,
    messageChannels,
    discordGuildId: options.discordGuildId,
    databaseRestoreLimits: options.databaseRestoreLimits,
    jwtSecret,
    adminApiKey: 'test-admin-key-that-is-at-least-thirty-two-characters',
    adminPublicOrigin: 'https://admin.example.test',
    sendSecurityAlert: options.sendSecurityAlert,
    adminPasskeyCredentials,
    adminPasskeyChallenges,
    adminPasskeyTickets,
    adminHandoffCodes,
    adminSessions,
    adminPasskeyState,
    appDownloadLinks,
    dummyPasswordHash: await bcrypt.hash('not-a-real-password', 4),
    updateFeed: options.updateFeed,
    updateDiscordNickname,
    getDiscordProfile: options.getDiscordProfile,
    sendTicketReply: options.sendTicketReply,
    sendTicketStaffMessage: options.sendTicketStaffMessage,
    syncTicketStaffChat: options.syncTicketStaffChat,
    editTicketReply: options.editTicketReply,
    closeTicket: options.closeTicket,
    clearTicketBotMessages: options.clearTicketBotMessages,
    createStaffTicket: options.createStaffTicket,
    syncRoundDraftPreview: options.syncRoundDraftPreview,
    grabRoundReactions: options.grabRoundReactions,
    canGrabRoundReactions: options.canGrabRoundReactions,
    unoptInPlayer: options.unoptInPlayer,
    listTempVcChannels: options.listTempVcChannels,
    grantTempVcAccess: options.grantTempVcAccess,
    getMessageComposerOptions: options.getMessageComposerOptions,
    getMessageChannel: options.getMessageChannel,
    sendBotMessage: options.sendBotMessage,
    getHoedownResetImpact: options.getHoedownResetImpact,
    performHoedownReset: options.performHoedownReset,
    logHoedownResetUsage: options.logHoedownResetUsage,
    saveAvoidRelationships
  });
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  try {
    await run({
      baseUrl: `http://127.0.0.1:${server.address().port}`,
      user,
      users,
      memberAccounts,
      betaTesters,
      betaTesterRoleChanges,
      betaTesterWelcomeMessages,
      memberTicTacToeLobbies,
      memberGameResults,
      memberBingoLobbies,
      memberBingoPlayers,
      memberBingoCardHistory,
      memberBingoPrompts,
      bingoCardSuggestions,
      bingoCardDenials,
      bingoCardDelays,
      devices,
      adminSessions,
      adminPasskeyTickets,
      appDownloadLinks,
      audit,
      invites,
      botSettings,
      messageChannels,
      members,
      pastHoedownTeams,
      badges,
      memberJoinHistory,
      avoids,
      roundDraftCollection: options.roundDraftCollection,
      ticketDatabase,
      mongoAvoidUpdates,
      discordNicknameUpdates,
      password,
      jwtSecret,
      app
    });
  } finally {
    await app.locals.closeMembersLiveUpdates();
    await new Promise((resolve) => server.close(resolve));
  }
}

test('JSON body parser returns sanitized errors for malformed and oversized input', async () => {
  await withServer(async ({ baseUrl }) => {
    const malformedBody = '{"username":"must-not-be-reflected",';
    const malformed = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: malformedBody
    });
    assert.equal(malformed.status, 400);
    const malformedResult = await malformed.json();
    assert.deepEqual(malformedResult, { error: 'Request body must be valid JSON.' });
    assert.equal(JSON.stringify(malformedResult).includes('must-not-be-reflected'), false);

    const oversizedBody = `{"padding":"${'x'.repeat(128 * 1024)}"}`;
    const oversized = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: oversizedBody
    });
    assert.equal(oversized.status, 413);
    assert.deepEqual(await oversized.json(), { error: 'Request body exceeds the allowed size.' });
  });
});

test('team session and live-update endpoints enforce request rate limits', async () => {
  await withServer(async ({ baseUrl }) => {
    let response;
    for (let request = 0; request < 61; request += 1) {
      response = await fetch(`${baseUrl}/api/auth/session`);
    }
    assert.equal(response.status, 429);

    for (let request = 0; request < 121; request += 1) {
      response = await fetch(`${baseUrl}/api/members/stream`);
    }
    assert.equal(response.status, 429);
  });
});

test('Beta Tester welcome waits five seconds and mentions only the applicant in the configured channel', async () => {
  const waits = [];
  const messages = [];
  const channelId = '1578863297845796954';
  const discordId = '123456789012345678';
  const discordClient = {
    isReady: () => true,
    channels: {
      async fetch(requestedChannelId) {
        assert.equal(requestedChannelId, channelId);
        return {
          isTextBased: () => true,
          async send(message) {
            messages.push(message);
          }
        };
      }
    }
  };

  await sendBetaTesterWelcomeMessage(discordClient, discordId, async (milliseconds) => {
    waits.push(milliseconds);
  });

  assert.deepEqual(waits, [5000]);
  assert.deepEqual(messages, [{
    content: `Welcome <@${discordId}> to being a beta tester. I hope you are able to help me improve this app for everyone.`,
    allowedMentions: { parse: [], users: [discordId] }
  }]);
});

test('backup database name uses MONGODB_BACKUPS and defaults to Backups', () => {
  assert.equal(resolveBackupDatabaseName('ArchiveBackups'), 'ArchiveBackups');
  assert.equal(resolveBackupDatabaseName('  Backups  '), 'Backups');
  assert.equal(resolveBackupDatabaseName('  '), 'Backups');
  assert.equal(resolveBackupDatabaseName(undefined), 'Backups');
  assert.throws(
    () => resolveBackupDatabaseName('Rounds', ['Admin', 'Rounds']),
    /must be different from the account and application database names/
  );
});

test('game database name defaults to Games and trims configured names', () => {
  assert.equal(resolveGamesDatabaseName(undefined), 'Games');
  assert.equal(resolveGamesDatabaseName('  '), 'Games');
  assert.equal(resolveGamesDatabaseName('  Games  '), 'Games');
});

test('database export requires admin auth and streams configured collections as gzip Extended JSON', async () => {
  const memberId = new ObjectId();
  const createdAt = new Date('2026-10-10T12:34:56.000Z');
  const hoedownDatabase = new MemoryTicketDatabase({
    Members: [{ _id: memberId, username: 'test.player', createdAt }]
  });
  hoedownDatabase.collection('Members').indexSpecifications.push({
    key: { username: 1 },
    unique: true,
    name: 'username_unique'
  });
  const backupDatabase = new MemoryTicketDatabase({
    BackupHistory: [{ _id: 'backup-entry', sourceDatabase: 'HoedownInfo' }]
  });
  const adminDatabase = new MemoryTicketDatabase({
    teamAccounts: [{ _id: new ObjectId(), passwordHash: 'stored-password-hash' }],
    'system.users': [{ _id: 'system-user' }]
  });

  await withServer(async ({ baseUrl, audit }) => {
    const unauthorized = await fetch(`${baseUrl}/api/admin/database-export`);
    assert.equal(unauthorized.status, 401);

    const response = await fetch(`${baseUrl}/api/admin/database-export`, {
      headers: { Authorization: 'Bearer test-admin-session-token-with-sufficient-randomness' }
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/gzip');
    assert.match(response.headers.get('content-disposition'), /\.jsonl\.gz"/);

    const lines = gunzipSync(Buffer.from(await response.arrayBuffer()))
      .toString('utf8')
      .trim()
      .split('\n')
      .map((line) => BSON.EJSON.parse(line));
    const manifest = lines[0];
    assert.equal(manifest.format, 'hoedown-mongodb-export');
    assert.deepEqual(manifest.databases, ['Admin', 'Backups', 'HoedownInfo']);

    const memberCollection = lines.find((record) =>
      record.recordType === 'collection' &&
      record.database === 'HoedownInfo' &&
      record.name === 'Members');
    assert.equal(memberCollection.indexes.some((index) => index.name === 'username_unique'), true);

    const memberRecord = lines.find((record) =>
      record.recordType === 'document' &&
      record.database === 'HoedownInfo' &&
      record.collection === 'Members');
    assert.equal(memberRecord.document._id.toString(), memberId.toString());
    assert.equal(memberRecord.document.createdAt.toISOString(), createdAt.toISOString());
    const adminRecord = lines.find((record) =>
      record.recordType === 'document' &&
      record.database === 'Admin' &&
      record.collection === 'teamAccounts');
    assert.equal(adminRecord.document.passwordHash, 'stored-password-hash');
    const backupRecord = lines.find((record) =>
      record.recordType === 'document' &&
      record.database === 'Backups' &&
      record.collection === 'BackupHistory');
    assert.equal(backupRecord.document.sourceDatabase, 'HoedownInfo');
    assert.equal(lines.some((record) => record.name === 'system.users'), false);
    assert.equal(audit.items.some((entry) => entry.action === 'download-database-export'), true);
  }, {
    exportDatabases: [
      { databaseName: 'HoedownInfo', database: hoedownDatabase },
      { databaseName: 'Backups', database: backupDatabase },
      { databaseName: 'Admin', database: adminDatabase }
    ]
  });
});

test('database restore validates the full export before replacing configured collections', async () => {
  const restoredMemberId = new ObjectId();
  const restoredAt = new Date('2026-11-27T10:00:00.000Z');
  const database = new MemoryTicketDatabase({
    Members: [{ _id: 'existing-member', username: 'old.player' }],
    Obsolete: [{ _id: 'obsolete-record' }]
  });
  const archive = (records) => gzipSync(
    `${records.map((record) => BSON.EJSON.stringify(record, { relaxed: false })).join('\n')}\n`
  );
  const validArchive = archive([
    {
      recordType: 'manifest',
      format: 'hoedown-mongodb-export',
      formatVersion: 1,
      databases: ['HoedownInfo']
    },
    {
      recordType: 'collection',
      database: 'HoedownInfo',
      name: 'Members',
      options: {},
      indexes: [
        { name: '_id_', key: { _id: 1 }, v: 2 },
        { name: 'username_unique', key: { username: 1 }, unique: true, v: 2 }
      ]
    },
    {
      recordType: 'document',
      database: 'HoedownInfo',
      collection: 'Members',
      document: { _id: restoredMemberId, username: 'new.player', createdAt: restoredAt }
    },
    {
      recordType: 'view',
      database: 'HoedownInfo',
      name: 'MemberView',
      options: { viewOn: 'Members', pipeline: [] }
    }
  ]);
  const headers = {
    Authorization: 'Bearer test-admin-session-token-with-sufficient-randomness',
    'Content-Type': 'application/gzip',
    'X-Admin-Database-Restore-Confirmation': 'replace-all-configured-databases'
  };

  await withServer(async ({ baseUrl, audit }) => {
    const invalidResponse = await fetch(`${baseUrl}/api/admin/database-restore`, {
      method: 'POST',
      headers,
      body: archive([{
        recordType: 'manifest',
        format: 'hoedown-mongodb-export',
        formatVersion: 1,
        databases: ['Unexpected']
      }])
    });
    assert.equal(invalidResponse.status, 400);
    assert.equal(database.collection('Members').items[0].username, 'old.player');

    database.failIndexCreation = true;
    const failedResponse = await fetch(`${baseUrl}/api/admin/database-restore`, {
      method: 'POST',
      headers,
      body: validArchive
    });
    assert.equal(failedResponse.status, 503);
    assert.equal(database.collection('Members').items[0].username, 'old.player');
    assert.equal([...database.collections.keys()].some((name) =>
      name.startsWith('_restore_')), false);
    database.failIndexCreation = false;

    database.failInstallRename = true;
    const cutoverFailure = await fetch(`${baseUrl}/api/admin/database-restore`, {
      method: 'POST',
      headers,
      body: validArchive
    });
    assert.equal(cutoverFailure.status, 503);
    assert.equal(database.collection('Members').items[0].username, 'old.player');
    assert.equal(database.collections.has('Obsolete'), true);
    assert.equal([...database.collections.keys()].some((name) =>
      name.startsWith('_restore_')), false);
    database.failInstallRename = false;

    const response = await fetch(`${baseUrl}/api/admin/database-restore`, {
      method: 'POST',
      headers,
      body: validArchive
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.documentCount, 1);
    assert.equal(result.collectionCount, 1);
    assert.equal(result.viewCount, 1);
    assert.equal(result.auditLogged, true);
    assert.equal(database.collection('Members').items[0].username, 'new.player');
    assert.equal(database.collection('Members').items[0]._id.toString(), restoredMemberId.toString());
    assert.equal(database.collection('Members').items[0].createdAt.toISOString(), restoredAt.toISOString());
    assert.equal(database.collections.has('Obsolete'), false);
    assert.equal(database.collection('MemberView').options.viewOn, 'Members');
    assert.equal(database.collection('Members').indexSpecifications.some((index) =>
      index.name === 'username_unique' && index.unique), true);
    assert.equal([...database.collections.keys()].some((name) =>
      name.startsWith('_restore_')), false);
    assert.equal(audit.items.some((entry) => entry.action === 'restore-database-export'), true);
  }, {
    exportDatabases: [{ databaseName: 'HoedownInfo', database }]
  });
});

test('database restore rejects compressed and expanded streams above configured limits', async () => {
  const headers = {
    Authorization: 'Bearer test-admin-session-token-with-sufficient-randomness',
    'Content-Type': 'application/gzip',
    'X-Admin-Database-Restore-Confirmation': 'replace-all-configured-databases'
  };
  const compressedLimit = 100;
  const expandedLimit = 50;

  await withServer(async ({ baseUrl }) => {
    const compressedTooLarge = await fetch(`${baseUrl}/api/admin/database-restore`, {
      method: 'POST',
      headers,
      body: Buffer.alloc(compressedLimit + 1)
    });
    assert.equal(compressedTooLarge.status, 413);
    assert.deepEqual(await compressedTooLarge.json(), {
      error: 'Compressed database export exceeds the configured size limit.'
    });

    const expandedTooLarge = await fetch(`${baseUrl}/api/admin/database-restore`, {
      method: 'POST',
      headers,
      body: gzipSync(Buffer.from('x'.repeat(expandedLimit + 1)))
    });
    assert.equal(expandedTooLarge.status, 413);
    assert.deepEqual(await expandedTooLarge.json(), {
      error: 'Decompressed database export exceeds the configured restore size limit.'
    });
  }, {
    databaseRestoreLimits: {
      maxCompressedBytes: compressedLimit,
      maxDecompressedBytes: expandedLimit
    },
    exportDatabases: [
      { databaseName: 'HoedownInfo', database: new MemoryTicketDatabase() }
    ]
  });
});

test('admin bot settings require authorization and return the built-in defaults', async () => {
  await withServer(async ({ baseUrl, audit }) => {
    const unauthorized = await fetch(`${baseUrl}/api/admin/bot-settings`);
    assert.equal(unauthorized.status, 401);

    const response = await fetch(`${baseUrl}/api/admin/bot-settings`, {
      headers: { Authorization: 'Bearer test-admin-session-token-with-sufficient-randomness' }
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(result.settings, DEFAULT_BOT_SETTINGS);
    assert.equal(result.updatedAt, null);
    assert.equal(result.updatedBy, null);
  });
});

test('the legacy admin key is bootstrap-only and cannot authorize regular admin APIs', async () => {
  await withServer(async ({ baseUrl }) => {
    const body = {
      redirectUri: 'http://127.0.0.1:43125/admin/callback',
      state: '0123456789abcdef0123456789abcdef',
      deviceId: '01234567-89ab-42cd-8abc-0123456789ab',
      deviceName: 'Owner workstation',
      platform: 'win32'
    };
    const bootstrap = await fetch(`${baseUrl}/api/admin/passkeys/bootstrap`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer test-admin-key-that-is-at-least-thirty-two-characters',
        'content-type': 'application/json'
      },
      body: JSON.stringify(body)
    });
    assert.equal(bootstrap.status, 200);
    const { ticket } = await bootstrap.json();
    assert.equal(typeof ticket, 'string');
    const page = await fetch(`${baseUrl}/admin/passkeys`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /\/admin\/passkeys\.js/);
    const pageScript = await fetch(`${baseUrl}/admin/passkeys.js`);
    const pageScriptText = await pageScript.text();
    assert.match(pageScriptText, /action === 'enroll'/);
    assert.match(pageScriptText, /action === 'login'/);
    assert.match(pageScriptText, /action === 'register'/);
    const registration = await fetch(`${baseUrl}/api/admin/passkeys/bootstrap/options`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ticket })
    });
    assert.equal(registration.status, 200);
    const registrationResult = await registration.json();
    assert.equal(typeof registrationResult.challengeId, 'string');
    assert.equal(registrationResult.redirectUri, body.redirectUri);

    const legacyAdminRequest = await fetch(`${baseUrl}/api/admin/bot-settings`, {
      headers: {
        authorization: 'Bearer test-admin-key-that-is-at-least-thirty-two-characters'
      }
    });
    assert.equal(legacyAdminRequest.status, 401);
  });
});

test('passkey sign-in directs first-time owners to bootstrap instead', async () => {
  await withServer(async ({ baseUrl }) => {
    const response = await fetch(`${baseUrl}/api/admin/passkeys/login/options`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        redirectUri: 'http://127.0.0.1:43125/admin-passkey-callback',
        state: '0123456789abcdef0123456789abcdef',
        deviceId: '01234567-89ab-42cd-8abc-0123456789ab',
        deviceName: 'Owner workstation',
        platform: 'win32'
      })
    });
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /save the Render ADMIN_API_KEY and enroll the first passkey/i);
  });
});

test('owner bootstrap closes after enrollment and rejects non-loopback callbacks', async () => {
  const credentials = [{
    owner: 'owner',
    credentialId: Buffer.from('registered-credential').toString('base64url'),
    publicKey: Buffer.from('not-used-by-options').toString('base64url'),
    counter: 0,
    transports: []
  }];
  await withServer(async ({ baseUrl }) => {
    const headers = {
      authorization: 'Bearer test-admin-key-that-is-at-least-thirty-two-characters',
      'content-type': 'application/json'
    };
    const enrolled = await fetch(`${baseUrl}/api/admin/passkeys/bootstrap`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        redirectUri: 'http://127.0.0.1:43125/callback',
        state: '0123456789abcdef0123456789abcdef',
        deviceId: '01234567-89ab-42cd-8abc-0123456789ab',
        deviceName: 'Owner workstation',
        platform: 'win32'
      })
    });
    assert.equal(enrolled.status, 409);

    const badCallback = await fetch(`${baseUrl}/api/admin/passkeys/bootstrap`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        redirectUri: 'http://127.0.0.2:43125/callback',
        state: '0123456789abcdef0123456789abcdef',
        deviceId: '01234567-89ab-42cd-8abc-0123456789ab',
        deviceName: 'Owner workstation',
        platform: 'win32'
      })
    });
    assert.equal(badCallback.status, 400);
  }, { passkeyCredentials: credentials });
});

test('authenticated owners can issue backup-credential tickets and passkey sign-in options', async () => {
  const credentials = [{
    owner: 'owner',
    credentialId: Buffer.from('registered-credential').toString('base64url'),
    publicKey: Buffer.from('not-used-by-options').toString('base64url'),
    counter: 0,
    transports: ['internal']
  }];
  await withServer(async ({ baseUrl }) => {
    const adminHeaders = {
      authorization: 'Bearer test-admin-session-token-with-sufficient-randomness',
      'content-type': 'application/json'
    };
    const unauthorized = await fetch(`${baseUrl}/api/admin/passkeys/credentials/ticket`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}'
    });
    assert.equal(unauthorized.status, 401);

    const ticketResponse = await fetch(`${baseUrl}/api/admin/passkeys/credentials/ticket`, {
      method: 'POST',
      headers: adminHeaders,
      body: '{}'
    });
    assert.equal(ticketResponse.status, 200);
    const { ticket } = await ticketResponse.json();
    const registration = await fetch(`${baseUrl}/api/admin/passkeys/credentials/options`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ticket })
    });
    assert.equal(registration.status, 200);
    const registrationOptions = await registration.json();
    assert.equal(typeof registrationOptions.challengeId, 'string');
    assert.equal(registrationOptions.options.rp.id, 'admin.example.test');

    const login = await fetch(`${baseUrl}/api/admin/passkeys/login/options`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        redirectUri: 'http://127.0.0.1:43125/callback',
        state: '0123456789abcdef0123456789abcdef',
        deviceId: '01234567-89ab-42cd-8abc-0123456789ab',
        deviceName: 'Owner workstation',
        platform: 'win32'
      })
    });
    assert.equal(login.status, 200);
    const loginOptions = await login.json();
    assert.equal(typeof loginOptions.challengeId, 'string');
    assert.equal(loginOptions.options.allowCredentials[0].id, credentials[0].credentialId);
  }, { passkeyCredentials: credentials });
});

test('Admin App download confirmation tickets bind the session and require verified passkey options', async () => {
  const credentials = [{
    owner: 'owner',
    credentialId: Buffer.from('registered-credential').toString('base64url'),
    publicKey: Buffer.from('not-used-by-options').toString('base64url'),
    counter: 0,
    transports: ['internal']
  }];
  await withServer(async ({ baseUrl, adminPasskeyTickets, adminSessions }) => {
    const body = {
      redirectUri: 'http://127.0.0.1:43125/admin-passkey-callback',
      state: '0123456789abcdef0123456789abcdef',
      deviceId: '01234567-89ab-42cd-8abc-0123456789ab',
      deviceName: 'Owner workstation',
      platform: 'win32',
      application: 'account-manager',
      channel: 'beta'
    };
    const unauthorized = await fetch(`${baseUrl}/api/admin/app-download-links/passkey-ticket`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    assert.equal(unauthorized.status, 401);

    const headers = {
      authorization: 'Bearer test-admin-session-token-with-sufficient-randomness',
      'content-type': 'application/json'
    };
    const ticketResponse = await fetch(`${baseUrl}/api/admin/app-download-links/passkey-ticket`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    });
    assert.equal(ticketResponse.status, 200);
    const { ticket } = await ticketResponse.json();
    const storedTicket = adminPasskeyTickets.items.find((entry) => entry.flow === 'admin-app-download');
    assert.equal(storedTicket.context.sessionId, adminSessions.items[0]._id);
    assert.equal(storedTicket.context.channel, 'beta');
    assert.equal(Object.hasOwn(storedTicket, 'ticket'), false);

    const optionsResponse = await fetch(`${baseUrl}/api/admin/passkeys/reauth/options`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ticket })
    });
    assert.equal(optionsResponse.status, 200);
    const options = await optionsResponse.json();
    assert.equal(typeof options.challengeId, 'string');
    assert.equal(options.options.rpId, 'admin.example.test');
    assert.equal(options.options.userVerification, 'required');
    assert.equal(options.options.allowCredentials[0].id, credentials[0].credentialId);

    const invalidTicket = await fetch(`${baseUrl}/api/admin/passkeys/reauth/options`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ticket: 'invalid' })
    });
    assert.equal(invalidTicket.status, 400);
  }, { passkeyCredentials: credentials });
});

test('admin session revocation and expiry stop authorizing requests', async () => {
  await withServer(async ({ baseUrl, adminSessions }) => {
    const headers = {
      authorization: 'Bearer test-admin-session-token-with-sufficient-randomness'
    };
    const list = await fetch(`${baseUrl}/api/admin/sessions`, { headers });
    assert.equal(list.status, 200);
    const { sessions } = await list.json();
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].isCurrent, true);

    const revoked = await fetch(`${baseUrl}/api/admin/sessions/${sessions[0].id}`, {
      method: 'DELETE',
      headers
    });
    assert.equal(revoked.status, 200);
    const afterRevoke = await fetch(`${baseUrl}/api/admin/bot-settings`, { headers });
    assert.equal(afterRevoke.status, 401);
  });

  await withServer(async ({ baseUrl, adminSessions }) => {
    adminSessions.items[0].expiresAt = new Date(Date.now() - 1000);
    const expired = await fetch(`${baseUrl}/api/admin/bot-settings`, {
      headers: {
        authorization: 'Bearer test-admin-session-token-with-sufficient-randomness'
      }
    });
    assert.equal(expired.status, 401);
  });
});

test('Admin app update feed requires an Admin session and serves only beta', async () => {
  const requestedChannels = [];
  const updateFeed = {
    latestAdminManifest: async (channel) => {
      requestedChannels.push(channel);
      return 'version: 0.1.1-beta.1\n';
    }
  };
  await withServer(async ({ baseUrl }) => {
    const unauthenticated = await fetch(`${baseUrl}/api/admin/app-updates/beta/latest.yml`);
    assert.equal(unauthenticated.status, 401);

    const headers = {
      authorization: 'Bearer test-admin-session-token-with-sufficient-randomness'
    };
    const available = await fetch(`${baseUrl}/api/admin/app-updates/beta/latest.yml`, { headers });
    assert.equal(available.status, 200);
    assert.match(available.headers.get('cache-control'), /no-store/);
    assert.match(await available.text(), /version: 0\.1\.1-beta\.1/);

    const unavailable = await fetch(`${baseUrl}/api/admin/app-updates/stable/latest.yml`, { headers });
    assert.equal(unavailable.status, 404);
  }, { updateFeed });
  assert.deepEqual(requestedChannels, ['beta']);
});

test('Member App updates are public and keep their download identity isolated', async () => {
  const requestedChannels = [];
  const updateFeed = {
    latestMemberManifest: async (channel) => {
      requestedChannels.push(channel);
      return 'version: 0.1.0-beta.1\n';
    },
    installerDownloadLink: async (application, channel, links) => {
      const fileName = 'Hoedown Showdown Member App (0.1.0-beta.1).exe';
      const created = await createOneTimeDownloadLink(links, {
        application,
        channel,
        version: '0.1.0-beta.1',
        fileName,
        objectKey: 'member-app/beta/member.exe'
      });
      return {
        token: created.token,
        fileName,
        version: '0.1.0-beta.1',
        expiresAt: created.expiresAt,
        expiresInSeconds: created.expiresInSeconds
      };
    },
    consumeInstallerDownloadLink: async (token, links) => {
      const stored = await consumeOneTimeDownloadLink(links, token);
      if (!stored) return null;
      const body = 'member installer';
      return {
        fileName: stored.fileName,
        body: Readable.from([body]),
        contentLength: Buffer.byteLength(body)
      };
    }
  };
  await withServer(async ({ baseUrl }) => {
    const manifest = await fetch(`${baseUrl}/api/member-app-updates/beta/latest.yml`);
    assert.equal(manifest.status, 200);
    assert.match(await manifest.text(), /version: 0\.1\.0-beta\.1/);

    const unavailable = await fetch(`${baseUrl}/api/member-app-updates/stable/latest.yml`);
    assert.equal(unavailable.status, 404);

    const linkResponse = await fetch(`${baseUrl}/api/admin/app-download-links`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer test-admin-session-token-with-sufficient-randomness',
        'content-type': 'application/json'
      },
      body: JSON.stringify({ application: 'member-app', channel: 'beta' })
    });
    assert.equal(linkResponse.status, 200);
    const link = await linkResponse.json();
    const landingPage = await fetch(`${baseUrl}${new URL(link.url).pathname}`);
    assert.equal(landingPage.status, 200);
    assert.match(await landingPage.text(), /Hoedown Showdown Member App download/);
  }, { updateFeed });
  assert.deepEqual(requestedChannels, ['beta']);
});

test('initial app download links require Admin authorization and support both apps and channels', async () => {
  const requestedDownloads = [];
  const updateFeed = {
    installerDownloadLink: async (application, channel, links) => {
      requestedDownloads.push({ application, channel });
      const fileName = `${application}.exe`;
      const created = await createOneTimeDownloadLink(links, {
        application,
        channel,
        version: channel === 'beta' ? '0.1.1-beta.1' : '0.1.1',
        fileName,
        objectKey: `${application}/${channel}/${fileName}`
      });
      return {
        token: created.token,
        fileName,
        version: channel === 'beta' ? '0.1.1-beta.1' : '0.1.1',
        expiresAt: created.expiresAt,
        expiresInSeconds: created.expiresInSeconds
      };
    },
    consumeInstallerDownloadLink: async (token, links) => {
      const stored = await consumeOneTimeDownloadLink(links, token);
      if (!stored) return null;
      const contents = `installer:${stored.application}:${stored.channel}`;
      return {
        fileName: stored.fileName,
        body: Readable.from([contents]),
        contentLength: Buffer.byteLength(contents)
      };
    }
  };
  await withServer(async ({ baseUrl, appDownloadLinks, adminPasskeyTickets, adminSessions }) => {
    const unauthorizedHistory = await fetch(`${baseUrl}/api/admin/app-download-links`);
    assert.equal(unauthorizedHistory.status, 401);

    const unauthorized = await fetch(`${baseUrl}/api/admin/app-download-links`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ application: 'desktop', channel: 'beta' })
    });
    assert.equal(unauthorized.status, 401);

    const headers = {
      authorization: 'Bearer test-admin-session-token-with-sufficient-randomness',
      'content-type': 'application/json'
    };
    const desktop = await fetch(`${baseUrl}/api/admin/app-download-links`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ application: 'desktop', channel: 'beta' })
    });
    assert.equal(desktop.status, 200);
    assert.match(desktop.headers.get('cache-control'), /no-store/);
    const desktopDownload = await desktop.json();
    assert.match(desktopDownload.url, /^https:\/\/admin\.example\.test\/api\/app-downloads\/[A-Za-z0-9_-]{43}$/);
    assert.equal(desktopDownload.fileName, 'desktop.exe');
    assert.equal(desktopDownload.version, '0.1.1-beta.1');
    assert.equal(desktopDownload.expiresInSeconds, 900);
    assert.ok(Number.isFinite(Date.parse(desktopDownload.expiresAt)));
    assert.equal(appDownloadLinks.items.length, 1);
    assert.equal(Object.hasOwn(appDownloadLinks.items[0], 'token'), false);

    const activeHistoryResponse = await fetch(`${baseUrl}/api/admin/app-download-links`, { headers });
    assert.equal(activeHistoryResponse.status, 200);
    assert.match(activeHistoryResponse.headers.get('cache-control'), /no-store/);
    const activeHistory = await activeHistoryResponse.json();
    assert.equal(activeHistory.links.length, 1);
    assert.equal(activeHistory.links[0].application, 'desktop');
    assert.equal(activeHistory.links[0].status, 'active');
    assert.equal(Object.hasOwn(activeHistory.links[0], 'tokenHash'), false);
    assert.equal(Object.hasOwn(activeHistory.links[0], 'objectKey'), false);

    const desktopPath = new URL(desktopDownload.url).pathname;
    const landingPage = await fetch(`${baseUrl}${desktopPath}`);
    assert.equal(landingPage.status, 200);
    assert.match(landingPage.headers.get('content-security-policy'), /form-action 'self'/);
    assert.match(await landingPage.text(), /This one-time download link expires/);
    assert.equal(appDownloadLinks.items.length, 1);
    const desktopTransfer = await fetch(`${baseUrl}${desktopPath}`, { method: 'POST' });
    assert.equal(desktopTransfer.status, 200);
    assert.match(desktopTransfer.headers.get('content-disposition'), /attachment; filename="desktop\.exe"/);
    assert.equal(await desktopTransfer.text(), 'installer:desktop:beta');
    const usedHistoryResponse = await fetch(`${baseUrl}/api/admin/app-download-links`, { headers });
    const usedHistory = await usedHistoryResponse.json();
    assert.equal(usedHistory.links[0].status, 'used');
    assert.ok(Number.isFinite(Date.parse(usedHistory.links[0].usedAt)));
    const reusedDesktopLink = await fetch(`${baseUrl}${desktopPath}`, { method: 'POST' });
    assert.equal(reusedDesktopLink.status, 404);

    const missingConfirmation = await fetch(`${baseUrl}/api/admin/app-download-links`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ application: 'account-manager', channel: 'stable' })
    });
    assert.equal(missingConfirmation.status, 403);

    const expiredCode = crypto.randomBytes(32).toString('base64url');
    await adminPasskeyTickets.insertOne({
      ticketHash: crypto.createHash('sha256').update(expiredCode).digest('hex'),
      flow: 'admin-app-download-confirmation',
      purpose: 'admin-app-download-link',
      channel: 'stable',
      sessionId: adminSessions.items[0]._id,
      createdAt: new Date(Date.now() - 3 * 60 * 1000),
      expiresAt: new Date(Date.now() - 60 * 1000)
    });
    const expiredConfirmation = await fetch(`${baseUrl}/api/admin/app-download-links`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ application: 'account-manager', channel: 'stable', reauthCode: expiredCode })
    });
    assert.equal(expiredConfirmation.status, 403);

    const validCode = crypto.randomBytes(32).toString('base64url');
    await adminPasskeyTickets.insertOne({
      ticketHash: crypto.createHash('sha256').update(validCode).digest('hex'),
      flow: 'admin-app-download-confirmation',
      purpose: 'admin-app-download-link',
      channel: 'stable',
      sessionId: adminSessions.items[0]._id,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 2 * 60 * 1000)
    });
    const wrongChannelConfirmation = await fetch(`${baseUrl}/api/admin/app-download-links`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ application: 'account-manager', channel: 'beta', reauthCode: validCode })
    });
    assert.equal(wrongChannelConfirmation.status, 403);
    const secondaryAdminToken = 'secondary-admin-session-token-with-sufficient-randomness';
    await adminSessions.insertOne({
      tokenHash: crypto.createHash('sha256').update(secondaryAdminToken).digest('hex'),
      deviceId: '11234567-89ab-42cd-8abc-0123456789ab',
      deviceName: 'Secondary Admin Device',
      platform: 'win32',
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000)
    });
    const wrongSessionConfirmation = await fetch(`${baseUrl}/api/admin/app-download-links`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${secondaryAdminToken}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ application: 'account-manager', channel: 'stable', reauthCode: validCode })
    });
    assert.equal(wrongSessionConfirmation.status, 403);
    const adminApp = await fetch(`${baseUrl}/api/admin/app-download-links`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ application: 'account-manager', channel: 'stable', reauthCode: validCode })
    });
    assert.equal(adminApp.status, 200);
    const adminDownload = await adminApp.json();
    assert.equal(adminDownload.version, '0.1.1');
    assert.equal(adminPasskeyTickets.items.some((ticket) => ticket.ticketHash === crypto.createHash('sha256').update(validCode).digest('hex')), false);
    const replayedConfirmation = await fetch(`${baseUrl}/api/admin/app-download-links`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ application: 'account-manager', channel: 'stable', reauthCode: validCode })
    });
    assert.equal(replayedConfirmation.status, 403);
    const adminPath = new URL(adminDownload.url).pathname;
    const [firstAdminTransfer, secondAdminTransfer] = await Promise.all([
      fetch(`${baseUrl}${adminPath}`, { method: 'POST' }),
      fetch(`${baseUrl}${adminPath}`, { method: 'POST' })
    ]);
    assert.deepEqual(
      [firstAdminTransfer.status, secondAdminTransfer.status].sort(),
      [200, 404]
    );
    const successfulAdminTransfer = firstAdminTransfer.status === 200
      ? firstAdminTransfer
      : secondAdminTransfer;
    assert.equal(await successfulAdminTransfer.text(), 'installer:account-manager:stable');
    const finalHistoryResponse = await fetch(`${baseUrl}/api/admin/app-download-links`, { headers });
    const finalHistory = await finalHistoryResponse.json();
    assert.deepEqual(finalHistory.links.map((link) => link.status), ['used', 'used']);
    const now = new Date();
    await appDownloadLinks.insertOne({
      tokenHash: crypto.randomBytes(32).toString('hex'),
      application: 'desktop',
      channel: 'stable',
      version: '0.1.0',
      fileName: 'expired.exe',
      createdAt: new Date(now.getTime() - 16 * 60 * 1000),
      expiresAt: new Date(now.getTime() - 60 * 1000),
      historyExpiresAt: new Date(now.getTime() + 29 * 24 * 60 * 60 * 1000),
      status: 'active'
    });
    await appDownloadLinks.insertOne({
      tokenHash: crypto.randomBytes(32).toString('hex'),
      application: 'account-manager',
      channel: 'beta',
      version: '0.1.0',
      fileName: 'old.exe',
      createdAt: new Date(now.getTime() - 31 * 24 * 60 * 60 * 1000),
      expiresAt: new Date(now.getTime() - 31 * 24 * 60 * 60 * 1000),
      historyExpiresAt: new Date(now.getTime() - 60 * 1000),
      status: 'active'
    });
    const retainedHistoryResponse = await fetch(`${baseUrl}/api/admin/app-download-links`, { headers });
    const retainedHistory = await retainedHistoryResponse.json();
    assert.equal(retainedHistory.links.length, 3);
    assert.equal(retainedHistory.links.find((link) => link.version === '0.1.0').status, 'expired');
    const invalid = await fetch(`${baseUrl}/api/admin/app-download-links`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ application: 'other', channel: 'beta' })
    });
    assert.equal(invalid.status, 400);
  }, { updateFeed });
  assert.deepEqual(requestedDownloads, [
    { application: 'desktop', channel: 'beta' },
    { application: 'account-manager', channel: 'stable' }
  ]);
});

test('initial app download links explain missing Render R2 read configuration', async () => {
  await withServer(async ({ baseUrl }) => {
    const response = await fetch(`${baseUrl}/api/admin/app-download-links`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer test-admin-session-token-with-sufficient-randomness',
        'content-type': 'application/json'
      },
      body: JSON.stringify({ application: 'desktop', channel: 'beta' })
    });

    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /R2_ACCOUNT_ID.*R2_BUCKET_NAME.*R2_READ_ACCESS_KEY_ID.*R2_READ_SECRET_ACCESS_KEY/);
  });
});

test('staff sessions and the admin API key cannot substitute for each other', async () => {
  await withServer(async ({ baseUrl, password }) => {
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const staffRequest = await fetch(`${baseUrl}/api/admin/users`, {
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(staffRequest.status, 401);

    const adminRequest = await fetch(`${baseUrl}/api/members`, {
      headers: {
        authorization: 'Bearer test-admin-key-that-is-at-least-thirty-two-characters'
      }
    });
    assert.equal(adminRequest.status, 401);
  });
});

test('admin collection backups exclude the admin database and copy documents and indexes', async () => {
  const sourceDatabase = new MemoryTicketDatabase({
    Avoids: [{ _id: 'pair-1', left: '123', right: '456' }],
    'system.profile': [{ _id: 'internal' }]
  });
  sourceDatabase.collection('Avoids').indexSpecifications.push({
    name: 'pair_lookup',
    key: { left: 1, right: 1 },
    unique: true,
    v: 2,
    ns: 'HoedownInfo.Avoids'
  });
  const adminDatabase = new MemoryTicketDatabase({ teamAccounts: [{ _id: 'admin-user' }] });
  const backupDatabase = new MemoryTicketDatabase();

  await withServer(async ({ baseUrl, audit }) => {
    const unauthorized = await fetch(`${baseUrl}/api/admin/backups`);
    assert.equal(unauthorized.status, 401);

    const headers = { Authorization: 'Bearer test-admin-session-token-with-sufficient-randomness' };
    const listingResponse = await fetch(`${baseUrl}/api/admin/backups`, { headers });
    assert.equal(listingResponse.status, 200);
    const listing = await listingResponse.json();
    assert.deepEqual(listing.databases, ['HoedownInfo']);
    assert.deepEqual(listing.sources, [{ database: 'HoedownInfo', collection: 'Avoids' }]);
    assert.deepEqual(listing.backups, []);

    const rejected = await fetch(`${baseUrl}/api/admin/backups`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ collections: [{ database: 'Admin', collection: 'teamAccounts' }] })
    });
    assert.equal(rejected.status, 400);

    const response = await fetch(`${baseUrl}/api/admin/backups`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ collections: [{ database: 'HoedownInfo', collection: 'Avoids' }] })
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.results.length, 1);
    assert.equal(result.results[0].success, true);
    assert.equal(result.results[0].documentCount, 1);
    assert.equal(result.results[0].indexCount, 1);
    assert.match(result.results[0].backupCollection, /^AvoidsBackup_\d{8}T\d{9}Z_[a-f0-9]{8}$/);

    const savedBackup = backupDatabase.collection(result.results[0].backupCollection);
    assert.deepEqual(savedBackup.items, [{ _id: 'pair-1', left: '123', right: '456' }]);
    assert.deepEqual(savedBackup.indexSpecifications[1], {
      key: { left: 1, right: 1 },
      unique: true,
      name: 'pair_lookup'
    });
    assert.equal(audit.items.some((entry) => entry.action === 'backup-collections'), true);

    const replacementOptionsResponse = await fetch(
      `${baseUrl}/api/admin/collections/replace-options?database=HoedownInfo&collection=Avoids`,
      { headers }
    );
    assert.equal(replacementOptionsResponse.status, 200);
    const replacementOptions = await replacementOptionsResponse.json();
    assert.deepEqual(
      replacementOptions.backups.map((backup) => backup.collection),
      [result.results[0].backupCollection]
    );

    const refreshed = await fetch(`${baseUrl}/api/admin/backups`, { headers });
    const history = await refreshed.json();
    assert.equal(history.backups.length, 1);
    assert.equal(history.backups[0].collection, result.results[0].backupCollection);
    assert.equal(typeof history.backups[0].createdAt, 'string');
  }, {
    backupDatabase,
    backupSources: [
      { databaseName: 'HoedownInfo', database: sourceDatabase },
      { databaseName: 'Admin', database: adminDatabase },
      { databaseName: 'Backups', database: backupDatabase }
    ]
  });
});

test('admin collection replacement restores only a matching backup snapshot and its indexes', async () => {
  const snapshotName = 'AvoidsBackup_20261125T022657095Z_833bfec6';
  const sourceDatabase = new MemoryTicketDatabase({
    Avoids: [{ _id: 'current', left: '123', right: '456' }]
  });
  sourceDatabase.collection('Avoids').indexSpecifications.push({
    name: 'pair_lookup',
    key: { left: 1, right: 1 },
    unique: true
  });
  const backupDatabase = new MemoryTicketDatabase({
    [snapshotName]: [{ _id: 'saved', left: '789', right: '012' }],
    BackupHistory: [{
      _id: snapshotName,
      sourceDatabase: 'HoedownInfo',
      sourceCollection: 'Avoids',
      backupCollection: snapshotName,
      createdAt: new Date('2026-11-25T02:26:57.095Z'),
      documentCount: 1,
      indexCount: 1
    }]
  });
  backupDatabase.collection(snapshotName).indexSpecifications.push({
    name: 'pair_lookup',
    key: { left: 1, right: 1 },
    unique: true
  });

  await withServer(async ({ baseUrl }) => {
    const headers = { Authorization: 'Bearer test-admin-session-token-with-sufficient-randomness' };
    const optionsResponse = await fetch(
      `${baseUrl}/api/admin/collections/replace-options?database=HoedownInfo&collection=Avoids`,
      { headers }
    );
    assert.equal(optionsResponse.status, 200);
    const options = await optionsResponse.json();
    assert.equal(options.csvSupported, true);
    assert.deepEqual(options.backups.map((backup) => backup.collection), [snapshotName]);

    const wrongTarget = await fetch(`${baseUrl}/api/admin/collections/replace-backup`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        database: 'HoedownInfo',
        collection: 'Members',
        backupCollection: snapshotName
      })
    });
    assert.equal(wrongTarget.status, 400);

    const response = await fetch(`${baseUrl}/api/admin/collections/replace-backup`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        database: 'HoedownInfo',
        collection: 'Avoids',
        backupCollection: snapshotName
      })
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.documentCount, 1);
    assert.equal(result.indexCount, 1);
    assert.deepEqual(sourceDatabase.collection('Avoids').items, [
      { _id: 'saved', left: '789', right: '012' }
    ]);
    assert.equal(sourceDatabase.collection('Avoids').indexSpecifications
      .some((index) => index.name === 'pair_lookup'), true);
  }, {
    backupDatabase,
    backupSources: [{ databaseName: 'HoedownInfo', database: sourceDatabase }]
  });
});

test('admin CSV replacement validates before replacing and preserves existing indexes', async () => {
  const originalMembers = [{ _id: '11111111111111111', username: 'old-member' }];
  const sourceDatabase = new MemoryTicketDatabase({ Members: originalMembers });
  sourceDatabase.collection('Members').indexSpecifications.push({
    name: 'username_lookup',
    key: { username: 1 }
  });

  await withServer(async ({ baseUrl }) => {
    const headers = {
      Authorization: 'Bearer test-admin-session-token-with-sufficient-randomness',
      'Content-Type': 'text/csv'
    };
    const invalid = await fetch(
      `${baseUrl}/api/admin/collections/replace-csv?database=HoedownInfo&collection=Members`,
      { method: 'POST', headers, body: 'Username,Discord ID\nnew-member,not-a-discord-id\n' }
    );
    assert.equal(invalid.status, 400);
    assert.deepEqual(sourceDatabase.collection('Members').items, originalMembers);

    const response = await fetch(
      `${baseUrl}/api/admin/collections/replace-csv?database=HoedownInfo&collection=Members`,
      {
        method: 'POST',
        headers,
        body: 'Username,Discord ID,Region\nnew-member,22222222222222222,West\n'
      }
    );
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.documentCount, 1);
    assert.equal(result.indexCount, 1);
    assert.deepEqual(sourceDatabase.collection('Members').items, [{
      _id: '22222222222222222',
      discordId: '22222222222222222',
      username: 'new-member',
      region: 'West'
    }]);
    assert.equal(sourceDatabase.collection('Members').indexSpecifications
      .some((index) => index.name === 'username_lookup'), true);
  }, {
    backupDatabase: new MemoryTicketDatabase(),
    backupSources: [{ databaseName: 'HoedownInfo', database: sourceDatabase }]
  });
});

test('admin PastHoedownTeams CSV merge preserves existing teams and adds only missing members', async () => {
  const sourceDatabase = new MemoryTicketDatabase({
    PastHoedownTeams: [
      {
        _id: '2025-10-25:1:A',
        eventId: '2025-10-25',
        eventName: '10/25/2025 Hoedown',
        round: 1,
        team: 'A',
        members: [{ discordId: '11111111111111111', name: 'Existing Member' }]
      },
      {
        _id: '2026-05-23:2:C',
        eventId: '2026-05-23',
        eventName: '5/23/2026 Hoedown',
        round: 2,
        team: 'C',
        members: [{ discordId: '33333333333333333', name: 'Unrelated Member' }]
      }
    ]
  });
  await withServer(async ({ baseUrl, audit }) => {
    const url = `${baseUrl}/api/admin/collections/merge-past-teams-csv?database=HoedownInfo&collection=PastHoedownTeams&format=normalized`;
    const unauthorized = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/csv' },
      body: 'Event ID,Event Name,Round,Team,Discord ID,Name\n'
    });
    assert.equal(unauthorized.status, 401);

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-admin-session-token-with-sufficient-randomness',
        'Content-Type': 'text/csv'
      },
      body: [
        'Event ID,Event Name,Round,Team,Discord ID,Name',
        '2025-10-25,10/25/2025 Hoedown,1,A,11111111111111111,Existing Member',
        '2025-10-25,10/25/2025 Hoedown,1,A,22222222222222222,New Teammate',
        '2025-10-25,10/25/2025 Hoedown,2,B,44444444444444444,New Team Member'
      ].join('\n')
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.insertedCount, 1);
    assert.equal(result.matchedCount, 1);
    assert.equal(result.addedMemberCount, 2);
    assert.equal(result.auditLogged, true);
    assert.deepEqual(sourceDatabase.collection('PastHoedownTeams').items, [
      {
        _id: '2025-10-25:1:A',
        eventId: '2025-10-25',
        eventName: '10/25/2025 Hoedown',
        round: 1,
        team: 'A',
        members: [
          { discordId: '11111111111111111', name: 'Existing Member' },
          { discordId: '22222222222222222', name: 'New Teammate' }
        ]
      },
      {
        _id: '2026-05-23:2:C',
        eventId: '2026-05-23',
        eventName: '5/23/2026 Hoedown',
        round: 2,
        team: 'C',
        members: [{ discordId: '33333333333333333', name: 'Unrelated Member' }]
      },
      {
        _id: '2025-10-25:2:B',
        eventId: '2025-10-25',
        eventName: '10/25/2025 Hoedown',
        round: 2,
        team: 'B',
        members: [{ discordId: '44444444444444444', name: 'New Team Member' }]
      }
    ]);
    assert.equal(audit.items.at(-1).action, 'merge-past-hoedown-teams-from-csv');
  }, {
    backupSources: [{ databaseName: 'HoedownInfo', database: sourceDatabase }]
  });
});

test('failed CSV replacement staging leaves the original collection untouched', async () => {
  const originalMembers = [{ _id: '11111111111111111', username: 'old-member' }];
  const sourceDatabase = new MemoryTicketDatabase({ Members: originalMembers });
  sourceDatabase.collection('Members').indexSpecifications.push({
    name: 'username_lookup',
    key: { username: 1 }
  });
  const createCollection = sourceDatabase.createCollection.bind(sourceDatabase);
  sourceDatabase.createCollection = async (name, options) => {
    const collection = await createCollection(name, options);
    if (name.startsWith('_replace_')) collection.failIndexCreation = true;
    return collection;
  };

  await withServer(async ({ baseUrl }) => {
    const response = await fetch(
      `${baseUrl}/api/admin/collections/replace-csv?database=HoedownInfo&collection=Members`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer test-admin-session-token-with-sufficient-randomness',
          'Content-Type': 'text/csv'
        },
        body: 'Username,Discord ID\nnew-member,22222222222222222\n'
      }
    );
    assert.equal(response.status, 503);
    assert.deepEqual(sourceDatabase.collection('Members').items, originalMembers);
    assert.deepEqual([...sourceDatabase.collections.keys()], ['Members']);
  }, {
    backupDatabase: new MemoryTicketDatabase(),
    backupSources: [{ databaseName: 'HoedownInfo', database: sourceDatabase }]
  });
});

test('admin collection wipe requires authorization and deletes documents without dropping collections or indexes', async () => {
  const hoedownDatabase = new MemoryTicketDatabase({
    Avoids: [{ _id: 'pair-1', left: '123', right: '456' }]
  });
  const roundsDatabase = new MemoryTicketDatabase({
    TeamCheck: [{ _id: 'draft-1' }, { _id: 'draft-2' }]
  });
  const avoids = hoedownDatabase.collection('Avoids');
  avoids.indexSpecifications.push({ name: 'left_lookup', key: { left: 1 } });
  const indexesBefore = [...avoids.indexSpecifications];
  const adminDatabase = new MemoryTicketDatabase({ teamAccounts: [{ _id: 'admin-user' }] });
  const backupDatabase = new MemoryTicketDatabase({ AvoidsBackup: [{ _id: 'saved-copy' }] });

  await withServer(async ({ baseUrl, audit }) => {
    const unauthorized = await fetch(`${baseUrl}/api/admin/collections/wipe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ collections: [{ database: 'HoedownInfo', collection: 'Avoids' }] })
    });
    assert.equal(unauthorized.status, 401);
    assert.equal(avoids.items.length, 1);

    const headers = {
      Authorization: 'Bearer test-admin-session-token-with-sufficient-randomness',
      'Content-Type': 'application/json'
    };
    const rejected = await fetch(`${baseUrl}/api/admin/collections/wipe`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ collections: [{ database: 'Admin', collection: 'teamAccounts' }] })
    });
    assert.equal(rejected.status, 400);
    assert.equal(adminDatabase.collection('teamAccounts').items.length, 1);

    const response = await fetch(`${baseUrl}/api/admin/collections/wipe`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        collections: [
          { database: 'HoedownInfo', collection: 'Avoids' },
          { database: 'Rounds', collection: 'TeamCheck' }
        ]
      })
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(result.results.map((item) => [item.success, item.deletedCount]), [
      [true, 1],
      [true, 2]
    ]);
    assert.deepEqual(avoids.items, []);
    assert.deepEqual(avoids.indexSpecifications, indexesBefore);
    assert.equal(hoedownDatabase.collections.has('Avoids'), true);
    assert.equal(roundsDatabase.collections.has('TeamCheck'), true);
    assert.equal(backupDatabase.collection('AvoidsBackup').items.length, 1);
    assert.equal(audit.items.some((entry) => entry.action === 'wipe-collections'), true);
  }, {
    backupDatabase,
    backupSources: [
      { databaseName: 'HoedownInfo', database: hoedownDatabase },
      { databaseName: 'Rounds', database: roundsDatabase },
      { databaseName: 'Admin', database: adminDatabase },
      { databaseName: 'Backups', database: backupDatabase }
    ]
  });
});

test('admin bot settings save complete boolean values and record an audit event', async () => {
  await withServer(async ({ baseUrl, audit, botSettings }) => {
    const settings = {
      grabReactions: { ...DEFAULT_BOT_SETTINGS.grabReactions, ENABLE_TEAM_CHECK_POSTING: false },
      approveRound: { ...DEFAULT_BOT_SETTINGS.approveRound, ENABLE_DISCORD_POSTING: false },
      hoedownReset: { ...DEFAULT_BOT_SETTINGS.hoedownReset, ENABLE_LOGGING: true },
      channels: {
        ...DEFAULT_BOT_SETTINGS.channels,
        LOG_CHANNEL_ID: '12345678901234567',
        roundChannels: { '1': '12345678901234568' },
        teamChannels: { 'Team A': '12345678901234569' }
      }
    };
    const response = await fetch(`${baseUrl}/api/admin/bot-settings`, {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer test-admin-session-token-with-sufficient-randomness',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ settings })
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(result.settings, settings);
    assert.equal(result.auditLogged, true);
    assert.equal(botSettings.items[0]._id, 'global');
    assert.deepEqual(botSettings.items[0].settings, settings);
    assert.equal(audit.items.some((entry) =>
      entry.action === 'update-bot-settings' && entry.username === 'global'), true);
    const auditEntry = audit.items.find((entry) => entry.action === 'update-bot-settings');
    assert.ok(auditEntry.details.changedSettings.some((change) =>
      change.setting === 'approveRound.ENABLE_DISCORD_POSTING' && change.from === true && change.to === false));
    assert.ok(auditEntry.details.changedSettings.some((change) =>
      change.setting === 'channels.LOG_CHANNEL_ID' && change.from === '' && change.to === '12345678901234567'));

    const loaded = await fetch(`${baseUrl}/api/admin/bot-settings`, {
      headers: { Authorization: 'Bearer test-admin-session-token-with-sufficient-randomness' }
    });
    assert.deepEqual((await loaded.json()).settings, settings);

    const auditResponse = await fetch(`${baseUrl}/api/admin/audit`, {
      headers: { Authorization: 'Bearer test-admin-session-token-with-sufficient-randomness' }
    });
    const auditResult = await auditResponse.json();
    assert.deepEqual(auditResult.events[0].details, auditEntry.details);
  });
});

test('admin bot settings reject incomplete and non-boolean updates without saving', async () => {
  await withServer(async ({ baseUrl, audit, botSettings }) => {
    const response = await fetch(`${baseUrl}/api/admin/bot-settings`, {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer test-admin-session-token-with-sufficient-randomness',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        settings: {
          grabReactions: DEFAULT_BOT_SETTINGS.grabReactions,
          approveRound: { ...DEFAULT_BOT_SETTINGS.approveRound, ENABLE_DISCORD_POSTING: 'false' },
          hoedownReset: DEFAULT_BOT_SETTINGS.hoedownReset
        }
      })
    });
    assert.equal(response.status, 400);
    assert.equal(botSettings.items.length, 0);
    assert.equal(audit.items.length, 0);
  });
});

test('normalizes account names and enforces password requirements', () => {
  assert.equal(normalizeUsername('  CowBoy  '), 'cowboy');
  assert.equal(validPassword('a sufficiently long password'), true);
  assert.equal(validPassword('short'), false);
  assert.equal(validPassword('x'.repeat(73)), false);
});

test('badge APIs store holder snapshots, award attribution, and image references in HoedownInfo.Badges', async () => {
  const imageOperations = [];
  const imageBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const badgeImageStorage = {
    async upload(request) {
      imageOperations.push({ action: 'upload', ...request });
    },
    async delete(request) {
      imageOperations.push({ action: 'delete', ...request });
    },
  async copy(request) {
    imageOperations.push({ action: 'copy', ...request });
  },
  async getContentType() {
    return 'image/png';
  },
    async get() {
      return {
        ContentType: 'image/png',
        Body: { async transformToByteArray() { return imageBytes; } }
      };
    }
  };
  await withServer(async ({ baseUrl, password, user, badges, audit, members, discordNicknameUpdates }) => {
    const device = deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab');
    const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'cowboy', password, ...device })
    });
    const login = await loginResponse.json();
    const headers = {
      authorization: `Bearer ${login.token}`,
      'content-type': 'application/json'
    };
    const unauthenticated = await fetch(`${baseUrl}/api/badges`);
    assert.equal(unauthenticated.status, 401);

    user.discordId = '123456789012345678';
    const createResponse = await fetch(`${baseUrl}/api/badges`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Hoedown Helper', emoji: '⭐', description: 'Helped the community.' })
    });
    assert.equal(createResponse.status, 201);
    const created = await createResponse.json();
    const badgeId = created.badge.id;
    assert.match(badgeId, /^[a-f0-9]{24}$/);
    assert.equal(created.badge.emoji, '⭐');
    assert.deepEqual(created.badge.holders, []);

    const spoofedImage = await fetch(`${baseUrl}/api/badges/${badgeId}/image`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${login.token}`,
        'content-type': 'image/png'
      },
      body: '<svg></svg>'
    });
    assert.equal(spoofedImage.status, 415);

    const oversizedImage = await fetch(`${baseUrl}/api/badges/${badgeId}/image`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${login.token}`,
        'content-type': 'image/png'
      },
      body: Buffer.alloc(3 * 1024 * 1024 + 1)
    });
    assert.equal(oversizedImage.status, 413);

    const imageResponse = await fetch(`${baseUrl}/api/badges/${badgeId}/image`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${login.token}`,
        'content-type': 'image/png'
      },
      body: imageBytes
    });
    assert.equal(imageResponse.status, 200);
    const withImage = await imageResponse.json();
    assert.equal(
      withImage.badge.imageUrl,
      `https://admin.example.test/badges/${badgeId}/image?v=${Date.parse(withImage.badge.updatedAt)}`
    );
    const initialImageKey = 'Hoedown Showdown Badges/hoedown helper.png';
    assert.equal(badges.items[0].imageKey, initialImageKey);
    assert.deepEqual(imageOperations[0], {
      action: 'upload',
      badgeId,
      badgeName: 'Hoedown Helper',
      contentType: 'image/png',
      body: imageBytes
    });
    const publicImageResponse = await fetch(`${baseUrl}/badges/${badgeId}/image`);
    assert.equal(publicImageResponse.status, 200);
    assert.equal(publicImageResponse.headers.get('content-type'), 'image/png');
    assert.equal(publicImageResponse.headers.get('cache-control'), 'public, max-age=300');
    assert.equal(publicImageResponse.headers.get('cross-origin-resource-policy'), 'cross-origin');
    assert.deepEqual(Buffer.from(await publicImageResponse.arrayBuffer()), imageBytes);

    const renameResponse = await fetch(`${baseUrl}/api/badges/${badgeId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ name: 'Community Helper', description: 'Helped the community.' })
    });
    assert.equal(renameResponse.status, 200);
    const renamed = await renameResponse.json();
    assert.equal(renamed.badge.emoji, '⭐');
    const renamedImageKey = 'Hoedown Showdown Badges/community helper.png';
    assert.equal(renamed.badge.imageUrl, withImage.badge.imageUrl);
    assert.equal(badges.items[0].imageKey, renamedImageKey);
    assert.deepEqual(imageOperations[1], {
      action: 'copy',
      badgeId,
      sourceKey: initialImageKey,
      destinationKey: renamedImageKey
    });
    assert.deepEqual(imageOperations[2], {
      action: 'delete',
      badgeId,
      imageKey: initialImageKey
    });

    const awardResponse = await fetch(`${baseUrl}/api/badges/${badgeId}/holders`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ discordId: '123456789012345678' })
    });
    assert.equal(awardResponse.status, 200);
    const awarded = await awardResponse.json();
    assert.deepEqual(awarded.badge.holders[0], {
      discordId: '123456789012345678',
      displayName: 'Test Player',
      username: 'test.player',
      awardedAt: awarded.badge.holders[0].awardedAt,
      awardedBy: { discordId: '123456789012345678', username: 'cowboy' }
    });
    assert.ok(Date.parse(awarded.badge.holders[0].awardedAt));
    assert.deepEqual(discordNicknameUpdates, [{
      discordId: '123456789012345678',
      nickname: '⭐Test Player'
    }]);
    assert.equal(members.items[0].nickname, '⭐Test Player');
    assert.equal(members.items[0].badgeDisplayId, badgeId);
    members.items[0].nickname = '⭐Updated Player';
    members.items[0].badgeDisplayBaseNickname = 'Updated Player';
    const refreshedBadges = await fetch(`${baseUrl}/api/badges`, { headers }).then((response) =>
      response.json()
    );
    assert.equal(
      refreshedBadges.badges[0].holders[0].displayName,
      '⭐Updated Player'
    );

    const duplicateAward = await fetch(`${baseUrl}/api/badges/${badgeId}/holders`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ discordId: '123456789012345678' })
    });
    assert.equal(duplicateAward.status, 409);

    const archiveResponse = await fetch(`${baseUrl}/api/badges/${badgeId}/status`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ active: false })
    });
    assert.equal(archiveResponse.status, 200);
    const archived = await archiveResponse.json();
    assert.equal(archived.badge.active, false);
    assert.equal(archived.badge.holders.length, 1);
    assert.equal(archived.badge.imageUrl, withImage.badge.imageUrl);
    const archivedAward = await fetch(`${baseUrl}/api/badges/${badgeId}/holders`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ discordId: '123456789012345678' })
    });
    assert.equal(archivedAward.status, 409);

    const restoreResponse = await fetch(`${baseUrl}/api/badges/${badgeId}/status`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ active: true })
    });
    assert.equal(restoreResponse.status, 200);
    const restored = await restoreResponse.json();
    assert.equal(restored.badge.active, true);
    assert.equal(restored.badge.holders.length, 1);

    const secondBadgeResponse = await fetch(`${baseUrl}/api/badges`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Second badge', emoji: '🤠' })
    });
    const secondBadge = (await secondBadgeResponse.json()).badge;
    const secondAwardResponse = await fetch(`${baseUrl}/api/badges/${secondBadge.id}/holders`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ discordId: '123456789012345678' })
    });
    assert.equal(secondAwardResponse.status, 200);
    assert.equal(members.items[0].badgeDisplayId, badgeId);
    assert.equal(discordNicknameUpdates.length, 1);

    const revokeResponse = await fetch(
      `${baseUrl}/api/badges/${badgeId}/holders/123456789012345678`,
      { method: 'DELETE', headers }
    );
    assert.equal(revokeResponse.status, 200);
    assert.deepEqual((await revokeResponse.json()).badge.holders, []);
    assert.deepEqual(discordNicknameUpdates[1], {
      discordId: '123456789012345678',
      nickname: '🤠Updated Player'
    });
    assert.equal(members.items[0].nickname, '🤠Updated Player');
    assert.equal(members.items[0].badgeDisplayId, secondBadge.id);
    assert.equal(members.items[0].badgeDisplayBaseNickname, 'Updated Player');
    const reawardResponse = await fetch(`${baseUrl}/api/badges/${badgeId}/holders`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ discordId: '123456789012345678' })
    });
    assert.equal(reawardResponse.status, 200);
    assert.equal(members.items[0].badgeDisplayId, secondBadge.id);

    const deleteResponse = await fetch(`${baseUrl}/api/badges/${badgeId}`, {
      method: 'DELETE',
      headers
    });
    assert.equal(deleteResponse.status, 200);
    assert.deepEqual(await deleteResponse.json(), { deleted: true });
    assert.deepEqual(imageOperations[3], {
      action: 'delete',
      badgeId,
      imageKey: renamedImageKey
    });
    assert.equal(badges.items.length, 1);
    const badgeAudit = audit.items.filter((event) => event.username === `badge:${badgeId}`);
    assert.deepEqual(badgeAudit.map((event) => event.action), ['badge-delete']);
    assert.equal(Object.hasOwn(badgeAudit[0].details, 'discordId'), false);
    assert.equal(Object.hasOwn(badgeAudit[0].details, 'displayName'), false);
  }, {
    badgeImageStorage
  });
});

test('badge emoji display keeps the first badge and reports names that exceed Discord limits', async () => {
  const member = {
    _id: '123456789012345678',
    discordId: '123456789012345678',
    username: 'test.player',
    nickname: 'M'.repeat(32)
  };
  const clearedMember = {
    _id: '223456789012345678',
    discordId: '223456789012345678',
    username: 'cleared.player',
    nickname: 'Cleared Player',
    badgeDisplayCleared: true
  };
  await withServer(async ({ baseUrl, password, user, badges, members, discordNicknameUpdates }) => {
    const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const login = await loginResponse.json();
    user.discordId = member.discordId;
    const headers = {
      authorization: `Bearer ${login.token}`,
      'content-type': 'application/json'
    };
    const createBadge = async (name, emoji) => {
      const response = await fetch(`${baseUrl}/api/badges`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name, emoji })
      });
      assert.equal(response.status, 201);
      return (await response.json()).badge;
    };
    const award = (badgeId, discordId = member.discordId) =>
      fetch(`${baseUrl}/api/badges/${badgeId}/holders`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ discordId })
    });

    const first = await createBadge('First badge', '🌵');
    const firstAward = await award(first.id);
    assert.equal(firstAward.status, 200);
    const firstResult = await firstAward.json();
    assert.match(firstResult.badgeDisplayWarning, /name is too long/i);
    assert.equal(members.items[0].nickname, member.nickname);
    assert.equal(members.items[0].badgeDisplayId, first.id);

    const second = await createBadge('Second badge', '🤠');
    const secondAward = await award(second.id);
    assert.equal(secondAward.status, 200);
    const secondResult = await secondAward.json();
    assert.equal(secondResult.badgeDisplayWarning, undefined);
    assert.equal(members.items[0].badgeDisplayId, first.id);
    assert.deepEqual(discordNicknameUpdates, []);

    assert.equal((await award(first.id, clearedMember.discordId)).status, 200);
    assert.equal((await award(second.id, clearedMember.discordId)).status, 200);
    assert.equal(clearedMember.badgeDisplayCleared, true);
    assert.equal(Object.hasOwn(clearedMember, 'badgeDisplayId'), false);
    assert.equal(clearedMember.nickname, 'Cleared Player');

    const invalidEmoji = await fetch(`${baseUrl}/api/badges`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Invalid emoji', emoji: '⭐🌵' })
    });
    assert.equal(invalidEmoji.status, 400);
    assert.equal(badges.items.length, 2);
  }, { memberRecords: [member, clearedMember] });
});

test('badge assignments enforce the 1,000-holder document bound', async () => {
  const badgeId = new ObjectId();
  const holders = Array.from({ length: 1000 }, (_, index) => ({
    discordId: String(200000000000000000 + index),
    displayName: `Member ${index}`,
    username: `member.${index}`,
    awardedAt: new Date(),
    awardedBy: { discordId: '', username: 'cowboy' }
  }));
  await withServer(async ({ baseUrl, password }) => {
    const device = deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab');
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'cowboy', password, ...device })
    }).then((response) => response.json());
    const response = await fetch(`${baseUrl}/api/badges/${badgeId}/holders`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${login.token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ discordId: '123456789012345678' })
    });
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /1,000-holder limit/);
  }, {
    badgeDocuments: [{
      _id: badgeId,
      name: 'Popular badge',
      nameNormalized: 'popular badge',
      description: '',
      active: true,
      holders
    }]
  });
});

test('signed sessions reject tampering and expiration', () => {
  const token = makeToken({
    sub: new ObjectId().toString(),
    ver: 4,
    deviceId: '01234567-89ab-42cd-8abc-0123456789ab',
    purpose: 'session'
  }, 'a-secret-that-is-long-enough-to-sign-test-tokens', 100, 60);
  assert.equal(readToken(token, 'a-secret-that-is-long-enough-to-sign-test-tokens', 120).ver, 4);
  assert.equal(readToken(token, 'a-secret-that-is-long-enough-to-sign-test-tokens', 161), null);
  const [header, body, signature] = token.split('.');
  const tamperedSignature = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
  assert.equal(readToken(`${header}.${body}.${tamperedSignature}`, 'a-secret-that-is-long-enough-to-sign-test-tokens', 120), null);
});

test('a later login invalidates the previously active session', async () => {
  await withServer(async ({ baseUrl, password }) => {
    const device = deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab');
    const login = async (launchId) => fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'cowboy', password, ...deviceInfo(device.deviceId, launchId) })
    });
    const first = await (await login(device.launchId)).json();
    const second = await (await login('21234567-89ab-42cd-8abc-0123456789ab')).json();
    assert.equal(typeof first.token, 'string');
    assert.equal(typeof second.token, 'string');
    const response = await fetch(`${baseUrl}/api/auth/session`, {
      headers: {
        authorization: `Bearer ${first.token}`,
        'x-app-device-id': device.deviceId,
        'x-app-launch-id': device.launchId,
        'x-app-device-name': 'Test device',
        'x-app-platform': 'win32'
      }
    });
    assert.equal(response.status, 401);
  });
});

test('sign-in and session responses expose only a validated linked Discord avatar URL', async () => {
  await withServer(async ({ baseUrl, password, user }) => {
    const device = deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab');
    const avatarUrl = 'https://cdn.discordapp.com/avatars/123456789012345678/avatar.png';
    user.discordId = '123456789012345678';
    user.discordAvatarUrl = avatarUrl;
    const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'cowboy', password, ...device })
    });
    const login = await loginResponse.json();
    assert.equal(login.avatarUrl, avatarUrl);

    const sessionHeaders = {
      authorization: `Bearer ${login.token}`,
      'x-app-device-id': device.deviceId,
      'x-app-launch-id': device.launchId,
      'x-app-device-name': device.deviceName,
      'x-app-platform': device.platform
    };
    const sessionResponse = await fetch(`${baseUrl}/api/auth/session`, { headers: sessionHeaders });
    assert.equal((await sessionResponse.json()).avatarUrl, avatarUrl);

    user.discordAvatarUrl = 'https://example.test/avatar.png';
    const invalidAvatarResponse = await fetch(`${baseUrl}/api/auth/session`, { headers: sessionHeaders });
    assert.equal((await invalidAvatarResponse.json()).avatarUrl, '');
  });
});

test('Member App sign-in uses isolated member accounts and exposes only Discord identity', async () => {
  const account = await memberAccount();
  await withServer(async ({ baseUrl, users, memberAccounts }) => {
    const loginResponse = await fetch(`${baseUrl}/api/member/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: ' MEMBER.PLAYER ',
        password: memberTemporaryPassword
      })
    });
    assert.equal(loginResponse.status, 200);
    assert.match(loginResponse.headers.get('cache-control'), /no-store/);
    const login = await loginResponse.json();
    assert.deepEqual(login.profile, {
      discordId: '123456789012345678',
      username: 'Hoedown Player',
      avatarUrl: 'https://cdn.discordapp.com/avatars/123456789012345678/avatar.png'
    });
    assert.equal(typeof login.token, 'string');
    assert.equal(Object.hasOwn(login.profile, 'region'), false);
    assert.equal(Object.hasOwn(login.profile, 'steamId'), false);
    assert.equal(memberAccounts.items[0].tokenVersion, 1);
    assert.equal(users.items.some((user) => user.username === 'member.player'), false);

    const profileResponse = await fetch(`${baseUrl}/api/member/auth/profile`, {
      headers: { authorization: `Bearer ${login.token}` }
    });
    assert.equal(profileResponse.status, 200);
    assert.deepEqual((await profileResponse.json()).profile, login.profile);

    const teamApiResponse = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { authorization: `Bearer ${login.token}` }
    });
    assert.equal(teamApiResponse.status, 401);
    const staffLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'member.player',
        password: memberTemporaryPassword,
        ...deviceInfo(
          '01234567-89ab-42cd-8abc-0123456789ab',
          '11234567-89ab-42cd-8abc-0123456789ab'
        )
      })
    });
    assert.equal(staffLogin.status, 401);

    const logout = await fetch(`${baseUrl}/api/member/auth/logout`, {
      method: 'POST',
      headers: { authorization: `Bearer ${login.token}` }
    });
    assert.equal(logout.status, 200);
    const expiredProfile = await fetch(`${baseUrl}/api/member/auth/profile`, {
      headers: { authorization: `Bearer ${login.token}` }
    });
    assert.equal(expiredProfile.status, 401);
  }, { memberAccountDocuments: [account] });
});

test('Member App past teams are event-filtered and scoped to the signed-in Discord account', async () => {
  const account = await memberAccount();
  await withServer(async ({ baseUrl, pastHoedownTeams }) => {
    const endpoint = `${baseUrl}/api/member/auth/past-teams`;
    const unauthorized = await fetch(endpoint);
    assert.equal(unauthorized.status, 401);

    const loginResponse = await fetch(`${baseUrl}/api/member/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: account.username, password: memberTemporaryPassword })
    });
    assert.equal(loginResponse.status, 200);
    const { token } = await loginResponse.json();
    const headers = { authorization: `Bearer ${token}` };

    const eventResponse = await fetch(endpoint, { headers });
    assert.equal(eventResponse.status, 200);
    assert.match(eventResponse.headers.get('cache-control'), /no-store/);
    const eventList = await eventResponse.json();
    assert.deepEqual(eventList.events.map((event) => event.id), [
      '2025-10-25',
      '2026-05-23',
      '2026-11-14'
    ]);

    const resultResponse = await fetch(`${endpoint}?eventId=2025-10-25`, { headers });
    assert.equal(resultResponse.status, 200);
    const result = await resultResponse.json();
    assert.equal(result.event.id, '2025-10-25');
    assert.deepEqual(result.teams, [{
      round: 1,
      team: 'A',
      members: ['Hoedown Player', 'Teammate']
    }]);
    assert.equal(pastHoedownTeams.lastFindFilter.eventId, '2025-10-25');
    assert.equal(pastHoedownTeams.lastFindFilter['members.discordId'], account.discordId);

    const unsupportedEvent = await fetch(`${endpoint}?eventId=not-a-hoedown`, { headers });
    assert.equal(unsupportedEvent.status, 400);
  }, {
    memberAccountDocuments: [account],
    pastHoedownTeamDocuments: [
      {
        eventId: '2025-10-25',
        round: 1,
        team: 'A',
        members: [
          { discordId: account.discordId, name: 'Hoedown Player' },
          { discordId: '234567890123456789', name: 'Teammate' }
        ]
      },
      {
        eventId: '2025-10-25',
        round: 2,
        team: 'B',
        members: [{ discordId: '234567890123456789', name: 'Another Member' }]
      }
    ]
  });
});

test('Member App forces temporary password changes before issuing a session', async () => {
  const account = await memberAccount({ mustChangePassword: true });
  await withServer(async ({ baseUrl }) => {
    const loginResponse = await fetch(`${baseUrl}/api/member/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: account.username, password: memberTemporaryPassword })
    });
    assert.equal(loginResponse.status, 200);
    const login = await loginResponse.json();
    assert.equal(login.passwordChangeRequired, true);
    assert.equal(typeof login.resetToken, 'string');
    assert.equal(Object.hasOwn(login, 'token'), false);

    const blockedProfile = await fetch(`${baseUrl}/api/member/auth/profile`, {
      headers: { authorization: `Bearer ${login.resetToken}` }
    });
    assert.equal(blockedProfile.status, 401);

    const unchangedPassword = await fetch(`${baseUrl}/api/member/auth/change-password`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${login.resetToken}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ password: memberTemporaryPassword })
    });
    assert.equal(unchangedPassword.status, 400);

    const newPassword = 'A-New-Member-Password-2026!';
    const changed = await fetch(`${baseUrl}/api/member/auth/change-password`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${login.resetToken}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ password: newPassword })
    });
    assert.equal(changed.status, 200);
    const session = await changed.json();
    assert.equal(session.passwordChanged, true);
    assert.equal(typeof session.token, 'string');
    assert.equal(session.profile.discordId, account.discordId);

    const profile = await fetch(`${baseUrl}/api/member/auth/profile`, {
      headers: { authorization: `Bearer ${session.token}` }
    });
    assert.equal(profile.status, 200);
    const oldPasswordLogin = await fetch(`${baseUrl}/api/member/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: account.username, password: memberTemporaryPassword })
    });
    assert.equal(oldPasswordLogin.status, 401);
    const newPasswordLogin = await fetch(`${baseUrl}/api/member/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: account.username, password: newPassword })
    });
    assert.equal(newPasswordLogin.status, 200);
  }, { memberAccountDocuments: [account] });
});

test('Member App appearance preferences are authenticated and account-synced', async () => {
  const account = await memberAccount();
  await withServer(async ({ baseUrl }) => {
    const unauthorized = await fetch(`${baseUrl}/api/member/auth/settings`);
    assert.equal(unauthorized.status, 401);

    const loginResponse = await fetch(`${baseUrl}/api/member/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: account.username, password: memberTemporaryPassword })
    });
    const { token } = await loginResponse.json();
    const headers = { authorization: `Bearer ${token}` };
    const defaults = await fetch(`${baseUrl}/api/member/auth/settings`, { headers });
    assert.equal(defaults.status, 200);
    assert.equal((await defaults.json()).themeColors, null);

    const colors = {
      background: '#101413',
      surface: '#171d19',
      accent: '#a8863b',
      accentText: '#f0d58f',
      text: '#f2f5ef',
      muted: '#a5aea6',
      border: '#536044'
    };
    const saved = await fetch(`${baseUrl}/api/member/auth/settings/theme-colors`, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ colors })
    });
    assert.equal(saved.status, 200);
    assert.deepEqual((await saved.json()).themeColors, colors);
    assert.deepEqual(account.settings.themeColors, colors);

    const invalid = await fetch(`${baseUrl}/api/member/auth/settings/theme-colors`, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ colors: { ...colors, accent: 'gold' } })
    });
    assert.equal(invalid.status, 400);
    assert.deepEqual(account.settings.themeColors, colors);

    const reset = await fetch(`${baseUrl}/api/member/auth/settings/theme-colors`, {
      method: 'DELETE',
      headers
    });
    assert.equal(reset.status, 200);
    assert.equal((await reset.json()).themeColors, null);
    assert.equal(account.settings.themeColors, undefined);
  }, { memberAccountDocuments: [account] });
});

test('Member App profile settings update only the signed-in member roster fields', async () => {
  const account = await memberAccount();
  const member = {
    _id: account.discordId,
    discordId: account.discordId,
    username: 'test.player',
    nickname: 'Test Player',
    region: 'East',
    steamId: 'old-steam-id',
    streamLink: 'https://example.test/old',
    gender: 'not exposed'
  };
  await withServer(async ({ baseUrl, members }) => {
    const unauthorized = await fetch(`${baseUrl}/api/member/auth/settings/profile`);
    assert.equal(unauthorized.status, 401);

    const loginResponse = await fetch(`${baseUrl}/api/member/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: account.username, password: memberTemporaryPassword })
    });
    const { token } = await loginResponse.json();
    const headers = { authorization: `Bearer ${token}` };
    const profileResponse = await fetch(`${baseUrl}/api/member/auth/settings/profile`, { headers });
    assert.equal(profileResponse.status, 200);
    assert.deepEqual((await profileResponse.json()).profile, {
      region: 'East',
      steamId: 'old-steam-id',
      streamLink: 'https://example.test/old'
    });

    const updates = {
      region: 'West',
      steamId: 'new-steam-id',
      streamLink: 'https://twitch.tv/test-player'
    };
    const saved = await fetch(`${baseUrl}/api/member/auth/settings/profile`, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(updates)
    });
    assert.equal(saved.status, 200);
    assert.deepEqual((await saved.json()).profile, updates);
    assert.deepEqual({
      region: member.region,
      steamId: member.steamId,
      streamLink: member.streamLink,
      gender: member.gender
    }, { ...updates, gender: 'not exposed' });

    const invalidUrl = await fetch(`${baseUrl}/api/member/auth/settings/profile`, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ ...updates, streamLink: 'ftp://example.test/player' })
    });
    assert.equal(invalidUrl.status, 400);
    assert.deepEqual({
      region: member.region,
      steamId: member.steamId,
      streamLink: member.streamLink
    }, updates);

    const forbiddenField = await fetch(`${baseUrl}/api/member/auth/settings/profile`, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ ...updates, discordId: '123456789012345679' })
    });
    assert.equal(forbiddenField.status, 400);
  }, { memberAccountDocuments: [account], memberRecords: [member] });
});

test('Member App can select only an earned badge and clear its Discord nickname emoji', async () => {
  const account = await memberAccount();
  const discordId = account.discordId;
  const firstBadgeId = new ObjectId();
  const secondBadgeId = new ObjectId();
  const member = {
    _id: discordId,
    discordId,
    username: 'test.player',
    nickname: '⭐ Test Player',
    badgeDisplayId: firstBadgeId.toString()
  };
  await withServer(async ({ baseUrl, members, discordNicknameUpdates }) => {
    const unauthorized = await fetch(`${baseUrl}/api/member/auth/settings/badges`);
    assert.equal(unauthorized.status, 401);

    const loginResponse = await fetch(`${baseUrl}/api/member/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: account.username, password: memberTemporaryPassword })
    });
    const { token } = await loginResponse.json();
    const headers = {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json'
    };
    const settings = await fetch(`${baseUrl}/api/member/auth/settings/badges`, {
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(settings.status, 200);
    assert.deepEqual(await settings.json(), {
      selectedBadgeId: firstBadgeId.toString(),
      badges: [
        { id: firstBadgeId.toString(), name: 'Hoedown Helper', emoji: '⭐' },
        { id: secondBadgeId.toString(), name: 'Community Star', emoji: '🤠' }
      ]
    });

    const selectBadge = async (badgeId) => fetch(`${baseUrl}/api/member/auth/settings/badges`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ badgeId })
    });
    const selected = await selectBadge(secondBadgeId.toString());
    assert.equal(selected.status, 200);
    assert.deepEqual(await selected.json(), {
      selectedBadgeId: secondBadgeId.toString(),
      nickname: '🤠Test Player'
    });
    assert.equal(member.nickname, '🤠Test Player');
    assert.equal(member.badgeDisplayBaseNickname, 'Test Player');
    assert.equal(Object.hasOwn(member, 'badgeDisplayCleared'), false);
    assert.deepEqual(discordNicknameUpdates, [{
      discordId,
      nickname: '🤠Test Player'
    }]);

    const unearned = await selectBadge(new ObjectId().toString());
    assert.equal(unearned.status, 404);
    assert.equal(member.badgeDisplayId, secondBadgeId.toString());

    member.badgeDisplayBaseNickname = 'N'.repeat(32);
    const tooLong = await selectBadge(firstBadgeId.toString());
    assert.equal(tooLong.status, 400);
    assert.match((await tooLong.json()).error, /32-character nickname limit/);
    assert.equal(member.badgeDisplayId, secondBadgeId.toString());
    assert.equal(discordNicknameUpdates.length, 1);

    const cleared = await selectBadge(null);
    assert.equal(cleared.status, 200);
    assert.deepEqual(await cleared.json(), {
      selectedBadgeId: null,
      nickname: 'N'.repeat(32)
    });
    assert.equal(member.nickname, 'N'.repeat(32));
    assert.equal(Object.hasOwn(member, 'badgeDisplayId'), false);
    assert.equal(Object.hasOwn(member, 'badgeDisplayBaseNickname'), false);
    assert.equal(member.badgeDisplayCleared, true);
    assert.equal(discordNicknameUpdates.length, 2);
  }, {
    memberAccountDocuments: [account],
    memberRecords: [member],
    badgeDocuments: [
      {
        _id: firstBadgeId,
        name: 'Hoedown Helper',
        emoji: '⭐',
        holders: [{ discordId }]
      },
      {
        _id: secondBadgeId,
        name: 'Community Star',
        emoji: '🤠',
        holders: [{ discordId }]
      }
    ]
  });
});

test('Member App password updates verify the current password and rotate the session', async () => {
  const account = await memberAccount();
  await withServer(async ({ baseUrl }) => {
    const loginResponse = await fetch(`${baseUrl}/api/member/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: account.username, password: memberTemporaryPassword })
    });
    const { token: oldToken } = await loginResponse.json();
    const wrongPassword = await fetch(`${baseUrl}/api/member/auth/update-password`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${oldToken}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        currentPassword: 'Not-The-Current-Password',
        password: 'A-New-Member-Password-2026!'
      })
    });
    assert.equal(wrongPassword.status, 401);

    const newPassword = 'A-New-Member-Password-2026!';
    const changed = await fetch(`${baseUrl}/api/member/auth/update-password`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${oldToken}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ currentPassword: memberTemporaryPassword, password: newPassword })
    });
    assert.equal(changed.status, 200);
    const result = await changed.json();
    assert.equal(result.passwordChanged, true);
    assert.equal(typeof result.token, 'string');

    const oldSession = await fetch(`${baseUrl}/api/member/auth/profile`, {
      headers: { authorization: `Bearer ${oldToken}` }
    });
    assert.equal(oldSession.status, 401);
    const newSession = await fetch(`${baseUrl}/api/member/auth/profile`, {
      headers: { authorization: `Bearer ${result.token}` }
    });
    assert.equal(newSession.status, 200);
    const oldPasswordLogin = await fetch(`${baseUrl}/api/member/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: account.username, password: memberTemporaryPassword })
    });
    assert.equal(oldPasswordLogin.status, 401);
  }, { memberAccountDocuments: [account] });
});

test('Tic-Tac-Toe lobbies start spectators, enforce role and capacity limits, and clean up empty rooms', async () => {
  const accounts = await Promise.all([
    memberAccount({ username: 'member.one', discordUsername: 'Player One' }),
    memberAccount({
      username: 'member.two',
      discordId: '123456789012345679',
      discordUsername: 'Player Two'
    }),
    memberAccount({
      username: 'member.three',
      discordId: '123456789012345680',
      discordUsername: 'Player Three'
    }),
    memberAccount({
      username: 'member.four',
      discordId: '123456789012345681',
      discordUsername: 'Player Four'
    })
  ]);
  await withServer(async ({ baseUrl, memberTicTacToeLobbies }) => {
    const signIn = async (account) => {
      const response = await fetch(`${baseUrl}/api/member/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: account.username, password: memberTemporaryPassword })
      });
      assert.equal(response.status, 200);
      return (await response.json()).token;
    };
    const [hostToken, secondToken, thirdToken, fourthToken] = await Promise.all(accounts.map(signIn));
    const auth = (token, contentType = false) => ({
      authorization: `Bearer ${token}`,
      ...(contentType ? { 'content-type': 'application/json' } : {})
    });
    const unauthorized = await fetch(`${baseUrl}/api/member/games/tictactoe/lobbies`, { method: 'POST' });
    assert.equal(unauthorized.status, 401);

    const createdResponse = await fetch(`${baseUrl}/api/member/games/tictactoe/lobbies`, {
      method: 'POST',
      headers: auth(hostToken),
      body: '{}'
    });
    assert.equal(createdResponse.status, 200);
    const created = (await createdResponse.json()).lobby;
    assert.match(created.code, /^[A-HJ-NP-Z2-9]{6}$/);
    assert.equal(created.status, 'waiting');
    assert.equal(created.participants[0].role, 'spectator');
    assert.equal(created.participants[0].mark, null);
    assert.equal(created.participants[0].isYou, true);
    assert.equal(created.participants[0].username, 'Player One');
    assert.equal(created.participants[0].avatarUrl, accounts[0].discordAvatarUrl);
    assert.equal(Date.parse(created.expiresAt) - Date.parse(created.createdAt), 5 * 60 * 1000);

    const streamResponse = await fetch(
      `${baseUrl}/api/member/games/tictactoe/lobbies/${created.code}/stream`,
      { headers: auth(hostToken) }
    );
    assert.equal(streamResponse.status, 200);
    assert.match(streamResponse.headers.get('content-type'), /text\/event-stream/);
    const streamReader = streamResponse.body.getReader();
    const streamDecoder = new TextDecoder();
    let streamBuffer = '';
    const readLobbyStreamEvent = async () => {
      while (true) {
        const boundary = streamBuffer.indexOf('\n\n');
        if (boundary !== -1) {
          const event = streamBuffer.slice(0, boundary);
          streamBuffer = streamBuffer.slice(boundary + 2);
          const data = event.split('\n').find((line) => line.startsWith('data: '));
          assert.ok(data, 'SSE lobby event includes a data field.');
          return JSON.parse(data.slice(6));
        }
        const { done, value } = await streamReader.read();
        assert.equal(done, false, 'SSE connection stays open for lobby updates.');
        streamBuffer += streamDecoder.decode(value, { stream: true });
      }
    };
    const initialStreamLobby = await readLobbyStreamEvent();
    assert.equal(initialStreamLobby.code, created.code);
    assert.equal(initialStreamLobby.lobby.version, created.version);
    const outsiderStream = await fetch(
      `${baseUrl}/api/member/games/tictactoe/lobbies/${created.code}/stream`,
      { headers: auth(fourthToken) }
    );
    assert.equal(outsiderStream.status, 403);

    const secondJoinedResponse = await fetch(
      `${baseUrl}/api/member/games/tictactoe/lobbies/${created.code}/join`,
      { method: 'POST', headers: auth(secondToken) }
    );
    assert.equal(secondJoinedResponse.status, 200);
    const secondJoined = (await secondJoinedResponse.json()).lobby;
    assert.equal(secondJoined.status, 'waiting');
    assert.equal(secondJoined.participants[1].role, 'spectator');
    assert.equal(secondJoined.participants[1].avatarUrl, accounts[1].discordAvatarUrl);
    const pushedJoin = await readLobbyStreamEvent();
    assert.equal(pushedJoin.lobby.version, secondJoined.version);
    assert.equal(pushedJoin.lobby.participants.length, 2);
    await streamReader.cancel();

    const thirdJoinedResponse = await fetch(
      `${baseUrl}/api/member/games/tictactoe/lobbies/${created.code}/join`,
      { method: 'POST', headers: auth(thirdToken) }
    );
    assert.equal(thirdJoinedResponse.status, 200);
    const thirdJoined = (await thirdJoinedResponse.json()).lobby;
    assert.equal(thirdJoined.participants.length, 3);
    assert.equal(thirdJoined.participants[2].role, 'spectator');

    const setRole = async (token, role) => fetch(
      `${baseUrl}/api/member/games/tictactoe/lobbies/${created.code}/role`,
      { method: 'POST', headers: auth(token, true), body: JSON.stringify({ role }) }
    );
    const chooseX = await setRole(hostToken, 'X');
    assert.equal(chooseX.status, 200);
    const hostAsX = (await chooseX.json()).lobby;
    assert.equal(hostAsX.status, 'waiting');
    assert.equal(hostAsX.currentTurn, null);
    assert.equal(hostAsX.participants[0].mark, 'X');

    const chooseO = await setRole(secondToken, 'O');
    assert.equal(chooseO.status, 200);
    const gameStart = (await chooseO.json()).lobby;
    assert.equal(gameStart.status, 'playing');
    assert.equal(gameStart.currentTurn, 'X');
    assert.equal(gameStart.participants[1].mark, 'O');

    const occupiedMark = await setRole(thirdToken, 'X');
    assert.equal(occupiedMark.status, 409);
    const invalidRole = await setRole(hostToken, 'S');
    assert.equal(invalidRole.status, 400);

    const resetBeforeFinish = await fetch(
      `${baseUrl}/api/member/games/tictactoe/lobbies/${created.code}/reset`,
      { method: 'POST', headers: auth(hostToken) }
    );
    assert.equal(resetBeforeFinish.status, 409);

    const spectatorMove = await fetch(
      `${baseUrl}/api/member/games/tictactoe/lobbies/${created.code}/moves`,
      {
        method: 'POST',
        headers: auth(thirdToken, true),
        body: JSON.stringify({ cell: 0 })
      }
    );
    assert.equal(spectatorMove.status, 403);
    const invalidMove = await fetch(
      `${baseUrl}/api/member/games/tictactoe/lobbies/${created.code}/moves`,
      {
        method: 'POST',
        headers: auth(hostToken, true),
        body: JSON.stringify({ cell: 9 })
      }
    );
    assert.equal(invalidMove.status, 400);

    let game = gameStart;
    const makeMove = async (token, cell) => {
      const response = await fetch(
        `${baseUrl}/api/member/games/tictactoe/lobbies/${created.code}/moves`,
        {
          method: 'POST',
          headers: auth(token, true),
          body: JSON.stringify({ cell })
        }
      );
      assert.equal(response.status, 200);
      game = (await response.json()).lobby;
    };
    const wrongTurn = await fetch(
      `${baseUrl}/api/member/games/tictactoe/lobbies/${created.code}/moves`,
      {
        method: 'POST',
        headers: auth(secondToken, true),
        body: JSON.stringify({ cell: 0 })
      }
    );
    assert.equal(wrongTurn.status, 409);
    await makeMove(hostToken, 0);
    await makeMove(secondToken, 3);
    await makeMove(hostToken, 1);
    await makeMove(secondToken, 4);
    await makeMove(hostToken, 2);
    assert.equal(game.status, 'finished');
    assert.equal(game.winner, 'X');
    assert.deepEqual(game.winningLine, [0, 1, 2]);

    const resetGame = await fetch(
      `${baseUrl}/api/member/games/tictactoe/lobbies/${created.code}/reset`,
      { method: 'POST', headers: auth(hostToken) }
    );
    assert.equal(resetGame.status, 200);
    game = (await resetGame.json()).lobby;
    assert.equal(game.status, 'playing');
    assert.equal(game.currentTurn, 'X');
    assert.equal(game.winner, null);
    assert.deepEqual(game.board, Array(9).fill(null));

    const hostToSpectator = await setRole(hostToken, 'spectator');
    assert.equal(hostToSpectator.status, 200);
    const waitingForX = (await hostToSpectator.json()).lobby;
    assert.equal(waitingForX.status, 'waiting');
    assert.equal(waitingForX.currentTurn, null);
    assert.equal(waitingForX.participants.find((participant) => participant.isYou).role, 'spectator');

    const thirdClaimsX = await setRole(thirdToken, 'X');
    assert.equal(thirdClaimsX.status, 200);
    assert.equal((await thirdClaimsX.json()).lobby.status, 'playing');
    assert.equal((await setRole(hostToken, 'X')).status, 409);
    assert.equal((await setRole(hostToken, 'O')).status, 409);

    const fourthJoin = await fetch(
      `${baseUrl}/api/member/games/tictactoe/lobbies/${created.code}/join`,
      { method: 'POST', headers: auth(fourthToken) }
    );
    assert.equal(fourthJoin.status, 409);

    const reconnectResponse = await fetch(`${baseUrl}/api/member/games/tictactoe/my-lobby/rejoin`, {
      method: 'POST',
      headers: auth(secondToken)
    });
    assert.equal(reconnectResponse.status, 200);
    const rejoined = (await reconnectResponse.json()).lobby;
    assert.equal(rejoined.code, created.code);
    assert.equal(rejoined.participants.find((participant) => participant.isYou).role, 'spectator');
    assert.equal(rejoined.status, 'waiting');
    assert.deepEqual(rejoined.board, Array(9).fill(null));

    const secondReclaimsO = await setRole(secondToken, 'O');
    assert.equal(secondReclaimsO.status, 200);
    assert.equal((await secondReclaimsO.json()).lobby.status, 'playing');

    const joinAgain = await fetch(
      `${baseUrl}/api/member/games/tictactoe/lobbies/${created.code}/join`,
      { method: 'POST', headers: auth(thirdToken) }
    );
    assert.equal(joinAgain.status, 200);
    const joinedAgain = (await joinAgain.json()).lobby;
    assert.equal(joinedAgain.participants.find((participant) => participant.isYou).role, 'spectator');
    assert.equal(joinedAgain.status, 'waiting');
    const thirdReclaimsX = await setRole(thirdToken, 'X');
    assert.equal(thirdReclaimsX.status, 200);
    assert.equal((await thirdReclaimsX.json()).lobby.status, 'playing');

    const leavePlayer = await fetch(
      `${baseUrl}/api/member/games/tictactoe/lobbies/${created.code}/leave`,
      { method: 'POST', headers: auth(thirdToken) }
    );
    assert.equal(leavePlayer.status, 200);
    assert.equal((await leavePlayer.json()).lobby, null);
    const waiting = memberTicTacToeLobbies.items[0];
    assert.equal(waiting.participants.length, 2);
    assert.equal(waiting.status, 'waiting');
    assert.equal(waiting.currentTurn, null);
    assert.deepEqual(waiting.board, Array(9).fill(null));
    assert.equal(waiting.participants.filter((participant) => participant.role === 'player').length, 1);
    assert.equal(waiting.participants.filter((participant) => participant.role === 'spectator').length, 1);

    const leaveSpectator = await fetch(
      `${baseUrl}/api/member/games/tictactoe/lobbies/${created.code}/leave`,
      { method: 'POST', headers: auth(hostToken) }
    );
    assert.equal(leaveSpectator.status, 200);
    assert.equal((await leaveSpectator.json()).lobby, null);
    assert.equal(memberTicTacToeLobbies.items[0].participants.length, 1);
    assert.equal(memberTicTacToeLobbies.items[0].participants[0].role, 'player');

    const leaveSecond = await fetch(
      `${baseUrl}/api/member/games/tictactoe/lobbies/${created.code}/leave`,
      { method: 'POST', headers: auth(secondToken) }
    );
    assert.equal(leaveSecond.status, 200);
    assert.equal((await leaveSecond.json()).lobby, null);
    assert.equal(memberTicTacToeLobbies.items.length, 0);
    const noReconnection = await fetch(`${baseUrl}/api/member/games/tictactoe/my-lobby`, {
      headers: auth(hostToken)
    });
    assert.equal((await noReconnection.json()).lobby, null);
  }, { memberAccountDocuments: accounts });
});

test('Team App reviews Bingo suggestions and manages the shared prompt pool', async () => {
  const suggestions = ['approve this prompt', 'deny this prompt', 'delay this prompt'].map(
    (suggestion, index) => ({
      _id: new ObjectId(),
      suggestion,
      submittedBy: { discordId: `12345678901234567${index}`, username: `member-${index}` },
      guildId: null,
      submittedAt: new Date(Date.now() - index * 1000)
    })
  );
  const suggestionIds = suggestions.map((suggestion) => suggestion._id.toHexString());
  const promptDocuments = [
    { _id: new ObjectId(), normalizedText: 'prompt-1', text: 'Existing one', active: true },
    { _id: new ObjectId(), normalizedText: 'prompt-4', text: 'Existing four', active: false }
  ];
  await withServer(async ({
    baseUrl,
    password,
    user,
    bingoCardSuggestions,
    bingoCardDenials,
    bingoCardDelays,
    memberBingoPrompts
  }) => {
    user.discordId = '123456789012345678';
    const device = deviceInfo(
      '01234567-89ab-42cd-8abc-0123456789ab',
      '11234567-89ab-42cd-8abc-0123456789ab'
    );
    const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'cowboy', password, ...device })
    });
    const login = await loginResponse.json();
    const headers = {
      authorization: `Bearer ${login.token}`,
      'content-type': 'application/json'
    };

    const unauthorized = await fetch(`${baseUrl}/api/bingo/cards`);
    assert.equal(unauthorized.status, 401);

    const listing = await fetch(`${baseUrl}/api/bingo/cards`, { headers });
    assert.equal(listing.status, 200);
    const initialData = await listing.json();
    assert.deepEqual(initialData.suggestions.map((item) => item.suggestion), [
      'approve this prompt',
      'deny this prompt',
      'delay this prompt'
    ]);
    assert.equal(initialData.prompts.length, 2);

    const approve = await fetch(
      `${baseUrl}/api/bingo/suggestions/${suggestionIds[0]}/review`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ decision: 'approve' })
      }
    );
    assert.equal(approve.status, 200);
    assert.deepEqual(await approve.json(), {
      decision: 'approve',
      promptNormalizedText: 'prompt-5'
    });
    const approvedPrompt = memberBingoPrompts.items.find((prompt) =>
      prompt.normalizedText === 'prompt-5');
    assert.equal(approvedPrompt.text, 'approve this prompt');
    assert.equal(approvedPrompt.active, true);
    assert.equal(approvedPrompt.createdBy.username, 'cowboy');
    assert.equal(bingoCardSuggestions.items.length, 2);

    const deny = await fetch(
      `${baseUrl}/api/bingo/suggestions/${suggestionIds[1]}/review`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ decision: 'deny' })
      }
    );
    assert.equal(deny.status, 200);
    assert.equal(bingoCardDenials.items[0].suggestion, 'deny this prompt');
    assert.equal(bingoCardDenials.items[0].reviewedBy.username, 'cowboy');
    assert.equal(bingoCardSuggestions.items.length, 1);

    const delay = await fetch(
      `${baseUrl}/api/bingo/suggestions/${suggestionIds[2]}/review`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ decision: 'delay' })
      }
    );
    assert.equal(delay.status, 200);
    assert.equal(bingoCardDelays.items[0].suggestion, 'delay this prompt');
    assert.equal(bingoCardSuggestions.items.length, 0);

    const invalidPrompt = await fetch(`${baseUrl}/api/bingo/prompts`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: '   ' })
    });
    assert.equal(invalidPrompt.status, 400);

    const createdResponse = await fetch(`${baseUrl}/api/bingo/prompts`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: '  A new   manually added prompt  ' })
    });
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();
    assert.equal(created.prompt.normalizedText, 'prompt-6');
    assert.equal(created.prompt.text, 'A new manually added prompt');
    assert.equal(created.prompt.active, true);

    const updatedResponse = await fetch(`${baseUrl}/api/bingo/prompts/${created.prompt.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ text: 'Updated prompt', active: false })
    });
    assert.equal(updatedResponse.status, 200);
    const updated = await updatedResponse.json();
    assert.equal(updated.prompt.normalizedText, 'prompt-6');
    assert.equal(updated.prompt.text, 'Updated prompt');
    assert.equal(updated.prompt.active, false);

    const deletedResponse = await fetch(`${baseUrl}/api/bingo/prompts/${created.prompt.id}`, {
      method: 'DELETE',
      headers
    });
    assert.equal(deletedResponse.status, 200);
    assert.equal(memberBingoPrompts.items.some((prompt) => prompt._id.equals(
      new ObjectId(created.prompt.id)
    )), false);
  }, {
    bingoCardSuggestions: suggestions,
    bingoPrompts: promptDocuments
  });
});

test('Custom Bingo shares one active lobby and archives completed cards', async () => {
  const accounts = await Promise.all([
    memberAccount({ username: 'bingo.one', discordUsername: 'Bingo One' }),
    memberAccount({
      username: 'bingo.two',
      discordId: '123456789012345679',
      discordUsername: 'Bingo Two'
    }),
    memberAccount({
      username: 'bingo.outsider',
      discordId: '123456789012345680',
      discordUsername: 'Bingo Outsider'
    })
  ]);
  const bingoPrompts = Array.from({ length: 24 }, (_, index) => ({
    normalizedText: `prompt-${index + 1}`,
    text: `Bingo prompt ${index + 1}`,
    active: true
  }));
  await withServer(async ({
    baseUrl,
    memberBingoLobbies,
    memberBingoPlayers,
    memberBingoCardHistory,
    memberGameResults
  }) => {
    const signIn = async (account) => {
      const response = await fetch(`${baseUrl}/api/member/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: account.username, password: memberTemporaryPassword })
      });
      assert.equal(response.status, 200);
      return (await response.json()).token;
    };
    const [hostToken, secondToken, outsiderToken] = await Promise.all(accounts.map(signIn));
    const auth = (token, contentType = false) => ({
      authorization: `Bearer ${token}`,
      ...(contentType ? { 'content-type': 'application/json' } : {})
    });
    const createCard = (token) => fetch(`${baseUrl}/api/member/games/bingo/lobbies`, {
      method: 'POST',
      headers: auth(token)
    });
    const createdResponse = await createCard(hostToken);
    assert.equal(createdResponse.status, 200);
    const created = (await createdResponse.json()).lobby;
    const secondCardResponse = await createCard(secondToken);
    assert.equal(secondCardResponse.status, 200);
    const secondCard = (await secondCardResponse.json()).lobby;
    assert.equal(secondCard.code, created.code);
    assert.equal(memberBingoLobbies.items.length, 1);
    assert.equal(memberBingoPlayers.items.length, 2);
    assert.equal(created.status, 'playing');
    assert.equal(created.playerCount, 0);
    assert.equal(created.myCard.cells.length, 25);
    assert.equal(created.myCard.cells[12], 'FREE');
    assert.equal(created.myCard.marks[12], true);
    assert.equal(created.myCard.markedAt.length, 25);
    assert.equal(created.myCard.markedAt[12], null);
    assert.equal(created.myWins, 0);

    const streamResponse = await fetch(
      `${baseUrl}/api/member/games/bingo/lobbies/${created.code}/stream`,
      { headers: auth(hostToken) }
    );
    assert.equal(streamResponse.status, 200);
    assert.match(streamResponse.headers.get('content-type'), /text\/event-stream/);
    const streamReader = streamResponse.body.getReader();
    const streamDecoder = new TextDecoder();
    let streamBuffer = '';
    const readStreamEvent = async () => {
      while (true) {
        const boundary = streamBuffer.indexOf('\n\n');
        if (boundary !== -1) {
          const event = streamBuffer.slice(0, boundary);
          streamBuffer = streamBuffer.slice(boundary + 2);
          return JSON.parse(event.split('\n').find((line) => line.startsWith('data: ')).slice(6));
        }
        const { done, value } = await streamReader.read();
        assert.equal(done, false);
        streamBuffer += streamDecoder.decode(value, { stream: true });
      }
    };
    const initialEvent = await readStreamEvent();
    assert.equal(initialEvent.code, created.code);
    assert.equal(initialEvent.lobby.playerCount, 1);
    assert.equal(initialEvent.lobby.players[0].isYou, true);

    const secondStreamResponse = await fetch(
      `${baseUrl}/api/member/games/bingo/lobbies/${created.code}/stream`,
      { headers: auth(secondToken) }
    );
    assert.equal(secondStreamResponse.status, 200);
    const secondStreamReader = secondStreamResponse.body.getReader();
    const secondStreamDecoder = new TextDecoder();
    let secondStreamBuffer = '';
    const readSecondStreamEvent = async () => {
      while (true) {
        const boundary = secondStreamBuffer.indexOf('\n\n');
        if (boundary !== -1) {
          const event = secondStreamBuffer.slice(0, boundary);
          secondStreamBuffer = secondStreamBuffer.slice(boundary + 2);
          return JSON.parse(event.split('\n').find((line) => line.startsWith('data: ')).slice(6));
        }
        const { done, value } = await secondStreamReader.read();
        assert.equal(done, false);
        secondStreamBuffer += secondStreamDecoder.decode(value, { stream: true });
      }
    };
    const secondInitialEvent = await readSecondStreamEvent();
    assert.equal(secondInitialEvent.lobby.playerCount, 2);
    const liveJoinEvent = await readStreamEvent();
    assert.equal(liveJoinEvent.lobby.playerCount, 2);
    assert.equal(liveJoinEvent.lobby.players.length, 2);
    const forbiddenRead = await fetch(
      `${baseUrl}/api/member/games/bingo/lobbies/${created.code}`,
      { headers: auth(outsiderToken) }
    );
    assert.equal(forbiddenRead.status, 403);

    const mark = async (token, code, cell) => fetch(
      `${baseUrl}/api/member/games/bingo/lobbies/${code}/marks`,
      {
        method: 'POST',
        headers: auth(token, true),
        body: JSON.stringify({ cell })
      }
    );
    const freeMark = await mark(hostToken, created.code, 12);
    assert.equal(freeMark.status, 400);
    const firstMark = await mark(hostToken, created.code, 0);
    assert.equal(firstMark.status, 200);
    const firstMarkLobby = (await firstMark.json()).lobby;
    assert.equal(firstMarkLobby.myCard.marks[0], true);
    assert.ok(firstMarkLobby.myCard.markedAt[0]);
    const liveMarkEvent = await readStreamEvent();
    assert.equal(liveMarkEvent.lobby.myCard.marks[0], true);
    const unmark = await mark(hostToken, created.code, 0);
    assert.equal(unmark.status, 200);
    const unmarkedLobby = (await unmark.json()).lobby;
    assert.equal(unmarkedLobby.myCard.marks[0], false);
    assert.equal(unmarkedLobby.myCard.markedAt[0], null);

    let completed;
    for (const cell of [0, 1, 2, 3, 4]) completed = await mark(hostToken, created.code, cell);
    assert.equal(completed.status, 200);
    let hostLobby = (await completed.json()).lobby;
    assert.equal(hostLobby.myWins, 1);
    assert.equal(hostLobby.myCard.generation, 1);
    assert.equal(hostLobby.playerCount, 2);
    assert.ok(hostLobby.lastBingo.completedAt);
    assert.equal(memberBingoLobbies.items.length, 1);
    const archivedWin = memberBingoCardHistory.items.find((item) =>
      item.accountId.equals(accounts[0]._id) && item.outcome === 'win');
    assert.ok(archivedWin);
    assert.deepEqual(archivedWin.winningLine, [0, 1, 2, 3, 4]);
    assert.deepEqual(archivedWin.marks.slice(0, 5), [true, true, true, true, true]);
    assert.equal(archivedWin.cells.length, 25);
    assert.ok(archivedWin.markedAt[4] instanceof Date);
    assert.equal(archivedWin.cardGeneration, 1);
    assert.equal((await memberGameResults.find({
      gameType: 'bingo',
      accountId: accounts[0]._id,
      outcome: 'win'
    }).toArray()).length, 1);

    let secondLobby;
    for (const cell of [0, 1, 2, 3, 4]) {
      const response = await mark(secondToken, created.code, cell);
      assert.equal(response.status, 200);
      secondLobby = (await response.json()).lobby;
    }
    const savedMarkResponse = await mark(secondToken, created.code, 6);
    assert.equal(savedMarkResponse.status, 200);
    secondLobby = (await savedMarkResponse.json()).lobby;
    assert.equal(secondLobby.myCard.marks[6], true);
    const hostRefresh = await fetch(
      `${baseUrl}/api/member/games/bingo/lobbies/${created.code}`,
      { headers: auth(hostToken) }
    );
    hostLobby = (await hostRefresh.json()).lobby;
    assert.equal(hostLobby.myWins, 1);
    assert.equal(hostLobby.players.find((player) => player.username === 'Bingo Two').wins, 1);

    await secondStreamReader.cancel();
    let activeRosterAfterClose;
    for (let index = 0; index < 20; index += 1) {
      activeRosterAfterClose = await readStreamEvent();
      if (activeRosterAfterClose.lobby.playerCount === 1) break;
    }
    assert.equal(activeRosterAfterClose.lobby.playerCount, 1);
    const savedSecondCardResponse = await fetch(
      `${baseUrl}/api/member/games/bingo/my-lobby`,
      { headers: auth(secondToken) }
    );
    assert.equal(savedSecondCardResponse.status, 200);
    const savedSecondCard = (await savedSecondCardResponse.json()).lobby;
    assert.deepEqual(savedSecondCard.myCard.cells, secondLobby.myCard.cells);
    assert.deepEqual(savedSecondCard.myCard.marks, secondLobby.myCard.marks);
    assert.equal(savedSecondCard.playerCount, 1);
    assert.equal(memberBingoPlayers.items.length, 2);
    await streamReader.cancel();
  }, { memberAccountDocuments: accounts, bingoPrompts });
});

test('Custom Bingo manual resets use a one-hour cooldown that natural wins do not bypass', async () => {
  const account = await memberAccount({ username: 'bingo.reset' });
  const bingoPrompts = Array.from({ length: 24 }, (_, index) => ({
    normalizedText: `reset-prompt-${index + 1}`,
    text: `Reset prompt ${index + 1}`,
    active: true
  }));
  await withServer(async ({ baseUrl, memberBingoCardHistory, memberGameResults }) => {
    const login = await fetch(`${baseUrl}/api/member/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: account.username, password: memberTemporaryPassword })
    });
    const { token } = await login.json();
    const auth = { authorization: `Bearer ${token}` };
    const createdResponse = await fetch(`${baseUrl}/api/member/games/bingo/lobbies`, {
      method: 'POST',
      headers: auth
    });
    const created = (await createdResponse.json()).lobby;
    const reset = () => fetch(
      `${baseUrl}/api/member/games/bingo/lobbies/${created.code}/reset`,
      { method: 'POST', headers: auth }
    );
    const firstReset = await reset();
    assert.equal(firstReset.status, 200);
    let lobby = (await firstReset.json()).lobby;
    assert.equal(lobby.myCard.generation, 1);
    assert.equal(lobby.myCard.marks.filter(Boolean).length, 1);
    const resetAvailableAt = lobby.myCard.resetAvailableAt;
    const resetCard = memberBingoCardHistory.items.find((item) => item.outcome === 'reset');
    assert.ok(resetCard);
    assert.equal(resetCard.cardGeneration, 1);
    assert.equal(resetCard.marks.filter(Boolean).length, 1);
    assert.equal(
      Date.parse(lobby.myCard.resetAvailableAt) - resetCard.completedAt.getTime(),
      60 * 60 * 1000
    );
    const cooldownResponse = await reset();
    assert.equal(cooldownResponse.status, 429);

    const mark = async (cell) => fetch(
      `${baseUrl}/api/member/games/bingo/lobbies/${created.code}/marks`,
      {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/json' },
        body: JSON.stringify({ cell })
      }
    );
    for (const cell of [0, 1, 2, 3, 4]) {
      const response = await mark(cell);
      assert.equal(response.status, 200);
      lobby = (await response.json()).lobby;
    }
    assert.equal(lobby.myWins, 1);
    assert.equal(lobby.myCard.generation, 2);
    assert.equal(lobby.myCard.resetAvailableAt, resetAvailableAt);
    assert.equal((await reset()).status, 429);
    assert.equal((await memberGameResults.find({
      gameType: 'bingo',
      accountId: account._id,
      outcome: 'win'
    }).toArray()).length, 1);
  }, { memberAccountDocuments: [account], bingoPrompts });
});

test('Custom Bingo keeps the active card when archiving a reset fails', async () => {
  const account = await memberAccount({ username: 'bingo.archive-failure' });
  const bingoPrompts = Array.from({ length: 24 }, (_, index) => ({
    normalizedText: `archive-failure-prompt-${index + 1}`,
    text: `Archive failure prompt ${index + 1}`,
    active: true
  }));
  await withServer(async ({ baseUrl, memberBingoPlayers, memberBingoCardHistory }) => {
    const login = await fetch(`${baseUrl}/api/member/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: account.username, password: memberTemporaryPassword })
    });
    assert.equal(login.status, 200);
    const { token } = await login.json();
    const auth = { authorization: `Bearer ${token}` };
    const created = await fetch(`${baseUrl}/api/member/games/bingo/lobbies`, {
      method: 'POST',
      headers: auth
    });
    assert.equal(created.status, 200);
    const { lobby } = await created.json();
    const activeCardBeforeReset = memberBingoPlayers.items[0];
    const originalCells = [...activeCardBeforeReset.cells];

    const reset = await fetch(
      `${baseUrl}/api/member/games/bingo/lobbies/${lobby.code}/reset`,
      { method: 'POST', headers: auth }
    );

    assert.equal(reset.status, 503);
    assert.equal(memberBingoPlayers.items[0].cardGeneration, 0);
    assert.deepEqual(memberBingoPlayers.items[0].cells, originalCells);
    assert.equal(memberBingoCardHistory.items.length, 0);
  }, {
    memberAccountDocuments: [account],
    bingoPrompts,
    failBingoArchiveInsert: true
  });
});

test('Custom Bingo reports an insufficient active prompt pool without creating a player card', async () => {
  const account = await memberAccount({ username: 'bingo.pool' });
  const bingoPrompts = Array.from({ length: 23 }, (_, index) => ({
    normalizedText: `prompt-${index + 1}`,
    text: `Bingo prompt ${index + 1}`,
    active: true
  }));
  await withServer(async ({ baseUrl, memberBingoLobbies, memberBingoPlayers }) => {
    const login = await fetch(`${baseUrl}/api/member/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: account.username, password: memberTemporaryPassword })
    });
    const { token } = await login.json();
    const response = await fetch(`${baseUrl}/api/member/games/bingo/lobbies`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /at least 24 active prompts/);
    assert.equal(memberBingoLobbies.items.length, 1);
    assert.equal(memberBingoPlayers.items.length, 0);
  }, { memberAccountDocuments: [account], bingoPrompts });
});

test('Tic-Tac-Toe records count completed wins and ties once per game type', async () => {
  const accounts = await Promise.all([
    memberAccount({ username: 'record.x', discordUsername: 'Record X' }),
    memberAccount({
      username: 'record.o',
      discordId: '123456789012345679',
      discordUsername: 'Record O'
    }),
    memberAccount({
      username: 'record.spectator',
      discordId: '123456789012345680',
      discordUsername: 'Record Spectator'
    })
  ]);
  await withServer(async ({ baseUrl, memberGameResults }) => {
    const signIn = async (account) => {
      const response = await fetch(`${baseUrl}/api/member/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: account.username, password: memberTemporaryPassword })
      });
      assert.equal(response.status, 200);
      return (await response.json()).token;
    };
    const tokens = await Promise.all(accounts.map(signIn));
    const auth = (token, contentType = false) => ({
      authorization: `Bearer ${token}`,
      ...(contentType ? { 'content-type': 'application/json' } : {})
    });
    const createResponse = await fetch(`${baseUrl}/api/member/games/tictactoe/lobbies`, {
      method: 'POST',
      headers: auth(tokens[0])
    });
    assert.equal(createResponse.status, 200);
    const code = (await createResponse.json()).lobby.code;
    await fetch(`${baseUrl}/api/member/games/tictactoe/lobbies/${code}/join`, {
      method: 'POST',
      headers: auth(tokens[1])
    });
    await fetch(`${baseUrl}/api/member/games/tictactoe/lobbies/${code}/join`, {
      method: 'POST',
      headers: auth(tokens[2])
    });
    const setRole = async (token, role) => {
      const response = await fetch(`${baseUrl}/api/member/games/tictactoe/lobbies/${code}/role`, {
        method: 'POST',
        headers: auth(token, true),
        body: JSON.stringify({ role })
      });
      assert.equal(response.status, 200);
      return (await response.json()).lobby;
    };
    await setRole(tokens[0], 'X');
    await setRole(tokens[1], 'O');

    await memberGameResults.insertOne({
      _id: 'bingo-result',
      gameType: 'bingo',
      participants: [{ accountId: accounts[0]._id, outcome: 'win' }]
    });
    const makeMove = async (token, cell) => {
      const response = await fetch(`${baseUrl}/api/member/games/tictactoe/lobbies/${code}/moves`, {
        method: 'POST',
        headers: auth(token, true),
        body: JSON.stringify({ cell })
      });
      assert.equal(response.status, 200);
      return (await response.json()).lobby;
    };
    await makeMove(tokens[0], 0);
    await makeMove(tokens[1], 3);
    await makeMove(tokens[0], 1);
    await makeMove(tokens[1], 4);
    const firstFinish = await makeMove(tokens[0], 2);
    assert.equal(firstFinish.status, 'finished');
    assert.deepEqual(firstFinish.participants.map((participant) => participant.gameRecords.tictactoe), [
      { wins: 1, losses: 0, ties: 0 },
      { wins: 0, losses: 1, ties: 0 },
      { wins: 0, losses: 0, ties: 0 }
    ]);

    const resetResponse = await fetch(`${baseUrl}/api/member/games/tictactoe/lobbies/${code}/reset`, {
      method: 'POST',
      headers: auth(tokens[0])
    });
    assert.equal(resetResponse.status, 200);
    const tieMoves = [
      [tokens[0], 0], [tokens[1], 1], [tokens[0], 2],
      [tokens[1], 4], [tokens[0], 3], [tokens[1], 5],
      [tokens[0], 7], [tokens[1], 6], [tokens[0], 8]
    ];
    let tie;
    for (const [token, cell] of tieMoves) tie = await makeMove(token, cell);
    assert.equal(tie.status, 'finished');
    assert.equal(tie.winner, null);
    assert.deepEqual(tie.participants.map((participant) => participant.gameRecords.tictactoe), [
      { wins: 1, losses: 0, ties: 1 },
      { wins: 0, losses: 1, ties: 1 },
      { wins: 0, losses: 0, ties: 0 }
    ]);

    const lobbyResponse = await fetch(`${baseUrl}/api/member/games/tictactoe/lobbies/${code}`, {
      headers: auth(tokens[0])
    });
    assert.equal(lobbyResponse.status, 200);
    assert.deepEqual(
      (await lobbyResponse.json()).lobby.participants[0].gameRecords.tictactoe,
      { wins: 1, losses: 0, ties: 1 }
    );
    assert.equal(memberGameResults.items.filter((result) => result.gameType === 'tictactoe').length, 2);
  }, { memberAccountDocuments: accounts });
});

test('theme colors are authenticated account settings and can be reset', async () => {
  await withServer(async ({ baseUrl, password, user }) => {
    const colors = {
      background: '#101413',
      surface: '#171d19',
      accent: '#a8863b',
      accentText: '#f0d58f',
      text: '#f2f5ef',
      muted: '#a5aea6',
      border: '#536044'
    };
    const unauthorized = await fetch(`${baseUrl}/api/settings`);
    assert.equal(unauthorized.status, 401);

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const headers = { authorization: `Bearer ${token}` };

    const defaults = await fetch(`${baseUrl}/api/settings`, { headers });
    assert.equal(defaults.status, 200);
    assert.equal((await defaults.json()).themeColors, null);

    const saved = await fetch(`${baseUrl}/api/settings/theme-colors`, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ colors })
    });
    assert.equal(saved.status, 200);
    assert.deepEqual((await saved.json()).themeColors, colors);
    assert.deepEqual(user.settings.themeColors, colors);

    const invalid = await fetch(`${baseUrl}/api/settings/theme-colors`, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ colors: { ...colors, accent: 'gold' } })
    });
    assert.equal(invalid.status, 400);
    assert.deepEqual(user.settings.themeColors, colors);

    user.settings.notificationSound = 'future-preference';
    const reset = await fetch(`${baseUrl}/api/settings/theme-colors`, {
      method: 'DELETE',
      headers
    });
    assert.equal(reset.status, 200);
    assert.equal((await reset.json()).themeColors, null);
    assert.equal(user.settings.themeColors, undefined);
    assert.equal(user.settings.notificationSound, 'future-preference');
  });
});

test('notification event toggles and timezone-aware alarms are authenticated account settings', async () => {
  await withServer(async ({ baseUrl, password, user }) => {
    const unauthorized = await fetch(`${baseUrl}/api/settings/notifications`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ notifications: {} })
    });
    assert.equal(unauthorized.status, 401);

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const headers = { authorization: `Bearer ${token}` };

    const defaultsResponse = await fetch(`${baseUrl}/api/settings`, { headers });
    const defaults = await defaultsResponse.json();
    assert.deepEqual(defaults.notifications, getDefaultNotificationSettings());

    const notifications = {
      events: { alarm: true, newTicket: false, customerReply: true, staffReply: true },
      repeats: {
        alarm: {
          enabled: true,
          mode: 'until_dismissed',
          additionalPlays: 2,
          intervalSeconds: 5
        },
        newTicket: {
          enabled: true,
          mode: 'fixed_count',
          additionalPlays: 3,
          intervalSeconds: 2
        },
        customerReply: {
          enabled: false,
          mode: 'fixed_count',
          additionalPlays: 1,
          intervalSeconds: 10
        },
        staffReply: {
          enabled: true,
          mode: 'until_dismissed',
          additionalPlays: 2,
          intervalSeconds: 5
        }
      },
      alarms: [{
        id: '01234567-89ab-42cd-8abc-0123456789ab',
        at: '2026-12-01T18:30:00.000Z',
        timeZone: 'America/Los_Angeles'
      }]
    };
    const saved = await fetch(`${baseUrl}/api/settings/notifications`, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ notifications })
    });
    assert.equal(saved.status, 200);
    assert.deepEqual((await saved.json()).notifications, notifications);
    assert.deepEqual(user.settings.notifications, notifications);

    const invalid = await fetch(`${baseUrl}/api/settings/notifications`, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        notifications: {
          ...notifications,
          alarms: [{ ...notifications.alarms[0], timeZone: 'not/a-timezone' }]
        }
      })
    });
    assert.equal(invalid.status, 400);
    assert.deepEqual(user.settings.notifications, notifications);

    const legacyClientSettings = {
      events: { alarm: false, newTicket: true, customerReply: true },
      alarms: []
    };
    const legacyClientSave = await fetch(`${baseUrl}/api/settings/notifications`, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ notifications: legacyClientSettings })
    });
    assert.equal(legacyClientSave.status, 200);
    assert.deepEqual(user.settings.notifications, {
      events: { ...legacyClientSettings.events, staffReply: true },
      alarms: [],
      repeats: notifications.repeats
    });
    assert.deepEqual((await legacyClientSave.json()).notifications, {
      ...legacyClientSettings,
      events: { ...legacyClientSettings.events, staffReply: true },
      repeats: notifications.repeats
    });
  });
});

test('Team App invite saves requester attribution and writes a source-tagged audit event', async () => {
  const inviteCalls = [];
  await withServer(async ({ baseUrl, password, audit, invites }) => {
    const unauthorized = await fetch(`${baseUrl}/api/alert-me-invite`, { method: 'POST' });
    assert.equal(unauthorized.status, 401);

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const response = await fetch(`${baseUrl}/api/invite`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ requestedByDiscordId: '234567890123456789' })
    });
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(result.inviteUrl, 'https://discord.gg/example');
    assert.equal(result.auditLogged, true);
    assert.deepEqual(inviteCalls, [{
      discordId: '123456789012345678',
      username: 'cowboy',
      requestedByDiscordId: '234567890123456789',
      roleId: config.ALERT_ME_ROLE_ID
    }]);
    assert.equal(invites.items[0].inviteCode, 'exampleCode');
    assert.equal(invites.items[0].requestedByDiscordId, '234567890123456789');
    assert.equal(invites.items[0].createdByDiscordId, '123456789012345678');
    assert.equal(invites.items[0].maxUses, 3);
    const auditEvent = audit.items.find((event) => event.action === 'create-invite');
    assert.equal(auditEvent.actor, 'team-app');
    assert.equal(auditEvent.username, 'cowboy');
    assert.deepEqual(auditEvent.details, {
      discordId: '123456789012345678',
      source: 'team-app-members-button',
      inviteCode: 'exampleCode',
      requestedByDiscordId: '234567890123456789',
      channelId: '1052393264227037186',
      roleId: '1183686835130601487',
      maxAgeSeconds: 86400,
      maxUses: 3
    });
    assert.equal(JSON.stringify(auditEvent).includes('discord.gg/example'), false);
  }, {
    discordId: '123456789012345678',
    createInvite: async (actor) => {
      inviteCalls.push(actor);
      return {
        inviteUrl: 'https://discord.gg/example',
        inviteCode: 'exampleCode',
        guildId: '345678901234567890',
        requestedByDiscordId: actor.requestedByDiscordId,
        requestedByName: 'Requesting Member',
        channelId: '1052393264227037186',
        roleId: actor.roleId
      };
    }
  });
});

test('Team App invite supports selecting the Fill In role and rejects other role choices', async () => {
  const inviteCalls = [];
  await withServer(async ({ baseUrl, password, invites, audit }) => {
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const headers = {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json'
    };
    const invalidRoleResponse = await fetch(`${baseUrl}/api/invite`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        requestedByDiscordId: '234567890123456789',
        roleChoice: 'unconfigured-role'
      })
    });

    assert.equal(invalidRoleResponse.status, 400);
    assert.deepEqual(inviteCalls, []);

    const response = await fetch(`${baseUrl}/api/invite`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        requestedByDiscordId: '234567890123456789',
        roleChoice: 'fill-in'
      })
    });
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(result.roleId, config.FILL_IN_ROLE_ID);
    assert.equal(invites.items[0].roleId, config.FILL_IN_ROLE_ID);
    assert.equal(audit.items.find((event) => event.action === 'create-invite')
      .details.roleId, config.FILL_IN_ROLE_ID);
    assert.deepEqual(inviteCalls, [{
      discordId: '123456789012345678',
      username: 'cowboy',
      requestedByDiscordId: '234567890123456789',
      roleId: config.FILL_IN_ROLE_ID
    }]);
  }, {
    discordId: '123456789012345678',
    createInvite: async (actor) => {
      inviteCalls.push(actor);
      return {
        inviteUrl: 'https://discord.gg/example',
        inviteCode: 'exampleCode',
        guildId: '345678901234567890',
        requestedByDiscordId: actor.requestedByDiscordId,
        requestedByName: 'Requesting Member',
        channelId: '1052393264227037186',
        roleId: actor.roleId
      };
    }
  });
});

test('Team App invite rejects an unlinked Discord account', async () => {
  let inviteCalled = false;
  await withServer(async ({ baseUrl, password }) => {
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const response = await fetch(`${baseUrl}/api/invite`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ requestedByDiscordId: '234567890123456789' })
    });

    assert.equal(response.status, 403);
    assert.equal((await response.json()).error, 'Link your Discord account before creating an invite.');
    assert.equal(inviteCalled, false);
  }, {
    createInvite: async () => {
      inviteCalled = true;
      return null;
    }
  });
});

test('member directory requires a session, permits cross-member edits, and limits editable fields', async () => {
  await withServer(async ({ baseUrl, password, members, badges, discordNicknameUpdates }) => {
    const unauthorized = await fetch(`${baseUrl}/api/members`);
    assert.equal(unauthorized.status, 401);

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });

    const { token } = await login.json();
    const response = await fetch(`${baseUrl}/api/members`, {
      headers: { authorization: `Bearer ${token}` }
    });
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(result.members, [{
      discordId: '123456789012345678',
      username: 'test.player',
      nickname: 'Test Player',
      region: 'East',
      steamId: 'steam-test',
      streamLink: 'https://example.test/player',
      joinedAt: null,
      gameRecords: {
        tictactoe: { wins: 0, losses: 0, ties: 0 },
        bingo: { wins: 0 }
      },
      invitedBy: null,
      invited: []
    }]);

    const unauthorizedEdit = await fetch(`${baseUrl}/api/members/123456789012345678`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'edited.player' })
    });
    assert.equal(unauthorizedEdit.status, 401);

    const edit = await fetch(`${baseUrl}/api/members/123456789012345678`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        nickname: 'Edited Player',
        region: 'West',
        steamId: 'steam-updated',
        streamLink: 'https://example.test/edited'
      })
    });

    const edited = await edit.json();
    assert.equal(edit.status, 200);
    assert.deepEqual(edited.member, {
      discordId: '123456789012345678',
      username: 'test.player',
      nickname: 'Edited Player',
      region: 'West',
      steamId: 'steam-updated',
      streamLink: 'https://example.test/edited'
    });
    assert.deepEqual(discordNicknameUpdates, [{
      discordId: '123456789012345678',
      nickname: 'Edited Player'
    }]);
    assert.equal(members.items[0].gender, 'not exposed');

    const displayedBadgeId = new ObjectId();
    badges.items.push({
      _id: displayedBadgeId,
      emoji: '⭐',
      holders: [{ discordId: '123456789012345678' }]
    });
    Object.assign(members.items[0], {
      nickname: '⭐ Edited Player',
      badgeDisplayId: displayedBadgeId.toString(),
      badgeDisplayBaseNickname: 'Edited Player'
    });
    const nicknameEdit = await fetch(`${baseUrl}/api/members/123456789012345678`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ nickname: 'Updated Player' })
    });
    assert.equal(nicknameEdit.status, 200);
    assert.equal((await nicknameEdit.json()).member.nickname, '⭐Updated Player');
    assert.equal(members.items[0].badgeDisplayBaseNickname, 'Updated Player');
    assert.deepEqual(discordNicknameUpdates[1], {
      discordId: '123456789012345678',
      nickname: '⭐Updated Player'
    });
    const overlengthNicknameEdit = await fetch(`${baseUrl}/api/members/123456789012345678`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ nickname: 'A'.repeat(32) })
    });
    assert.equal(overlengthNicknameEdit.status, 400);
    assert.equal(members.items[0].nickname, '⭐Updated Player');
    assert.equal(discordNicknameUpdates.length, 2);

    members.items.push({
      _id: '234567890123456789',
      discordId: '234567890123456789',
      username: 'another.player',
      nickname: 'Another Player',
      region: 'East',
      steamId: 'another-steam-id',
      streamLink: 'https://example.test/another'
    });
    const crossMemberEdit = await fetch(`${baseUrl}/api/members/234567890123456789`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ region: 'West' })
    });
    assert.equal(crossMemberEdit.status, 200);
    assert.equal(members.items[1].region, 'West');

    const usernameEdit = await fetch(`${baseUrl}/api/members/123456789012345678`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ username: 'not-allowed' })
    });
    assert.equal(usernameEdit.status, 400);
    assert.equal(members.items[0].username, 'test.player');

    const invalidEdit = await fetch(`${baseUrl}/api/members/123456789012345678`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ streamLink: 'javascript:alert(1)' })
    });
    assert.equal(invalidEdit.status, 400);
    assert.equal(members.items[0].streamLink, 'https://example.test/edited');
  });
});

test('member directory includes linked members Bingo and Tic-Tac-Toe records', async () => {
  const accountId = new ObjectId();
  await withServer(async ({ baseUrl, password, memberGameResults }) => {
    await memberGameResults.insertOne({
      _id: 'member-tictactoe-win',
      gameType: 'tictactoe',
      participants: [{ accountId, outcome: 'win' }]
    });
    await memberGameResults.insertOne({
      _id: 'member-tictactoe-loss',
      gameType: 'tictactoe',
      participants: [{ accountId, outcome: 'loss' }]
    });
    await memberGameResults.insertOne({
      _id: 'member-tictactoe-tie',
      gameType: 'tictactoe',
      participants: [{ accountId, outcome: 'tie' }]
    });
    await memberGameResults.insertOne({
      _id: 'member-bingo-win',
      gameType: 'bingo',
      accountId,
      outcome: 'win'
    });
    await memberGameResults.insertOne({
      _id: 'member-bingo-loss',
      gameType: 'bingo',
      accountId,
      outcome: 'loss'
    });

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const response = await fetch(`${baseUrl}/api/members`, {
      headers: { authorization: `Bearer ${token}` }
    });
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(result.members[0].gameRecords, {
      tictactoe: { wins: 1, losses: 1, ties: 1 },
      bingo: { wins: 1 }
    });
  }, {
    memberAccountDocuments: [{
      _id: accountId,
      discordId: '123456789012345678'
    }]
  });
});

test('Team App can page through archived Bingo cards for a roster member', async () => {
  const completedAt = new Date('2026-12-05T15:00:00.000Z');
  const archivedCards = Array.from({ length: 26 }, (_, index) => ({
    _id: `card-${index}`,
    discordId: '123456789012345678',
    accountId: new ObjectId(),
    cardGeneration: index,
    cells: Array.from({ length: 25 }, (_, cell) => `Prompt ${cell + 1}`),
    marks: Array.from({ length: 25 }, (_, cell) => cell === 0 || cell === 12),
    markedAt: Array.from({ length: 25 }, (_, cell) =>
      cell === 0 ? completedAt : null),
    outcome: index % 2 === 0 ? 'win' : 'reset',
    winningLine: index % 2 === 0 ? [0, 1, 2, 3, 4] : null,
    cardCreatedAt: new Date(completedAt.getTime() - 60000),
    completedAt,
    elapsedMs: 60000
  }));
  await withServer(async ({ baseUrl, password }) => {
    const unauthorized = await fetch(
      `${baseUrl}/api/members/123456789012345678/bingo-cards`
    );
    assert.equal(unauthorized.status, 401);

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const firstPageResponse = await fetch(
      `${baseUrl}/api/members/123456789012345678/bingo-cards`,
      { headers: { authorization: `Bearer ${token}` } }
    );
    const firstPage = await firstPageResponse.json();
    assert.equal(firstPageResponse.status, 200);
    assert.equal(firstPageResponse.headers.get('cache-control'), 'no-store');
    assert.equal(firstPage.cards.length, 25);
    assert.equal(firstPage.hasMore, true);
    assert.equal(firstPage.nextOffset, 25);
    assert.equal(firstPage.cards[0].cells.length, 25);
    assert.deepEqual(firstPage.cards[0].winningLine, [0, 1, 2, 3, 4]);
    assert.equal(firstPage.cards[0].completedAt, completedAt.toISOString());
    assert.equal(Object.hasOwn(firstPage.cards[0], 'accountId'), false);

    const secondPageResponse = await fetch(
      `${baseUrl}/api/members/123456789012345678/bingo-cards?offset=25`,
      { headers: { authorization: `Bearer ${token}` } }
    );
    const secondPage = await secondPageResponse.json();
    assert.equal(secondPageResponse.status, 200);
    assert.equal(secondPage.cards.length, 1);
    assert.equal(secondPage.hasMore, false);
    assert.equal(secondPage.nextOffset, 26);

    const invalidOffset = await fetch(
      `${baseUrl}/api/members/123456789012345678/bingo-cards?offset=-1`,
      { headers: { authorization: `Bearer ${token}` } }
    );
    assert.equal(invalidOffset.status, 400);
  }, { memberBingoCardHistoryDocuments: archivedCards });
});

test('member directory returns linked inviter and invitee relationships from matched invites', async () => {
  const inviterId = '123456789012345678';
  const inviteeId = '234567890123456789';
  const memberRecords = [
    {
      _id: inviterId,
      discordId: inviterId,
      username: 'team.lead',
      nickname: 'Team Lead'
    },
    {
      _id: inviteeId,
      discordId: inviteeId,
      username: 'new.player',
      nickname: 'New Player'
    }
  ];
  const inviteDocuments = [{
    requestedByDiscordId: inviterId,
    requestedByUsername: 'old-team-lead',
    joinedMemberDiscordId: inviteeId,
    joinedMemberUsername: 'new.player',
    joinedAt: new Date('2026-10-01T12:00:00.000Z'),
    status: 'completed'
  }, {
    requestedByDiscordId: inviterId,
    joinedMemberDiscordId: undefined,
    status: 'pending'
  }];

  await withServer(async ({ baseUrl, password }) => {
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const response = await fetch(`${baseUrl}/api/members`, {
      headers: { authorization: `Bearer ${token}` }
    });
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(result.members[0].invited, [{
      discordId: inviteeId,
      username: 'new.player',
      nickname: 'New Player'
    }]);
    assert.deepEqual(result.members[1].invitedBy, {
      discordId: inviterId,
      username: 'team.lead',
      nickname: 'Team Lead'
    });
    assert.deepEqual(result.members[1].invited, []);
    assert.equal(result.members[1].joinedAt, '2026-10-01T12:00:00.000Z');
  }, {
    memberRecords,
    inviteDocuments,
    discordGuildId: '345678901234567890',
    memberJoinRecords: [
      {
        guildId: '345678901234567890',
        discordId: inviteeId,
        joinedAt: new Date('2026-10-01T12:00:00.000Z')
      },
      {
        guildId: '345678901234567890',
        discordId: inviteeId,
        joinedAt: new Date('2026-09-01T12:00:00.000Z')
      },
      {
        guildId: '456789012345678901',
        discordId: inviteeId,
        joinedAt: new Date('2026-12-01T12:00:00.000Z')
      }
    ]
  });
});

test('signed-in Team App users can reset linked Member App passwords and revoke existing sessions', async () => {
  const account = await memberAccount();
  await withServer(async ({ baseUrl, password, memberAccounts, audit }) => {
    const route = `${baseUrl}/api/members/${account.discordId}/reset-member-app-password`;
    const unauthorized = await fetch(route, { method: 'POST' });
    assert.equal(unauthorized.status, 401);

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const headers = { authorization: `Bearer ${token}` };

    const invalid = await fetch(`${baseUrl}/api/members/not-a-discord-id/reset-member-app-password`, {
      method: 'POST',
      headers
    });
    assert.equal(invalid.status, 400);

    const missingAccount = await fetch(
      `${baseUrl}/api/members/234567890123456789/reset-member-app-password`,
      { method: 'POST', headers }
    );
    assert.equal(missingAccount.status, 404);

    const reset = await fetch(route, { method: 'POST', headers });
    const result = await reset.json();
    assert.equal(reset.status, 200);
    assert.equal(reset.headers.get('cache-control'), 'private, no-store');
    assert.equal(result.username, account.username);
    assert.equal(result.discordId, account.discordId);
    assert.equal(result.temporaryPassword.length, 24);
    assert.equal(result.sessionsRevoked, true);
    assert.equal(result.auditLogged, true);
    assert.equal(memberAccounts.items[0].tokenVersion, 1);
    assert.equal(memberAccounts.items[0].mustChangePassword, true);

    const memberLogin = await fetch(`${baseUrl}/api/member/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: account.username, password: result.temporaryPassword })
    });
    assert.equal(memberLogin.status, 200);
    assert.equal((await memberLogin.json()).passwordChangeRequired, true);

    const auditEvent = audit.items.find((entry) => entry.action === 'reset-member-app-password');
    assert.equal(auditEvent.actor, 'team-app');
    assert.equal(auditEvent.actorUsername, 'cowboy');
    assert.equal(auditEvent.actorDiscordId, account.discordId);
    assert.equal(auditEvent.username, account.username);
    assert.equal(auditEvent.details.discordId, account.discordId);
    assert.equal(Object.hasOwn(auditEvent, 'temporaryPassword'), false);

    const auditResponse = await fetch(`${baseUrl}/api/admin/audit`, {
      headers: { authorization: 'Bearer test-admin-session-token-with-sufficient-randomness' }
    });
    assert.equal(auditResponse.status, 200);
    const auditResult = await auditResponse.json();
    const visibleAuditEvent = auditResult.events.find((event) =>
      event.action === 'reset-member-app-password');
    assert.equal(visibleAuditEvent.actorUsername, 'cowboy');
    assert.equal(visibleAuditEvent.actorDiscordId, account.discordId);
  }, { memberAccountDocuments: [account], discordId: account.discordId });
});

test('avoid directory requires a session and returns directional pairs with name fallbacks', async () => {
  await withServer(async ({ baseUrl, password }) => {
    const unauthorized = await fetch(`${baseUrl}/api/avoids`);
    assert.equal(unauthorized.status, 401);

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const response = await fetch(`${baseUrl}/api/avoids`, {
      headers: { authorization: `Bearer ${token}` }
    });
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(result.pairs, [{
      avoiderDiscordId: '123456789012345678',
      avoiderNickname: 'Test Player',
      avoiderUsername: 'test.player',
      avoiderName: 'Test Player',
      avoidedDiscordId: '345678901234567890',
      avoidedNickname: '',
      avoidedUsername: 'fallback.player',
      avoidedName: 'fallback.player'
    }, {
      avoiderDiscordId: '123456789012345678',
      avoiderNickname: 'Test Player',
      avoiderUsername: 'test.player',
      avoiderName: 'Test Player',
      avoidedDiscordId: '234567890123456789',
      avoidedNickname: 'Target Nick',
      avoidedUsername: 'target.player',
      avoidedName: 'Target Nick'
    }]);
  }, {
    avoidDocuments: [{
      _id: '123456789012345678',
      name: 'stale.avoider',
      avoids: [
        { discordId: '234567890123456789', name: 'old-target-name' },
        { discordId: '345678901234567890', name: 'fallback.player' }
      ]
    }],
    memberRecords: [{
      _id: '123456789012345678',
      discordId: '123456789012345678',
      username: 'test.player',
      nickname: 'Test Player'
    }, {
      _id: '234567890123456789',
      discordId: '234567890123456789',
      username: 'target.player',
      nickname: 'Target Nick'
    }]
  });
});

test('removing an Avoid relationship requires an authenticated, valid directional pair', async () => {
  const removedPairs = [];
  await withServer(async ({ baseUrl, password }) => {
    const unauthorized = await fetch(`${baseUrl}/api/avoids`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        avoiderDiscordId: '123456789012345678',
        avoidedDiscordId: '234567890123456789'
      })
    });
    assert.equal(unauthorized.status, 401);

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const headers = {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json'
    };

    const invalid = await fetch(`${baseUrl}/api/avoids`, {
      method: 'DELETE',
      headers,
      body: JSON.stringify({
        avoiderDiscordId: '123456789012345678',
        avoidedDiscordId: '123456789012345678'
      })
    });
    assert.equal(invalid.status, 400);
    assert.equal(removedPairs.length, 0);

    const response = await fetch(`${baseUrl}/api/avoids`, {
      method: 'DELETE',
      headers,
      body: JSON.stringify({
        avoiderDiscordId: '123456789012345678',
        avoidedDiscordId: '234567890123456789'
      })
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: true, removed: true });
    assert.deepEqual(removedPairs, [{
      avoiderDiscordId: '123456789012345678',
      avoidedDiscordId: '234567890123456789'
    }]);
  }, {
    removeAvoidRelationship: async (_database, source, target) => {
      removedPairs.push({
        avoiderDiscordId: source.id,
        avoidedDiscordId: target.id
      });
      return { foundDocument: true, removed: true };
    }
  });
});

test('authorized reviewers can open, mark, and adjust the current Team Check draft', async () => {
  const roundDraftCollection = new MemoryCollection([{
    _id: 'current',
    generationId: 'generation-review-1',
    round: 1,
    status: 'pending',
    updatedAt: new Date('2026-03-01T00:00:00.000Z'),
    teams: [
      {
        name: 'A',
        players: [
          { discordId: '10000000000000001', name: 'Player 1', region: 'East' },
          { discordId: '10000000000000002', name: 'Player 2', region: 'East' },
          { discordId: '10000000000000003', name: 'Player 3', region: 'East' }
        ]
      },
      {
        name: 'B',
        players: [
          { discordId: '10000000000000004', name: 'Player 4', region: 'East' },
          { discordId: '10000000000000005', name: 'Player 5', region: 'East' },
          { name: 'Filler', region: 'Filler' }
        ]
      }
    ],
    checks: { final: { avoidConflicts: [], previousConflicts: [], regionErrors: [] } },
    reviewActivity: [],
    previewStatus: 'posted',
    previewMessageIds: ['preview-1'],
    previewChannelId: 'team-check-channel'
  }]);
  const previewUpdates = [];
  let approvalAttempts = 0;
  await withServer(async ({ baseUrl, password }) => {
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const invalidReplacement = await fetch(
      `${baseUrl}/api/rounds/draft/current/replace-player`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          generationId: 'generation-review-1',
          playerDiscordId: '10000000000000001',
          replacementDiscordId: ['10000000000000006']
        })
      });
    assert.equal(invalidReplacement.status, 400);
    const open = await fetch(`${baseUrl}/api/rounds/draft/current/open`, {
      method: 'POST',
      headers
    });
    assert.equal(open.status, 200);
    const openedDraft = (await open.json()).draft;
    assert.equal(openedDraft.reviewActivity.length, 1);
    assert.deepEqual(openedDraft.activeViewers.map((viewer) => viewer.discordId),
      ['123456789012345678']);
    assert.deepEqual(openedDraft.pairingRelations.avoids, [{
      discordIdA: '10000000000000001',
      discordIdB: '10000000000000004'
    }]);
    assert.deepEqual(openedDraft.pairingRelations.previousPairings, [{
      discordIdA: '10000000000000001',
      discordIdB: '10000000000000005'
    }]);

    const heartbeat = await fetch(`${baseUrl}/api/rounds/draft/current/presence`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ generationId: 'generation-review-1', viewing: true })
    });
    assert.equal(heartbeat.status, 200);
    assert.deepEqual((await heartbeat.json()).draft.activeViewers.map((viewer) => viewer.discordId),
      ['123456789012345678']);

    const leavePreview = await fetch(`${baseUrl}/api/rounds/draft/current/presence`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ generationId: 'generation-review-1', viewing: false })
    });
    assert.equal(leavePreview.status, 200);
    assert.deepEqual((await leavePreview.json()).draft.activeViewers, []);

    const review = await fetch(`${baseUrl}/api/rounds/draft/current/review`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ generationId: 'generation-review-1', vote: 'approve' })
    });
    assert.equal(review.status, 200);
    assert.equal((await review.json()).draft.myVote, 'approve');

    const swap = await fetch(`${baseUrl}/api/rounds/draft/current/swap`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        generationId: 'generation-review-1',
        playerDiscordId: '10000000000000001',
        targetTeam: 'B',
        targetSlotIndex: 2,
        targetDiscordId: ''
      })
    });
    assert.equal(swap.status, 200);
    const result = await swap.json();
    assert.equal(result.draft.teams[1].players[2].discordId, '10000000000000001');
    assert.equal(result.draft.myVote, null);
    assert.equal(result.draft.previewStatus, 'posted');
    assert.equal(previewUpdates.length, 1);
    assert.equal(previewUpdates[0][1].players[2].discordId, '10000000000000001');

    const replacement = await fetch(`${baseUrl}/api/rounds/draft/current/replace-player`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        generationId: 'generation-review-1',
        playerDiscordId: '10000000000000001',
        replacementDiscordId: '10000000000000006'
      })
    });
    assert.equal(replacement.status, 200);
    const replacedDraft = (await replacement.json()).draft;
    assert.equal(replacedDraft.teams[1].players[2].discordId, '10000000000000006');
    assert.equal(replacedDraft.teams.flatMap((team) => team.players)
      .some((player) => player.discordId === '10000000000000001'), false);

    const replaceWithFiller = await fetch(
      `${baseUrl}/api/rounds/draft/current/replace-player-with-filler`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          generationId: 'generation-review-1',
          playerDiscordId: '10000000000000002'
        })
      });
    assert.equal(replaceWithFiller.status, 200);
    const fillerDraft = (await replaceWithFiller.json()).draft;
    assert.equal(fillerDraft.teams[0].players[1].name, 'Filler #1');
    assert.equal(fillerDraft.teams[0].players[1].discordId, '');
    assert.equal(fillerDraft.teams.flatMap((team) => team.players)
      .some((player) => player.discordId === '10000000000000002'), false);

    const addTeam = await fetch(`${baseUrl}/api/rounds/draft/current/add-filler-team`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ generationId: 'generation-review-1' })
    });
    assert.equal(addTeam.status, 200);
    const expandedDraft = (await addTeam.json()).draft;
    assert.equal(expandedDraft.teams.length, 3);
    assert.equal(expandedDraft.teams[2].name, 'C');
    assert.deepEqual(expandedDraft.teams[2].players.map((player) => player.region),
      ['Filler', 'Filler', 'Filler']);

    const deleteTeam = await fetch(`${baseUrl}/api/rounds/draft/current/delete-filler-team`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ generationId: 'generation-review-1', teamName: 'C' })
    });
    assert.equal(deleteTeam.status, 200);
    assert.equal((await deleteTeam.json()).draft.teams.length, 2);

    const reAddTeam = await fetch(`${baseUrl}/api/rounds/draft/current/add-filler-team`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ generationId: 'generation-review-1' })
    });
    assert.equal(reAddTeam.status, 200);
    assert.equal((await reAddTeam.json()).draft.teams[2].name, 'C');

    const invalidFillSlot = await fetch(`${baseUrl}/api/rounds/draft/current/fill-slot`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        generationId: 'generation-review-1',
        targetTeam: 'C',
        targetSlotIndex: 0,
        replacementDiscordId: ['10000000000000007']
      })
    });
    assert.equal(invalidFillSlot.status, 400);
    const fillSlot = await fetch(`${baseUrl}/api/rounds/draft/current/fill-slot`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        generationId: 'generation-review-1',
        targetTeam: 'C',
        targetSlotIndex: 0,
        replacementDiscordId: '10000000000000007'
      })
    });
    assert.equal(fillSlot.status, 200);
    const filledDraft = (await fillSlot.json()).draft;
    assert.equal(filledDraft.teams[2].players[0].discordId, '10000000000000007');

    const moveFiller = await fetch(`${baseUrl}/api/rounds/draft/current/swap`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        generationId: 'generation-review-1',
        playerDiscordId: '',
        sourceTeam: 'C',
        sourceSlotIndex: 1,
        sourceDiscordId: '',
        targetTeam: 'A',
        targetSlotIndex: 2,
        targetDiscordId: '10000000000000003'
      })
    });
    assert.equal(moveFiller.status, 200);
    const movedDraft = (await moveFiller.json()).draft;
    assert.equal(movedDraft.teams[0].players[2].region, 'Filler');
    assert.equal(movedDraft.teams[2].players[1].discordId, '10000000000000003');
    assert.equal(previewUpdates.length, 8);

    const staleApproval = await fetch(`${baseUrl}/api/rounds/draft/current/approve`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ generationId: 'stale-generation' })
    });
    assert.equal(staleApproval.status, 409);
    assert.equal(approvalAttempts, 0);

    const incompleteApproval = await fetch(`${baseUrl}/api/rounds/draft/current/approve`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ generationId: 'generation-review-1' })
    });
    assert.equal(incompleteApproval.status, 409);
    const incompleteResult = await incompleteApproval.json();
    assert.equal(incompleteResult.partial, true);
    assert.equal(incompleteResult.draft.status, 'approving');

    const approvalRetry = await fetch(`${baseUrl}/api/rounds/draft/current/approve`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ generationId: 'generation-review-1' })
    });
    assert.equal(approvalRetry.status, 200);
    const approvedDraft = (await approvalRetry.json()).draft;
    assert.equal(approvedDraft.round, 1);
    assert.equal(approvedDraft.status, 'approved');
    assert.equal(approvedDraft.approvalActivity.status, 'sent');
    assert.equal(approvedDraft.approvalActivity.actor.username, 'cowboy');
    assert.equal(approvalAttempts, 2);
  }, {
    discordId: '123456789012345678',
    canGrabRoundReactions: async () => true,
    memberRecords: [
      {
        _id: '123456789012345678',
        discordId: '123456789012345678',
        username: 'test.player',
        nickname: 'Test Player',
        region: 'East'
      },
      {
        _id: '10000000000000006',
        username: 'replacement.player',
        nickname: 'Replacement Player',
        region: 'East'
      },
      {
        _id: '10000000000000007',
        username: 'filler.player',
        nickname: 'Filler Player',
        region: 'Both'
      }
    ],
    roundDraftCollection,
    roundAvoidsCollection: new MemoryCollection([{
      _id: '10000000000000001',
      avoids: [{ discordId: '10000000000000004' }]
    }]),
    previousPairingsCollection: new MemoryCollection([{
      _id: '10000000000000005',
      previousPairings: [{ discordId: '10000000000000001' }]
    }]),
    approveCurrentRound: async ({ generationId }) => {
      assert.equal(generationId, 'generation-review-1');
      approvalAttempts += 1;
      const currentDraft = await roundDraftCollection.findOne({ _id: 'current' });
      if (approvalAttempts === 1) {
        const approvalActivity = {
          status: 'failed',
          actor: {
            discordId: '123456789012345678',
            username: 'cowboy',
            discordUsername: 'test.player',
            avatarUrl: ''
          },
          startedAt: new Date('2026-03-01T00:00:00.000Z'),
          completedAt: new Date('2026-03-01T00:00:01.000Z')
        };
        await roundDraftCollection.updateOne({
          _id: 'current',
          generationId
        }, { $set: { status: 'approving', activeViewers: {}, approvalActivity } });
        return {
          approved: false,
          round: currentDraft.round,
          failures: ['A Discord step failed.'],
          draft: {
            ...currentDraft,
            status: 'approving',
            activeViewers: {},
            approvalActivity
          }
        };
      }
      const approvalActivity = {
        status: 'sent',
        actor: {
          discordId: '123456789012345678',
          username: 'cowboy',
          discordUsername: 'test.player',
          avatarUrl: ''
        },
        startedAt: new Date('2026-03-01T00:00:00.000Z'),
        completedAt: new Date('2026-03-01T00:00:01.000Z')
      };
      await roundDraftCollection.updateOne({
        _id: 'current',
        generationId
      }, { $set: { status: 'approved', activeViewers: {}, approvalActivity } });
      return {
        approved: true,
        round: currentDraft.round,
        warnings: [],
        draft: {
          ...currentDraft,
          status: 'approved',
          activeViewers: {},
          approvalActivity
        }
      };
    },
    syncRoundDraftPreview: async (draft) => {
      previewUpdates.push(draft.teams);
      return { previewMessageIds: ['preview-1'] };
    }
  });
});

test('Rounds action requires a session and an allowed linked Discord role', async () => {
  let allowed = false;
  let generationCount = 0;
  await withServer(async ({ baseUrl, password, user }) => {
    user.discordAvatarUrl = 'https://cdn.discordapp.com/avatars/123456789012345678/avatar.png';
    const unauthorized = await fetch(`${baseUrl}/api/rounds/grab-reactions`, { method: 'POST' });
    assert.equal(unauthorized.status, 401);

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const headers = { authorization: `Bearer ${token}` };

    const denied = await fetch(`${baseUrl}/api/rounds/grab-reactions`, {
      method: 'POST',
      headers
    });
    assert.equal(denied.status, 403);
    assert.equal(generationCount, 0);

    allowed = true;
    const response = await fetch(`${baseUrl}/api/rounds/grab-reactions`, {
      method: 'POST',
      headers
    });
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const { roundActionState, ...roundResult } = result;
    assert.deepEqual(roundResult, {
      round: 4,
      reactedPlayerCount: 6,
      eligiblePlayerCount: 5,
      excludedPlayerCount: 1,
      conflictsFound: true,
      conflictDetails: [
        'Previous pairing in Team A: One and Two',
        'Avoid conflict in Team B: Player 4 and Player 6'
      ],
      postingStatus: 'posted'
    });
    assert.equal(roundActionState.running, false);
    assert.equal(roundActionState.lastOutcome, 'success');
    assert.deepEqual(roundActionState.lastClickedBy, {
      username: 'cowboy',
      discordUsername: '123456789012345678',
      avatarUrl: 'https://cdn.discordapp.com/avatars/123456789012345678/avatar.png'
    });
    assert.equal(generationCount, 1);
  }, {
    discordId: '123456789012345678',
    canGrabRoundReactions: async () => allowed,
    grabRoundReactions: async () => {
      generationCount += 1;
      return {
        draft: {
          round: 4,
          reactedPlayerCount: 6,
          eligiblePlayerCount: 5,
          excludedPlayers: [{}],
          checks: {
            final: {
              previousConflicts: [{
                team: 'A',
                playerA: 'One',
                playerB: 'Two'
              }],
              avoidConflicts: [{
                team: 'B',
                playerA: 'Player 4',
                playerB: 'Player 6'
              }],
              regionErrors: []
            }
          }
        },
        postingStatus: 'posted'
      };
    }
  });
});

test('Rounds opt-in removal requires staff and removes reactions for a selected member', async () => {
  let allowed = false;
  const removedTargets = [];
  const targetDiscordId = '234567890123456789';
  await withServer(async ({ baseUrl, password }) => {
    const unauthorized = await fetch(`${baseUrl}/api/rounds/unoptin`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ targetDiscordId })
    });
    assert.equal(unauthorized.status, 401);

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const headers = {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json'
    };

    const denied = await fetch(`${baseUrl}/api/rounds/unoptin`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ targetDiscordId })
    });
    assert.equal(denied.status, 403);
    assert.deepEqual(removedTargets, []);

    allowed = true;
    const invalidTarget = await fetch(`${baseUrl}/api/rounds/unoptin`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ targetDiscordId: 'not-a-discord-id' })
    });
    assert.equal(invalidTarget.status, 400);

    const missingTarget = await fetch(`${baseUrl}/api/rounds/unoptin`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ targetDiscordId: '345678901234567890' })
    });
    assert.equal(missingTarget.status, 404);

    const response = await fetch(`${baseUrl}/api/rounds/unoptin`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ targetDiscordId })
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await response.json(), {
      targetDiscordId,
      removedCount: 4,
      failedCount: 1,
      slotCount: 6
    });
    assert.deepEqual(removedTargets, [targetDiscordId]);
  }, {
    discordId: '123456789012345678',
    memberRecords: [{
      _id: targetDiscordId,
      discordId: targetDiscordId,
      username: 'selected.member'
    }],
    canGrabRoundReactions: async () => allowed,
    unoptInPlayer: async (discordId) => {
      removedTargets.push(discordId);
      return { removedCount: 4, failedCount: 1, slotCount: 6 };
    }
  });
});

test('Team App message tool requires staff and validates bot-message requests without typed confirmation', async () => {
  let allowed = false;
  let optionsUnavailable = false;
  const operations = [];
  const validatedChannels = [];
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/nZcAAAAASUVORK5CYII=',
    'base64'
  );
  const channelId = '234567890123456789';
  const roleId = '345678901234567890';
  await withServer(async ({ baseUrl, password, messageChannels }) => {
    const unauthenticated = await fetch(`${baseUrl}/api/messages/options`);
    assert.equal(unauthenticated.status, 401);
    const unauthenticatedLookup = await fetch(
      `${baseUrl}/api/messages/channels/678901234567890123`
    );
    assert.equal(unauthenticatedLookup.status, 401);

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const headers = { authorization: `Bearer ${token}` };

    const denied = await fetch(`${baseUrl}/api/messages/options`, { headers });
    assert.equal(denied.status, 403);
    assert.deepEqual(operations, []);
    const deniedAdd = await fetch(`${baseUrl}/api/messages/channels`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ channelId: '678901234567890123' })
    });
    assert.equal(deniedAdd.status, 403);
    assert.deepEqual(validatedChannels, []);
    const deniedLookup = await fetch(`${baseUrl}/api/messages/channels/678901234567890123`, { headers });
    assert.equal(deniedLookup.status, 403);
    assert.deepEqual(validatedChannels, []);
    const deniedDelete = await fetch(`${baseUrl}/api/messages/channels/678901234567890123`, {
      method: 'DELETE',
      headers
    });
    assert.equal(deniedDelete.status, 403);

    allowed = true;
    optionsUnavailable = true;
    const unavailableOptions = await fetch(`${baseUrl}/api/messages/options`, { headers });
    assert.equal(unavailableOptions.status, 200);
    const unavailableResult = await unavailableOptions.json();
    assert.deepEqual(unavailableResult.channels, []);
    assert.deepEqual(unavailableResult.roles, []);
    assert.match(unavailableResult.warning, /Live Discord channels and roles could not be loaded/);
    optionsUnavailable = false;

    const options = await fetch(`${baseUrl}/api/messages/options`, { headers });
    assert.equal(options.status, 200);
    assert.equal(options.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await options.json(), {
      channels: [{ id: channelId, name: 'announcements' }],
      roles: [{ id: roleId, name: 'Hoedown Staff' }],
      warning: ''
    });

    const invalidLookup = await fetch(`${baseUrl}/api/messages/channels/not-a-channel`, { headers });
    assert.equal(invalidLookup.status, 400);
    assert.deepEqual(validatedChannels, []);

    const addedChannelId = '678901234567890123';
    const lookup = await fetch(`${baseUrl}/api/messages/channels/${addedChannelId}`, { headers });
    assert.equal(lookup.status, 200);
    assert.equal(lookup.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await lookup.json(), {
      channel: { id: addedChannelId, name: 'Needed Bot Updates' }
    });
    assert.deepEqual(validatedChannels, [addedChannelId]);

    const invalidAdd = await fetch(`${baseUrl}/api/messages/channels`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ channelId: 'invalid' })
    });
    assert.equal(invalidAdd.status, 400);
    assert.deepEqual(validatedChannels, [addedChannelId]);
    const invalidDelete = await fetch(`${baseUrl}/api/messages/channels/not-a-channel`, {
      method: 'DELETE',
      headers
    });
    assert.equal(invalidDelete.status, 400);

    const added = await fetch(`${baseUrl}/api/messages/channels`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ channelId: addedChannelId })
    });
    assert.equal(added.status, 200);
    assert.deepEqual(await added.json(), {
      channel: { id: addedChannelId, name: 'Needed Bot Updates', saved: true }
    });
    assert.deepEqual(validatedChannels, [addedChannelId, addedChannelId]);
    assert.deepEqual(messageChannels.items, [{
      _id: addedChannelId,
      name: 'Needed Bot Updates'
    }]);
    const refreshedOptions = await fetch(`${baseUrl}/api/messages/options`, { headers });
    assert.deepEqual((await refreshedOptions.json()).channels, [
      { id: channelId, name: 'announcements' },
      {
        id: addedChannelId,
        name: 'Needed Bot Updates',
        saved: true
      }
    ]);
    optionsUnavailable = true;
    const savedOptions = await fetch(`${baseUrl}/api/messages/options`, { headers });
    assert.equal(savedOptions.status, 200);
    const savedOptionsResult = await savedOptions.json();
    assert.deepEqual(savedOptionsResult.channels, [
      { id: addedChannelId, name: 'Needed Bot Updates', saved: true }
    ]);
    assert.deepEqual(savedOptionsResult.roles, []);
    assert.match(savedOptionsResult.warning, /Saved channels are shown/);
    optionsUnavailable = false;

    const deleteLiveChannel = await fetch(`${baseUrl}/api/messages/channels/${channelId}`, {
      method: 'DELETE',
      headers
    });
    assert.equal(deleteLiveChannel.status, 404);
    assert.equal(messageChannels.items.length, 1);
    const deletedChannel = await fetch(`${baseUrl}/api/messages/channels/${addedChannelId}`, {
      method: 'DELETE',
      headers
    });
    assert.equal(deletedChannel.status, 200);
    assert.deepEqual(await deletedChannel.json(), { channelId: addedChannelId });
    assert.equal(messageChannels.items.length, 0);
    const optionsAfterDelete = await fetch(`${baseUrl}/api/messages/options`, { headers });
    assert.deepEqual((await optionsAfterDelete.json()).channels, [
      { id: channelId, name: 'announcements' }
    ]);

    const send = async (body) => fetch(`${baseUrl}/api/messages`, {
      method: 'POST',
      headers: {
        ...headers,
        'content-type': MESSAGE_UPLOAD_CONTENT_TYPE
      },
      body: JSON.stringify(body)
    });
    const invalidRole = await send({
      channelId,
      roleIds: ['not-a-role']
    });
    assert.equal(invalidRole.status, 400);
    assert.deepEqual(operations, []);

    const invalidImage = await send({
      channelId,
      imageFiles: [{
        name: 'not-an-image.png',
        contentType: 'image/png',
        base64: Buffer.from('not an image').toString('base64')
      }]
    });
    assert.equal(invalidImage.status, 400);
    assert.deepEqual(operations, []);

    const created = await send({
      channelId,
      title: 'Hoedown update',
      description: 'Read this',
      color: 'Blue',
      roleIds: [roleId],
      imageFiles: [{
        name: 'poster.png',
        contentType: 'image/png',
        base64: png.toString('base64')
      }],
      txtFileContent: 'Extra details'
    });
    assert.equal(created.status, 200);
    assert.deepEqual(await created.json(), {
      messageId: '567890123456789012',
      edited: false
    });
    assert.equal(operations[0].description, 'Read this\n\nExtra details');
    assert.deepEqual(operations[0].roleIds, [roleId]);
    assert.deepEqual(operations[0].imageFiles[0].bytes, png);

    const edited = await send({
      channelId,
      messageId: '456789012345678901',
      description: 'Updated',
      color: 'Gray',
      roleIds: [],
      imageFiles: [],
      txtFileContent: ''
    });
    assert.equal(edited.status, 200);
    assert.deepEqual(await edited.json(), {
      messageId: '456789012345678901',
      edited: true
    });
    assert.equal(operations[1].messageId, '456789012345678901');
  }, {
    discordId: '123456789012345678',
    canGrabRoundReactions: async () => allowed,
    getMessageChannel: async (id) => {
      validatedChannels.push(id);
      return { id, name: 'needed-bot-updates' };
    },
    getMessageComposerOptions: async () => {
      if (optionsUnavailable) {
        const error = new Error('The Discord bot is not ready to load message options.');
        error.statusCode = 503;
        throw error;
      }
      return {
        channels: [{ id: channelId, name: 'announcements' }],
        roles: [{ id: roleId, name: 'Hoedown Staff' }]
      };
    },
    sendBotMessage: async (input) => {
      operations.push(input);
      return {
        messageId: input.messageId || '567890123456789012',
        edited: Boolean(input.messageId)
      };
    }
  });
});

test('Temporary Voice Chat requires staff and validates configured channels and selected members', async () => {
  let allowed = false;
  const grantRequests = [];
  const memberIds = [
    '234567890123456789',
    '345678901234567890',
    '456789012345678901'
  ];
  await withServer(async ({ baseUrl, password }) => {
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const headers = {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json'
    };

    const denied = await fetch(`${baseUrl}/api/rounds/temp-vc/channels`, { headers });
    assert.equal(denied.status, 403);
    assert.deepEqual(grantRequests, []);

    allowed = true;
    const channelList = await fetch(`${baseUrl}/api/rounds/temp-vc/channels`, { headers });
    assert.equal(channelList.status, 200);
    assert.equal(channelList.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await channelList.json(), {
      channels: [{ key: 'Team A', name: 'Team A Voice' }]
    });

    const invalidCount = await fetch(`${baseUrl}/api/rounds/temp-vc`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ channelKey: 'Team A', userDiscordIds: [...memberIds, '567890123456789012'] })
    });
    assert.equal(invalidCount.status, 400);

    const duplicateMembers = await fetch(`${baseUrl}/api/rounds/temp-vc`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ channelKey: 'Team A', userDiscordIds: [memberIds[0], memberIds[0]] })
    });
    assert.equal(duplicateMembers.status, 400);

    const invalidChannel = await fetch(`${baseUrl}/api/rounds/temp-vc`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ channelKey: 'not-configured', userDiscordIds: [memberIds[0]] })
    });
    assert.equal(invalidChannel.status, 400);

    const missingMember = await fetch(`${baseUrl}/api/rounds/temp-vc`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ channelKey: 'Team A', userDiscordIds: ['567890123456789012'] })
    });
    assert.equal(missingMember.status, 404);

    const response = await fetch(`${baseUrl}/api/rounds/temp-vc`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ channelKey: 'Team A', userDiscordIds: memberIds })
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await response.json(), {
      channelName: 'Team A Voice',
      userGrantedCount: 2,
      fillInGranted: true,
      failedCount: 1
    });
    assert.deepEqual(grantRequests, [{
      channelKey: 'Team A',
      userIds: memberIds,
      actorLabel: 'cowboy'
    }]);
  }, {
    discordId: '123456789012345678',
    memberRecords: memberIds.map((discordId) => ({
      _id: discordId,
      discordId,
      username: `member.${discordId.slice(-4)}`
    })),
    canGrabRoundReactions: async () => allowed,
    listTempVcChannels: async () => [{ key: 'Team A', name: 'Team A Voice' }],
    grantTempVcAccess: async (request) => {
      grantRequests.push(request);
      return {
        channelName: 'Team A Voice',
        userGrantedCount: 2,
        fillInGranted: true,
        failedCount: 1
      };
    }
  });
});

test('Hoedown Reset requires staff, the current impact, and the Team App password', async () => {
  let allowed = false;
  const actionRequests = [];
  const logMessages = [];
  const actions = [{
    channelKey: 'Opt-In',
    channelId: '123456789012345678',
    action: 'wipe-messages',
    description: 'Delete recent messages from the Opt-In channel.'
  }];
  const settings = { ENABLE_LOGGING: true };
  await withServer(async ({ baseUrl, password }) => {
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const headers = {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json'
    };

    const denied = await fetch(`${baseUrl}/api/rounds/hoedown-reset/impact`, { headers });
    assert.equal(denied.status, 403);
    assert.deepEqual(actionRequests, []);

    allowed = true;
    const impactResponse = await fetch(`${baseUrl}/api/rounds/hoedown-reset/impact`, { headers });
    assert.equal(impactResponse.status, 200);
    assert.equal(impactResponse.headers.get('cache-control'), 'private, no-store');
    const impact = await impactResponse.json();
    assert.deepEqual(impact.actions, [{
      action: 'wipe-messages',
      description: 'Delete recent messages from the Opt-In channel; Discord bulk deletion skips messages older than 14 days.'
    }]);
    const correctImpactId = getHoedownResetImpactId(actions);

    const wrongPassword = await fetch(`${baseUrl}/api/rounds/hoedown-reset`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ password: 'NotTheAccountPassword123!', impactId: correctImpactId })
    });
    assert.equal(wrongPassword.status, 401);
    assert.deepEqual(actionRequests, []);
    assert.deepEqual(logMessages, ['(denied: incorrect Team App password)']);

    const staleImpact = await fetch(`${baseUrl}/api/rounds/hoedown-reset`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ password, impactId: 'a'.repeat(64) })
    });
    assert.equal(staleImpact.status, 409);
    assert.deepEqual(actionRequests, []);

    const response = await fetch(`${baseUrl}/api/rounds/hoedown-reset`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ password, impactId: correctImpactId })
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await response.json(), {
      plannedCount: 1,
      completedCount: 1,
      failedCount: 0,
      failed: []
    });
    assert.deepEqual(actionRequests, [{
      settings,
      actor: { username: 'cowboy', discordId: '123456789012345678' }
    }]);
    assert.deepEqual(logMessages, [
      '(denied: incorrect Team App password)',
      '(attempt from Team App)'
    ]);
  }, {
    discordId: '123456789012345678',
    canGrabRoundReactions: async () => allowed,
    getHoedownResetImpact: async () => ({ settings, actions }),
    performHoedownReset: async (request) => {
      actionRequests.push(request);
      return {
        plannedCount: 1,
        completedCount: 1,
        failedCount: 0,
        failed: []
      };
    },
    logHoedownResetUsage: async ({ message }) => logMessages.push(message)
  });
});

test('round generation is locked across clients and reports the last clicker', async () => {
  let releaseGeneration;
  let markGenerationStarted;
  const generationStarted = new Promise((resolve) => { markGenerationStarted = resolve; });
  const generationResult = new Promise((resolve) => { releaseGeneration = resolve; });
  let generationCount = 0;
  let generationActor;

  await withServer(async ({ baseUrl, password, user }) => {
    user.discordUsername = 'discord.cowboy';
    user.discordAvatarUrl = 'https://cdn.discordapp.com/avatars/123456789012345678/avatar.png';
    const device = deviceInfo(
      '01234567-89ab-42cd-8abc-0123456789ab',
      '11234567-89ab-42cd-8abc-0123456789ab'
    );
    const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'cowboy', password, ...device })
    });
    const { token } = await loginResponse.json();
    const headers = { authorization: `Bearer ${token}` };
    const outcome = {
      draft: {
        round: 2,
        reactedPlayerCount: 4,
        eligiblePlayerCount: 4,
        excludedPlayers: [],
        checks: {
          final: {
            previousConflicts: [],
            avoidConflicts: [],
            regionErrors: []
          }
        }
      },
      postingStatus: 'disabled'
    };
    try {
      const firstRequest = fetch(`${baseUrl}/api/rounds/grab-reactions`, {
        method: 'POST',
        headers
      });
      await generationStarted;

      const runningStatusResponse = await fetch(`${baseUrl}/api/rounds/grab-reactions/status`, { headers });
      const runningStatus = await runningStatusResponse.json();
      assert.equal(runningStatus.running, true);
      assert.deepEqual(runningStatus.lastClickedBy, {
        username: 'cowboy',
        discordUsername: 'discord.cowboy',
        avatarUrl: 'https://cdn.discordapp.com/avatars/123456789012345678/avatar.png'
      });

      const competingResponse = await fetch(`${baseUrl}/api/rounds/grab-reactions`, {
        method: 'POST',
        headers
      });
      assert.equal(competingResponse.status, 409);
      assert.equal(generationCount, 1);
      assert.equal((await competingResponse.json()).roundActionState.running, true);

      releaseGeneration(outcome);
      const completedResponse = await firstRequest;
      assert.equal(completedResponse.status, 200);
      assert.equal((await completedResponse.json()).conflictsFound, false);
      const completedStatusResponse = await fetch(`${baseUrl}/api/rounds/grab-reactions/status`, { headers });
      const completedStatus = await completedStatusResponse.json();
      assert.equal(completedStatus.running, false);
      assert.equal(completedStatus.lastOutcome, 'success');
      assert.equal(completedStatus.lastClickedBy.discordUsername, 'discord.cowboy');
      assert.deepEqual(generationActor, {
        discordId: '123456789012345678',
        username: 'cowboy',
        discordUsername: 'discord.cowboy',
        avatarUrl: 'https://cdn.discordapp.com/avatars/123456789012345678/avatar.png'
      });
    } finally {
      releaseGeneration(outcome);
    }
  }, {
    discordId: '123456789012345678',
    canGrabRoundReactions: async () => true,
    grabRoundReactions: async (actor) => {
      generationActor = actor;
      generationCount += 1;
      markGenerationStarted();
      return generationResult;
    }
  });
});

test('round action status restores its last clicker from the saved Team Check draft', async () => {
  const generatedAt = new Date('2026-11-30T12:00:00.000Z');
  await withServer(async ({ baseUrl, password }) => {
    const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo(
          '21234567-89ab-42cd-8abc-0123456789ab',
          '31234567-89ab-42cd-8abc-0123456789ab'
        )
      })
    });
    const { token } = await loginResponse.json();
    const response = await fetch(`${baseUrl}/api/rounds/grab-reactions/status`, {
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      running: false,
      lastClickedBy: {
        username: 'saved.admin',
        discordUsername: 'saved.discord',
        avatarUrl: 'https://cdn.discordapp.com/avatars/123456789012345678/avatar.png'
      },
      lastClickedAt: generatedAt.toISOString(),
      lastOutcome: 'success'
    });
  }, {
    roundDraftCollection: new MemoryCollection([{
      _id: 'current',
      status: 'pending',
      generationActivity: {
        actor: {
          discordId: '123456789012345678',
          username: 'saved.admin',
          discordUsername: 'saved.discord',
          avatarUrl: 'https://cdn.discordapp.com/avatars/123456789012345678/avatar.png'
        },
        startedAt: generatedAt
      }
    }])
  });
});

test('opening a ticket requires staff access and a registered member', async () => {
  let canOpenTickets = false;
  let creationRequest = null;
  await withServer(async ({ baseUrl, password }) => {
    const request = (targetDiscordId, headers = {}) => fetch(`${baseUrl}/api/tickets/open`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ targetDiscordId })
    });
    assert.equal((await request('234567890123456789')).status, 401);

    const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo(
          '41234567-89ab-42cd-8abc-0123456789ab',
          '51234567-89ab-42cd-8abc-0123456789ab'
        )
      })
    });
    const { token } = await loginResponse.json();
    const headers = { authorization: `Bearer ${token}` };

    canOpenTickets = true;
    assert.equal((await request('invalid', headers)).status, 400);
    canOpenTickets = false;
    assert.equal((await request('234567890123456789', headers)).status, 403);
    canOpenTickets = true;
    assert.equal((await request('345678901234567890', headers)).status, 404);

    const response = await request('234567890123456789', headers);
    assert.equal(response.status, 201);
    const result = await response.json();
    assert.deepEqual(result.ticket, {
      collectionName: 'member.one_Tickets',
      ticketId: '0123456789abcdef01234567'
    });
    assert.equal(result.warning, 'The member could not be notified by DM.');
    assert.deepEqual(creationRequest, {
      targetDiscordId: '234567890123456789',
      staffDiscordId: '123456789012345678'
    });
  }, {
    discordId: '123456789012345678',
    memberRecords: [{
      _id: '234567890123456789',
      discordId: '234567890123456789',
      username: 'member.one'
    }],
    canGrabRoundReactions: async () => canOpenTickets,
    createStaffTicket: async (input) => {
      creationRequest = input;
      return {
        ok: true,
        ticket: {
          collectionName: 'member.one_Tickets',
          ticketId: '0123456789abcdef01234567'
        },
        warning: 'The member could not be notified by DM.'
      };
    }
  });
});

test('ticket archive requires a session, filters summaries, and returns selected transcripts', async () => {
  const firstTicketId = new ObjectId('656565656565656565656565');
  const secondTicketId = new ObjectId('666666666666666666666666');
  const ticketDatabase = new MemoryTicketDatabase({
    cowboy_Tickets: [{
      _id: firstTicketId,
      ticketID: 'urgent follow-up',
      username: 'cowboy',
      userID: '123456789012345678',
      createdAt: '11/21/2026, 03:00 PM',
      closedAt: '11/21/2026, 04:00 PM EST',
      status: 'Closed',
      staffIDs: ['987654321098765432'],
      messages: [{
        authorID: '123456789012345678',
        authorName: 'Cowboy',
        content: 'I need help.',
        timestamp: '11/21/2026, 03:00 PM'
      }]
    }, {
      _id: new ObjectId('696969696969696969696969'),
      ticketID: 'open ticket',
      username: 'cowboy',
      userID: '123456789012345678',
      createdAt: '11/22/2026, 01:00 PM',
      status: 'Open',
      staffIDs: []
    }],
    player_Tickets: [{
      _id: secondTicketId,
      ticketID: 'older ticket',
      username: 'player',
      userID: '234567890123456789',
      createdAt: '11/20/2026, 10:00 AM',
      status: 'Closed',
      staffIDs: []
    }],
    cowboy_old_Tickets: [{
      _id: new ObjectId('606060606060606060606060'),
      ticketID: 'earlier ticket',
      username: 'cowboy.old',
      userID: '123456789012345678',
      createdAt: '11/19/2026, 01:00 PM',
      status: 'Closed',
      staffIDs: []
    }],
    active_Tickets: [{
      _id: new ObjectId('686868686868686868686868'),
      ticketID: 'active ticket',
      username: 'active',
      userID: '345678901234567890',
      createdAt: '11/22/2026, 01:00 PM',
      status: 'Open',
      staffIDs: ['987654321098765432']
    }],
    'josé_Tickets': [{
      _id: new ObjectId('676767676767676767676767'),
      ticketID: 'unrelated archived ticket',
      username: 'josé',
      userID: '456789012345678901',
      createdAt: '11/21/2026, 01:00 PM',
      status: 'Closed',
      staffIDs: []
    }]
  });
  await withServer(async ({ baseUrl, password }) => {
    const unauthorized = await fetch(`${baseUrl}/api/tickets`);
    assert.equal(unauthorized.status, 401);

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const headers = { authorization: `Bearer ${token}` };
    const response = await fetch(
      `${baseUrl}/api/tickets?search=urgent&from=2026-11-21&to=2026-11-21`,
      { headers }
    );
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(result.total, 1);
    assert.equal(result.collectionCount, 5);
    assert.deepEqual(result.tickets, [{
      collectionName: 'cowboy_Tickets',
      ticketId: firstTicketId.toHexString(),
      ticketID: 'urgent follow-up',
      username: 'cowboy',
      userID: '123456789012345678',
      createdAt: '11/21/2026, 03:00 PM',
      closedAt: '11/21/2026, 04:00 PM EST',
      status: 'Closed',
      staffIDs: ['987654321098765432']
    }]);

    const openTicketsResponse = await fetch(`${baseUrl}/api/tickets?search=Open`, { headers });
    const openTickets = await openTicketsResponse.json();
    assert.equal(openTicketsResponse.status, 200);
    assert.equal(openTickets.total, 2);
    assert.equal(openTickets.tickets.every((ticket) => ticket.status === 'Open'), true);

    const unauthorizedPeople = await fetch(`${baseUrl}/api/ticket-people`);
    assert.equal(unauthorizedPeople.status, 401);
    const peopleResponse = await fetch(`${baseUrl}/api/ticket-people?search=cowboy`, { headers });
    const peopleResult = await peopleResponse.json();
    assert.equal(peopleResponse.status, 200);
    assert.equal(peopleResult.total, 1);
    assert.deepEqual(peopleResult.people[0], {
      personId: '123456789012345678',
      userID: '123456789012345678',
      username: 'cowboy',
      latestCreatedAt: '11/22/2026, 01:00 PM',
      ticketCount: 3,
      openTicketCount: 1,
      closedTicketCount: 2,
      collectionNames: ['cowboy_Tickets', 'cowboy_old_Tickets']
    });

    const unauthorizedPersonHistory = await fetch(
      `${baseUrl}/api/ticket-people/123456789012345678/tickets`
    );
    assert.equal(unauthorizedPersonHistory.status, 401);
    const personTicketsResponse = await fetch(
      `${baseUrl}/api/ticket-people/123456789012345678/tickets`,
      { headers }
    );
    const personTickets = await personTicketsResponse.json();
    assert.equal(personTicketsResponse.status, 200);
    assert.equal(personTickets.total, 3);
    assert.deepEqual(personTickets.tickets.map((ticket) => ticket.status), ['Open', 'Closed', 'Closed']);

    const unauthorizedDetail = await fetch(
      `${baseUrl}/api/tickets/cowboy_Tickets/${firstTicketId.toHexString()}`
    );
    assert.equal(unauthorizedDetail.status, 401);

    const detailResponse = await fetch(
      `${baseUrl}/api/tickets/cowboy_Tickets/${firstTicketId.toHexString()}`,
      { headers }
    );
    const detail = await detailResponse.json();
    assert.equal(detailResponse.status, 200);
    assert.equal(detail.ticket.ticketID, 'urgent follow-up');
    assert.deepEqual(detail.ticket.messages, [{
      authorID: '123456789012345678',
      authorName: 'Cowboy',
      content: 'I need help.',
      timestamp: '11/21/2026, 03:00 PM',
      authorAvatarUrl: '',
      mirrorMessageID: '',
      editedByID: '',
      editedByName: '',
      editedAt: '',
      canEdit: false
    }]);

    const invalidCollection = await fetch(
      `${baseUrl}/api/tickets/users/cowboy/${firstTicketId.toHexString()}`,
      { headers }
    );
    assert.equal(invalidCollection.status, 404);
  }, { ticketDatabase });
});

test('ticket replies require a session, use the app username, and reject closed tickets', async () => {
  const openTicketId = new ObjectId();
  const closedTicketId = new ObjectId();
  const ticketDatabase = new MemoryTicketDatabase({
    'player_Tickets': [
      {
        _id: openTicketId,
        username: 'player',
        userID: '123456789012345678',
        ticketChannelID: '234567890123456789',
        status: 'Open',
        messages: [{
          authorID: '123456789012345678',
          authorName: 'player',
          authorAvatarUrl: 'https://cdn.discordapp.com/avatars/123456789012345678/player.png',
          content: 'Hello',
          timestamp: '11/22/2026'
        }]
      },
      {
        _id: closedTicketId,
        username: 'player',
        userID: '123456789012345678',
        ticketChannelID: '234567890123456789',
        status: 'Closed'
      }
    ]
  });
  const replies = [];
  await withServer(async ({ baseUrl, password }) => {
    const body = JSON.stringify({ replyText: 'We can help with that.' });
    const unauthorized = await fetch(
      `${baseUrl}/api/tickets/player_Tickets/${openTicketId.toHexString()}/reply`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body }
    );
    assert.equal(unauthorized.status, 401);

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const detailResponse = await fetch(
      `${baseUrl}/api/tickets/player_Tickets/${openTicketId.toHexString()}`,
      { headers }
    );
    const detail = await detailResponse.json();
    assert.equal(detail.canReply, true);
    assert.equal(detail.ticket.messages[0].authorAvatarUrl, 'https://cdn.discordapp.com/avatars/123456789012345678/player.png');
    const openResponse = await fetch(
      `${baseUrl}/api/tickets/player_Tickets/${openTicketId.toHexString()}/reply`,
      { method: 'POST', headers, body }
    );
    const openResult = await openResponse.json();
    assert.equal(openResponse.status, 200);
    assert.deepEqual(openResult, { authorName: 'linked#0001' });
    assert.equal(replies.length, 1);
    assert.equal(replies[0].collectionName, 'player_Tickets');
    assert.equal(replies[0].appUsername, 'cowboy');
    assert.equal(replies[0].staffDiscordId, '123456789012345678');
    assert.equal(replies[0].replyText, 'We can help with that.');

    const closedResponse = await fetch(
      `${baseUrl}/api/tickets/player_Tickets/${closedTicketId.toHexString()}/reply`,
      { method: 'POST', headers, body }
    );
    assert.equal(closedResponse.status, 409);
    assert.equal(replies.length, 1);
  }, {
    ticketDatabase,
    discordId: '123456789012345678',
    sendTicketReply: async (reply) => {
      replies.push(reply);
      return { ok: true, authorName: 'linked#0001' };
    }
  });

});

test('ticket replies require an administrator-linked Discord account', async () => {
  const openTicketId = new ObjectId();
  const ticketDatabase = new MemoryTicketDatabase({
    player_Tickets: [{
      _id: openTicketId,
        ticketID: 'player ticket',
        username: 'player',
        userID: '123456789012345678',
        ticketChannelID: '987654321098765432',
        status: 'Open',
        messages: []
      }]
  });
  let sendCalls = 0;
  await withServer(async ({ baseUrl, password }) => {
    const login = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          username: 'cowboy',
          password,
          ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
        })
    });
    const { token } = await login.json();
    const detailResponse = await fetch(
      `${baseUrl}/api/tickets/player_Tickets/${openTicketId.toHexString()}`,
      { headers: { authorization: `Bearer ${token}` } }
    );
    assert.equal((await detailResponse.json()).canReply, false);
    const response = await fetch(
      `${baseUrl}/api/tickets/player_Tickets/${openTicketId.toHexString()}/reply`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ replyText: 'Reply without linked Discord' })
      }
    );
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /administrator must link/i);
    assert.equal(sendCalls, 0);
  }, {
    ticketDatabase,
    sendTicketReply: async () => {
      sendCalls += 1;
      return { ok: true };
    }
  });
});

test('staff chat is stored as internal channel content without invoking customer replies', async () => {
  const ticketId = new ObjectId();
  const staffId = '987654321098765432';
  const ticket = {
    _id: ticketId,
    ticketID: 'player ticket',
    username: 'player',
    userID: '123456789012345678',
    ticketChannelID: '234567890123456789',
    status: 'Open',
    staffIDs: [staffId],
    messages: []
  };
  const ticketDatabase = new MemoryTicketDatabase({ player_Tickets: [ticket] });
  const staffMessages = [];
  let replyCalls = 0;
  let syncCalls = 0;
  await withServer(async ({ baseUrl, password, user }) => {
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const sent = await fetch(
      `${baseUrl}/api/tickets/player_Tickets/${ticketId.toHexString()}/staff-chat`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ messageText: 'I will check this with the team.' })
      }
    );
    assert.equal(sent.status, 200);
    assert.deepEqual(await sent.json(), { authorName: 'linked#0001' });
    assert.equal(staffMessages.length, 1);
    assert.equal(staffMessages[0].staffDiscordId, staffId);
    assert.equal(staffMessages[0].messageText, 'I will check this with the team.');
    assert.equal(replyCalls, 0);

    const detailResponse = await fetch(
      `${baseUrl}/api/tickets/player_Tickets/${ticketId.toHexString()}?syncStaffChat=true`,
      { headers: { authorization: `Bearer ${token}` } }
    );
    const detail = await detailResponse.json();
    assert.equal(detailResponse.status, 200);
    assert.equal(syncCalls, 1);
    assert.equal(detail.ticket.messages.length, 2);
    assert.ok(detail.ticket.messages.every((message) =>
      message.messageType === 'staff-chat' && message.canEdit === false));
    delete user.discordId;
    const unlinked = await fetch(
      `${baseUrl}/api/tickets/player_Tickets/${ticketId.toHexString()}/staff-chat`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ messageText: 'This should not be sent.' })
      }
    );
    assert.equal(unlinked.status, 409);
    assert.equal(staffMessages.length, 1);
    assert.equal(replyCalls, 0);
  }, {
    ticketDatabase,
    discordId: staffId,
    sendTicketReply: async () => {
      replyCalls += 1;
      return { ok: true, authorName: 'linked#0001' };
    },
    sendTicketStaffMessage: async ({ ticket: currentTicket, ...input }) => {
      staffMessages.push(input);
      currentTicket.messages.push({
        sourceMessageID: '456789012345678901',
        mirrorMessageID: '456789012345678901',
        authorID: input.staffDiscordId,
        authorName: 'linked#0001',
        messageType: 'staff-chat',
        content: input.messageText,
        timestamp: '11/22/2026, 12:00 AM'
      });
      return { ok: true, authorName: 'linked#0001' };
    },
    syncTicketStaffChat: async ({ ticket: currentTicket }) => {
      syncCalls += 1;
      currentTicket.messages.push({
        sourceMessageID: '345678901234567890',
        mirrorMessageID: '345678901234567890',
        authorID: staffId,
        authorName: 'linked#0001',
        messageType: 'staff-chat',
        content: 'Earlier internal message.',
        timestamp: '11/21/2026, 11:00 PM'
      });
      return { ok: true };
    }
  });
});

test('open tickets can be closed normally or silently by linked staff', async () => {
  const normalTicketId = new ObjectId();
  const silentTicketId = new ObjectId();
  const ticketDatabase = new MemoryTicketDatabase({
    player_Tickets: [
      {
        _id: normalTicketId,
        username: 'player',
        userID: '123456789012345678',
        ticketChannelID: '234567890123456789',
        status: 'Open'
      },
      {
        _id: silentTicketId,
        username: 'player',
        userID: '123456789012345678',
        ticketChannelID: '345678901234567890',
        status: 'Open'
      }
    ]
  });
  const closeCalls = [];
  await withServer(async ({ baseUrl, password }) => {
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const close = async (ticketId, mode) => fetch(
      `${baseUrl}/api/tickets/player_Tickets/${ticketId.toHexString()}/close`,
      { method: 'POST', headers, body: JSON.stringify({ mode }) }
    );

    const invalidMode = await close(normalTicketId, 'unexpected');
    assert.equal(invalidMode.status, 400);
    const normalResponse = await close(normalTicketId, 'normal');
    assert.equal(normalResponse.status, 200);
    assert.deepEqual(await normalResponse.json(), { mode: 'normal', warning: '' });
    const silentResponse = await close(silentTicketId, 'silent');
    assert.equal(silentResponse.status, 200);
    assert.deepEqual(await silentResponse.json(), { mode: 'silent', warning: '' });
    assert.deepEqual(closeCalls.map(({ mode }) => mode), ['normal', 'silent']);
    assert.ok(closeCalls.every(({ closedByID }) => closedByID === '123456789012345678'));
    assert.equal(ticketDatabase.collection('player_Tickets').items.every((ticket) => ticket.status === 'Closed'), true);

    const alreadyClosed = await close(normalTicketId, 'normal');
    assert.equal(alreadyClosed.status, 409);
    assert.equal(closeCalls.length, 2);
  }, {
    ticketDatabase,
    discordId: '123456789012345678',
    closeTicket: async ({ ticket, collectionName, mode, closedByID }) => {
      closeCalls.push({ ticket, collectionName, mode, closedByID });
      ticket.status = 'Closed';
      return { ok: true };
    }
  });
});

test('clearing ticket bot DMs requires linked staff and leaves the saved ticket intact', async () => {
  const openTicketId = new ObjectId();
  const closedTicketId = new ObjectId();
  const ticketDatabase = new MemoryTicketDatabase({
    player_Tickets: [
      {
        _id: openTicketId,
        username: 'player',
        userID: '234567890123456789',
        ticketChannelID: '345678901234567890',
        status: 'Open',
        messages: [{ mirrorMessageID: '456789012345678901', content: 'Keep this transcript.' }]
      },
      {
        _id: closedTicketId,
        username: 'player',
        userID: '234567890123456789',
        ticketChannelID: '567890123456789012',
        status: 'Closed'
      }
    ]
  });
  const originalMessages = JSON.parse(JSON.stringify(
    ticketDatabase.collection('player_Tickets').items[0].messages
  ));
  const clearCalls = [];
  await withServer(async ({ baseUrl, password }) => {
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const route = (ticketId) =>
      `${baseUrl}/api/tickets/player_Tickets/${ticketId.toHexString()}/clear-bot-messages`;

    const unauthorized = await fetch(route(openTicketId), { method: 'POST' });
    assert.equal(unauthorized.status, 401);

    const headers = { authorization: `Bearer ${token}` };
    const cleared = await fetch(route(openTicketId), { method: 'POST', headers });
    assert.equal(cleared.status, 200);
    assert.deepEqual(await cleared.json(), { deletedCount: 4, failedCount: 1 });
    assert.equal(clearCalls.length, 1);
    assert.equal(clearCalls[0].ticket._id.toHexString(), openTicketId.toHexString());
    assert.equal(clearCalls[0].collectionName, 'player_Tickets');
    assert.equal(clearCalls[0].staffDiscordId, '123456789012345678');
    assert.deepEqual(ticketDatabase.collection('player_Tickets').items[0].messages, originalMessages);

    const closed = await fetch(route(closedTicketId), { method: 'POST', headers });
    assert.equal(closed.status, 409);
    assert.equal(clearCalls.length, 1);
  }, {
    ticketDatabase,
    discordId: '123456789012345678',
    clearTicketBotMessages: async (input) => {
      clearCalls.push(input);
      return { ok: true, deletedCount: 4, failedCount: 1 };
    }
  });
});

test('ticket bot DM clearing requires a linked Discord account', async () => {
  const ticketId = new ObjectId();
  const ticketDatabase = new MemoryTicketDatabase({
    player_Tickets: [{
      _id: ticketId,
      userID: '234567890123456789',
      ticketChannelID: '345678901234567890',
      status: 'Open'
    }]
  });
  let clearCalls = 0;
  await withServer(async ({ baseUrl, password }) => {
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const response = await fetch(
      `${baseUrl}/api/tickets/player_Tickets/${ticketId.toHexString()}/clear-bot-messages`,
      { method: 'POST', headers: { authorization: `Bearer ${token}` } }
    );
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /administrator must link/i);
    assert.equal(clearCalls, 0);
  }, {
    ticketDatabase,
    clearTicketBotMessages: async () => {
      clearCalls += 1;
      return { ok: true, deletedCount: 0, failedCount: 0 };
    }
  });
});

test('ticket closing requires an administrator-linked Discord account', async () => {
  const ticketId = new ObjectId();
  const ticketDatabase = new MemoryTicketDatabase({
    player_Tickets: [{
      _id: ticketId,
      userID: '123456789012345678',
      ticketChannelID: '234567890123456789',
      status: 'Open'
    }]
  });
  let closeCalls = 0;
  await withServer(async ({ baseUrl, password }) => {
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const response = await fetch(
      `${baseUrl}/api/tickets/player_Tickets/${ticketId.toHexString()}/close`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'silent' })
      }
    );
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /administrator must link/i);
    assert.equal(closeCalls, 0);
  }, {
    ticketDatabase,
    closeTicket: async () => {
      closeCalls += 1;
      return { ok: true };
    }
  });
});

test('staff replies can be edited in place, but customer messages cannot', async () => {
  const ticketId = new ObjectId();
  const staffId = '987654321098765432';
  const customerId = '123456789012345678';
  const staffMirrorId = '234567890123456789';
  const customerMirrorId = '345678901234567890';
  const ticket = {
    _id: ticketId,
    ticketID: 'player ticket',
    username: 'player',
    userID: customerId,
    ticketChannelID: '876543210987654321',
    status: 'Open',
    staffIDs: [staffId, customerId],
    messages: [
      {
        sourceMessageID: '456789012345678901',
        mirrorMessageID: staffMirrorId,
        authorID: staffId,
        authorName: 'helper#0001',
        content: 'Original staff reply',
        timestamp: '11/21/2026, 01:00 PM'
      },
      {
        sourceMessageID: '567890123456789012',
        mirrorMessageID: customerMirrorId,
        authorID: customerId,
        authorName: 'player#0001',
        content: 'Customer message',
        timestamp: '11/21/2026, 01:01 PM'
      }
    ]
  };
  const ticketDatabase = new MemoryTicketDatabase({ player_Tickets: [ticket] });
  const editCalls = [];
  await withServer(async ({ baseUrl, password }) => {
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const detailResponse = await fetch(
      `${baseUrl}/api/tickets/player_Tickets/${ticketId.toHexString()}`,
      { headers }
    );
    const detail = await detailResponse.json();
    assert.equal(detail.ticket.messages[0].canEdit, true);
    assert.equal(detail.ticket.messages[1].canEdit, false);

    const edited = await fetch(
      `${baseUrl}/api/tickets/player_Tickets/${ticketId.toHexString()}/messages/${staffMirrorId}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ replyText: 'Corrected staff reply' })
      }
    );
    assert.equal(edited.status, 200);
    assert.equal(ticket.messages[0].content, 'Corrected staff reply');
    assert.equal(ticket.messages[0].editedByID, staffId);
    assert.equal(ticket.messages[0].editedByName, 'cowboy#0001');
    assert.equal(ticket.messages[0].editedAt, editCalls[0].editedAt);
    assert.equal(editCalls.length, 1);
    assert.equal(editCalls[0].message.mirrorMessageID, staffMirrorId);
    assert.equal(editCalls[0].editorDiscordId, staffId);
    const refreshedTranscript = await fetch(
      `${baseUrl}/api/tickets/player_Tickets/${ticketId.toHexString()}`,
      { headers }
    );
    const refreshedTicket = await refreshedTranscript.json();
    assert.equal(refreshedTicket.ticket.messages[0].editedByName, 'cowboy#0001');

    const customerEdit = await fetch(
      `${baseUrl}/api/tickets/player_Tickets/${ticketId.toHexString()}/messages/${customerMirrorId}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ replyText: 'Attempt to edit customer' })
      }
    );
    assert.equal(customerEdit.status, 403);
    assert.equal(editCalls.length, 1);
  }, {
    ticketDatabase,
    discordId: staffId,
    editTicketReply: async (input) => {
      editCalls.push(input);
      return {
        ok: true,
        editedByID: input.editorDiscordId,
        editedByName: 'cowboy#0001',
        editedAt: input.editedAt
      };
    }
  });
});

test('avoid pairing creation saves MongoDB relationships using selected member usernames', async () => {
  await withServer(async ({
    baseUrl,
    password,
    mongoAvoidUpdates
  }) => {
    const unauthorized = await fetch(`${baseUrl}/api/avoids`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        avoiderDiscordId: '123456789012345678',
        avoidedDiscordIds: ['234567890123456789']
      })
    });
    assert.equal(unauthorized.status, 401);

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const response = await fetch(`${baseUrl}/api/avoids`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        avoiderDiscordId: '123456789012345678',
        avoidedDiscordIds: ['234567890123456789']
      })
    });
    const result = await response.json();
    const selectedUsers = [
      { id: '123456789012345678', username: 'test.player' },
      { id: '234567890123456789', username: 'target.player' }
    ];

    assert.equal(response.status, 200);
    assert.deepEqual(result, {
      success: true,
      mongodb: { relationshipCount: 1 }
    });
    assert.deepEqual(mongoAvoidUpdates, [selectedUsers]);
  }, {
    memberRecords: [{
      _id: '123456789012345678',
      discordId: '123456789012345678',
      username: 'test.player',
      nickname: 'Test Player'
    }, {
      _id: '234567890123456789',
      discordId: '234567890123456789',
      username: 'target.player',
      nickname: 'Target Player'
    }]
  });
});

test('avoid pairing rejects self-avoid requests before MongoDB write', async () => {
  await withServer(async ({ baseUrl, password, mongoAvoidUpdates }) => {
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const response = await fetch(`${baseUrl}/api/avoids`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        avoiderDiscordId: '123456789012345678',
        avoidedDiscordIds: ['123456789012345678']
      })
    });

    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /cannot also be selected/);
    assert.deepEqual(mongoAvoidUpdates, []);
  });
});

test('avoid pairing reports MongoDB failures explicitly', async () => {
  await withServer(async ({ baseUrl, password }) => {
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const response = await fetch(`${baseUrl}/api/avoids`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        avoiderDiscordId: '123456789012345678',
        avoidedDiscordIds: ['234567890123456789']
      })
    });
    const result = await response.json();

    assert.equal(response.status, 502);
    assert.match(result.error, /MongoDB Avoids update failed/);
  }, {
    memberRecords: [{
      _id: '123456789012345678',
      discordId: '123456789012345678',
      username: 'test.player'
    }, {
      _id: '234567890123456789',
      discordId: '234567890123456789',
      username: 'target.player'
    }],
    saveAvoidRelationships: async () => {
      throw new Error('test MongoDB failure');
    }
  });
});

test('a Discord nickname failure prevents the MongoDB profile update', async () => {
  const failure = Object.assign(new Error('Missing Permissions'), { code: 50013 });
  await withServer(async ({ baseUrl, password, members }) => {
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab')
      })
    });
    const { token } = await login.json();
    const response = await fetch(`${baseUrl}/api/members/123456789012345678`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ nickname: 'New Nickname' })
    });
    const result = await response.json();

    assert.equal(response.status, 502);
    assert.match(result.error, /Manage Nicknames permission/);
    assert.equal(members.items[0].nickname, 'Test Player');
  }, {
    updateDiscordNickname: async () => {
      throw failure;
    }
  });
});

test('authenticated event streams publish badge and Bingo prompt updates', async () => {
  const account = await memberAccount();
  const memberChangeStream = new EventEmitter();
  memberChangeStream.close = async () => memberChangeStream.emit('close');
  const badgeChangeStream = new EventEmitter();
  badgeChangeStream.close = async () => badgeChangeStream.emit('close');
  const bingoPromptChangeStream = new EventEmitter();
  bingoPromptChangeStream.close = async () => bingoPromptChangeStream.emit('close');
  await withServer(async ({ baseUrl, user, jwtSecret }) => {
    const teamToken = makeToken({
      sub: user._id.toString(),
      ver: user.tokenVersion,
      deviceId: '01234567-89ab-42cd-8abc-0123456789ab',
      purpose: 'session'
    }, jwtSecret, Math.floor(Date.now() / 1000), 600);
    const memberLogin = await fetch(`${baseUrl}/api/member/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: account.username, password: memberTemporaryPassword })
    });
    const { token: memberToken } = await memberLogin.json();
    const teamResponse = await fetch(`${baseUrl}/api/members/stream`, {
      headers: { Authorization: `Bearer ${teamToken}` }
    });
    const memberResponse = await fetch(`${baseUrl}/api/member/auth/settings/badges/stream`, {
      headers: { Authorization: `Bearer ${memberToken}` }
    });
    assert.equal(teamResponse.status, 200);
    assert.equal(memberResponse.status, 200);
    assert.match(teamResponse.headers.get('content-type'), /text\/event-stream/);
    assert.match(memberResponse.headers.get('content-type'), /text\/event-stream/);

    const createReader = (response) => {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let streamText = '';
      return {
        reader,
        readUntil: async (pattern) => {
          while (!pattern.test(streamText)) {
            const chunk = await reader.read();
            assert.equal(chunk.done, false);
            streamText += decoder.decode(chunk.value);
          }
          const received = streamText;
          streamText = '';
          return received;
        }
      };
    };
    const teamStream = createReader(teamResponse);
    const memberStream = createReader(memberResponse);
    try {
      assert.match(await teamStream.readUntil(/event: tickets-resync/), /event: badges-resync/);
      assert.match(await memberStream.readUntil(/event: badges-resync/), /event: badges-resync/);

      badgeChangeStream.emit('change', { operationType: 'update' });
      assert.match(await teamStream.readUntil(/event: badges-resync/), /event: badges-resync/);
      assert.match(await memberStream.readUntil(/event: badges-resync/), /event: badges-resync/);

      bingoPromptChangeStream.emit('change', { operationType: 'update' });
      assert.match(await teamStream.readUntil(/event: bingo-cards-resync/), /event: bingo-cards-resync/);
    } finally {
      await teamStream.reader.cancel();
      await memberStream.reader.cancel();
    }
  }, {
    memberAccountDocuments: [account],
    memberChangeStream,
    badgeChangeStream,
    bingoPromptChangeStream
  });
});

test('authenticated event stream publishes member, Team Check, Avoids and Tickets updates', async () => {
  const memberChangeStream = new EventEmitter();
  memberChangeStream.close = async () => memberChangeStream.emit('close');
  const avoidsChangeStream = new EventEmitter();
  avoidsChangeStream.close = async () => avoidsChangeStream.emit('close');
  const teamCheckChangeStream = new EventEmitter();
  teamCheckChangeStream.close = async () => teamCheckChangeStream.emit('close');
  const roundDraftCollection = {
    watch: (pipeline, options) => {
      assert.deepEqual(pipeline, []);
      assert.deepEqual(options, { fullDocument: 'updateLookup' });
      return teamCheckChangeStream;
    }
  };
  const ticketChangeStream = new EventEmitter();
  ticketChangeStream.close = async () => ticketChangeStream.emit('close');
  const ticketDatabase = new MemoryTicketDatabase();
  let ticketWatchPipeline;
  let ticketWatchCount = 0;
  ticketDatabase.watch = (pipeline) => {
    ticketWatchCount += 1;
    ticketWatchPipeline = pipeline;
    return ticketChangeStream;
  };

  await withServer(async ({ baseUrl, user, jwtSecret, members }) => {
    const unauthorized = await fetch(`${baseUrl}/api/members/stream`);
    assert.equal(unauthorized.status, 401);

    const token = makeToken({
      sub: user._id.toString(),
      ver: user.tokenVersion,
      deviceId: '01234567-89ab-42cd-8abc-0123456789ab',
      purpose: 'session'
    }, jwtSecret, Math.floor(Date.now() / 1000), 600);
    const response = await fetch(`${baseUrl}/api/members/stream`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/event-stream/);

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let streamText = '';
    const readUntil = async (pattern) => {
      while (!pattern.test(streamText)) {
        const chunk = await reader.read();
        assert.equal(chunk.done, false);
        streamText += decoder.decode(chunk.value);
      }
      const received = streamText;
      streamText = '';
      return received;
    };
    const initial = await readUntil(/event: tickets-resync/);
    assert.match(initial, /event: resync/);
    assert.match(initial, /event: avoids-resync/);
    assert.match(initial, /event: tickets-resync/);
    assert.deepEqual(ticketWatchPipeline, [
      { $match: { 'ns.coll': { $regex: '^.*_Tickets$' } } }
    ]);

    teamCheckChangeStream.emit('change', {
      operationType: 'update',
      documentKey: { _id: 'current' },
      fullDocument: { _id: 'current', generationId: 'generation-command-update' }
    });
    const teamCheckUpdate = await readUntil(/event: round-draft-updated/);
    assert.match(teamCheckUpdate, /event: round-draft-updated/);
    assert.match(teamCheckUpdate, /"generationId":"generation-command-update"/);

    members.items[0].region = 'West';
    memberChangeStream.emit('change', {
      operationType: 'update',
      fullDocument: members.items[0]
    });
    const updateText = await readUntil(/event: member/);
    assert.match(updateText, /event: member/);
    assert.match(updateText, /"region":"West"/);
    assert.doesNotMatch(updateText, /not exposed/);

    avoidsChangeStream.emit('change', { operationType: 'update' });
    const avoidsUpdate = await readUntil(/event: avoids-resync/);
    assert.match(avoidsUpdate, /event: avoids-resync/);

    ticketChangeStream.emit('change', {
      operationType: 'insert',
      ns: { coll: 'player_Tickets' },
      documentKey: { _id: 'new-ticket' },
      fullDocument: { _id: 'new-ticket', userID: 'customer-1' }
    });
    const ticketUpdate = await readUntil(/event: tickets-resync/);
    assert.match(ticketUpdate, /event: ticket-created/);
    assert.match(ticketUpdate, /event: tickets-resync/);

    ticketChangeStream.emit('change', {
      operationType: 'update',
      ns: { coll: 'player_Tickets' },
      documentKey: { _id: 'new-ticket' },
      updateDescription: {
        updatedFields: {
          'messages.0': { authorID: 'customer-1', content: 'New ticket message.' }
        }
      },
      fullDocument: { userID: 'customer-1' }
    });
    const messageUpdate = await readUntil(/event: ticket-message/);
    assert.match(messageUpdate, /event: ticket-message/);
    assert.match(messageUpdate, /"collectionName":"player_Tickets"/);
    assert.doesNotMatch(messageUpdate, /event: ticket-customer-reply/);

    ticketChangeStream.emit('change', {
      operationType: 'update',
      ns: { coll: 'player_Tickets' },
      documentKey: { _id: 'new-ticket' },
      updateDescription: {
        updatedFields: {
          'messages.1': { authorID: 'customer-1', content: 'A later reply.' }
        }
      },
      fullDocument: { userID: 'customer-1' }
    });
    const memberReply = await readUntil(/event: ticket-customer-reply/);
    assert.match(memberReply, /event: ticket-message/);
    assert.match(memberReply, /event: ticket-member-reply/);
    assert.match(memberReply, /event: ticket-customer-reply/);

    ticketChangeStream.emit('change', {
      operationType: 'update',
      ns: { coll: 'player_Tickets' },
      documentKey: { _id: 'new-ticket' },
      updateDescription: {
        updatedFields: {
          'messages.2': {
            authorID: 'staff-1',
            messageType: 'staff-chat',
            content: 'Internal staff response.'
          },
          'staffIDs.0': 'staff-1'
        }
      },
      fullDocument: { userID: 'customer-1', staffIDs: ['staff-1'] }
    });
    const staffMessage = await readUntil(/event: ticket-message/);
    assert.doesNotMatch(staffMessage, /event: ticket-customer-reply/);
    assert.doesNotMatch(staffMessage, /event: ticket-staff-reply/);

    ticketChangeStream.emit('change', {
      operationType: 'update',
      ns: { coll: 'player_Tickets' },
      documentKey: { _id: 'new-ticket' },
      updateDescription: {
        updatedFields: {
          'messages.3': {
            authorID: 'staff-1',
            content: 'A public staff response.'
          },
          'staffIDs.0': 'staff-1'
        }
      },
      fullDocument: { userID: 'customer-1', staffIDs: ['staff-1'] }
    });
    const publicStaffReply = await readUntil(/event: ticket-staff-reply/);
    assert.match(publicStaffReply, /event: ticket-staff-reply/);

    ticketChangeStream.emit('close');
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(ticketWatchCount, 1);

    ticketChangeStream.emit('error', new Error('simulated ticket stream failure'));
    const failedStreamResync = await readUntil(/event: tickets-resync/);
    assert.match(failedStreamResync, /event: tickets-resync/);
    await reader.cancel();
  }, { memberChangeStream, avoidsChangeStream, roundDraftCollection, ticketDatabase });
});

test('admin temporary passwords require a password change before a session is granted', async () => {
  await withServer(async ({ baseUrl, user }) => {
    user.mustChangePassword = true;
    const device = deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab');
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'cowboy', password: 'InitialPassword!123', ...device })
    });
    const result = await response.json();
    assert.equal(result.passwordChangeRequired, true);
    assert.equal(typeof result.resetToken, 'string');
    const changed = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${result.resetToken}`
      },
      body: JSON.stringify({ password: 'NewPassword!4567' })
    });
    assert.equal(changed.status, 200);
    assert.deepEqual(await changed.json(), { passwordChanged: true });
  });
});

test('self-service password change rotates the session and invalidates the old token', async () => {
  await withServer(async ({ baseUrl, password }) => {
    const device = deviceInfo('01234567-89ab-42cd-8abc-0123456789ab', '11234567-89ab-42cd-8abc-0123456789ab');
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'cowboy', password, ...device })
    });
    const original = await login.json();
    const changedResponse = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${original.token}` },
      body: JSON.stringify({ currentPassword: password, password: 'ChangedPassword!789' })
    });
    const changed = await changedResponse.json();
    assert.equal(changedResponse.status, 200);
    assert.equal(changed.sessionsRevoked, true);
    assert.equal(typeof changed.token, 'string');

    const headers = {
      'x-app-device-id': device.deviceId,
      'x-app-launch-id': device.launchId,
      'x-app-device-name': device.deviceName,
      'x-app-platform': device.platform
    };
    const oldSession = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { ...headers, authorization: `Bearer ${original.token}` }
    });
    const newSession = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { ...headers, authorization: `Bearer ${changed.token}` }
    });
    assert.equal(oldSession.status, 401);
    assert.equal(newSession.status, 200);
  });
});

test('admin account creation returns a temporary password and disable revokes sessions', async () => {
  await withServer(async ({ baseUrl, user }) => {
    const authorization = 'Bearer test-admin-session-token-with-sufficient-randomness';
    const createdResponse = await fetch(`${baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'new.rider' })
    });
    const created = await createdResponse.json();
    assert.equal(createdResponse.status, 201);
    assert.equal(created.username, 'new.rider');
    assert.equal(typeof created.password, 'string');

    const disabledResponse = await fetch(`${baseUrl}/api/admin/users/set-active`, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'cowboy', active: false })
    });
    assert.equal(disabledResponse.status, 200);
    assert.equal(user.active, false);
    assert.equal(user.tokenVersion, 1);
  });
});

test('admin audit write failures log only sanitized error metadata', async () => {
  await withServer(async ({ baseUrl, audit }) => {
    const originalInsertOne = audit.insertOne;
    const originalConsoleError = console.error;
    const logs = [];
    audit.insertOne = async () => {
      const error = new Error('sensitive audit payload must not appear in logs');
      error.code = 'AUDIT_WRITE_FAILED';
      throw error;
    };
    console.error = (...values) => logs.push(values);
    let response;
    try {
      response = await fetch(`${baseUrl}/api/admin/users`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer test-admin-session-token-with-sufficient-randomness',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ username: 'audit.test' })
      });
    } finally {
      console.error = originalConsoleError;
      audit.insertOne = originalInsertOne;
    }

    const result = await response.json();
    assert.equal(response.status, 201);
    assert.equal(result.auditLogged, false);
    assert.match(JSON.stringify(logs), /AUDIT_WRITE_FAILED/);
    assert.doesNotMatch(JSON.stringify(logs), /sensitive audit payload/);
  });
});

test('failed sign-ins are permanently audited and alert once at the configured threshold', async () => {
  const memberPassword = 'MemberPassword!234';
  const memberPasswordHash = await bcrypt.hash(memberPassword, 4);
  const alerts = [];
  await withServer(async ({ baseUrl, audit }) => {
    const device = deviceInfo(
      '01234567-89ab-42cd-8abc-0123456789ab',
      '11234567-89ab-42cd-8abc-0123456789ab'
    );
    const teamLogin = () => fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'cowboy', password: 'WrongPassword!123', ...device })
    });
    for (let attempt = 0; attempt < 5; attempt += 1) {
      assert.equal((await teamLogin()).status, 401);
    }
    assert.equal(alerts.length, 1);
    assert.match(alerts[0], /5 failed Team App sign-in attempts/);
    assert.doesNotMatch(alerts[0], /cowboy|WrongPassword|127\.0\.0\.1/);

    assert.equal((await teamLogin()).status, 401);
    const memberResponse = await fetch(`${baseUrl}/api/member/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'member.rider', password: 'WrongMemberPassword!123' })
    });
    assert.equal(memberResponse.status, 401);
    const adminResponse = await fetch(`${baseUrl}/api/admin/passkeys/login/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeId: 'invalid-challenge', response: {} })
    });
    assert.equal(adminResponse.status, 400);

    const failures = audit.items.filter((event) => event.action === 'sign-in-failed');
    assert.equal(failures.length, 8);
    assert.ok(failures.every((event) => event.actor === 'system' && event.expiresAt === undefined));
    assert.ok(failures.some((event) =>
      event.username === 'cowboy' && event.details.accountType === 'team-app'));
    assert.ok(failures.some((event) =>
      event.username === 'member.rider' && event.details.accountType === 'member-app'));
    assert.ok(failures.some((event) =>
      event.username === 'admin' && event.details.accountType === 'admin-passkey'));
    assert.doesNotMatch(JSON.stringify(failures), /WrongPassword|MemberPassword|127\.0\.0\.1/);
    assert.equal(audit.items.filter((event) => event.action === 'sign-in-failure-alert').length, 1);
  }, {
    memberAccountDocuments: [{
      _id: new ObjectId(),
      username: 'member.rider',
      passwordHash: memberPasswordHash,
      active: true,
      tokenVersion: 0
    }],
    sendSecurityAlert: async (message) => alerts.push(message)
  });
});

test('admin can delete a Team App login and its device history while retaining audit records', async () => {
  await withServer(async ({ baseUrl, users, devices, user, audit }) => {
    const authorization = 'Bearer test-admin-session-token-with-sufficient-randomness';
    const device = { userId: user._id, deviceId: '01234567-89ab-42cd-8abc-0123456789ab' };
    const unrelatedDevice = { userId: new ObjectId(), deviceId: '11234567-89ab-42cd-8abc-0123456789ab' };
    devices.items.push(device, unrelatedDevice);

    const unauthorized = await fetch(`${baseUrl}/api/admin/users/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'cowboy' })
    });
    assert.equal(unauthorized.status, 401);

    const response = await fetch(`${baseUrl}/api/admin/users/delete`, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'cowboy' })
    });
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.deleted, true);
    assert.equal(result.deviceHistoryDeleted, 1);
    assert.equal(users.items.some((account) => account.username === 'cowboy'), false);
    assert.deepEqual(devices.items, [unrelatedDevice]);
    assert.equal(audit.items.at(-1).action, 'delete-account');
    assert.deepEqual(audit.items.at(-1).details, {
      accountType: 'team',
      deviceHistoryDeleted: 1
    });
  });
});

test('account deletion rolls back if device history cannot be deleted', async () => {
  await withServer(async ({ baseUrl, users, devices, user }) => {
    const authorization = 'Bearer test-admin-session-token-with-sufficient-randomness';
    const device = { userId: user._id, deviceId: '01234567-89ab-42cd-8abc-0123456789ab' };
    devices.items.push(device);
    devices.deleteMany = async () => {
      throw new Error('Simulated device-history deletion failure.');
    };

    const response = await fetch(`${baseUrl}/api/admin/users/delete`, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'cowboy' })
    });

    assert.equal(response.status, 503);
    assert.equal(users.items.some((account) => account.username === 'cowboy'), true);
    assert.deepEqual(devices.items, [device]);
  });
});

test('admin can list Beta Tester applications without exposing stored fields', async () => {
  const authorization = 'Bearer test-admin-session-token-with-sufficient-randomness';
  const appliedAt = new Date('2025-01-02T03:04:05.000Z');
  await withServer(async ({ baseUrl }) => {
    const unauthorized = await fetch(`${baseUrl}/api/admin/beta-testers`);
    assert.equal(unauthorized.status, 401);

    const response = await fetch(`${baseUrl}/api/admin/beta-testers`, {
      headers: { authorization }
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      applications: [{
        discordId: '123456789012345678',
        username: 'test.user',
        nickname: 'Test User',
        status: 'pending',
        appliedAt: appliedAt.toISOString(),
        reviewedAt: null
      }]
    });
  }, {
    betaTesterDocuments: [{
      _id: '123456789012345678',
      discordId: '123456789012345678',
      username: 'test.user',
      nickname: 'Test User',
      status: 'pending',
      appliedAt,
      passwordHash: 'must-not-be-returned'
    }]
  });
});

test('admin Beta Tester review synchronizes role and retains denied applications', async () => {
  const authorization = 'Bearer test-admin-session-token-with-sufficient-randomness';
  const discordId = '123456789012345678';
  await withServer(async ({
    baseUrl,
    betaTesters,
    betaTesterRoleChanges,
    betaTesterWelcomeMessages,
    audit
  }) => {
    const approve = await fetch(`${baseUrl}/api/admin/beta-testers/${discordId}/approve`, {
      method: 'POST',
      headers: { authorization }
    });
    assert.equal(approve.status, 200);
    const approvalResult = await approve.json();
    assert.equal(approvalResult.status, 'approved');
    assert.equal(approvalResult.welcomeMessageSent, true);
    assert.equal(betaTesters.items[0].status, 'approved');

    const deny = await fetch(`${baseUrl}/api/admin/beta-testers/${discordId}/deny`, {
      method: 'POST',
      headers: { authorization }
    });
    assert.equal(deny.status, 200);
    assert.equal((await deny.json()).status, 'denied');
    assert.equal(betaTesters.items.length, 1);
    assert.equal(betaTesters.items[0].status, 'denied');
    assert.deepEqual(betaTesterWelcomeMessages, [discordId]);
    assert.deepEqual(betaTesterRoleChanges, [
      { discordId, shouldHaveRole: true },
      { discordId, shouldHaveRole: false }
    ]);
    assert.deepEqual(audit.items.map((entry) => entry.action), [
      'review-beta-tester',
      'review-beta-tester'
    ]);
  }, {
    betaTesterDocuments: [{
      _id: discordId,
      discordId,
      username: 'test.user',
      nickname: 'Test User',
      status: 'pending',
      appliedAt: new Date()
    }]
  });
});

test('failed Beta Tester role synchronization does not change application status', async () => {
  const discordId = '123456789012345678';
  await withServer(async ({ baseUrl, betaTesters }) => {
    const response = await fetch(`${baseUrl}/api/admin/beta-testers/${discordId}/approve`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer test-admin-session-token-with-sufficient-randomness'
      }
    });
    assert.equal(response.status, 503);
    assert.equal(betaTesters.items[0].status, 'pending');
  }, {
    betaTesterDocuments: [{
      _id: discordId,
      discordId,
      username: 'test.user',
      nickname: 'Test User',
      status: 'pending',
      appliedAt: new Date()
    }],
    manageBetaTesterRole: async () => {
      throw new Error('Simulated Discord role failure.');
    }
  });
});

test('Beta Tester welcome failure leaves the successful approval and role assignment intact', async () => {
  const discordId = '123456789012345678';
  await withServer(async ({ baseUrl, betaTesters }) => {
    const response = await fetch(`${baseUrl}/api/admin/beta-testers/${discordId}/approve`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer test-admin-session-token-with-sufficient-randomness'
      }
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.status, 'approved');
    assert.equal(result.welcomeMessageSent, false);
    assert.equal(betaTesters.items[0].status, 'approved');
  }, {
    betaTesterDocuments: [{
      _id: discordId,
      discordId,
      username: 'test.user',
      nickname: 'Test User',
      status: 'pending',
      appliedAt: new Date()
    }],
    sendBetaTesterWelcome: async () => {
      throw new Error('Simulated welcome delivery failure.');
    }
  });
});

test('admin can provision a Member App account only for a roster member and list it without secrets', async () => {
  const authorization = 'Bearer test-admin-session-token-with-sufficient-randomness';
  await withServer(async ({ baseUrl, memberAccounts, audit }) => {
    const unauthorized = await fetch(`${baseUrl}/api/admin/member-accounts`);
    assert.equal(unauthorized.status, 401);

    const createdResponse = await fetch(`${baseUrl}/api/admin/member-accounts`, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ discordId: '123456789012345678' })
    });
    const created = await createdResponse.json();
    assert.equal(createdResponse.status, 201);
    assert.equal(created.username, 'member.admin');
    assert.equal(created.discordId, '123456789012345678');
    assert.equal(typeof created.password, 'string');
    assert.equal(memberAccounts.items[0].mustChangePassword, true);
    assert.equal(memberAccounts.items[0].discordUsername, 'Member.Admin');
    assert.equal(audit.items[0].action, 'provision-member-account');
    assert.equal(audit.items[0].details.source, 'account-manager');

    const listedResponse = await fetch(`${baseUrl}/api/admin/member-accounts`, {
      headers: { authorization }
    });
    const listed = await listedResponse.json();
    assert.equal(listedResponse.status, 200);
    assert.equal(listed.accounts.length, 1);
    assert.equal(listed.accounts[0].username, 'member.admin');
    assert.equal(listed.accounts[0].discordAvatarUrl, created.discordAvatarUrl);
    assert.equal(Object.hasOwn(listed.accounts[0], 'passwordHash'), false);
    assert.equal(Object.hasOwn(listed.accounts[0], 'tokenVersion'), false);
  }, {
    getDiscordProfile: async (discordId) => ({
      username: 'Member.Admin',
      avatarUrl: `https://cdn.discordapp.com/avatars/${discordId}/avatar.png`
    })
  });
});

test('admin Member App provisioning rejects Discord IDs outside the Hoedown roster', async () => {
  await withServer(async ({ baseUrl, memberAccounts }) => {
    const response = await fetch(`${baseUrl}/api/admin/member-accounts`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer test-admin-session-token-with-sufficient-randomness',
        'content-type': 'application/json'
      },
      body: JSON.stringify({ discordId: '234567890123456789' })
    });
    assert.equal(response.status, 400);
    assert.equal(memberAccounts.items.length, 0);
  }, {
    memberRecords: [],
    getDiscordProfile: async () => {
      throw new Error('Profile lookup must not run for an off-roster ID.');
    }
  });
});

test('admin can manage Member App account status, sessions, and temporary password independently', async () => {
  const account = await memberAccount();
  await withServer(async ({ baseUrl, memberAccounts, audit, user }) => {
    const authorization = 'Bearer test-admin-session-token-with-sufficient-randomness';
    const manage = async (action, body = {}) => fetch(`${baseUrl}/api/admin/member-accounts/${action}`, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ username: account.username, ...body })
    });

    const disabledResponse = await manage('set-active', { active: false });
    assert.equal(disabledResponse.status, 200);
    assert.equal(account.active, false);
    assert.equal(account.tokenVersion, 1);

    const enabledResponse = await manage('set-active', { active: true });
    assert.equal(enabledResponse.status, 200);
    assert.equal(account.active, true);

    const resetResponse = await manage('reset-password');
    const reset = await resetResponse.json();
    assert.equal(resetResponse.status, 200);
    assert.equal(typeof reset.password, 'string');
    assert.equal(account.mustChangePassword, true);
    assert.equal(account.tokenVersion, 2);

    const revokedResponse = await manage('revoke-sessions');
    assert.equal(revokedResponse.status, 200);
    assert.equal(account.tokenVersion, 3);
    assert.equal(memberAccounts.items.length, 1);
    assert.equal(user.active, true);
    assert.equal(user.tokenVersion, 0);
    assert.ok(audit.items.every((entry) => entry.details.accountType === 'member'));

    const invalidAction = await manage('make-admin');
    assert.equal(invalidAction.status, 404);
  }, { memberAccountDocuments: [account] });
});

test('admin can delete a Member App login while preserving member game records and audit history', async () => {
  const account = await memberAccount();
  const gameRecord = {
    _id: new ObjectId(),
    accountId: account._id,
    gameType: 'tic-tac-toe',
    outcome: 'win'
  };
  await withServer(async ({
    baseUrl,
    memberAccounts,
    memberGameResults,
    devices,
    audit
  }) => {
    const authorization = 'Bearer test-admin-session-token-with-sufficient-randomness';
    const device = { userId: account._id, deviceId: '01234567-89ab-42cd-8abc-0123456789ab' };
    const unrelatedDevice = { userId: new ObjectId(), deviceId: '11234567-89ab-42cd-8abc-0123456789ab' };
    devices.items.push(device, unrelatedDevice);

    const response = await fetch(`${baseUrl}/api/admin/member-accounts/delete`, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ username: account.username })
    });
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.deleted, true);
    assert.equal(result.deviceHistoryDeleted, 1);
    assert.equal(memberAccounts.items.length, 0);
    assert.deepEqual(memberGameResults.items, [gameRecord]);
    assert.deepEqual(devices.items, [unrelatedDevice]);
    assert.equal(audit.items.at(-1).action, 'delete-account');
    assert.deepEqual(audit.items.at(-1).details, {
      accountType: 'member',
      deviceHistoryDeleted: 1
    });
  }, {
    memberAccountDocuments: [account],
    memberGameResultDocuments: [gameRecord]
  });
});

test('admin can update a Member App Discord link only to another roster member', async () => {
  const account = await memberAccount();
  const discordId = '234567890123456789';
  await withServer(async ({ baseUrl, audit }) => {
    const authorization = 'Bearer test-admin-session-token-with-sufficient-randomness';
    const memberLogin = await fetch(`${baseUrl}/api/member/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: account.username, password: memberTemporaryPassword })
    });
    const memberSession = await memberLogin.json();
    assert.equal(memberLogin.status, 200);
    const beforeLink = await fetch(`${baseUrl}/api/member/auth/profile`, {
      headers: { authorization: `Bearer ${memberSession.token}` }
    });
    assert.equal(beforeLink.status, 200);

    const response = await fetch(`${baseUrl}/api/admin/member-accounts/link-discord`, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ username: account.username, discordId })
    });
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.discordId, discordId);
    assert.equal(account.discordId, discordId);
    assert.equal(account.discordUsername, 'Verified.Member');
    assert.equal(account.tokenVersion, 2);
    assert.equal(audit.items[0].details.sessionsRevoked, true);

    const afterLink = await fetch(`${baseUrl}/api/member/auth/profile`, {
      headers: { authorization: `Bearer ${memberSession.token}` }
    });
    assert.equal(afterLink.status, 401);
  }, {
    memberAccountDocuments: [account],
    memberRecords: [{ _id: discordId }],
    getDiscordProfile: async (id) => ({
      username: 'Verified.Member',
      avatarUrl: `https://cdn.discordapp.com/avatars/${id}/avatar.png`
    })
  });
});

test('admin can link and unlink a verified Discord profile', async () => {
  const authorization = 'Bearer test-admin-session-token-with-sufficient-randomness';
  await withServer(async ({ baseUrl, user, password }) => {
    const device = deviceInfo(
      '01234567-89ab-42cd-8abc-0123456789ab',
      '11234567-89ab-42cd-8abc-0123456789ab'
    );
    const login = async (launchId) => fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cowboy',
        password,
        ...deviceInfo(device.deviceId, launchId)
      })
    });
    const firstLogin = await (await login(device.launchId)).json();
    const sessionHeaders = (token, launchId) => ({
      authorization: `Bearer ${token}`,
      'x-app-device-id': device.deviceId,
      'x-app-launch-id': launchId,
      'x-app-device-name': device.deviceName,
      'x-app-platform': device.platform
    });
    const firstSession = await fetch(`${baseUrl}/api/auth/session`, {
      headers: sessionHeaders(firstLogin.token, device.launchId)
    });
    assert.equal(firstSession.status, 200);

    const linked = await fetch(`${baseUrl}/api/admin/users/link-discord`, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'cowboy', discordId: '123456789012345678' })
    });
    assert.equal(linked.status, 200);
    assert.equal(user.discordId, '123456789012345678');
    assert.equal(user.discordUsername, 'verified-discord-user');
    assert.equal(user.discordAvatarUrl, 'https://cdn.discordapp.com/avatars/123456789012345678/avatar.png');
    assert.equal(user.tokenVersion, 2);
    assert.equal(user.activeDeviceId, undefined);
    assert.equal(user.activeSessionExpiresAt, undefined);
    assert.equal((await linked.json()).auditLogged, true);

    const oldSession = await fetch(`${baseUrl}/api/auth/session`, {
      headers: sessionHeaders(firstLogin.token, device.launchId)
    });
    assert.equal(oldSession.status, 401);
    const listed = await fetch(`${baseUrl}/api/admin/users`, { headers: { authorization } });
    const { accounts } = await listed.json();
    assert.equal(accounts[0].discordId, '123456789012345678');
    assert.equal(accounts[0].discordAvatarUrl, user.discordAvatarUrl);

    const secondLaunchId = '21234567-89ab-42cd-8abc-0123456789ab';
    const secondLogin = await (await login(secondLaunchId)).json();
    const unlinked = await fetch(`${baseUrl}/api/admin/users/link-discord`, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'cowboy', discordId: '' })
    });
    assert.equal(unlinked.status, 200);
    assert.equal(user.discordId, undefined);
    assert.equal(user.tokenVersion, 4);
    assert.equal((await unlinked.json()).auditLogged, true);
    const sessionAfterUnlink = await fetch(`${baseUrl}/api/auth/session`, {
      headers: sessionHeaders(secondLogin.token, secondLaunchId)
    });
    assert.equal(sessionAfterUnlink.status, 401);
  }, {
    getDiscordProfile: async (discordId) => ({
      username: 'verified-discord-user',
      avatarUrl: `https://cdn.discordapp.com/avatars/${discordId}/avatar.png`
    })
  });
});

test('admin audit date filters use inclusive Eastern calendar days and reject invalid dates', async () => {
  await withServer(async ({ baseUrl, audit }) => {
    const headers = { authorization: 'Bearer test-admin-session-token-with-sufficient-randomness' };
    const valid = await fetch(`${baseUrl}/api/admin/audit?from=2026-02-27&to=2026-02-28`, { headers });
    assert.equal(valid.status, 200);
    assert.equal(audit.lastFindFilter.at.$gte.toISOString(), '2026-02-27T05:00:00.000Z');
    assert.equal(audit.lastFindFilter.at.$lt.toISOString(), '2026-03-01T05:00:00.000Z');

    const daylightSavingDate = await fetch(`${baseUrl}/api/admin/audit?from=2026-03-08&to=2026-03-08`, { headers });
    assert.equal(daylightSavingDate.status, 200);
    assert.equal(audit.lastFindFilter.at.$gte.toISOString(), '2026-03-08T05:00:00.000Z');
    assert.equal(audit.lastFindFilter.at.$lt.toISOString(), '2026-03-09T04:00:00.000Z');

    const invalid = await fetch(`${baseUrl}/api/admin/audit?from=2026-02-31`, { headers });
    assert.equal(invalid.status, 400);
  });
});
