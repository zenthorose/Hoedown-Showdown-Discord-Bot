const crypto = require('node:crypto');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { createGzip } = require('node:zlib');
const express = require('express');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const { BSON, MongoClient, ObjectId } = require('mongodb');
const bcrypt = require('bcryptjs');
const {
  AttachmentBuilder,
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits
} = require('discord.js');
const {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse
} = require('@simplewebauthn/server');
const { generatePassword } = require('./password.cjs');
const { createMemberAccount } = require('./member-account-provisioning.cjs');
const { createUpdateFeed } = require('./update-feed.cjs');
const { APP_UPDATE_CHANNEL } = require('./update-channel.cjs');
const { createBadgeImageStorage } = require('./badge-storage.cjs');
const {
  BADGE_IMAGE_MAX_BYTES,
  BADGE_ID_PATTERN,
  detectBadgeImageContentType,
  getBadgeImageUrl,
  getBadgeImageKey,
  isBadgeImageKey
} = require('./badge-image.cjs');
const {
  getDefaultNotificationSettings,
  normalizeNotificationSettings
} = require('./notification-settings.cjs');
const { classifyTicketChange } = require('./ticket-notifications.cjs');
const {
  ensureAuditPermanence,
  withPermanentAuditTimestamp
} = require('../../database/auditRetention');
const {
  DOWNLOAD_LINK_HISTORY_TTL_MS,
  readOneTimeDownloadLink
} = require('./one-time-downloads.cjs');
const {
  DatabaseExportSizeLimitError,
  DatabaseExportValidationError,
  getDatabaseRestoreLimits,
  restoreDatabaseExport
} = require('./database-export-restore.cjs');
const { parseMemberListCsv } = require('../../database/memberListImport');
const { getBadgesCollection } = require('../../database/badges');
const { getTeamAccountsCollection } = require('./team-account-collection.cjs');
const {
  MAX_MESSAGE_IMAGE_FILE_BYTES,
  MAX_MESSAGE_IMAGE_TOTAL_BYTES,
  MAX_MESSAGE_IMAGES,
  MAX_MESSAGE_TEXT_FILE_BYTES,
  MESSAGE_COLOR_MAP,
  MESSAGE_IMAGE_CONTENT_TYPES,
  MESSAGE_UPLOAD_CONTENT_TYPE,
  buildMessageEmbeds
} = require('../../utils/messageEmbeds');
const {
  ensureInviteIndexes,
  migrateLegacyInviteCollection,
  saveInvite
} = require('../../database/invites');
const {
  ensureMemberJoinHistoryCollectionIndexes
} = require('../../database/memberJoinHistory');
const {
  addAvoidRelationships,
  parseAvoidsCsv,
  parsePreviousPairingsCsv,
  removeAvoidRelationship: removeAvoidRelationshipFromDatabase
} = require('../../database/pairingImport');
const {
  PAST_HOEDOWN_EVENTS,
  findPastHoedownTeams,
  mergePastHoedownTeamsRows,
  parsePastHoedownEventCsv,
  parsePastHoedownTeamsCsv
} = require('../../database/pastHoedownTeams');
const config = require('../../config.json');
const {
  addCurrentDraftFillerTeam,
  addCurrentDraftMemberToFillerSlot,
  deleteCurrentDraftFillerTeam,
  findNextRound,
  formatTeamCheckPreview,
  recordCurrentDraftReview,
  recordCurrentDraftViewer,
  replaceCurrentDraftPlayer,
  replaceCurrentDraftPlayerWithFiller,
  splitDiscordMessage,
  swapCurrentDraftPlayers,
  updateCurrentDraftViewerPresence
} = require('../../database/teamDrafts');
const {
  findLatestRoundOptInMessage,
  removeOptInReactions
} = require('../../utils/optInReactions');
const { TeamGenerationError, generateTeamDraftFromMessage } = require('../../utils/teamGeneration');
const {
  approveLatestRound,
  subscribeRoundApprovalUpdates
} = require('../../utils/roundApproval');
const { registerTeamCheckPreviewSync } = require('../../utils/teamCheckPreview');
const { createInvite } = require('../../utils/invite');
const { recordInviteAudit } = require('../../utils/inviteAudit');
const {
  executeHoedownReset,
  getHoedownResetImpact,
  getHoedownResetImpactId,
  logHoedownResetUsage,
  summarizeHoedownResetImpact
} = require('../../utils/hoedownReset');
const {
  getConfiguredTempVoiceChannels,
  grantTempVoiceAccess
} = require('../../utils/tempVoiceChat');
const {
  createTicTacToeLobbyCode,
  evaluateTicTacToeBoard,
  prepareTicTacToeLobbyLeave,
  prepareTicTacToeLobbyReset,
  prepareTicTacToeLobbyRoleChange,
  serializeTicTacToeLobby
} = require('./tictactoe-game.cjs');
const {
  BINGO_FREE_INDEX,
  BINGO_PROMPT_COUNT,
  createBingoCard,
  findBingoLine
} = require('./bingo-game.cjs');
const {
  BOT_SETTINGS_COLLECTION,
  BOT_SETTINGS_ID,
  normalizeStoredBotSettings,
  readBotSettings,
  validateBotSettings
} = require('../../database/botSettings');

const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const ADMIN_SESSION_TTL_SECONDS = 12 * 60 * 60;
const ADMIN_CEREMONY_TTL_SECONDS = 5 * 60;
const ADMIN_STEP_UP_CONFIRMATION_TTL_SECONDS = 2 * 60;
const ADMIN_HANDOFF_TTL_SECONDS = 60;
const RESET_TTL_SECONDS = 15 * 60;
const MAX_REPLACEMENT_CSV_BYTES = 10 * 1024 * 1024;
const MEMBER_APP_BETA_TESTER_ROLE_ID = config.MEMBER_APP_BETA_TESTER_ROLE_ID;
const BETA_TESTER_WELCOME_CHANNEL_ID = '1578863297845796954';
const BETA_TESTER_WELCOME_DELAY_MS = 5000;
const ALERT_ME_INVITE_ROLE_IDS = new Map([
  ['alert-me', config.ALERT_ME_ROLE_ID],
  ['fill-in', config.FILL_IN_ROLE_ID]
]);
const BACKUP_HISTORY_COLLECTION = 'BackupHistory';
const DEFAULT_BACKUP_DATABASE_NAME = 'Backups';
const DEFAULT_GAMES_DATABASE_NAME = 'Games';
const REPLACEMENT_CSV_COLLECTIONS = new Set([
  'Members',
  'Avoids',
  'PreviousPairings',
  'PastHoedownTeams'
]);
const ROUND_DRAFT_VIEWER_TTL_MS = 45_000;
const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{1,64}$/;
const DEVICE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MEMBER_ID_PATTERN = /^\d{17,20}$/;
const BADGE_NAME_MAX_LENGTH = 64;
const BADGE_DESCRIPTION_MAX_LENGTH = 500;
const BADGE_HOLDER_LIMIT = 1000;
const TIC_TAC_TOE_LOBBY_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{6}$/;
const TIC_TAC_TOE_LOBBY_TTL_MS = 5 * 60 * 1000;
const BINGO_PLAYER_PAGE_SIZE = 50;
const BINGO_GLOBAL_LOBBY_CODE = 'GLOBAL_BINGO';
const BINGO_RESET_COOLDOWN_MS = 60 * 60 * 1000;
const BINGO_PRESENCE_TTL_MS = 60 * 1000;
const SUPPORT_REPLY_PREFIX = '📩 **Support Reply:** ';
const TICKET_PAGE_SIZE = 50;
const MEMBER_FIELD_LIMITS = {
  nickname: 32,
  region: 32,
  steamId: 128,
  streamLink: 2048
};
const EASTERN_DAY_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23'
});

function serializeRoundDraft(draft, currentDiscordId, pairingRelations = { avoids: [], previousPairings: [] }) {
  const toIso = (value) => value instanceof Date
    ? value.toISOString()
    : typeof value === 'string'
      ? value
      : null;
  const activity = Array.isArray(draft.reviewActivity) ? draft.reviewActivity : [];
  const activeViewers = Object.values(draft.activeViewers || {}).filter((viewer) => {
    const lastSeenAt = new Date(viewer?.lastSeenAt || 0).getTime();
    return MEMBER_ID_PATTERN.test(String(viewer?.discordId || '')) &&
      Number.isFinite(lastSeenAt) &&
      Date.now() - lastSeenAt <= ROUND_DRAFT_VIEWER_TTL_MS;
  });
  const myReview = activity.find((entry) => entry.discordId === currentDiscordId);
  return {
    generationId: String(draft.generationId || ''),
    round: draft.round,
    status: draft.status,
    teams: (Array.isArray(draft.teams) ? draft.teams : []).map((team) => ({
      name: String(team.name || '').slice(0, 32),
      players: (Array.isArray(team.players) ? team.players : []).map((player) => ({
        discordId: String(player.discordId || ''),
        name: String(player.name || 'Unknown').slice(0, 100),
        region: String(player.region || '').slice(0, 32)
      }))
    })),
    checks: {
      final: {
        avoidConflicts: Array.isArray(draft.checks?.final?.avoidConflicts)
          ? draft.checks.final.avoidConflicts
          : [],
        previousConflicts: Array.isArray(draft.checks?.final?.previousConflicts)
          ? draft.checks.final.previousConflicts
          : [],
        regionErrors: Array.isArray(draft.checks?.final?.regionErrors)
          ? draft.checks.final.regionErrors
          : []
      }
    },
    pairingRelations,
    reviewActivity: activity.map((entry) => ({
      discordId: String(entry.discordId || ''),
      username: String(entry.username || 'Unknown account').slice(0, 64),
      discordUsername: String(entry.discordUsername || '').slice(0, 64),
      avatarUrl: validDiscordAvatarUrl(entry.avatarUrl) ? entry.avatarUrl : '',
      lastOpenedAt: toIso(entry.lastOpenedAt),
      vote: ['approve', 'changes'].includes(entry.vote) ? entry.vote : null,
      reviewedAt: toIso(entry.reviewedAt)
    })),
    approvalActivity: draft.approvalActivity && ['sending', 'sent', 'failed'].includes(draft.approvalActivity.status)
      ? {
        status: draft.approvalActivity.status,
        actor: {
          discordId: String(draft.approvalActivity.actor?.discordId || '').slice(0, 20),
          username: String(draft.approvalActivity.actor?.username || 'Unknown account').slice(0, 64),
          discordUsername: String(draft.approvalActivity.actor?.discordUsername || '').slice(0, 64),
          avatarUrl: validDiscordAvatarUrl(draft.approvalActivity.actor?.avatarUrl)
            ? draft.approvalActivity.actor.avatarUrl
            : ''
        },
        startedAt: toIso(draft.approvalActivity.startedAt),
        completedAt: toIso(draft.approvalActivity.completedAt)
      }
      : null,
    activeViewers: activeViewers.map((viewer) => ({
      discordId: String(viewer.discordId),
      username: String(viewer.username || 'Unknown account').slice(0, 64),
      discordUsername: String(viewer.discordUsername || '').slice(0, 64),
      avatarUrl: validDiscordAvatarUrl(viewer.avatarUrl) ? viewer.avatarUrl : ''
    })),
    myVote: ['approve', 'changes'].includes(myReview?.vote) ? myReview.vote : null,
    previewStatus: String(draft.previewStatus || 'not-posted'),
    updatedAt: toIso(draft.updatedAt)
  };
}
const THEME_COLOR_FIELDS = [
  'background',
  'surface',
  'accent',
  'accentText',
  'text',
  'muted',
  'border'
];

function normalizeThemeColors(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).length !== THEME_COLOR_FIELDS.length ||
      Object.keys(input).some((field) => !THEME_COLOR_FIELDS.includes(field))) {
    throw new TypeError('Provide all supported theme colors.');
  }
  const colors = {};
  for (const field of THEME_COLOR_FIELDS) {
    if (typeof input[field] !== 'string' || !/^#[0-9a-f]{6}$/i.test(input[field])) {
      throw new TypeError(`Enter a valid hex color for ${field}.`);
    }
    colors[field] = input[field].toLowerCase();
  }
  return colors;
}

function readStoredThemeColors(input) {
  try {
    return normalizeThemeColors(input);
  } catch {
    return null;
  }
}

function serializeMember(profile) {
  return {
    discordId: typeof profile.discordId === 'string'
      ? profile.discordId
      : typeof profile._id === 'string' ? profile._id : '',
    username: typeof profile.username === 'string' ? profile.username : '',
    nickname: typeof profile.nickname === 'string' ? profile.nickname : '',
    region: typeof profile.region === 'string' ? profile.region : '',
    steamId: typeof profile.steamId === 'string' ? profile.steamId : '',
    streamLink: typeof profile.streamLink === 'string' ? profile.streamLink : ''
  };
}

function normalizeBadgeFields(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Badge details are required.');
  }
  if (input.description !== undefined && typeof input.description !== 'string') {
    throw new TypeError('Badge descriptions must be text.');
  }
  if (input.emoji !== undefined && typeof input.emoji !== 'string') {
    throw new TypeError('Badge emoji must be text.');
  }
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  const emoji = typeof input.emoji === 'string' ? input.emoji.trim() : '';
  if (!name || name.length > BADGE_NAME_MAX_LENGTH) {
    throw new TypeError(`Badge names must be between 1 and ${BADGE_NAME_MAX_LENGTH} characters.`);
  }
  if (description.length > BADGE_DESCRIPTION_MAX_LENGTH) {
    throw new TypeError(`Badge descriptions must be ${BADGE_DESCRIPTION_MAX_LENGTH} characters or fewer.`);
  }
  if (emoji.length > 16 || (emoji && (
    [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(emoji)].length !== 1 ||
    !/[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(emoji)
  ))) {
    throw new TypeError('Enter one emoji for the badge.');
  }
  return { name, nameNormalized: name.toLowerCase(), description, emoji };
}

function serializeBadge(badge, imageOrigin) {
  const id = badge._id instanceof ObjectId ? badge._id.toHexString() : '';
  const imageKey = isBadgeImageKey(id, badge.imageKey);
  return {
    id,
    name: badge.name,
    description: badge.description || '',
    emoji: typeof badge.emoji === 'string' ? badge.emoji : '',
    active: badge.active !== false,
    imageUrl: imageKey
      ? getBadgeImageUrl(imageOrigin, id, badge.imageUpdatedAt)
      : null,
    createdAt: badge.createdAt instanceof Date ? badge.createdAt.toISOString() : null,
    updatedAt: badge.updatedAt instanceof Date ? badge.updatedAt.toISOString() : null,
    holders: (Array.isArray(badge.holders) ? badge.holders : []).map((holder) => ({
      discordId: holder.discordId,
      displayName: holder.displayName,
      username: holder.username,
      awardedAt: holder.awardedAt instanceof Date ? holder.awardedAt.toISOString() : null,
      awardedBy: {
        discordId: holder.awardedBy?.discordId || '',
        username: holder.awardedBy?.username || ''
      }
    }))
  };
}

function firstOwnedEmojiBadge(badgeRecords, discordId, excludedBadgeId = '') {
  return badgeRecords
    .filter((badge) => badge._id.toString() !== excludedBadgeId &&
      typeof badge.emoji === 'string' && badge.emoji &&
      Array.isArray(badge.holders) &&
      badge.holders.some((holder) => holder.discordId === discordId))
    .sort((left, right) => {
      const leftAward = left.holders.find((holder) => holder.discordId === discordId);
      const rightAward = right.holders.find((holder) => holder.discordId === discordId);
      const awardTimeDifference =
        new Date(leftAward.awardedAt || 0) - new Date(rightAward.awardedAt || 0);
      return awardTimeDifference || left._id.toString().localeCompare(right._id.toString());
    })[0] || null;
}

function serializeBingoPrompt(prompt) {
  return {
    id: prompt._id instanceof ObjectId ? prompt._id.toHexString() : '',
    normalizedText: typeof prompt.normalizedText === 'string' ? prompt.normalizedText : '',
    text: typeof prompt.text === 'string' ? prompt.text : '',
    active: prompt.active === true,
    createdAt: prompt.createdAt instanceof Date ? prompt.createdAt.toISOString() : null,
    updatedAt: prompt.updatedAt instanceof Date ? prompt.updatedAt.toISOString() : null
  };
}

function serializeBingoSubmission(submission) {
  return {
    id: submission._id instanceof ObjectId ? submission._id.toHexString() : '',
    suggestion: typeof submission.suggestion === 'string' ? submission.suggestion : '',
    submittedBy: {
      discordId: typeof submission.submittedBy?.discordId === 'string'
        ? submission.submittedBy.discordId
        : '',
      username: typeof submission.submittedBy?.username === 'string'
        ? submission.submittedBy.username
        : ''
    },
    guildId: typeof submission.guildId === 'string' ? submission.guildId : null,
    submittedAt: submission.submittedAt instanceof Date
      ? submission.submittedAt.toISOString()
      : null,
    reviewedAt: submission.reviewedAt instanceof Date
      ? submission.reviewedAt.toISOString()
      : null,
    reviewedBy: submission.reviewedBy && typeof submission.reviewedBy.username === 'string'
      ? {
        discordId: typeof submission.reviewedBy.discordId === 'string'
          ? submission.reviewedBy.discordId
          : '',
        username: submission.reviewedBy.username
      }
      : null,
    decision: typeof submission.decision === 'string' ? submission.decision : null,
    promptNormalizedText: typeof submission.promptNormalizedText === 'string'
      ? submission.promptNormalizedText
      : null
  };
}

function normalizeBingoPromptText(value) {
  if (typeof value !== 'string') throw new TypeError('Bingo prompt text is required.');
  const text = value.trim().replace(/\s+/g, ' ');
  if (!text || text.length > 500) {
    throw new TypeError('Bingo prompts must be between 1 and 500 characters.');
  }
  return text;
}

async function withMongoTransaction(mongoClient, operation) {
  if (!mongoClient || typeof mongoClient.startSession !== 'function') {
    throw new Error('MongoDB transactions are not available.');
  }
  const session = mongoClient.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await operation(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

async function getNextBingoPromptNumber(collection, session) {
  const prompts = await collection.find({}, {
    projection: { normalizedText: 1 },
    ...(session ? { session } : {})
  }).toArray();
  const highestNumber = prompts.reduce((highest, prompt) => {
    const match = /^prompt-(\d+)$/i.exec(prompt.normalizedText || '');
    return match ? Math.max(highest, Number(match[1])) : highest;
  }, 0);
  return highestNumber + 1;
}

function serializeMemberAccount(account) {
  const discordId = typeof account.discordId === 'string' ? account.discordId : '';
  const username = typeof account.discordUsername === 'string'
    ? account.discordUsername.trim()
    : '';
  if (!MEMBER_ID_PATTERN.test(discordId) || !username || username.length > 64) {
    throw new Error('The saved Member App profile is invalid.');
  }
  return {
    discordId,
    username,
    avatarUrl: validDiscordAvatarUrl(account.discordAvatarUrl) ? account.discordAvatarUrl : ''
  };
}

function serializeMemberChange(change) {
  if (change.operationType === 'delete') {
    const discordId = typeof change.documentKey?._id === 'string'
      ? change.documentKey._id
      : '';
    return discordId ? { type: 'deleted', discordId } : null;
  }
  if (!['insert', 'replace', 'update'].includes(change.operationType) || !change.fullDocument) {
    return null;
  }
  const member = serializeMember(change.fullDocument);
  return member.discordId ? { type: 'updated', member } : null;
}

function normalizeMemberUpdates(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Enter valid member profile fields.');
  }
  const fields = Object.keys(input);
  if (!fields.length || fields.some((field) => !Object.hasOwn(MEMBER_FIELD_LIMITS, field))) {
    throw new TypeError('Only nickname, region, Steam ID, and stream link can be edited.');
  }

  const updates = {};
  for (const field of fields) {
    const rawValue = input[field];
    if (typeof rawValue !== 'string') throw new TypeError(`${field} must be text.`);
    const value = rawValue.trim();
    if (value.length > MEMBER_FIELD_LIMITS[field]) {
      throw new TypeError(`${field} must be ${MEMBER_FIELD_LIMITS[field]} characters or fewer.`);
    }
    if (field === 'streamLink' && value) {
      let url;
      try {
        url = new URL(value);
      } catch {
        throw new TypeError('Stream link must be a valid HTTP or HTTPS URL.');
      }
      if (!['http:', 'https:'].includes(url.protocol)) {
        throw new TypeError('Stream link must be a valid HTTP or HTTPS URL.');
      }
    }
    updates[field] = value;
  }
  return updates;
}

function serializeMemberProfileFields(member) {
  return {
    region: typeof member.region === 'string' ? member.region : '',
    steamId: typeof member.steamId === 'string' ? member.steamId : '',
    streamLink: typeof member.streamLink === 'string' ? member.streamLink : ''
  };
}

function resolveBackupDatabaseName(value, applicationDatabaseNames = []) {
  const databaseName = typeof value === 'string' && value.trim()
    ? value.trim()
    : DEFAULT_BACKUP_DATABASE_NAME;
  if (applicationDatabaseNames.includes(databaseName)) {
    throw new Error('MONGODB_BACKUPS must be different from the account and application database names.');
  }
  return databaseName;
}

function resolveGamesDatabaseName(value) {
  return typeof value === 'string' && value.trim()
    ? value.trim()
    : DEFAULT_GAMES_DATABASE_NAME;
}

async function sendBetaTesterWelcomeMessage(
  discordClient,
  discordId,
  wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))
) {
  if (!MEMBER_ID_PATTERN.test(String(discordId))) {
    throw new TypeError('A valid Discord user ID is required for the Beta Tester welcome message.');
  }
  await wait(BETA_TESTER_WELCOME_DELAY_MS);
  if (!discordClient || typeof discordClient.isReady !== 'function' || !discordClient.isReady()) {
    throw new Error('The Discord bot is not ready to send the Beta Tester welcome message.');
  }
  const channel = await discordClient.channels.fetch(BETA_TESTER_WELCOME_CHANNEL_ID);
  if (!channel || typeof channel.isTextBased !== 'function' || !channel.isTextBased() ||
      typeof channel.send !== 'function') {
    throw new Error(`Beta Tester welcome channel ${BETA_TESTER_WELCOME_CHANNEL_ID} is unavailable.`);
  }
  await channel.send({
    content: `Welcome <@${discordId}> to being a beta tester. I hope you are able to help me improve this app for everyone.`,
    allowedMentions: { parse: [], users: [discordId] }
  });
}

function stringifyExportRecord(record) {
  return `${BSON.EJSON.stringify(record, { relaxed: false })}\n`;
}

async function* databaseExportRecords(databases) {
  yield stringifyExportRecord({
    recordType: 'manifest',
    format: 'hoedown-mongodb-export',
    formatVersion: 1,
    createdAt: new Date().toISOString(),
    databases: databases.map(({ databaseName }) => databaseName)
  });

  for (const { databaseName, database } of databases) {
    const collectionDetails = await database.listCollections({}, { nameOnly: false }).toArray();
    collectionDetails.sort((left, right) => left.name.localeCompare(right.name));
    for (const details of collectionDetails) {
      if (typeof details.name !== 'string' || details.name.startsWith('system.')) continue;
      if (details.type === 'view') {
        yield stringifyExportRecord({
          recordType: 'view',
          database: databaseName,
          name: details.name,
          options: details.options || {}
        });
        continue;
      }

      const collection = database.collection(details.name);
      yield stringifyExportRecord({
        recordType: 'collection',
        database: databaseName,
        name: details.name,
        options: details.options || {},
        indexes: await collection.indexes()
      });
      for await (const document of collection.find({}, { batchSize: 500 })) {
        yield stringifyExportRecord({
          recordType: 'document',
          database: databaseName,
          collection: details.name,
          document
        });
      }
    }
  }
}

function makeToken(payload, secret, now = Math.floor(Date.now() / 1000), ttl = SESSION_TTL_SECONDS) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({
    sub: payload.sub,
    ver: payload.ver,
    deviceId: payload.deviceId,
    purpose: payload.purpose,
    iat: now,
    exp: now + ttl
  })).toString('base64url');
  const unsigned = `${header}.${body}`;
  const signature = crypto.createHmac('sha256', secret).update(unsigned).digest('base64url');
  return `${unsigned}.${signature}`;
}

function readToken(token, secret, now = Math.floor(Date.now() / 1000)) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, signature] = parts;
  const expected = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest();
  const supplied = Buffer.from(signature, 'base64url');
  if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) return null;
  try {
    const parsedHeader = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (parsedHeader.alg !== 'HS256' || parsedHeader.typ !== 'JWT' ||
        typeof payload.sub !== 'string' || !ObjectId.isValid(payload.sub) ||
        !Number.isSafeInteger(payload.ver) || !Number.isSafeInteger(payload.exp) || payload.exp <= now ||
        !['session', 'password-change', 'member-session', 'member-password-change'].includes(payload.purpose) ||
        (['session', 'password-change'].includes(payload.purpose) &&
          !DEVICE_ID_PATTERN.test(payload.deviceId || '')) ||
        (payload.deviceId !== undefined && !DEVICE_ID_PATTERN.test(payload.deviceId))) return null;
    return payload;
  } catch {
    return null;
  }
}

function normalizeUsername(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function normalizeAppVersion(value) {
  if (typeof value !== 'string') return null;
  const version = value.trim();
  return version.length > 0 && version.length <= 64 &&
    /^[0-9A-Za-z][0-9A-Za-z.+-]*$/.test(version)
    ? version
    : null;
}

function normalizeDevice(input) {
  if (!input || !DEVICE_ID_PATTERN.test(input.deviceId || '') ||
      !DEVICE_ID_PATTERN.test(input.launchId || '') ||
      typeof input.deviceName !== 'string' || input.deviceName.trim().length < 1 ||
      input.deviceName.trim().length > 128 || /[\u0000-\u001f\u007f]/.test(input.deviceName) ||
      typeof input.platform !== 'string' || !/^[a-z0-9._-]{1,32}$/i.test(input.platform)) {
    throw new TypeError('Valid device information is required.');
  }
  return {
    deviceId: input.deviceId.toLowerCase(),
    launchId: input.launchId.toLowerCase(),
    deviceName: input.deviceName.trim(),
    platform: input.platform
  };
}

function bearerToken(req) {
  const match = /^Bearer ([A-Za-z0-9._-]+)$/.exec(req.get('authorization') || '');
  return match ? match[1] : null;
}

function validPassword(value) {
  return typeof value === 'string' && value.length >= 12 && Buffer.byteLength(value, 'utf8') <= 72;
}

function validDateFilter(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function easternDateBoundary(value) {
  const [year, month, day] = value.split('-').map(Number);
  const targetUtc = Date.UTC(year, month - 1, day);
  let timestamp = targetUtc;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = Object.fromEntries(EASTERN_DAY_FORMATTER.formatToParts(new Date(timestamp))
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, Number(part.value)]));
    const renderedAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    );
    timestamp += targetUtc - renderedAsUtc;
  }
  return new Date(timestamp);
}

function nextCalendarDate(value) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}

function collectSettingsChanges(previous, next, prefix = '') {
  const previousIsObject = previous && typeof previous === 'object' && !Array.isArray(previous);
  const nextIsObject = next && typeof next === 'object' && !Array.isArray(next);
  if (previousIsObject && nextIsObject) {
    const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
    return [...keys].flatMap((key) =>
      collectSettingsChanges(previous[key], next[key], prefix ? `${prefix}.${key}` : key)
    );
  }
  if (Object.is(previous, next)) return [];
  return [{
    setting: prefix,
    from: previous === undefined ? null : previous,
    to: next === undefined ? null : next
  }];
}

function isTicketCollectionName(value) {
  return typeof value === 'string' &&
    value.endsWith('_Tickets') &&
    Buffer.byteLength(value, 'utf8') <= 120 &&
    !value.includes('\0') &&
    !value.includes('$') &&
    !value.startsWith('system.');
}

function validDiscordAvatarUrl(value) {
  return typeof value === 'string' && /^https:\/\/cdn\.discordapp\.com\//.test(value);
}

function ticketDateKey(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value !== 'string') return '';
  const isoDate = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  if (isoDate && validDateFilter(isoDate[1])) return isoDate[1];
  const usDate = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(value);
  if (!usDate) return '';
  const month = usDate[1].padStart(2, '0');
  const day = usDate[2].padStart(2, '0');
  const date = `${usDate[3]}-${month}-${day}`;
  return validDateFilter(date) ? date : '';
}

function serializeTicketSummary(ticket, collectionName) {
  return {
    collectionName,
    ticketId: ticket._id instanceof ObjectId ? ticket._id.toHexString() : '',
    ticketID: typeof ticket.ticketID === 'string' ? ticket.ticketID : '',
    username: typeof ticket.username === 'string' ? ticket.username : '',
    userID: typeof ticket.userID === 'string' ? ticket.userID : '',
    createdAt: typeof ticket.createdAt === 'string' ? ticket.createdAt : '',
    closedAt: typeof ticket.closedAt === 'string' ? ticket.closedAt : '',
    status: typeof ticket.status === 'string' ? ticket.status : '',
    staffIDs: Array.isArray(ticket.staffIDs)
      ? ticket.staffIDs.filter((staffId) => typeof staffId === 'string')
      : []
  };
}

function ticketPersonId(ticket) {
  if (typeof ticket.userID === 'string' && ticket.userID.trim()) return ticket.userID;
  const username = typeof ticket.username === 'string' ? ticket.username.trim().toLocaleLowerCase('en') : '';
  return username ? `username:${username}` : '';
}

function hashOpaqueToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function formatMessageChannelName(name) {
  return name.split('-')
    .filter(Boolean)
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}`)
    .join(' ');
}

function validAdminPublicOrigin(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value);
    if (url.origin !== value.replace(/\/$/, '') || url.username || url.password ||
        url.pathname !== '/' || url.search || url.hash ||
        (url.protocol !== 'https:' &&
          !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
      return null;
    }
    return { origin: url.origin, rpId: url.hostname.replace(/^\[|\]$/g, '') };
  } catch {
    return null;
  }
}

function normalizeAdminCeremonyContext(body) {
  const redirectUri = typeof body?.redirectUri === 'string' ? body.redirectUri : '';
  let redirect;
  try {
    redirect = new URL(redirectUri);
  } catch {
    throw new TypeError('A valid 127.0.0.1 callback URL is required.');
  }
  if (redirect.protocol !== 'http:' || redirect.hostname !== '127.0.0.1' ||
      !redirect.port || redirect.username || redirect.password || redirect.hash) {
    throw new TypeError('The callback URL must use HTTP on 127.0.0.1.');
  }
  const state = typeof body?.state === 'string' ? body.state : '';
  if (!/^[A-Za-z0-9._~-]{16,256}$/.test(state)) {
    throw new TypeError('A state value between 16 and 256 URL-safe characters is required.');
  }
  const deviceId = typeof body?.deviceId === 'string' ? body.deviceId.toLowerCase() : '';
  if (!DEVICE_ID_PATTERN.test(deviceId)) throw new TypeError('A valid device ID is required.');
  const deviceName = typeof body?.deviceName === 'string' ? body.deviceName.trim().slice(0, 100) : '';
  const platform = typeof body?.platform === 'string' ? body.platform.trim().slice(0, 32) : '';
  if (!deviceName || !platform) throw new TypeError('Device name and platform are required.');
  return { redirectUri: redirect.href, state, deviceId, deviceName, platform };
}

function createApp({
  mongoClient,
  teamAccounts,
  memberAccounts,
  memberTicTacToeLobbies,
  memberGameResults,
  betaTesters,
  manageBetaTesterRole: manageBetaTesterRoleCallback,
  sendBetaTesterWelcome: sendBetaTesterWelcomeCallback,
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
  badgeImageStorage,
  avoids,
  hoedownDatabase,
  ticketDatabase,
  botSettings,
  backupDatabase,
  backupDatabaseName = DEFAULT_BACKUP_DATABASE_NAME,
  backupSources = [],
  exportDatabases = [],
  adminDatabaseName,
  hoedownInfoDatabaseName,
  jwtSecret,
  adminApiKey,
  adminPublicOrigin,
  adminPasskeyCredentials,
  adminPasskeyChallenges,
  adminPasskeyTickets,
  adminHandoffCodes,
  adminSessions,
  adminPasskeyState,
  appDownloadLinks,
  dummyPasswordHash,
  updateFeed,
  sendSecurityAlert: sendSecurityAlertCallback,
  updateDiscordNickname,
  getDiscordProfile,
  sendTicketReply: sendTicketReplyCallback,
  sendTicketStaffMessage: sendTicketStaffMessageCallback,
  syncTicketStaffChat: syncTicketStaffChatCallback,
  editTicketReply: editTicketReplyCallback,
  closeTicket: closeTicketCallback,
  clearTicketBotMessages: clearTicketBotMessagesCallback,
  createStaffTicket: createStaffTicketCallback,
  saveAvoidRelationships,
  roundDraftCollection,
  roundAvoidsCollection,
  previousPairingsCollection,
  syncRoundDraftPreview,
  grabRoundReactions,
  canGrabRoundReactions,
  unoptInPlayer,
  listTempVcChannels,
  grantTempVcAccess,
  getHoedownResetImpact: getHoedownResetImpactAction,
  performHoedownReset: performHoedownResetAction,
  logHoedownResetUsage: logHoedownResetUsageAction,
  createInvite: createInviteAction,
  deleteInvite: deleteInviteAction,
  getMessageComposerOptions,
  messageChannels,
  getMessageChannel,
  sendBotMessage,
  invites,
  memberJoinHistory,
  discordGuildId = process.env.GUILD_ID,
  approveCurrentRound,
  onDatabaseRestoreChange = async () => {},
  databaseRestoreLimits = getDatabaseRestoreLimits(),
  removeAvoidRelationship = removeAvoidRelationshipFromDatabase
}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(express.json({ limit: '128kb' }));
  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error && error.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request body exceeds the allowed size.' });
    }
    if (error && error.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Request body must be valid JSON.' });
    }
    return next(error);
  });
  let databaseRestoreInProgress = false;
  let activeMutationRequests = 0;
  const mutationDrainWaiters = [];
  const waitForMutationDrain = () => activeMutationRequests === 0
    ? Promise.resolve()
    : new Promise((resolve) => mutationDrainWaiters.push(resolve));
  app.use((req, res, next) => {
    if (databaseRestoreInProgress &&
        req.path !== '/api/admin/database-restore' &&
        req.path !== '/healthz') {
      return res.status(503).json({ error: 'A database restore is in progress. Try again when it finishes.' });
    }
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
        req.path !== '/api/admin/database-restore') {
      activeMutationRequests += 1;
      let released = false;
      const releaseMutation = () => {
        if (released) return;
        released = true;
        activeMutationRequests -= 1;
        if (activeMutationRequests === 0) {
          while (mutationDrainWaiters.length) mutationDrainWaiters.shift()();
        }
      };
      res.once('finish', releaseMutation);
      res.once('close', releaseMutation);
    }
    return next();
  });

  const webAuthnConfig = validAdminPublicOrigin(adminPublicOrigin);
  const passkeyCredentials = adminPasskeyCredentials;
  const passkeyChallenges = adminPasskeyChallenges;
  const passkeyTickets = adminPasskeyTickets;
  const handoffCodes = adminHandoffCodes;
  const adminSessionCollection = adminSessions;
  const passkeyState = adminPasskeyState;
  const passkeysConfigured = Boolean(webAuthnConfig && passkeyCredentials &&
    passkeyChallenges && passkeyTickets && handoffCodes && adminSessionCollection && passkeyState);

  const limited = (limit) => rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false
  });
  const safeErrorSummary = (error) => {
    const summary = {
      name: typeof error?.name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(error.name)
        ? error.name
        : 'Error'
    };
    if (Number.isSafeInteger(error?.code) ||
        (typeof error?.code === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(error.code))) {
      summary.code = error.code;
    }
    if (typeof error?.codeName === 'string' &&
        /^[A-Za-z0-9_.-]{1,60}$/.test(error.codeName)) {
      summary.codeName = error.codeName;
    }
    return summary;
  };
  const sendError = (res, error, message) => {
    console.error(message, safeErrorSummary(error));
    return res.status(503).json({ error: 'The service is temporarily unavailable. Please try again.' });
  };
  const SIGN_IN_FAILURE_WINDOW_MS = 15 * 60 * 1000;
  const SIGN_IN_FAILURE_ALERT_THRESHOLD = 5;
  let auditFailureAlertCooldownUntil = 0;
  const sendSecurityAlert = async (message) => {
    if (typeof sendSecurityAlertCallback !== 'function') return false;
    try {
      await sendSecurityAlertCallback(message);
      return true;
    } catch (error) {
      console.error('Security alert delivery failed:', safeErrorSummary(error));
      return false;
    }
  };
  const alertAuditWriteFailure = (action) => {
    const now = Date.now();
    if (typeof sendSecurityAlertCallback !== 'function' || now < auditFailureAlertCooldownUntil) return;
    auditFailureAlertCooldownUntil = now + SIGN_IN_FAILURE_WINDOW_MS;
    void sendSecurityAlert(
      `Security alert: Admin audit logging failed for ${action}. Review service logs and database access.`
    );
  };
  const recordSignInFailure = async (accountType, username, reason) => {
    const at = new Date();
    try {
      await audit.insertOne(withPermanentAuditTimestamp({
        actor: 'system',
        action: 'sign-in-failed',
        username,
        at,
        details: { accountType, reason }
      }));
    } catch (error) {
      console.error('Sign-in failure audit write failed:', safeErrorSummary(error));
      alertAuditWriteFailure('sign-in failure');
      return;
    }

    if (typeof sendSecurityAlertCallback !== 'function') return;
    try {
      const failures = await audit.countDocuments({
        action: 'sign-in-failed',
        username,
        'details.accountType': accountType,
        at: { $gt: new Date(at.getTime() - SIGN_IN_FAILURE_WINDOW_MS) }
      });
      if (failures < SIGN_IN_FAILURE_ALERT_THRESHOLD) return;
      const recentAlert = await audit.findOne({
        action: 'sign-in-failure-alert',
        username,
        'details.accountType': accountType,
        at: { $gt: new Date(at.getTime() - SIGN_IN_FAILURE_WINDOW_MS) }
      });
      if (recentAlert) return;

      const alertBucket = String(Math.floor(at.getTime() / SIGN_IN_FAILURE_WINDOW_MS));
      try {
        await audit.insertOne(withPermanentAuditTimestamp({
          actor: 'system',
          action: 'sign-in-failure-alert',
          username,
          at,
          details: {
            accountType,
            alertBucket,
            threshold: SIGN_IN_FAILURE_ALERT_THRESHOLD,
            windowMinutes: 15
          }
        }));
      } catch (error) {
        if (error?.code === 11000) return;
        throw error;
      }

      const accountLabel = {
        'admin-passkey': 'Admin passkey',
        'member-app': 'Member App',
        'team-app': 'Team App'
      }[accountType] || 'app';
      void sendSecurityAlert(
        `Security alert: At least ${SIGN_IN_FAILURE_ALERT_THRESHOLD} failed ${accountLabel} sign-in attempts for one account within 15 minutes. Review the Admin audit log.`
      );
    } catch (error) {
      console.error('Sign-in failure alert evaluation failed:', safeErrorSummary(error));
      alertAuditWriteFailure('sign-in alert evaluation');
    }
  };
  const recordAdminAction = async (action, username, details) => {
    try {
      await audit.insertOne(withPermanentAuditTimestamp({
        actor: 'admin',
        action,
        username,
        at: new Date(),
        ...(details ? { details } : {})
      }));
      return true;
    } catch (error) {
      console.error(`Admin audit write failed for ${action}:`, safeErrorSummary(error));
      alertAuditWriteFailure(action);
      return false;
    }
  };
  const recordBadgeAudit = async (sessionUser, action, badgeId, details = {}) => {
    try {
      await audit.insertOne(withPermanentAuditTimestamp({
        actor: 'team-app',
        actorUsername: sessionUser.username,
        actorDiscordId: sessionUser.discordId || null,
        action,
        username: `badge:${badgeId}`,
        at: new Date(),
        details
      }));
      return true;
    } catch (error) {
      console.error(`Team App badge audit write failed for ${action}:`, safeErrorSummary(error));
      alertAuditWriteFailure(action);
      return false;
    }
  };
  const deleteAccountAndDeviceHistory = async (accounts, username) => {
    if (!mongoClient || typeof mongoClient.startSession !== 'function') {
      throw new Error('Account deletion transactions are not configured.');
    }
    const session = mongoClient.startSession();
    let deletion = null;
    try {
      await session.withTransaction(async () => {
        deletion = null;
        const account = await accounts.findOne({ username }, { session });
        if (!account) return;
        const result = await accounts.deleteOne({ _id: account._id }, { session });
        if (!result.deletedCount) return;
        const devicesResult = await devices.deleteMany({ userId: account._id }, { session });
        deletion = { deviceHistoryDeleted: devicesResult.deletedCount };
      });
      return deletion;
    } finally {
      await session.endSession();
    }
  };
  const authorizeAdmin = (req, res) => {
    if (!passkeysConfigured) {
      res.status(503).json({ error: 'Admin passkey authentication is not configured.' });
      return false;
    }
    const token = bearerToken(req);
    if (!token || !req.adminSession) {
      res.status(401).json({ error: 'Admin authorization failed.' });
      return false;
    }
    return true;
  };
  const publicPasskeyRoutes = new Set([
    'POST /api/admin/passkeys/bootstrap',
    'POST /api/admin/passkeys/bootstrap/options',
    'POST /api/admin/passkeys/bootstrap/verify',
    'POST /api/admin/passkeys/login/options',
    'POST /api/admin/passkeys/login/verify',
    'POST /api/admin/passkeys/reauth/options',
    'POST /api/admin/passkeys/reauth/verify',
    'POST /api/admin/passkeys/exchange'
  ]);
  app.use(async (req, res, next) => {
    if (!req.path.startsWith('/api/admin/') ||
        publicPasskeyRoutes.has(`${req.method} ${req.path}`)) return next();
    const token = bearerToken(req);
    if (!token || !passkeysConfigured) return next();
    try {
      const session = await adminSessionCollection.findOne({ tokenHash: hashOpaqueToken(token) });
      if (session && !session.revokedAt && new Date(session.expiresAt).getTime() > Date.now()) {
        req.adminSession = session;
      }
      return next();
    } catch (error) {
      return sendError(res, error, 'Admin session lookup failed:');
    }
  });
  const availableBackupSources = new Map(
    backupSources
      .filter(({ databaseName, database }) =>
        typeof databaseName === 'string' && databaseName &&
        databaseName !== adminDatabaseName && databaseName !== 'Backups' && database)
      .map(({ databaseName, database }) => [databaseName, database])
  );
  const readCollectionDetails = async (database, collectionName) => {
    const [details] = await database
      .listCollections({ name: collectionName }, { nameOnly: false })
      .toArray();
    if (!details) throw new Error(`Collection "${collectionName}" no longer exists.`);
    return details;
  };
  const supportedCollectionOptions = (...options) => {
    const copied = {};
    for (const source of options) {
      if (!source || typeof source !== 'object') continue;
      for (const key of ['collation', 'validator', 'validationLevel', 'validationAction']) {
        if (source[key] !== undefined) copied[key] = source[key];
      }
    }
    return copied;
  };
  const copyCollectionDocuments = async (source, destination) => {
    const cursor = source.find({}).batchSize(500);
    let documentCount = 0;
    let batch = [];
    for await (const document of cursor) {
      batch.push(document);
      if (batch.length === 500) {
        await destination.insertMany(batch);
        documentCount += batch.length;
        batch = [];
      }
    }
    if (batch.length) {
      await destination.insertMany(batch);
      documentCount += batch.length;
    }
    return documentCount;
  };
  const insertDocuments = async (destination, documents) => {
    let insertedCount = 0;
    for (let offset = 0; offset < documents.length; offset += 500) {
      const batch = documents.slice(offset, offset + 500);
      await destination.insertMany(batch);
      insertedCount += batch.length;
    }
    return insertedCount;
  };
  const copyCustomIndexes = async (source, destination) => {
    const indexes = await source.indexes();
    const customIndexes = indexes.filter((index) => index.name !== '_id_');
    for (const index of customIndexes) {
      const { key, name, ns, v, background, ...options } = index;
      await destination.createIndex(key, {
        ...options,
        ...(name ? { name } : {})
      });
    }
    return customIndexes.length;
  };
  const replaceCollectionDocuments = async ({
    database,
    collectionName,
    documents,
    documentSource,
    indexSource,
    collectionOptions
  }) => {
    const stagingName = `_replace_${crypto.randomBytes(8).toString('hex')}`;
    const staging = await database.createCollection(stagingName, collectionOptions);
    try {
      const documentCount = documents
        ? await insertDocuments(staging, documents)
        : await copyCollectionDocuments(documentSource, staging);
      const indexCount = await copyCustomIndexes(indexSource, staging);
      await staging.rename(collectionName, { dropTarget: true });
      return { documentCount, indexCount };
    } catch (error) {
      try {
        await staging.drop();
      } catch (cleanupError) {
        console.error(`Could not remove incomplete replacement collection ${stagingName}:`, cleanupError);
      }
      throw error;
    }
  };
  const createCollectionBackup = async (databaseName, collectionName) => {
    const now = new Date();
    const timestamp = now.toISOString().replace(/[-:.]/g, '');
    const safeSourceName = collectionName.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) || 'Collection';
    const backupName = `${safeSourceName}Backup_${timestamp}_${crypto.randomBytes(4).toString('hex')}`;
    const sourceDatabase = availableBackupSources.get(databaseName);
    const source = sourceDatabase.collection(collectionName);
    const sourceDetails = await readCollectionDetails(sourceDatabase, collectionName);
    const collectionOptions = supportedCollectionOptions(sourceDetails.options);
    const destination = await backupDatabase.createCollection(backupName, collectionOptions);
    try {
      const documentCount = await copyCollectionDocuments(source, destination);
      const indexCount = await copyCustomIndexes(source, destination);
      const result = {
        database: databaseName,
        collection: collectionName,
        backupCollection: backupName,
        createdAt: now.toISOString(),
        documentCount,
        indexCount
      };
      await backupDatabase.collection(BACKUP_HISTORY_COLLECTION).insertOne({
        _id: backupName,
        sourceDatabase: databaseName,
        sourceCollection: collectionName,
        backupCollection: backupName,
        createdAt: now,
        documentCount,
        indexCount
      });
      return result;
    } catch (error) {
      try {
        await destination.drop();
      } catch (cleanupError) {
        console.error(`Could not remove incomplete backup ${backupName}:`, cleanupError);
      }
      try {
        await backupDatabase.collection(BACKUP_HISTORY_COLLECTION).deleteOne({ _id: backupName });
      } catch (cleanupError) {
        console.error(`Could not remove incomplete backup history for ${backupName}:`, cleanupError);
      }
      throw error;
    }
  };
  const listBackupSnapshotsForTarget = async (databaseName, collectionName) => {
    const backupCollections = await backupDatabase.listCollections({}, { nameOnly: true }).toArray();
    const existingNames = new Set(backupCollections
      .filter(({ name }) => typeof name === 'string' && name.includes('Backup_'))
      .map(({ name }) => name));
    const snapshots = new Map();
    const history = await backupDatabase.collection(BACKUP_HISTORY_COLLECTION)
      .find({ sourceDatabase: databaseName, sourceCollection: collectionName })
      .sort({ createdAt: -1 })
      .limit(1000)
      .toArray();
    for (const entry of history) {
      if (!existingNames.has(entry.backupCollection)) continue;
      snapshots.set(entry.backupCollection, {
        collection: entry.backupCollection,
        createdAt: entry.createdAt instanceof Date ? entry.createdAt.toISOString() : null,
        documentCount: entry.documentCount,
        indexCount: entry.indexCount
      });
    }

    const auditEntries = await audit.find({ action: 'backup-collections' })
      .sort({ at: -1 })
      .limit(1000)
      .toArray();
    for (const entry of auditEntries) {
      for (const backup of entry.details?.results || []) {
        if (backup.success !== true || backup.database !== databaseName ||
            backup.collection !== collectionName || !existingNames.has(backup.backupCollection) ||
            snapshots.has(backup.backupCollection)) continue;
        snapshots.set(backup.backupCollection, {
          collection: backup.backupCollection,
          createdAt: entry.at instanceof Date ? entry.at.toISOString() : null,
          documentCount: backup.documentCount,
          indexCount: backup.indexCount
        });
      }
    }

    const sourceDatabaseNames = [];
    for (const [sourceDatabaseName, sourceDatabase] of availableBackupSources) {
      const collections = await sourceDatabase
        .listCollections({ name: collectionName }, { nameOnly: true })
        .toArray();
      if (collections.some(({ name }) => name === collectionName)) {
        sourceDatabaseNames.push(sourceDatabaseName);
      }
    }
    if (sourceDatabaseNames.length === 1 && sourceDatabaseNames[0] === databaseName) {
      const safeSourceName = collectionName.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) || 'Collection';
      for (const name of existingNames) {
        if (!name.startsWith(`${safeSourceName}Backup_`) || snapshots.has(name)) continue;
        const match = /Backup_(\d{8}T\d{9}Z)_[a-f0-9]{8}$/.exec(name);
        if (!match) continue;
        const value = match[1];
        const createdAt = new Date(Date.UTC(
          Number(value.slice(0, 4)),
          Number(value.slice(4, 6)) - 1,
          Number(value.slice(6, 8)),
          Number(value.slice(9, 11)),
          Number(value.slice(11, 13)),
          Number(value.slice(13, 15)),
          Number(value.slice(15, 18))
        )).toISOString();
        snapshots.set(name, { collection: name, createdAt, documentCount: null, indexCount: null });
      }
    }
    return [...snapshots.values()]
      .sort((left, right) => (right.createdAt || '').localeCompare(left.createdAt || ''));
  };
  const adminMutationLimit = limited(10);
  const noStore = (res) => res.set('Cache-Control', 'no-store');
  const ownerCredential = () => passkeyCredentials.findOne({ owner: 'owner' });
  const legacyBootstrapAuthorized = (req, res) => {
    if (!passkeysConfigured || typeof adminApiKey !== 'string' || adminApiKey.length < 32) {
      res.status(503).json({ error: 'Admin passkey bootstrap is not configured.' });
      return false;
    }
    const supplied = Buffer.from(bearerToken(req) || '', 'utf8');
    const expected = Buffer.from(adminApiKey, 'utf8');
    if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
      res.status(401).json({ error: 'Admin bootstrap authorization failed.' });
      return false;
    }
    return true;
  };
  const createAdminTicket = async (flow, context = null, ttlSeconds = ADMIN_CEREMONY_TTL_SECONDS) => {
    const ticket = crypto.randomBytes(32).toString('base64url');
    const now = new Date();
    await passkeyTickets.insertOne({
      ticketHash: hashOpaqueToken(ticket),
      flow,
      ...(context ? { context } : {}),
      createdAt: now,
      expiresAt: new Date(now.getTime() + ttlSeconds * 1000)
    });
    return ticket;
  };
  const readAdminTicket = async (ticket, flow) => {
    if (typeof ticket !== 'string' || ticket.length < 40 || ticket.length > 64) return null;
    const entry = await passkeyTickets.findOne({ ticketHash: hashOpaqueToken(ticket), flow });
    return entry && new Date(entry.expiresAt).getTime() > Date.now() ? entry : null;
  };
  const createAdminHandoff = async (context, credentialId) => {
    const code = crypto.randomBytes(32).toString('base64url');
    const now = new Date();
    await handoffCodes.insertOne({
      codeHash: hashOpaqueToken(code),
      state: context.state,
      redirectUri: context.redirectUri,
      deviceId: context.deviceId,
      deviceName: context.deviceName,
      platform: context.platform,
      credentialId,
      createdAt: now,
      expiresAt: new Date(now.getTime() + ADMIN_HANDOFF_TTL_SECONDS * 1000)
    });
    return code;
  };
  const getRegistrationOptions = async (ticketEntry) => {
    const currentCredentials = await passkeyCredentials.find({ owner: 'owner' }).toArray();
    const options = await generateRegistrationOptions({
      rpName: 'Hoedown Showdown Admin',
      rpID: webAuthnConfig.rpId,
      userID: Buffer.from('hoedown-showdown-owner-admin'),
      userName: 'owner',
      userDisplayName: 'Hoedown Showdown Owner',
      attestationType: 'none',
      excludeCredentials: currentCredentials.map((credential) => ({
        id: credential.credentialId,
        transports: credential.transports || []
      })),
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'required'
      }
    });
    const challengeId = crypto.randomBytes(24).toString('base64url');
    const now = new Date();
    await passkeyChallenges.insertOne({
      challengeId,
      flow: 'registration',
      ticketHash: ticketEntry.ticketHash,
      challenge: options.challenge,
      createdAt: now,
      expiresAt: new Date(now.getTime() + ADMIN_CEREMONY_TTL_SECONDS * 1000)
    });
    return {
      options,
      challengeId,
      ...(ticketEntry.context
        ? { redirectUri: ticketEntry.context.redirectUri, state: ticketEntry.context.state }
        : {})
    };
  };
  const completeRegistration = async (ticket, challengeId, response, flow) => {
    const ticketEntry = await readAdminTicket(ticket, flow);
    if (!ticketEntry) return { error: 'This registration ticket is invalid or expired.' };
    if (flow === 'bootstrap' && await ownerCredential()) {
      return { error: 'Owner passkey bootstrap is already complete.', status: 409 };
    }
    const challenge = await passkeyChallenges.findOneAndDelete({
      challengeId,
      flow: 'registration',
      ticketHash: ticketEntry.ticketHash,
      expiresAt: { $gt: new Date() }
    });
    if (!challenge) return { error: 'The registration challenge is invalid or expired.' };
    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response,
        expectedChallenge: challenge.challenge,
        expectedOrigin: webAuthnConfig.origin,
        expectedRPID: webAuthnConfig.rpId,
        requireUserVerification: true
      });
    } catch (error) {
      console.warn('Admin passkey registration verification failed:', error.message);
      return { error: 'Passkey registration could not be verified.', status: 400 };
    }
    if (!verification.verified || !verification.registrationInfo) {
      return { error: 'Passkey registration could not be verified.', status: 400 };
    }
    const credential = verification.registrationInfo.credential;
    const credentialId = credential?.id || verification.registrationInfo.credentialID;
    const publicKey = credential?.publicKey || verification.registrationInfo.credentialPublicKey;
    if (!credentialId || !publicKey) {
      return { error: 'The authenticator returned an invalid credential.', status: 400 };
    }
    if (flow === 'bootstrap') {
      const lock = await passkeyState.updateOne(
        { _id: 'owner', bootstrapped: false },
        { $set: { bootstrapped: true, credentialId, updatedAt: new Date() } }
      );
      if (!lock.matchedCount) {
        return { error: 'Owner passkey bootstrap is already complete.', status: 409 };
      }
    }
    const consumedTicket = await passkeyTickets.findOneAndDelete({
      ticketHash: ticketEntry.ticketHash,
      flow,
      expiresAt: { $gt: new Date() }
    });
    if (!consumedTicket) {
      if (flow === 'bootstrap') {
        await passkeyState.updateOne(
          { _id: 'owner', credentialId },
          { $set: { bootstrapped: false }, $unset: { credentialId: '' } }
        );
      }
      return { error: 'This registration ticket has already been used.', status: 409 };
    }
    try {
      await passkeyCredentials.insertOne({
        owner: 'owner',
        credentialId,
        publicKey: Buffer.from(publicKey).toString('base64url'),
        counter: credential?.counter ?? verification.registrationInfo.counter ?? 0,
        transports: credential?.transports || response?.response?.transports || [],
        createdAt: new Date()
      });
    } catch (error) {
      if (flow === 'bootstrap') {
        await passkeyState.updateOne(
          { _id: 'owner', credentialId },
          { $set: { bootstrapped: false }, $unset: { credentialId: '' } }
        );
      }
      if (error.code === 11000) return { error: 'This passkey is already registered.', status: 409 };
      throw error;
    }
    if (flow === 'owner-register') return { registered: true, credentialId };
    const code = await createAdminHandoff(ticketEntry.context, credentialId);
    return {
      registered: true,
      code,
      redirectUri: ticketEntry.context.redirectUri,
      state: ticketEntry.context.state
    };
  };

  app.get('/admin/passkeys', (req, res) => {
    noStore(res);
    res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    return res.sendFile(path.join(__dirname, 'admin-passkeys.html'));
  });
  app.get('/admin/passkeys.js', (req, res) => {
    noStore(res);
    res.type('application/javascript');
    return res.sendFile(path.join(__dirname, 'admin-passkeys.js'));
  });
  app.get('/admin/passkeys.css', (req, res) => {
    noStore(res);
    res.type('text/css');
    return res.sendFile(path.join(__dirname, 'admin-passkeys.css'));
  });
  app.post('/api/admin/passkeys/bootstrap', limited(5), async (req, res) => {
    if (!legacyBootstrapAuthorized(req, res)) return;
    let context;
    try {
      context = normalizeAdminCeremonyContext(req.body);
      if (await ownerCredential()) {
        return res.status(409).json({ error: 'Owner passkey bootstrap is already complete.' });
      }
      const ticket = await createAdminTicket('bootstrap', context);
      noStore(res);
      return res.status(200).json({ ticket });
    } catch (error) {
      if (error instanceof TypeError) return res.status(400).json({ error: error.message });
      return sendError(res, error, 'Admin passkey bootstrap failed:');
    }
  });
  app.post('/api/admin/passkeys/credentials/ticket', limited(5), async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    try {
      const ticket = await createAdminTicket('owner-register');
      noStore(res);
      return res.status(200).json({ ticket });
    } catch (error) {
      return sendError(res, error, 'Admin recovery passkey ticket creation failed:');
    }
  });
  app.post('/api/admin/passkeys/bootstrap/options', limited(10), async (req, res) => {
    if (!passkeysConfigured) return res.status(503).json({ error: 'Admin passkey authentication is not configured.' });
    try {
      const ticketEntry = await readAdminTicket(req.body?.ticket, 'bootstrap');
      if (!ticketEntry) return res.status(401).json({ error: 'This registration ticket is invalid or expired.' });
      if (await ownerCredential()) return res.status(409).json({ error: 'Owner passkey bootstrap is already complete.' });
      noStore(res);
      return res.status(200).json(await getRegistrationOptions(ticketEntry));
    } catch (error) {
      return sendError(res, error, 'Admin passkey registration options failed:');
    }
  });
  app.post('/api/admin/passkeys/credentials/options', limited(10), async (req, res) => {
    if (!passkeysConfigured) return res.status(503).json({ error: 'Admin passkey authentication is not configured.' });
    try {
      const ticketEntry = await readAdminTicket(req.body?.ticket, 'owner-register');
      if (!ticketEntry) return res.status(401).json({ error: 'This registration ticket is invalid or expired.' });
      noStore(res);
      return res.status(200).json(await getRegistrationOptions(ticketEntry));
    } catch (error) {
      return sendError(res, error, 'Admin recovery passkey registration options failed:');
    }
  });
  app.post('/api/admin/passkeys/bootstrap/verify', limited(10), async (req, res) => {
    try {
      const result = await completeRegistration(
        req.body?.ticket, req.body?.challengeId, req.body?.response, 'bootstrap'
      );
      if (result.error) return res.status(result.status || 400).json({ error: result.error });
      noStore(res);
      return res.status(200).json({ code: result.code });
    } catch (error) {
      return sendError(res, error, 'Admin passkey registration failed:');
    }
  });
  app.post('/api/admin/passkeys/credentials/verify', limited(10), async (req, res) => {
    try {
      const result = await completeRegistration(
        req.body?.ticket, req.body?.challengeId, req.body?.response, 'owner-register'
      );
      if (result.error) return res.status(result.status || 400).json({ error: result.error });
      noStore(res);
      return res.status(200).json({ registered: true, credentialId: result.credentialId });
    } catch (error) {
      return sendError(res, error, 'Admin recovery passkey registration failed:');
    }
  });
  app.post('/api/admin/passkeys/login/options', limited(10), async (req, res) => {
    if (!passkeysConfigured) return res.status(503).json({ error: 'Admin passkey authentication is not configured.' });
    let context;
    try {
      context = normalizeAdminCeremonyContext(req.body);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    try {
      const credentials = await passkeyCredentials.find({ owner: 'owner' }).toArray();
      if (!credentials.length) {
        return res.status(409).json({
          error: 'Owner passkey setup is not complete. In Account Manager, save the Render ADMIN_API_KEY and enroll the first passkey.'
        });
      }
      const options = await generateAuthenticationOptions({
        rpID: webAuthnConfig.rpId,
        allowCredentials: credentials.map((credential) => ({
          id: credential.credentialId,
          transports: credential.transports || []
        })),
        userVerification: 'required'
      });
      const challengeId = crypto.randomBytes(24).toString('base64url');
      const now = new Date();
      await passkeyChallenges.insertOne({
        challengeId,
        flow: 'authentication',
        challenge: options.challenge,
        context,
        createdAt: now,
        expiresAt: new Date(now.getTime() + ADMIN_CEREMONY_TTL_SECONDS * 1000)
      });
      noStore(res);
      return res.status(200).json({ options, challengeId });
    } catch (error) {
      return sendError(res, error, 'Admin passkey sign-in options failed:');
    }
  });
  app.post('/api/admin/passkeys/login/verify', limited(10), async (req, res) => {
    try {
      const challenge = await passkeyChallenges.findOneAndDelete({
        challengeId: req.body?.challengeId,
        flow: 'authentication',
        expiresAt: { $gt: new Date() }
      });
      if (!challenge) {
        await recordSignInFailure('admin-passkey', 'admin', 'invalid-challenge');
        return res.status(400).json({ error: 'The sign-in challenge is invalid or expired.' });
      }
      const credentialId = req.body?.response?.id || req.body?.response?.rawId;
      const credential = await passkeyCredentials.findOne({ owner: 'owner', credentialId });
      if (!credential) {
        await recordSignInFailure('admin-passkey', 'admin', 'credential-not-found');
        return res.status(401).json({ error: 'Passkey sign-in failed.' });
      }
      let verification;
      try {
        verification = await verifyAuthenticationResponse({
          response: req.body.response,
          expectedChallenge: challenge.challenge,
          expectedOrigin: webAuthnConfig.origin,
          expectedRPID: webAuthnConfig.rpId,
          credential: {
            id: credential.credentialId,
            publicKey: Buffer.from(credential.publicKey, 'base64url'),
            counter: credential.counter,
            transports: credential.transports || []
          },
          requireUserVerification: true
        });
      } catch (error) {
        console.warn('Admin passkey authentication verification failed:', safeErrorSummary(error));
        await recordSignInFailure('admin-passkey', 'admin', 'verification-failed');
        return res.status(401).json({ error: 'Passkey sign-in failed.' });
      }
      if (!verification.verified) {
        await recordSignInFailure('admin-passkey', 'admin', 'verification-failed');
        return res.status(401).json({ error: 'Passkey sign-in failed.' });
      }
      await passkeyCredentials.updateOne(
        { owner: 'owner', credentialId },
        { $set: { counter: verification.authenticationInfo.newCounter, lastUsedAt: new Date() } }
      );
      const code = await createAdminHandoff(challenge.context, credentialId);
      noStore(res);
      return res.status(200).json({ code });
    } catch (error) {
      return sendError(res, error, 'Admin passkey sign-in failed:');
    }
  });
  app.post('/api/admin/app-download-links/passkey-ticket', limited(10), async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    if (req.body?.application !== 'account-manager' ||
        !['beta', 'stable'].includes(req.body?.channel)) {
      return res.status(400).json({ error: 'Admin App confirmation must identify the beta or stable channel.' });
    }
    let context;
    try {
      context = normalizeAdminCeremonyContext(req.body);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    try {
      const ticket = await createAdminTicket('admin-app-download', {
        ...context,
        channel: req.body.channel,
        sessionId: req.adminSession._id
      });
      noStore(res);
      return res.status(200).json({ ticket });
    } catch (error) {
      return sendError(res, error, 'Admin App download confirmation ticket failed:');
    }
  });
  app.post('/api/admin/passkeys/reauth/options', limited(10), async (req, res) => {
    if (!passkeysConfigured) {
      return res.status(503).json({ error: 'Admin passkey authentication is not configured.' });
    }
    try {
      const ticketEntry = await readAdminTicket(req.body?.ticket, 'admin-app-download');
      if (!ticketEntry) {
        return res.status(400).json({ error: 'The Admin App confirmation ticket is invalid or expired.' });
      }
      const credentials = await passkeyCredentials.find({ owner: 'owner' }).toArray();
      if (!credentials.length) {
        return res.status(409).json({ error: 'Owner passkey setup is not complete.' });
      }
      const options = await generateAuthenticationOptions({
        rpID: webAuthnConfig.rpId,
        allowCredentials: credentials.map((credential) => ({
          id: credential.credentialId,
          transports: credential.transports || []
        })),
        userVerification: 'required'
      });
      const challengeId = crypto.randomBytes(24).toString('base64url');
      const now = new Date();
      await passkeyChallenges.insertOne({
        challengeId,
        flow: 'admin-app-download',
        ticketHash: ticketEntry.ticketHash,
        challenge: options.challenge,
        createdAt: now,
        expiresAt: new Date(now.getTime() + ADMIN_CEREMONY_TTL_SECONDS * 1000)
      });
      noStore(res);
      return res.status(200).json({ options, challengeId });
    } catch (error) {
      return sendError(res, error, 'Admin App passkey confirmation options failed:');
    }
  });
  app.post('/api/admin/passkeys/reauth/verify', limited(10), async (req, res) => {
    if (!passkeysConfigured) {
      return res.status(503).json({ error: 'Admin passkey authentication is not configured.' });
    }
    try {
      const ticketEntry = await readAdminTicket(req.body?.ticket, 'admin-app-download');
      if (!ticketEntry) {
        return res.status(400).json({ error: 'The Admin App confirmation ticket is invalid or expired.' });
      }
      const challenge = await passkeyChallenges.findOneAndDelete({
        challengeId: req.body?.challengeId,
        flow: 'admin-app-download',
        ticketHash: ticketEntry.ticketHash,
        expiresAt: { $gt: new Date() }
      });
      if (!challenge) return res.status(400).json({ error: 'The Admin App passkey challenge is invalid or expired.' });
      const credentialId = req.body?.response?.id || req.body?.response?.rawId;
      const credential = await passkeyCredentials.findOne({ owner: 'owner', credentialId });
      if (!credential) return res.status(401).json({ error: 'Admin App passkey confirmation failed.' });
      let verification;
      try {
        verification = await verifyAuthenticationResponse({
          response: req.body.response,
          expectedChallenge: challenge.challenge,
          expectedOrigin: webAuthnConfig.origin,
          expectedRPID: webAuthnConfig.rpId,
          credential: {
            id: credential.credentialId,
            publicKey: Buffer.from(credential.publicKey, 'base64url'),
            counter: credential.counter,
            transports: credential.transports || []
          },
          requireUserVerification: true
        });
      } catch (error) {
        console.warn('Admin App passkey confirmation failed:', error.message);
        return res.status(401).json({ error: 'Admin App passkey confirmation failed.' });
      }
      if (!verification.verified) {
        return res.status(401).json({ error: 'Admin App passkey confirmation failed.' });
      }
      const consumedTicket = await passkeyTickets.findOneAndDelete({
        ticketHash: ticketEntry.ticketHash,
        flow: 'admin-app-download',
        expiresAt: { $gt: new Date() }
      });
      if (!consumedTicket) {
        return res.status(409).json({ error: 'The Admin App confirmation ticket has already been used.' });
      }
      await passkeyCredentials.updateOne(
        { owner: 'owner', credentialId },
        { $set: { counter: verification.authenticationInfo.newCounter, lastUsedAt: new Date() } }
      );
      const confirmationCode = crypto.randomBytes(32).toString('base64url');
      const now = new Date();
      await passkeyTickets.insertOne({
        ticketHash: hashOpaqueToken(confirmationCode),
        flow: 'admin-app-download-confirmation',
        purpose: 'admin-app-download-link',
        channel: ticketEntry.context.channel,
        sessionId: ticketEntry.context.sessionId,
        createdAt: now,
        expiresAt: new Date(now.getTime() + ADMIN_STEP_UP_CONFIRMATION_TTL_SECONDS * 1000)
      });
      noStore(res);
      return res.status(200).json({
        code: confirmationCode,
        redirectUri: ticketEntry.context.redirectUri,
        state: ticketEntry.context.state
      });
    } catch (error) {
      return sendError(res, error, 'Admin App passkey confirmation failed:');
    }
  });
  app.post('/api/admin/passkeys/exchange', limited(10), async (req, res) => {
    if (!passkeysConfigured) return res.status(503).json({ error: 'Admin passkey authentication is not configured.' });
    if (typeof req.body?.code !== 'string' || typeof req.body?.state !== 'string') {
      return res.status(400).json({ error: 'A handoff code and state are required.' });
    }
    try {
      const handoff = await handoffCodes.findOneAndDelete({
        codeHash: hashOpaqueToken(req.body.code),
        state: req.body.state,
        expiresAt: { $gt: new Date() }
      });
      if (!handoff) return res.status(401).json({ error: 'The handoff code is invalid, expired, or already used.' });
      const token = crypto.randomBytes(48).toString('base64url');
      const now = new Date();
      const expiresAt = new Date(now.getTime() + ADMIN_SESSION_TTL_SECONDS * 1000);
      await adminSessionCollection.insertOne({
        tokenHash: hashOpaqueToken(token),
        credentialId: handoff.credentialId,
        deviceId: handoff.deviceId,
        deviceName: handoff.deviceName,
        platform: handoff.platform,
        createdAt: now,
        expiresAt
      });
      noStore(res);
      return res.status(200).json({ token, expiresAt: expiresAt.toISOString() });
    } catch (error) {
      return sendError(res, error, 'Admin passkey session exchange failed:');
    }
  });
  app.get('/api/admin/sessions', limited(30), async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    try {
      const now = Date.now();
      const sessions = (await adminSessionCollection.find({}).toArray())
        .filter((session) => !session.revokedAt && new Date(session.expiresAt).getTime() > now)
        .sort((left, right) => new Date(right.createdAt) - new Date(left.createdAt))
        .map((session) => ({
          id: String(session._id),
          deviceId: session.deviceId,
          deviceName: session.deviceName,
          platform: session.platform,
          createdAt: new Date(session.createdAt).toISOString(),
          expiresAt: new Date(session.expiresAt).toISOString(),
          isCurrent: session.tokenHash === req.adminSession.tokenHash
        }));
      noStore(res);
      return res.status(200).json({ sessions });
    } catch (error) {
      return sendError(res, error, 'Admin session listing failed:');
    }
  });
  app.delete('/api/admin/sessions/:id', adminMutationLimit, async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'A valid session ID is required.' });
    try {
      const session = await adminSessionCollection.findOne({ _id: new ObjectId(req.params.id) });
      if (!session || session.revokedAt || new Date(session.expiresAt).getTime() <= Date.now()) {
        return res.status(404).json({ error: 'Admin session was not found.' });
      }
      const revokedAt = new Date();
      await adminSessionCollection.updateOne({ _id: session._id }, { $set: { revokedAt } });
      noStore(res);
      return res.status(200).json({ revoked: true, id: String(session._id) });
    } catch (error) {
      return sendError(res, error, 'Admin session revocation failed:');
    }
  });

  app.get('/api/admin/collections/replace-options', limited(30), async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    const databaseName = req.query.database;
    const collectionName = req.query.collection;
    const database = typeof databaseName === 'string'
      ? availableBackupSources.get(databaseName)
      : null;
    if (!database || typeof collectionName !== 'string' || !collectionName) {
      return res.status(400).json({ error: 'Choose an eligible database and collection.' });
    }
    try {
      await readCollectionDetails(database, collectionName);
      const backups = await listBackupSnapshotsForTarget(databaseName, collectionName);
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        backups,
        csvSupported: databaseName === hoedownInfoDatabaseName &&
          REPLACEMENT_CSV_COLLECTIONS.has(collectionName),
        events: collectionName === 'PastHoedownTeams' && databaseName === hoedownInfoDatabaseName
          ? PAST_HOEDOWN_EVENTS
          : []
      });
    } catch (error) {
      return sendError(res, error, 'Admin collection replacement options lookup failed:');
    }
  });
  app.post('/api/admin/collections/replace-backup', adminMutationLimit, async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    const { database: databaseName, collection: collectionName, backupCollection } = req.body || {};
    const database = typeof databaseName === 'string'
      ? availableBackupSources.get(databaseName)
      : null;
    if (!database || typeof collectionName !== 'string' || !collectionName ||
        typeof backupCollection !== 'string' || !backupCollection) {
      return res.status(400).json({ error: 'A target collection and backup snapshot are required.' });
    }
    try {
      const eligibleBackups = await listBackupSnapshotsForTarget(databaseName, collectionName);
      if (!eligibleBackups.some((backup) => backup.collection === backupCollection)) {
        return res.status(400).json({ error: 'The selected backup is not a snapshot of this original collection.' });
      }
      const targetDetails = await readCollectionDetails(database, collectionName);
      const sourceDetails = await readCollectionDetails(backupDatabase, backupCollection);
      const result = await replaceCollectionDocuments({
        database,
        collectionName,
        documentSource: backupDatabase.collection(backupCollection),
        indexSource: backupDatabase.collection(backupCollection),
        collectionOptions: supportedCollectionOptions(targetDetails.options, sourceDetails.options)
      });
      const auditLogged = await recordAdminAction('replace-collection-from-backup', collectionName, {
        database: databaseName,
        backupCollection,
        documentCount: result.documentCount,
        indexCount: result.indexCount
      });
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        database: databaseName,
        collection: collectionName,
        backupCollection,
        ...result,
        auditLogged
      });
    } catch (error) {
      return sendError(res, error, 'Admin collection restore failed:');
    }
  });
  app.post('/api/admin/collections/replace-csv', adminMutationLimit, (req, res, next) => {
    if (!authorizeAdmin(req, res)) return;
    next();
  }, express.raw({ type: 'text/csv', limit: MAX_REPLACEMENT_CSV_BYTES }), async (req, res) => {
    const databaseName = req.query.database;
    const collectionName = req.query.collection;
    const format = req.query.format;
    const eventId = req.query.eventId;
    const database = typeof databaseName === 'string'
      ? availableBackupSources.get(databaseName)
      : null;
    if (!database || databaseName !== hoedownInfoDatabaseName ||
        typeof collectionName !== 'string' || !REPLACEMENT_CSV_COLLECTIONS.has(collectionName)) {
      return res.status(400).json({ error: 'CSV replacement is not supported for this collection.' });
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res.status(400).json({ error: 'Choose a non-empty CSV file.' });
    }

    let documents;
    try {
      if (collectionName === 'Members') {
        documents = parseMemberListCsv(req.body);
      } else if (collectionName === 'Avoids') {
        documents = parseAvoidsCsv(req.body);
      } else if (collectionName === 'PreviousPairings') {
        documents = parsePreviousPairingsCsv(req.body);
      } else if (format === 'normalized') {
        documents = parsePastHoedownTeamsCsv(req.body);
      } else if (format === 'event-sheet') {
        const event = PAST_HOEDOWN_EVENTS.find((candidate) => candidate.id === eventId);
        if (!event) return res.status(400).json({ error: 'Choose a supported Hoedown event for the event-sheet CSV.' });
        const members = await database.collection('Members').find({}, {
          projection: { _id: 1, discordId: 1, username: 1, nickname: 1 }
        }).toArray();
        documents = parsePastHoedownEventCsv(req.body, event.id, event.name, members);
      } else {
        return res.status(400).json({ error: 'Choose a supported PastHoedownTeams CSV format.' });
      }
    } catch (error) {
      return res.status(400).json({ error: error.message || 'The CSV is invalid for this collection.' });
    }

    try {
      const targetDetails = await readCollectionDetails(database, collectionName);
      const result = await replaceCollectionDocuments({
        database,
        collectionName,
        documents,
        indexSource: database.collection(collectionName),
        collectionOptions: supportedCollectionOptions(targetDetails.options)
      });
      const auditLogged = await recordAdminAction('replace-collection-from-csv', collectionName, {
        database: databaseName,
        csvFormat: collectionName === 'PastHoedownTeams' ? format : 'collection-specific',
        ...(collectionName === 'PastHoedownTeams' && format === 'event-sheet' ? { eventId } : {}),
        documentCount: result.documentCount,
        indexCount: result.indexCount
      });
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        database: databaseName,
        collection: collectionName,
        ...result,
        auditLogged
      });
    } catch (error) {
      return sendError(res, error, 'Admin CSV collection replacement failed:');
    }
  }, (error, req, res, next) => {
    if (error.type === 'entity.too.large') {
      return res.status(413).json({ error: 'CSV files must be 10 MB or smaller.' });
    }
    return sendError(res, error, 'Admin CSV upload failed:');
  });
  app.post('/api/admin/collections/merge-past-teams-csv', adminMutationLimit, (req, res, next) => {
    if (!authorizeAdmin(req, res)) return;
    next();
  }, express.raw({ type: 'text/csv', limit: MAX_REPLACEMENT_CSV_BYTES }), async (req, res) => {
    const databaseName = req.query.database;
    const collectionName = req.query.collection;
    const format = req.query.format;
    const eventId = req.query.eventId;
    const database = typeof databaseName === 'string'
      ? availableBackupSources.get(databaseName)
      : null;
    if (!database || databaseName !== hoedownInfoDatabaseName ||
        collectionName !== 'PastHoedownTeams') {
      return res.status(400).json({ error: 'CSV merging is supported only for PastHoedownTeams in HoedownInfo.' });
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res.status(400).json({ error: 'Choose a non-empty CSV file.' });
    }

    let documents;
    try {
      if (format === 'normalized') {
        documents = parsePastHoedownTeamsCsv(req.body);
      } else if (format === 'event-sheet') {
        const event = PAST_HOEDOWN_EVENTS.find((candidate) => candidate.id === eventId);
        if (!event) return res.status(400).json({ error: 'Choose a supported Hoedown event for the event-sheet CSV.' });
        const members = await database.collection('Members').find({}, {
          projection: { _id: 1, discordId: 1, username: 1, nickname: 1 }
        }).toArray();
        documents = parsePastHoedownEventCsv(req.body, event.id, event.name, members);
      } else {
        return res.status(400).json({ error: 'Choose a supported PastHoedownTeams CSV format.' });
      }
    } catch (error) {
      return res.status(400).json({ error: error.message || 'The CSV is invalid for this collection.' });
    }

    try {
      const session = mongoClient.startSession();
      let result;
      try {
        await session.withTransaction(async () => {
          result = await mergePastHoedownTeamsRows(database, documents, { session });
        });
      } finally {
        await session.endSession();
      }
      const auditLogged = await recordAdminAction('merge-past-hoedown-teams-from-csv', collectionName, {
        database: databaseName,
        csvFormat: format,
        ...(format === 'event-sheet' ? { eventId } : {}),
        teamCount: result.teamCount,
        memberCount: result.memberCount,
        insertedCount: result.insertedCount,
        matchedCount: result.matchedCount,
        addedMemberCount: result.addedMemberCount
      });
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        database: databaseName,
        collection: collectionName,
        ...result,
        auditLogged
      });
    } catch (error) {
      return sendError(res, error, 'Admin PastHoedownTeams CSV merge failed:');
    }
  }, (error, req, res, next) => {
    if (error.type === 'entity.too.large') {
      return res.status(413).json({ error: 'CSV files must be 10 MB or smaller.' });
    }
    return sendError(res, error, 'Admin CSV merge upload failed:');
  });
  app.get('/api/admin/backups', limited(30), async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    if (!backupDatabase) return res.status(503).json({ error: 'Collection backups are not configured.' });
    try {
      const sources = [];
      for (const [databaseName, database] of availableBackupSources) {
        const collections = await database.listCollections({}, { nameOnly: true }).toArray();
        for (const { name } of collections) {
          if (typeof name === 'string' && !name.startsWith('system.')) {
            sources.push({ database: databaseName, collection: name });
          }
        }
      }
      const backups = await backupDatabase.listCollections({}, { nameOnly: true }).toArray();
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        databases: [...availableBackupSources.keys()].sort(),
        sources: sources.sort((left, right) =>
          left.database.localeCompare(right.database) || left.collection.localeCompare(right.collection)),
        backups: backups
          .filter(({ name }) => typeof name === 'string' && name.includes('Backup_'))
          .map(({ name }) => {
            const match = /Backup_(\d{8}T\d{9}Z)_[a-f0-9]{8}$/.exec(name);
            let createdAt = null;
            if (match) {
              const value = match[1];
              createdAt = new Date(Date.UTC(
                Number(value.slice(0, 4)),
                Number(value.slice(4, 6)) - 1,
                Number(value.slice(6, 8)),
                Number(value.slice(9, 11)),
                Number(value.slice(11, 13)),
                Number(value.slice(13, 15)),
                Number(value.slice(15, 18))
              )).toISOString();
            }
            return { collection: name, createdAt };
          })
          .sort((left, right) => (right.createdAt || '').localeCompare(left.createdAt || ''))
      });
    } catch (error) {
      return sendError(res, error, 'Admin backup collection listing failed:');
    }
  });
  app.post('/api/admin/backups', adminMutationLimit, async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    if (!backupDatabase) return res.status(503).json({ error: 'Collection backups are not configured.' });

    const requested = req.body && req.body.collections;
    if (!Array.isArray(requested) || requested.length < 1 || requested.length > 25) {
      return res.status(400).json({ error: 'Select between 1 and 25 collections to back up.' });
    }
    try {
      const selected = [];
      const selectedKeys = new Set();
      for (const item of requested) {
        if (!item || typeof item.database !== 'string' || typeof item.collection !== 'string' ||
            !item.database || !item.collection) {
          return res.status(400).json({ error: 'A database and collection are required for each selection.' });
        }
        const database = availableBackupSources.get(item.database);
        if (!database) return res.status(400).json({ error: 'One or more selected databases are not eligible for backup.' });
        const key = `${item.database}\0${item.collection}`;
        if (selectedKeys.has(key)) return res.status(400).json({ error: 'Duplicate collection selections are not allowed.' });
        selectedKeys.add(key);
        const matches = await database.listCollections({ name: item.collection }, { nameOnly: true }).toArray();
        if (!matches.some(({ name }) => name === item.collection && !name.startsWith('system.'))) {
          return res.status(400).json({ error: 'One or more selected collections no longer exist.' });
        }
        selected.push({ databaseName: item.database, collectionName: item.collection });
      }
      const results = [];
      for (const { databaseName, collectionName } of selected) {
        try {
          results.push({
            success: true,
            ...(await createCollectionBackup(databaseName, collectionName))
          });
        } catch (error) {
          console.error(
            `Admin backup failed for ${databaseName}.${collectionName}:`,
            safeErrorSummary(error)
          );
          results.push({
            success: false,
            database: databaseName,
            collection: collectionName,
            error: 'Could not complete this collection backup. Check service logs and MongoDB capacity.'
          });
        }
      }
      const auditLogged = await recordAdminAction('backup-collections', backupDatabaseName, {
        results: results.map(({ success, database, collection, backupCollection, documentCount, indexCount }) => ({
          success, database, collection, ...(backupCollection ? { backupCollection } : {}),
          ...(documentCount === undefined ? {} : { documentCount }),
          ...(indexCount === undefined ? {} : { indexCount })
        }))
      });
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({ results, auditLogged });
    } catch (error) {
      return sendError(res, error, 'Admin collection backup failed:');
    }
  });
  app.get('/api/admin/database-export', limited(3), async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    const databases = exportDatabases
      .filter(({ databaseName, database }) =>
        typeof databaseName === 'string' && databaseName && database)
      .sort((left, right) => left.databaseName.localeCompare(right.databaseName));
    if (!databases.length) {
      return res.status(503).json({ error: 'Database export is not configured.' });
    }

    await recordAdminAction('download-database-export', 'all-configured-databases', {
      databases: databases.map(({ databaseName }) => databaseName),
      format: 'hoedown-mongodb-export'
    });

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    res.status(200).set({
      'Cache-Control': 'private, no-store',
      'Content-Disposition': `attachment; filename="hoedown-database-export-${timestamp}.jsonl.gz"`,
      'Content-Type': 'application/gzip',
      'X-Content-Type-Options': 'nosniff'
    });
    try {
      await pipeline(
        Readable.from(databaseExportRecords(databases)),
        createGzip(),
        res
      );
    } catch (error) {
      console.error('Admin database export failed:', safeErrorSummary(error));
      if (!res.headersSent) return sendError(res, error, 'Admin database export failed:');
      if (!res.destroyed) res.destroy(error);
    }
  });
  app.post('/api/admin/database-restore', limited(4), async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    if (databaseRestoreInProgress) {
      return res.status(409).json({ error: 'A database restore is already in progress.' });
    }
    if (!req.is('application/gzip')) {
      return res.status(415).json({ error: 'Upload a gzip-compressed database export.' });
    }
    const contentLength = req.get('content-length');
    if (contentLength !== undefined) {
      const compressedBytes = Number(contentLength);
      if (!Number.isSafeInteger(compressedBytes) || compressedBytes < 0) {
        return res.status(400).json({ error: 'Compressed database export has an invalid Content-Length.' });
      }
      if (compressedBytes > databaseRestoreLimits.maxCompressedBytes) {
        return res.status(413).json({ error: 'Compressed database export exceeds the configured size limit.' });
      }
    }
    if (req.get('x-admin-database-restore-confirmation') !== 'replace-all-configured-databases') {
      return res.status(400).json({ error: 'Confirm that all configured databases may be replaced.' });
    }
    const databases = exportDatabases
      .filter(({ databaseName, database }) =>
        typeof databaseName === 'string' && databaseName && database)
      .sort((left, right) => left.databaseName.localeCompare(right.databaseName));
    if (!databases.length) {
      return res.status(503).json({ error: 'Database restore is not configured.' });
    }

    databaseRestoreInProgress = true;
    try {
      await onDatabaseRestoreChange(true);
      await waitForMutationDrain();
      const result = await restoreDatabaseExport(req, databases, databaseRestoreLimits);
      const auditLogged = await recordAdminAction('restore-database-export', 'all-configured-databases', {
        databases: result.databases,
        collectionCount: result.collectionCount,
        viewCount: result.viewCount,
        documentCount: result.documentCount
      });
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({ ...result, auditLogged });
    } catch (error) {
      if (error instanceof DatabaseExportSizeLimitError) {
        return res.status(413).json({ error: error.message });
      }
      if (error instanceof DatabaseExportValidationError) {
        return res.status(400).json({ error: error.message });
      }
      if (error.rollbackIncomplete) {
        console.error('Admin database restore rollback failed:', safeErrorSummary(error));
        return res.status(503).json({
          error: 'The restore failed and automatic rollback was incomplete. Check service logs and the target databases before using them.'
        });
      }
      return sendError(res, error, 'Admin database restore failed:');
    } finally {
      databaseRestoreInProgress = false;
      try {
        await onDatabaseRestoreChange(false);
      } catch (error) {
        console.error('Could not resume bot activity after database restore:', safeErrorSummary(error));
      }
    }
  });
  app.post('/api/admin/collections/wipe', adminMutationLimit, async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    const requested = req.body && req.body.collections;
    if (!Array.isArray(requested) || requested.length < 1 || requested.length > 25) {
      return res.status(400).json({ error: 'Select between 1 and 25 collections to wipe.' });
    }
    try {
      const selected = [];
      const selectedKeys = new Set();
      for (const item of requested) {
        if (!item || typeof item.database !== 'string' || typeof item.collection !== 'string' ||
            !item.database || !item.collection) {
          return res.status(400).json({ error: 'A database and collection are required for each selection.' });
        }
        const database = availableBackupSources.get(item.database);
        if (!database) return res.status(400).json({ error: 'One or more selected databases are not eligible for wiping.' });
        const key = `${item.database}\0${item.collection}`;
        if (selectedKeys.has(key)) return res.status(400).json({ error: 'Duplicate collection selections are not allowed.' });
        selectedKeys.add(key);
        const matches = await database.listCollections({ name: item.collection }, { nameOnly: true }).toArray();
        if (!matches.some(({ name }) => name === item.collection && !name.startsWith('system.'))) {
          return res.status(400).json({ error: 'One or more selected collections no longer exist.' });
        }
        selected.push({ databaseName: item.database, collectionName: item.collection });
      }
      const results = [];
      for (const { databaseName, collectionName } of selected) {
        try {
          const result = await availableBackupSources.get(databaseName)
            .collection(collectionName)
            .deleteMany({});
          results.push({
            success: true,
            database: databaseName,
            collection: collectionName,
            deletedCount: result.deletedCount
          });
        } catch (error) {
          console.error(
            `Admin wipe failed for ${databaseName}.${collectionName}:`,
            safeErrorSummary(error)
          );
          results.push({
            success: false,
            database: databaseName,
            collection: collectionName,
            error: 'Could not wipe this collection. Check service logs.'
          });
        }
      }
      const auditLogged = await recordAdminAction('wipe-collections', 'collections', {
        results: results.map(({ success, database, collection, deletedCount }) => ({
          success, database, collection, ...(deletedCount === undefined ? {} : { deletedCount })
        }))
      });
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({ results, auditLogged });
    } catch (error) {
      return sendError(res, error, 'Admin collection wipe failed:');
    }
  });
  app.get('/api/admin/bot-settings', limited(60), async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    if (!botSettings) return res.status(503).json({ error: 'Bot settings are not configured.' });
    try {
      const document = await botSettings.findOne({ _id: BOT_SETTINGS_ID });
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        settings: normalizeStoredBotSettings(document && document.settings),
        updatedAt: document?.updatedAt instanceof Date ? document.updatedAt.toISOString() : null,
        updatedBy: typeof document?.updatedBy === 'string' ? document.updatedBy : null
      });
    } catch (error) {
      return sendError(res, error, 'Admin bot settings lookup failed:');
    }
  });
  app.put('/api/admin/bot-settings', adminMutationLimit, async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    if (!botSettings) return res.status(503).json({ error: 'Bot settings are not configured.' });
    let settings;
    try {
      settings = validateBotSettings(req.body && req.body.settings);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    try {
      const currentDocument = await botSettings.findOne({ _id: BOT_SETTINGS_ID });
      const previousSettings = normalizeStoredBotSettings(currentDocument && currentDocument.settings);
      const changedSettings = collectSettingsChanges(previousSettings, settings);
      const updatedAt = new Date();
      await botSettings.updateOne(
        { _id: BOT_SETTINGS_ID },
        { $set: { settings, updatedAt, updatedBy: 'admin' } },
        { upsert: true }
      );
      const auditLogged = await recordAdminAction('update-bot-settings', 'global', { changedSettings });
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        settings,
        changedSettings,
        updatedAt: updatedAt.toISOString(),
        updatedBy: 'admin',
        auditLogged
      });
    } catch (error) {
      return sendError(res, error, 'Admin bot settings save failed:');
    }
  });
  const readSession = async (req, res, allowPasswordChange = false) => {
    const payload = readToken(bearerToken(req), jwtSecret);
    const validPurpose = payload && (payload.purpose === 'session' ||
      allowPasswordChange && payload.purpose === 'password-change');
    if (!validPurpose) {
      res.status(401).json({ error: 'Session expired. Please sign in again.' });
      return null;
    }
    const user = await teamAccounts.findOne({ _id: new ObjectId(payload.sub) });
    if (!user || user.active === false || user.tokenVersion !== payload.ver ||
        (user.activeDeviceId && user.activeDeviceId !== payload.deviceId)) {
      res.status(401).json({ error: 'Session expired. Please sign in again.' });
      return null;
    }
    return { payload, user };
  };
  const readMemberSession = async (req, res) => {
    const payload = readToken(bearerToken(req), jwtSecret);
    if (!payload || payload.purpose !== 'member-session') {
      res.status(401).json({ error: 'Member session expired. Please sign in again.' });
      return null;
    }
    const account = await memberAccounts.findOne({ _id: new ObjectId(payload.sub) });
    if (!account || account.active === false || account.tokenVersion !== payload.ver ||
        account.mustChangePassword === true) {
      res.status(401).json({ error: 'Member session expired. Please sign in again.' });
      return null;
    }
    return { payload, account };
  };
  const readTicTacToeSession = async (req, res) => {
    const session = await readMemberSession(req, res);
    if (!session) return null;
    if (!memberTicTacToeLobbies) {
      res.status(503).json({ error: 'Tic-Tac-Toe is not configured.' });
      return null;
    }
    return session;
  };
  const findTicTacToeLobby = (code, now = new Date()) =>
    memberTicTacToeLobbies.findOne({ code, expiresAt: { $gt: now } });
  const ensureTicTacToeGameResult = async (lobby) => {
    if (lobby.status !== 'finished') return;
    const players = lobby.participants.filter((participant) => participant.role === 'player');
    if (players.length !== 2 || !memberGameResults) {
      throw new Error('Tic-Tac-Toe game records are not configured correctly.');
    }
    const resultId = `${String(lobby._id)}:${lobby.version}`;
    if (await memberGameResults.findOne({ _id: resultId })) return;
    const result = {
      _id: resultId,
      gameType: 'tictactoe',
      completedAt: lobby.updatedAt,
      participants: players.map((participant) => ({
        accountId: participant.accountId,
        outcome: lobby.winner === null
          ? 'tie'
          : participant.mark === lobby.winner ? 'win' : 'loss'
      }))
    };
    try {
      await memberGameResults.insertOne(result);
    } catch (error) {
      if (error.code !== 11000) throw error;
    }
  };
  const loadTicTacToeRecordsForAccounts = async (accountIds) => {
    const uniqueAccountIds = [...new Map(accountIds.map((accountId) => [
      String(accountId),
      accountId
    ])).values()];
    const records = new Map(uniqueAccountIds.map((accountId) => [
      String(accountId),
      { wins: 0, losses: 0, ties: 0 }
    ]));
    if (!uniqueAccountIds.length || !memberGameResults) return records;

    if (typeof memberGameResults.aggregate === 'function') {
      const aggregate = await memberGameResults.aggregate([
        {
          $match: {
            gameType: 'tictactoe',
            'participants.accountId': { $in: uniqueAccountIds }
          }
        },
        { $unwind: '$participants' },
        { $match: { 'participants.accountId': { $in: uniqueAccountIds } } },
        {
          $group: {
            _id: '$participants.accountId',
            wins: { $sum: { $cond: [{ $eq: ['$participants.outcome', 'win'] }, 1, 0] } },
            losses: { $sum: { $cond: [{ $eq: ['$participants.outcome', 'loss'] }, 1, 0] } },
            ties: { $sum: { $cond: [{ $eq: ['$participants.outcome', 'tie'] }, 1, 0] } }
          }
        }
      ]).toArray();
      for (const record of aggregate) {
        records.set(String(record._id), {
          wins: record.wins,
          losses: record.losses,
          ties: record.ties
        });
      }
      return records;
    }

    const results = await memberGameResults.find({
      gameType: 'tictactoe',
      'participants.accountId': { $in: uniqueAccountIds }
    }).toArray();
    for (const result of results) {
      for (const participant of result.participants || []) {
        const record = records.get(String(participant.accountId));
        if (!record) continue;
        if (participant.outcome === 'win') record.wins += 1;
        else if (participant.outcome === 'loss') record.losses += 1;
        else if (participant.outcome === 'tie') record.ties += 1;
      }
    }
    return records;
  };
  const loadTicTacToeGameRecords = async (lobby) => {
    await ensureTicTacToeGameResult(lobby);
    const accountIds = [...new Map(lobby.participants.map((participant) => [
      String(participant.accountId),
      participant.accountId
    ])).values()];
    return loadTicTacToeRecordsForAccounts(accountIds);
  };
  const serializeTicTacToeLobbyWithRecords = async (lobby, accountId, records) => {
    const gameRecords = records || await loadTicTacToeGameRecords(lobby);
    const serialized = serializeTicTacToeLobby(lobby, accountId);
    serialized.participants.forEach((participant, index) => {
      participant.gameRecords = {
        tictactoe: gameRecords.get(String(lobby.participants[index].accountId)) || {
          wins: 0,
          losses: 0,
          ties: 0
        }
      };
    });
    return serialized;
  };
  const ticTacToeStreams = new Set();
  const writeTicTacToeLobbyEvent = (stream, lobby, serializedLobby) => {
    if (stream.response.writableEnded || stream.response.destroyed) return;
    stream.response.write(`event: lobby\ndata: ${JSON.stringify({
      code: stream.code,
      lobby: serializedLobby || null
    })}\n\n`);
    stream.version = lobby ? lobby.version : stream.version;
  };
  const removeTicTacToeStream = (stream) => {
    if (!ticTacToeStreams.delete(stream)) return;
    clearInterval(stream.heartbeat);
  };
  const publishTicTacToeLobby = async (lobby, code = lobby?.code) => {
    if (!code) return;
    const records = lobby ? await loadTicTacToeGameRecords(lobby) : null;
    for (const stream of ticTacToeStreams) {
      if (stream.code !== code) continue;
      const participant = lobby?.participants.find((entry) =>
        String(entry.accountId) === stream.accountId);
      if (!participant) {
        writeTicTacToeLobbyEvent(stream, null, null);
        removeTicTacToeStream(stream);
        stream.response.end();
      } else if (lobby.version > stream.version) {
        const serializedLobby = await serializeTicTacToeLobbyWithRecords(
          lobby,
          stream.accountId,
          records
        );
        writeTicTacToeLobbyEvent(stream, lobby, serializedLobby);
      }
    }
  };
  const readBingoSession = async (req, res) => {
    const session = await readMemberSession(req, res);
    if (!session) return null;
    if (!memberBingoLobbies || !memberBingoPlayers ||
        !memberBingoPrompts || !memberGameResults) {
      res.status(503).json({ error: 'Custom Bingo is not configured.' });
      return null;
    }
    return session;
  };
  const findBingoLobby = (code) => code === BINGO_GLOBAL_LOBBY_CODE
    ? memberBingoLobbies.findOne({ code: BINGO_GLOBAL_LOBBY_CODE })
    : null;
  const getOrCreateBingoLobby = async (now) => {
    let lobby = await findBingoLobby(BINGO_GLOBAL_LOBBY_CODE);
    if (lobby) return lobby;
    lobby = {
      _id: new ObjectId(),
      code: BINGO_GLOBAL_LOBBY_CODE,
      status: 'playing',
      version: 1,
      createdAt: now,
      updatedAt: now,
      lastBingo: null
    };
    try {
      await memberBingoLobbies.insertOne(lobby);
    } catch (error) {
      if (error.code !== 11000) throw error;
      const existing = await findBingoLobby(BINGO_GLOBAL_LOBBY_CODE);
      if (existing) return existing;
      throw error;
    }
    return lobby;
  };
  const getBingoPrompts = async () => {
    if (typeof memberBingoPrompts.aggregate === 'function') {
      const sampled = await memberBingoPrompts.aggregate([
        { $match: { active: true } },
        { $sample: { size: BINGO_PROMPT_COUNT } },
        { $project: { _id: 0, text: 1 } }
      ]).toArray();
      const uniquePrompts = [...new Set(sampled
        .map((prompt) => typeof prompt.text === 'string' ? prompt.text.trim() : '')
        .filter(Boolean))];
      if (uniquePrompts.length < BINGO_PROMPT_COUNT) {
        const error = new Error('The Custom Bingo prompt pool needs at least 24 active prompts.');
        error.statusCode = 503;
        throw error;
      }
      return uniquePrompts;
    }
    const available = await memberBingoPrompts.find({ active: true }).toArray();
    const prompts = [...new Set(available
      .map((prompt) => typeof prompt.text === 'string' ? prompt.text.trim() : '')
      .filter(Boolean))];
    for (let index = prompts.length - 1; index > 0; index -= 1) {
      const swapIndex = crypto.randomInt(index + 1);
      [prompts[index], prompts[swapIndex]] = [prompts[swapIndex], prompts[index]];
    }
    if (prompts.length < BINGO_PROMPT_COUNT) {
      const error = new Error('The Custom Bingo prompt pool needs at least 24 active prompts.');
      error.statusCode = 503;
      throw error;
    }
    return prompts.slice(0, BINGO_PROMPT_COUNT);
  };
  const createBingoPlayerCard = async () =>
    createBingoCard(await getBingoPrompts(), crypto.randomInt);
  const createBingoCardArchive = ({
    player,
    account,
    lobby,
    outcome,
    marks,
    markedAt,
    winningLine,
    completedAt
  }) => {
    if (!memberBingoCardHistory) {
      throw new Error('Bingo card history is not configured.');
    }
    const cardCreatedAt = player.cardCreatedAt || player.joinedAt;
    return {
      _id: `bingo:${String(player._id)}:${player.cardGeneration}`,
      accountId: account._id,
      discordId: account.discordId,
      username: player.username,
      lobbyId: lobby._id,
      playerId: player._id,
      cardGeneration: player.cardGeneration + 1,
      cells: [...player.cells],
      marks: [...marks],
      markedAt: [...markedAt],
      outcome,
      winningLine: winningLine ? [...winningLine] : null,
      cardCreatedAt,
      completedAt,
      elapsedMs: Math.max(0, completedAt.getTime() -
        (cardCreatedAt || completedAt).getTime())
    };
  };
  const persistBingoCardTransition = async ({ filter, update, archive, gameResult }) => {
    if (!mongoClient || !memberBingoCardHistory) {
      throw new Error('Bingo card history transactions are not configured.');
    }
    const session = mongoClient.startSession();
    let matched = false;
    try {
      await session.withTransaction(async () => {
        matched = false;
        const result = await memberBingoPlayers.updateOne(filter, update, { session });
        if (!result.matchedCount) return;
        matched = true;
        await memberBingoCardHistory.insertOne(archive, { session });
        if (gameResult) await memberGameResults.insertOne(gameResult, { session });
      });
      return matched;
    } finally {
      await session.endSession();
    }
  };
  const loadBingoWins = async (accountIds) => {
    const wins = new Map(accountIds.map((accountId) => [String(accountId), 0]));
    if (!accountIds.length) return wins;
    if (typeof memberGameResults.aggregate === 'function') {
      const results = await memberGameResults.aggregate([
        { $match: { gameType: 'bingo', accountId: { $in: accountIds }, outcome: 'win' } },
        { $group: { _id: '$accountId', wins: { $sum: 1 } } }
      ]).toArray();
      for (const result of results) wins.set(String(result._id), result.wins);
      return wins;
    }
    const results = await memberGameResults.find({
      gameType: 'bingo',
      accountId: { $in: accountIds },
      outcome: 'win'
    }).toArray();
    for (const result of results) {
      const key = String(result.accountId);
      if (wins.has(key)) wins.set(key, wins.get(key) + 1);
    }
    return wins;
  };
  const serializeBingoLobby = async (lobby, accountId) => {
    const now = new Date();
    const playerCursor = memberBingoPlayers.find({
      lobbyId: lobby._id,
      presenceExpiresAt: { $gt: now }
    }).sort({ joinedAt: 1 }).limit(BINGO_PLAYER_PAGE_SIZE + 1);
    const visiblePlayers = await playerCursor.toArray();
    const hasMorePlayers = visiblePlayers.length > BINGO_PLAYER_PAGE_SIZE;
    const players = visiblePlayers.slice(0, BINGO_PLAYER_PAGE_SIZE);
    const accountIds = [...new Map(players.map((player) => [
      String(player.accountId),
      player.accountId
    ])).values()];
    if (!accountIds.some((id) => String(id) === String(accountId))) accountIds.push(accountId);
    const wins = await loadBingoWins(accountIds);
    const ownPlayer = await memberBingoPlayers.findOne({
      lobbyId: lobby._id,
      accountId
    });
    const playerCount = typeof memberBingoPlayers.countDocuments === 'function'
      ? await memberBingoPlayers.countDocuments({
        lobbyId: lobby._id,
        presenceExpiresAt: { $gt: now }
      })
      : (await memberBingoPlayers.find({
        lobbyId: lobby._id,
        presenceExpiresAt: { $gt: now }
      }).toArray()).length;
    return {
      code: lobby.code,
      status: lobby.status,
      version: lobby.version,
      createdAt: lobby.createdAt.toISOString(),
      updatedAt: lobby.updatedAt.toISOString(),
      playerCount,
      players: players.map((player) => ({
        username: player.username,
        avatarUrl: player.avatarUrl,
        wins: wins.get(String(player.accountId)) || 0,
        isYou: String(player.accountId) === String(accountId)
      })),
      hasMorePlayers,
      myWins: wins.get(String(accountId)) || 0,
      myCard: ownPlayer ? {
        cells: ownPlayer.cells,
        marks: ownPlayer.marks,
        markedAt: (ownPlayer.markedAt || Array(25).fill(null)).map((time) =>
          time instanceof Date ? time.toISOString() : null),
        generation: ownPlayer.cardGeneration,
        createdAt: (ownPlayer.cardCreatedAt || ownPlayer.joinedAt || now).toISOString(),
        resetAvailableAt: ownPlayer.resetAvailableAt instanceof Date
          ? ownPlayer.resetAvailableAt.toISOString()
          : null
      } : null,
      lastBingo: lobby.lastBingo || null
    };
  };
  const bingoStreams = new Set();
  const writeBingoLobbyEvent = (stream, lobby, serializedLobby) => {
    if (stream.response.writableEnded || stream.response.destroyed) return;
    stream.response.write(`event: lobby\ndata: ${JSON.stringify({
      code: stream.code,
      lobby: serializedLobby || null
    })}\n\n`);
    stream.version = lobby ? lobby.version : stream.version;
  };
  const removeBingoStream = (stream) => {
    if (!bingoStreams.delete(stream)) return;
    clearInterval(stream.heartbeat);
  };
  const publishBingoLobby = async (lobby, code = lobby?.code) => {
    if (!code) return;
    for (const stream of bingoStreams) {
      if (stream.code !== code) continue;
      const player = lobby && await memberBingoPlayers.findOne({
        lobbyId: lobby._id,
        accountId: new ObjectId(stream.accountId)
      });
      if (!player) {
        writeBingoLobbyEvent(stream, null, null);
        removeBingoStream(stream);
        stream.response.end();
      } else if (lobby.version > stream.version) {
        const serializedLobby = await serializeBingoLobby(lobby, player.accountId);
        writeBingoLobbyEvent(stream, lobby, serializedLobby);
      }
    }
  };
  const refreshBingoLobby = async (lobby, now, lobbyFields = {}) => {
    const updated = await memberBingoLobbies.updateOne({
      _id: lobby._id,
      status: 'playing'
    }, {
      $set: {
        ...lobbyFields,
        updatedAt: now
      },
      $inc: { version: 1 }
    });
    if (!updated.matchedCount) return null;
    return memberBingoLobbies.findOne({ _id: lobby._id });
  };
  const endBingoPresence = async (lobby, player, presenceId) => {
    const now = new Date();
    const cleared = await memberBingoPlayers.updateOne({
      _id: player._id,
      presenceId
    }, {
      $set: { presenceExpiresAt: new Date(0) },
      $unset: { presenceId: '' }
    });
    if (!cleared.matchedCount) return;
    const updatedLobby = await refreshBingoLobby(lobby, now);
    if (updatedLobby) await publishBingoLobby(updatedLobby);
  };
  const clearExpiredBingoPresence = async (lobby) => {
    const now = new Date();
    const players = await memberBingoPlayers.find({ lobbyId: lobby._id }).toArray();
    let changed = false;
    for (const player of players) {
      if (!player.presenceId || !(player.presenceExpiresAt instanceof Date) ||
          player.presenceExpiresAt > now) continue;
      const cleared = await memberBingoPlayers.updateOne({
        _id: player._id,
        presenceId: player.presenceId,
        presenceExpiresAt: player.presenceExpiresAt
      }, {
        $set: { presenceExpiresAt: new Date(0) },
        $unset: { presenceId: '' }
      });
      changed = changed || Boolean(cleared.matchedCount);
    }
    if (!changed) return lobby;
    const updatedLobby = await refreshBingoLobby(lobby, now);
    if (updatedLobby) await publishBingoLobby(updatedLobby);
    return updatedLobby || lobby;
  };
  const removeExpiredTicTacToeMembership = async (accountId, now) => {
    const lobby = await memberTicTacToeLobbies.findOne({ 'participants.accountId': accountId });
    if (lobby && lobby.expiresAt <= now) {
      const deleted = await memberTicTacToeLobbies.deleteOne({ _id: lobby._id });
      if (deleted.deletedCount) await publishTicTacToeLobby(null, lobby.code);
    }
  };
  const rejoinTicTacToeLobby = async (lobby, accountId, now) => {
    const participant = lobby.participants.find((entry) =>
      String(entry.accountId) === String(accountId));
    if (!participant) return null;
    const roleChange = participant.role === 'player'
      ? prepareTicTacToeLobbyRoleChange(lobby, accountId, 'spectator')
      : {};
    if (!roleChange) return null;
    const update = await memberTicTacToeLobbies.updateOne({
      _id: lobby._id,
      version: lobby.version,
      expiresAt: { $gt: now },
      'participants.accountId': accountId
    }, {
      $set: {
        ...roleChange,
        updatedAt: now,
        expiresAt: new Date(now.getTime() + TIC_TAC_TOE_LOBBY_TTL_MS)
      },
      $inc: { version: 1 }
    });
    if (!update.matchedCount) return null;
    return findTicTacToeLobby(lobby.code, now);
  };
  const sendTicTacToeLobby = async (res, lobby, accountId) => {
    noStore(res);
    if (!lobby) return res.status(404).json({ error: 'That lobby was not found or has expired.' });
    const serialized = await serializeTicTacToeLobbyWithRecords(lobby, accountId);
    return res.status(200).json({ lobby: serialized });
  };
  const memberStreams = new Set();
  const memberBadgeStreams = new Set();
  let roundDraftMutationRunning = false;
  let hoedownResetRunning = false;
  const readRoundDraftSession = async (req, res) => {
    const session = await readSession(req, res);
    if (!session) return null;
    if (!MEMBER_ID_PATTERN.test(session.user.discordId || '')) {
      res.status(403).json({ error: 'Link your Discord account before reviewing a round.' });
      return null;
    }
    if (!roundDraftCollection || !roundAvoidsCollection || !previousPairingsCollection ||
        typeof canGrabRoundReactions !== 'function') {
      res.status(503).json({ error: 'Team preview and review are not configured.' });
      return null;
    }
    if (!await canGrabRoundReactions(session.user.discordId)) {
      res.status(403).json({
        error: 'Your linked Discord account does not have an allowed bot role.'
      });
      return null;
    }
    return session;
  };
  const serializeCurrentRoundDraft = async (draft, discordId) => {
    const playerIds = [...new Set((Array.isArray(draft.teams) ? draft.teams : [])
      .flatMap((team) => Array.isArray(team.players) ? team.players : [])
      .map((player) => String(player.discordId || '').trim())
      .filter((id) => MEMBER_ID_PATTERN.test(id)))];
    if (!playerIds.length) return serializeRoundDraft(draft, discordId);

    const [avoidDocuments, previousPairingDocuments] = await Promise.all([
      roundAvoidsCollection.find({ _id: { $in: playerIds } }).toArray(),
      previousPairingsCollection.find({ _id: { $in: playerIds } }).toArray()
    ]);
    const rosterIds = new Set(playerIds);
    const readRelations = (documents, field) => {
      const uniquePairs = new Map();
      for (const document of documents) {
        const sourceId = String(document._id || '').trim();
        if (!rosterIds.has(sourceId)) continue;
        for (const relationship of Array.isArray(document[field]) ? document[field] : []) {
          const targetId = String(relationship.discordId || relationship.id || '').trim();
          if (!rosterIds.has(targetId) || sourceId === targetId) continue;
          const ids = [sourceId, targetId].sort();
          uniquePairs.set(ids.join('|'), { discordIdA: ids[0], discordIdB: ids[1] });
        }
      }
      return [...uniquePairs.values()];
    };

    return serializeRoundDraft(draft, discordId, {
      avoids: readRelations(avoidDocuments, 'avoids'),
      previousPairings: readRelations(previousPairingDocuments, 'previousPairings')
    });
  };
  let roundsActionState = {
    running: false,
    lastClickedBy: null,
    lastClickedAt: null,
    lastOutcome: 'none'
  };
  let memberChangeStream;
  let memberChangeStreamRetry;
  let memberChangeStreamRetryDelay = 5000;
  let memberChangeStreamStopped = false;
  let badgesChangeStream;
  let badgesChangeStreamRetry;
  let badgesChangeStreamRetryDelay = 5000;
  let avoidsChangeStream;
  let avoidsChangeStreamRetry;
  let avoidsChangeStreamRetryDelay = 5000;
  let teamCheckChangeStream;
  let teamCheckChangeStreamRetry;
  let teamCheckChangeStreamRetryDelay = 5000;
  let ticketChangeStream;
  let ticketChangeStreamRetry;
  let ticketChangeStreamRetryDelay = 1000;
  let ticTacToeChangeStream;
  let ticTacToeChangeStreamRetry;
  let ticTacToeChangeStreamRetryDelay = 5000;
  let bingoChangeStream;
  let bingoChangeStreamRetry;
  let bingoChangeStreamRetryDelay = 5000;
  const bingoCardCollections = [
    ['suggestions', bingoCardSuggestions],
    ['denials', bingoCardDenials],
    ['delays', bingoCardDelays],
    ['prompts', memberBingoPrompts]
  ];
  const bingoCardChangeStreams = new Map();
  const bingoCardChangeStreamRetries = new Map();
  const bingoCardChangeStreamRetryDelays = new Map(
    bingoCardCollections.map(([key]) => [key, 5000])
  );
  const recentTicketCreations = new Map();

  const writeMemberEvent = (response, eventName, data) => {
    if (!response.writableEnded && !response.destroyed) {
      response.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };
  const broadcastMemberEvent = (eventName, data) => {
    for (const stream of memberStreams) {
      writeMemberEvent(stream.response, eventName, data);
    }
  };
  const broadcastBadgeResync = () => {
    broadcastMemberEvent('badges-resync', {});
    for (const stream of memberBadgeStreams) {
      writeMemberEvent(stream.response, 'badges-resync', {});
    }
  };
  app.locals.broadcastRoundDraftUpdate = (generationId) =>
    broadcastMemberEvent('round-draft-updated', { generationId });
  const respondWithUpdatedRoundDraft = async (updatedDraft, session, res, changeDescription) => {
    const generationId = updatedDraft.generationId;
    if (updatedDraft.previewStatus !== 'disabled') {
      try {
        if (typeof syncRoundDraftPreview !== 'function') {
          throw new Error('Discord Team Check preview synchronization is not configured.');
        }
        const synced = await syncRoundDraftPreview(updatedDraft);
        const savedPreview = await roundDraftCollection.updateOne({
          _id: 'current',
          generationId,
          status: 'pending'
        }, {
          $set: {
            previewMessageIds: synced.previewMessageIds,
            previewStatus: 'posted'
          },
          $unset: { previewError: '' }
        });
        if (!savedPreview.matchedCount) {
          throw new Error('The saved draft changed while the Discord preview was being updated.');
        }
        updatedDraft = {
          ...updatedDraft,
          previewMessageIds: synced.previewMessageIds,
          previewStatus: 'posted'
        };
      } catch (error) {
        const previewError = String(error.message || 'Unknown Discord preview error').slice(0, 1000);
        await roundDraftCollection.updateOne({
          _id: 'current',
          generationId,
          status: 'pending'
        }, {
          $set: { previewStatus: 'failed', previewError, updatedAt: new Date() }
        });
        broadcastMemberEvent('round-draft-updated', { generationId });
        res.set('Cache-Control', 'private, no-store');
        return res.status(502).json({
          error: `The ${changeDescription} was saved, but the Discord preview could not be updated: ${previewError}`,
          partial: true,
          draft: await serializeCurrentRoundDraft({
            ...updatedDraft,
            previewStatus: 'failed'
          }, session.user.discordId)
        });
      }
    }

    broadcastMemberEvent('round-draft-updated', { generationId });
    res.set('Cache-Control', 'private, no-store');
    return res.status(200).json({
      draft: await serializeCurrentRoundDraft(updatedDraft, session.user.discordId)
    });
  };
  const broadcastAvoidsResync = () => broadcastMemberEvent('avoids-resync', {});
  const broadcastTicketsResync = () => broadcastMemberEvent('tickets-resync', {});
  // The driver can emit close for an internal cursor cleanup while a change stream is resuming.
  const scheduleMemberChangeStreamRestart = (error) => {
    if (memberChangeStreamStopped || memberChangeStreamRetry) return;
    console.error('Members change stream failed; reconnecting:', error);
    memberChangeStreamRetry = setTimeout(() => {
      memberChangeStreamRetry = null;
      startMemberChangeStream();
      broadcastMemberEvent('resync', {});
    }, memberChangeStreamRetryDelay);
    memberChangeStreamRetryDelay = Math.min(memberChangeStreamRetryDelay * 2, 60000);
    memberChangeStreamRetry.unref?.();
  };
  const startMemberChangeStream = () => {
    if (!members || typeof members.watch !== 'function' || memberChangeStreamStopped) return;
    try {
      const stream = members.watch([], { fullDocument: 'updateLookup' });
      memberChangeStream = stream;
      stream.on('change', (change) => {
        memberChangeStreamRetryDelay = 5000;
        const event = serializeMemberChange(change);
        if (event) broadcastMemberEvent('member', event);
      });
      stream.on('error', (error) => {
        if (memberChangeStream !== stream || memberChangeStreamStopped) return;
        memberChangeStream = null;
        stream.close().catch((closeError) => {
          console.error('Could not close the failed Members change stream:', closeError);
        });
        scheduleMemberChangeStreamRestart(error);
      });
    } catch (error) {
      scheduleMemberChangeStreamRestart(error);
    }
  };
  startMemberChangeStream();

  const scheduleBadgesChangeStreamRestart = (error) => {
    if (memberChangeStreamStopped || badgesChangeStreamRetry) return;
    console.error('Badges change stream failed; reconnecting:', error);
    badgesChangeStreamRetry = setTimeout(() => {
      badgesChangeStreamRetry = null;
      startBadgesChangeStream();
      broadcastBadgeResync();
    }, badgesChangeStreamRetryDelay);
    badgesChangeStreamRetryDelay = Math.min(badgesChangeStreamRetryDelay * 2, 60000);
    badgesChangeStreamRetry.unref?.();
  };
  const startBadgesChangeStream = () => {
    if (!badges || typeof badges.watch !== 'function' || memberChangeStreamStopped) return;
    try {
      const stream = badges.watch([], { fullDocument: 'updateLookup' });
      badgesChangeStream = stream;
      stream.on('change', () => {
        badgesChangeStreamRetryDelay = 5000;
        broadcastBadgeResync();
      });
      stream.on('error', (error) => {
        if (badgesChangeStream !== stream || memberChangeStreamStopped) return;
        badgesChangeStream = null;
        stream.close().catch((closeError) => {
          console.error('Could not close the failed Badges change stream:', closeError);
        });
        scheduleBadgesChangeStreamRestart(error);
      });
    } catch (error) {
      scheduleBadgesChangeStreamRestart(error);
    }
  };
  startBadgesChangeStream();

  const scheduleAvoidsChangeStreamRestart = (error) => {
    if (memberChangeStreamStopped || avoidsChangeStreamRetry) return;
    console.error('Avoids change stream failed; reconnecting:', error);
    avoidsChangeStreamRetry = setTimeout(() => {
      avoidsChangeStreamRetry = null;
      startAvoidsChangeStream();
      broadcastAvoidsResync();
    }, avoidsChangeStreamRetryDelay);
    avoidsChangeStreamRetryDelay = Math.min(avoidsChangeStreamRetryDelay * 2, 60000);
    avoidsChangeStreamRetry.unref?.();
  };
  const startAvoidsChangeStream = () => {
    if (!avoids || typeof avoids.watch !== 'function' || memberChangeStreamStopped) return;
    try {
      const stream = avoids.watch([], { fullDocument: 'updateLookup' });
      avoidsChangeStream = stream;
      stream.on('change', () => {
        avoidsChangeStreamRetryDelay = 5000;
        broadcastAvoidsResync();
      });
      stream.on('error', (error) => {
        if (avoidsChangeStream !== stream || memberChangeStreamStopped) return;
        avoidsChangeStream = null;
        stream.close().catch((closeError) => {
          console.error('Could not close the failed Avoids change stream:', closeError);
        });
        scheduleAvoidsChangeStreamRestart(error);
      });
    } catch (error) {
      scheduleAvoidsChangeStreamRestart(error);
    }
  };
  startAvoidsChangeStream();

  const scheduleTeamCheckChangeStreamRestart = (error) => {
    if (memberChangeStreamStopped || teamCheckChangeStreamRetry) return;
    console.error('Team Check change stream failed; reconnecting:', error);
    teamCheckChangeStreamRetry = setTimeout(() => {
      teamCheckChangeStreamRetry = null;
      startTeamCheckChangeStream();
    }, teamCheckChangeStreamRetryDelay);
    teamCheckChangeStreamRetryDelay = Math.min(teamCheckChangeStreamRetryDelay * 2, 60000);
    teamCheckChangeStreamRetry.unref?.();
  };
  const startTeamCheckChangeStream = () => {
    if (!roundDraftCollection || typeof roundDraftCollection.watch !== 'function' ||
        memberChangeStreamStopped) return;
    try {
      const stream = roundDraftCollection.watch([], { fullDocument: 'updateLookup' });
      teamCheckChangeStream = stream;
      stream.on('change', (change) => {
        teamCheckChangeStreamRetryDelay = 5000;
        const documentId = change.documentKey?._id ?? change.fullDocument?._id;
        if (documentId === 'current') {
          broadcastMemberEvent('round-draft-updated', {
            generationId: change.fullDocument?.generationId
          });
        }
      });
      stream.on('error', (error) => {
        if (teamCheckChangeStream !== stream || memberChangeStreamStopped) return;
        teamCheckChangeStream = null;
        stream.close().catch((closeError) => {
          console.error('Could not close the failed Team Check change stream:', closeError);
        });
        scheduleTeamCheckChangeStreamRestart(error);
      });
    } catch (error) {
      scheduleTeamCheckChangeStreamRestart(error);
    }
  };
  startTeamCheckChangeStream();

  const scheduleTicTacToeChangeStreamRestart = (error) => {
    if (memberChangeStreamStopped || ticTacToeChangeStreamRetry) return;
    console.error('Tic-Tac-Toe change stream failed; reconnecting:', error);
    ticTacToeChangeStreamRetry = setTimeout(() => {
      ticTacToeChangeStreamRetry = null;
      startTicTacToeChangeStream();
    }, ticTacToeChangeStreamRetryDelay);
    ticTacToeChangeStreamRetryDelay = Math.min(ticTacToeChangeStreamRetryDelay * 2, 60000);
    ticTacToeChangeStreamRetry.unref?.();
  };
  const startTicTacToeChangeStream = () => {
    if (!memberTicTacToeLobbies || typeof memberTicTacToeLobbies.watch !== 'function' ||
        memberChangeStreamStopped) return;
    try {
      const stream = memberTicTacToeLobbies.watch([], { fullDocument: 'updateLookup' });
      ticTacToeChangeStream = stream;
      stream.on('change', (change) => {
        ticTacToeChangeStreamRetryDelay = 5000;
        if (change.operationType === 'delete') {
          const lobbyId = String(change.documentKey?._id || '');
          for (const lobbyStream of ticTacToeStreams) {
            if (lobbyStream.lobbyId === lobbyId) {
              publishTicTacToeLobby(null, lobbyStream.code).catch((error) => {
                console.error('Could not publish a deleted Tic-Tac-Toe lobby:', error);
              });
            }
          }
          return;
        }
        if (change.fullDocument) {
          publishTicTacToeLobby(change.fullDocument).catch((error) => {
            console.error('Could not publish a Tic-Tac-Toe lobby update:', error);
          });
        }
      });
      stream.on('error', (error) => {
        if (ticTacToeChangeStream !== stream || memberChangeStreamStopped) return;
        ticTacToeChangeStream = null;
        stream.close().catch((closeError) => {
          console.error('Could not close the failed Tic-Tac-Toe change stream:', closeError);
        });
        scheduleTicTacToeChangeStreamRestart(error);
      });
    } catch (error) {
      scheduleTicTacToeChangeStreamRestart(error);
    }
  };
  startTicTacToeChangeStream();

  const scheduleBingoChangeStreamRestart = (error) => {
    if (memberChangeStreamStopped || bingoChangeStreamRetry) return;
    console.error('Custom Bingo change stream failed; reconnecting:', error);
    bingoChangeStreamRetry = setTimeout(() => {
      bingoChangeStreamRetry = null;
      startBingoChangeStream();
    }, bingoChangeStreamRetryDelay);
    bingoChangeStreamRetryDelay = Math.min(bingoChangeStreamRetryDelay * 2, 60000);
    bingoChangeStreamRetry.unref?.();
  };
  const startBingoChangeStream = () => {
    if (!memberBingoLobbies || typeof memberBingoLobbies.watch !== 'function' ||
        memberChangeStreamStopped) return;
    try {
      const stream = memberBingoLobbies.watch([], { fullDocument: 'updateLookup' });
      bingoChangeStream = stream;
      stream.on('change', (change) => {
        bingoChangeStreamRetryDelay = 5000;
        if (change.operationType === 'delete') {
          const lobbyId = change.documentKey?._id;
          if (!lobbyId) return;
          memberBingoPlayers.deleteMany({ lobbyId }).then(() => {
            const codes = [...new Set([...bingoStreams]
              .filter((lobbyStream) => lobbyStream.lobbyId === String(lobbyId))
              .map((lobbyStream) => lobbyStream.code))];
            codes.forEach((code) => {
              publishBingoLobby(null, code).catch((error) => {
                console.error('Could not publish a deleted Custom Bingo lobby:', error);
              });
            });
          }).catch((error) => {
            console.error('Could not clean up expired Custom Bingo players:', error);
          });
          return;
        }
        if (change.fullDocument) {
          publishBingoLobby(change.fullDocument).catch((error) => {
            console.error('Could not publish a Custom Bingo lobby update:', error);
          });
        }
      });
      stream.on('error', (error) => {
        if (bingoChangeStream !== stream || memberChangeStreamStopped) return;
        bingoChangeStream = null;
        stream.close().catch((closeError) => {
          console.error('Could not close the failed Custom Bingo change stream:', closeError);
        });
        scheduleBingoChangeStreamRestart(error);
      });
    } catch (error) {
      scheduleBingoChangeStreamRestart(error);
    }
  };
  startBingoChangeStream();

  const scheduleBingoCardChangeStreamRestart = (key, collection, error) => {
    if (memberChangeStreamStopped || bingoCardChangeStreamRetries.has(key)) return;
    console.error(`Bingo ${key} change stream failed; reconnecting:`, error);
    const retry = setTimeout(() => {
      bingoCardChangeStreamRetries.delete(key);
      startBingoCardChangeStream(key, collection);
      broadcastMemberEvent('bingo-cards-resync', {});
    }, bingoCardChangeStreamRetryDelays.get(key));
    bingoCardChangeStreamRetries.set(key, retry);
    bingoCardChangeStreamRetryDelays.set(
      key,
      Math.min(bingoCardChangeStreamRetryDelays.get(key) * 2, 60000)
    );
    retry.unref?.();
  };
  const startBingoCardChangeStream = (key, collection) => {
    if (!collection || typeof collection.watch !== 'function' ||
        memberChangeStreamStopped) return;
    try {
      const stream = collection.watch([], { fullDocument: 'updateLookup' });
      bingoCardChangeStreams.set(key, stream);
      stream.on('change', () => {
        bingoCardChangeStreamRetryDelays.set(key, 5000);
        broadcastMemberEvent('bingo-cards-resync', {});
      });
      stream.on('error', (error) => {
        if (bingoCardChangeStreams.get(key) !== stream || memberChangeStreamStopped) return;
        bingoCardChangeStreams.delete(key);
        stream.close().catch((closeError) => {
          console.error(`Could not close the failed Bingo ${key} change stream:`, closeError);
        });
        scheduleBingoCardChangeStreamRestart(key, collection, error);
      });
    } catch (error) {
      scheduleBingoCardChangeStreamRestart(key, collection, error);
    }
  };
  for (const [key, collection] of bingoCardCollections) {
    startBingoCardChangeStream(key, collection);
  }

  const scheduleTicketChangeStreamRestart = (error) => {
    if (memberChangeStreamStopped || ticketChangeStreamRetry) return;
    console.error(`Ticket change stream failed; retrying in ${ticketChangeStreamRetryDelay}ms:`, error);
    broadcastTicketsResync();
    ticketChangeStreamRetry = setTimeout(() => {
      ticketChangeStreamRetry = null;
      startTicketChangeStream();
      broadcastTicketsResync();
    }, ticketChangeStreamRetryDelay);
    ticketChangeStreamRetryDelay = Math.min(ticketChangeStreamRetryDelay * 2, 5000);
    ticketChangeStreamRetry.unref?.();
  };
  const startTicketChangeStream = () => {
    if (!ticketDatabase || typeof ticketDatabase.watch !== 'function' || memberChangeStreamStopped) return;
    try {
      const stream = ticketDatabase.watch([
        { $match: { 'ns.coll': { $regex: '^.*_Tickets$' } } }
      ], { fullDocument: 'updateLookup' });
      ticketChangeStream = stream;
      stream.on('change', (change) => {
        ticketChangeStreamRetryDelay = 1000;
        const event = classifyTicketChange(change);
        if (event.type === 'ignore') return;
        if (event.type === 'ticket-created') {
          if (event.ticketKey) {
            const previousTimer = recentTicketCreations.get(event.ticketKey);
            if (previousTimer) clearTimeout(previousTimer);
            const timer = setTimeout(() => {
              recentTicketCreations.delete(event.ticketKey);
            }, 30000);
            timer.unref?.();
            recentTicketCreations.set(event.ticketKey, timer);
          }
          broadcastMemberEvent('ticket-created', { collectionName: event.collectionName });
          broadcastTicketsResync();
          return;
        }
        if (event.type === 'ticket-message') {
          broadcastMemberEvent('ticket-message', { collectionName: event.collectionName });
          if (event.memberReply) {
            const recentCreation = recentTicketCreations.get(event.ticketKey);
            if (recentCreation) {
              clearTimeout(recentCreation);
              recentTicketCreations.delete(event.ticketKey);
            } else {
              broadcastMemberEvent('ticket-member-reply', {
                collectionName: event.collectionName
              });
              broadcastMemberEvent('ticket-customer-reply', {
                collectionName: event.collectionName
              });
            }
          }
          if (event.staffReply) {
            broadcastMemberEvent('ticket-staff-reply', {
              collectionName: event.collectionName
            });
          }
          return;
        }
        broadcastTicketsResync();
      });
      stream.on('error', (error) => {
        if (ticketChangeStream !== stream || memberChangeStreamStopped) return;
        ticketChangeStream = null;
        stream.close().catch((closeError) => {
          console.error('Could not close the failed Tickets change stream:', closeError);
        });
        scheduleTicketChangeStreamRestart(error);
      });
    } catch (error) {
      scheduleTicketChangeStreamRestart(error);
    }
  };
  startTicketChangeStream();

  app.locals.closeMembersLiveUpdates = async () => {
    memberChangeStreamStopped = true;
    if (memberChangeStreamRetry) clearTimeout(memberChangeStreamRetry);
    memberChangeStreamRetry = null;
    if (badgesChangeStreamRetry) clearTimeout(badgesChangeStreamRetry);
    badgesChangeStreamRetry = null;
    if (avoidsChangeStreamRetry) clearTimeout(avoidsChangeStreamRetry);
    avoidsChangeStreamRetry = null;
    if (teamCheckChangeStreamRetry) clearTimeout(teamCheckChangeStreamRetry);
    teamCheckChangeStreamRetry = null;
    if (ticketChangeStreamRetry) clearTimeout(ticketChangeStreamRetry);
    ticketChangeStreamRetry = null;
    if (ticTacToeChangeStreamRetry) clearTimeout(ticTacToeChangeStreamRetry);
    ticTacToeChangeStreamRetry = null;
    if (bingoChangeStreamRetry) clearTimeout(bingoChangeStreamRetry);
    bingoChangeStreamRetry = null;
    for (const retry of bingoCardChangeStreamRetries.values()) clearTimeout(retry);
    bingoCardChangeStreamRetries.clear();
    for (const timer of recentTicketCreations.values()) clearTimeout(timer);
    recentTicketCreations.clear();
    for (const stream of memberStreams) {
      clearInterval(stream.heartbeat);
      clearInterval(stream.sessionCheck);
      stream.response.end();
    }
    memberStreams.clear();
    for (const stream of memberBadgeStreams) {
      clearInterval(stream.heartbeat);
      clearInterval(stream.sessionCheck);
      stream.response.end();
    }
    memberBadgeStreams.clear();
    for (const stream of ticTacToeStreams) {
      removeTicTacToeStream(stream);
      stream.response.end();
    }
    for (const stream of bingoStreams) {
      removeBingoStream(stream);
      stream.response.end();
    }
    if (memberChangeStream) {
      const stream = memberChangeStream;
      memberChangeStream = null;
      await stream.close();
    }
    if (badgesChangeStream) {
      const stream = badgesChangeStream;
      badgesChangeStream = null;
      await stream.close();
    }
    if (avoidsChangeStream) {
      const stream = avoidsChangeStream;
      avoidsChangeStream = null;
      await stream.close();
    }
    if (teamCheckChangeStream) {
      const stream = teamCheckChangeStream;
      teamCheckChangeStream = null;
      await stream.close();
    }
    if (ticketChangeStream) {
      const stream = ticketChangeStream;
      ticketChangeStream = null;
      await stream.close();
    }
    if (ticTacToeChangeStream) {
      const stream = ticTacToeChangeStream;
      ticTacToeChangeStream = null;
      await stream.close();
    }
    if (bingoChangeStream) {
      const stream = bingoChangeStream;
      bingoChangeStream = null;
      await stream.close();
    }
    for (const stream of bingoCardChangeStreams.values()) await stream.close();
    bingoCardChangeStreams.clear();
  };

  app.get('/api/members/stream', limited(120), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if ((!members || typeof members.watch !== 'function') &&
          (!avoids || typeof avoids.watch !== 'function') &&
          (!roundDraftCollection || typeof roundDraftCollection.watch !== 'function') &&
          (!ticketDatabase || typeof ticketDatabase.watch !== 'function') &&
          !bingoCardCollections.some(([, collection]) =>
            collection && typeof collection.watch === 'function')) {
        return res.status(503).json({ error: 'Live updates are not available.' });
      }

      res.status(200).set({
        'Cache-Control': 'private, no-store, no-transform',
        Connection: 'keep-alive',
        'Content-Type': 'text/event-stream; charset=utf-8',
        'X-Accel-Buffering': 'no'
      });
      res.flushHeaders();
      const stream = {
        response: res,
        request: req,
        heartbeat: null,
        sessionCheck: null,
        checkingSession: false
      };
      memberStreams.add(stream);
      writeMemberEvent(res, 'resync', {});
      writeMemberEvent(res, 'badges-resync', {});
      writeMemberEvent(res, 'bingo-cards-resync', {});
      writeMemberEvent(res, 'avoids-resync', {});
      writeMemberEvent(res, 'tickets-resync', {});
      writeMemberEvent(res, 'rounds-action-status', roundsActionState);

      const removeStream = () => {
        if (!memberStreams.delete(stream)) return;
        clearInterval(stream.heartbeat);
        clearInterval(stream.sessionCheck);
      };
      res.on('close', removeStream);
      stream.heartbeat = setInterval(() => {
        if (!res.writableEnded && !res.destroyed) res.write(': keep-alive\n\n');
      }, 20000);
      stream.heartbeat.unref?.();
      stream.sessionCheck = setInterval(async () => {
        if (stream.checkingSession || res.writableEnded || res.destroyed) return;
        stream.checkingSession = true;
        try {
          const payload = readToken(bearerToken(req), jwtSecret);
          const user = payload && payload.sub === session.payload.sub
            ? await teamAccounts.findOne({ _id: new ObjectId(payload.sub) })
            : null;
          if (!payload || !user || user.active === false || user.tokenVersion !== payload.ver ||
              (user.activeDeviceId && user.activeDeviceId !== payload.deviceId)) {
            writeMemberEvent(res, 'session-expired', { error: 'Session expired. Please sign in again.' });
            removeStream();
            res.end();
          }
        } catch (error) {
          console.error('Member live-update session check failed:', error);
          removeStream();
          res.end();
        } finally {
          stream.checkingSession = false;
        }
      }, 60000);
      stream.sessionCheck.unref?.();
    } catch (error) {
      return sendError(res, error, 'Member live-update stream failed:');
    }
  });

  app.get('/api/member/auth/settings/badges/stream', limited(120), async (req, res) => {
    try {
      const session = await readMemberSession(req, res);
      if (!session) return;
      if (!badges || typeof badges.watch !== 'function') {
        return res.status(503).json({ error: 'Live badge updates are not available.' });
      }

      noStore(res);
      res.status(200).set({
        'Cache-Control': 'private, no-store, no-transform',
        Connection: 'keep-alive',
        'Content-Type': 'text/event-stream; charset=utf-8',
        'X-Accel-Buffering': 'no'
      });
      res.flushHeaders();
      const stream = {
        response: res,
        request: req,
        heartbeat: null,
        sessionCheck: null,
        checkingSession: false
      };
      memberBadgeStreams.add(stream);
      writeMemberEvent(res, 'badges-resync', {});

      const removeStream = () => {
        if (!memberBadgeStreams.delete(stream)) return;
        clearInterval(stream.heartbeat);
        clearInterval(stream.sessionCheck);
      };
      res.on('close', removeStream);
      stream.heartbeat = setInterval(() => {
        if (!res.writableEnded && !res.destroyed) res.write(': keep-alive\n\n');
      }, 20000);
      stream.heartbeat.unref?.();
      stream.sessionCheck = setInterval(async () => {
        if (stream.checkingSession || res.writableEnded || res.destroyed) return;
        stream.checkingSession = true;
        try {
          const payload = readToken(bearerToken(req), jwtSecret);
          const account = payload && payload.sub === session.payload.sub
            ? await memberAccounts.findOne({ _id: session.account._id })
            : null;
          if (!payload || payload.purpose !== 'member-session' ||
              payload.ver !== session.payload.ver ||
              !account || account.active === false ||
              account.tokenVersion !== session.payload.ver ||
              account.mustChangePassword === true) {
            writeMemberEvent(res, 'session-expired', {
              error: 'Member session expired. Please sign in again.'
            });
            removeStream();
            res.end();
          }
        } catch (error) {
          console.error('Member badge live-update session check failed:', error);
          removeStream();
          res.end();
        } finally {
          stream.checkingSession = false;
        }
      }, 60000);
      stream.sessionCheck.unref?.();
    } catch (error) {
      return sendError(res, error, 'Member badge live-update stream failed:');
    }
  });

  app.get('/healthz', (_req, res) => res.status(200).json({ status: 'ok' }));

  app.get('/api/app-updates/:channel/latest.yml', limited(60), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!updateFeed || req.params.channel !== APP_UPDATE_CHANNEL) {
        return res.status(404).json({ error: 'No update is available on this channel.' });
      }
      const manifest = await updateFeed.latestManifest(req.params.channel);
      res.set('Cache-Control', 'private, no-store');
      return res.type('application/yaml').status(200).send(manifest);
    } catch (error) {
      return sendError(res, error, 'App update manifest lookup failed:');
    }
  });

  app.get('/api/member-app-updates/:channel/latest.yml', limited(60), async (req, res) => {
    try {
      if (!updateFeed || req.params.channel !== APP_UPDATE_CHANNEL) {
        return res.status(404).json({ error: 'No Member App update is available on this channel.' });
      }
      const manifest = await updateFeed.latestMemberManifest(req.params.channel);
      res.set('Cache-Control', 'public, no-store');
      return res.type('application/yaml').status(200).send(manifest);
    } catch (error) {
      return sendError(res, error, 'Member App update manifest lookup failed:');
    }
  });

  app.get('/api/admin/app-updates/:channel/latest.yml', limited(60), async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    try {
      if (!updateFeed || req.params.channel !== APP_UPDATE_CHANNEL) {
        return res.status(404).json({ error: 'No Admin app update is available on this channel.' });
      }
      const manifest = await updateFeed.latestAdminManifest(req.params.channel);
      res.set('Cache-Control', 'private, no-store');
      return res.type('application/yaml').status(200).send(manifest);
    } catch (error) {
      return sendError(res, error, 'Admin app update manifest lookup failed:');
    }
  });

  app.get('/api/admin/app-download-links', limited(30), async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    if (!appDownloadLinks) {
      return res.status(503).json({ error: 'One-time download history is unavailable.' });
    }
    try {
      const now = new Date();
      const links = (await appDownloadLinks.find({
        historyExpiresAt: { $gt: now }
      }).toArray())
        .sort((left, right) => new Date(right.createdAt) - new Date(left.createdAt))
        .map((link) => ({
          application: link.application,
          channel: link.channel,
          version: link.version,
          fileName: link.fileName,
          createdAt: new Date(link.createdAt).toISOString(),
          expiresAt: new Date(link.expiresAt).toISOString(),
          usedAt: link.usedAt ? new Date(link.usedAt).toISOString() : null,
          status: link.status === 'used' || link.usedAt
            ? 'used'
            : new Date(link.expiresAt).getTime() <= now.getTime()
              ? 'expired'
              : 'active'
        }));
      noStore(res);
      return res.status(200).json({ links });
    } catch (error) {
      return sendError(res, error, 'App download history lookup failed:');
    }
  });

  app.post('/api/admin/app-download-links', limited(10), async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    const { application, channel } = req.body || {};
    if (!['desktop', 'account-manager', 'member-app'].includes(application) ||
        !['beta', 'stable'].includes(channel)) {
      return res.status(400).json({ error: 'Choose a supported app and release channel.' });
    }
    if (!updateFeed) {
      return res.status(503).json({
        error: 'App downloads are unavailable. Configure R2_ACCOUNT_ID, R2_BUCKET_NAME, R2_READ_ACCESS_KEY_ID, and R2_READ_SECRET_ACCESS_KEY on Render, then restart the service.'
      });
    }
    if (typeof updateFeed.installerDownloadLink !== 'function') {
      return res.status(503).json({
        error: 'The Render service has an incompatible app-download implementation. Deploy the latest auth-service release.'
      });
    }
    if (!appDownloadLinks) {
      return res.status(503).json({
        error: 'One-time download storage is unavailable. Deploy the latest auth-service release.'
      });
    }
    try {
      if (application === 'account-manager') {
        const confirmationCode = req.body?.reauthCode;
        if (typeof confirmationCode !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(confirmationCode)) {
          return res.status(403).json({ error: 'Fresh passkey confirmation is required to generate an Admin App link.' });
        }
        const confirmation = await passkeyTickets.findOneAndDelete({
          ticketHash: hashOpaqueToken(confirmationCode),
          flow: 'admin-app-download-confirmation',
          purpose: 'admin-app-download-link',
          channel,
          sessionId: req.adminSession._id,
          expiresAt: { $gt: new Date() }
        });
        if (!confirmation) {
          return res.status(403).json({ error: 'Fresh passkey confirmation is invalid, expired, or already used. Verify your passkey again.' });
        }
      }
      const download = await updateFeed.installerDownloadLink(application, channel, appDownloadLinks);
      noStore(res);
      return res.status(200).json({
        url: new URL(`/api/app-downloads/${encodeURIComponent(download.token)}`, webAuthnConfig.origin).href,
        fileName: download.fileName,
        version: download.version,
        expiresAt: download.expiresAt.toISOString(),
        expiresInSeconds: download.expiresInSeconds
      });
    } catch (error) {
      return sendError(res, error, 'App download link generation failed:');
    }
  });

  app.get('/api/app-downloads/:token', limited(60), async (req, res) => {
    if (!updateFeed || !appDownloadLinks) {
      return res.status(503).type('text').send('App downloads are not configured.');
    }
    try {
      const link = await readOneTimeDownloadLink(appDownloadLinks, req.params.token);
      if (!link) {
        return res.status(404).set({
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        }).type('text').send('This download link is invalid, expired, or has already been used.');
      }
      const appName = link.application === 'desktop'
        ? 'Hoedown Showdown Team App'
        : link.application === 'account-manager'
          ? 'Hoedown Showdown Admin App'
          : link.application === 'member-app'
            ? 'Hoedown Showdown Member App'
          : null;
      if (!appName || typeof link.fileName !== 'string' ||
          !/^[A-Za-z0-9][A-Za-z0-9 .()_-]{0,180}\.exe$/i.test(link.fileName)) {
        throw new Error('The stored download link is invalid.');
      }
      const escapeHtml = (value) => value.replace(/[&<>"']/g, (character) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      })[character]);
      const downloadPath = `/api/app-downloads/${encodeURIComponent(req.params.token)}`;
      const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(appName)} download</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;box-sizing:border-box;background:#111512;color:#eef1eb;font-family:"Segoe UI",sans-serif}
main{width:min(100%,520px);padding:24px;border:1px solid #384239;border-radius:9px;background:#1a211c}
.eyebrow{color:#d3b86e;font-size:11px;letter-spacing:.16em}
h1{font-size:22px}p{color:#a4afa5;line-height:1.5}.file{overflow-wrap:anywhere;color:#eef1eb}
button{padding:10px 14px;border:0;border-radius:6px;background:#a8863b;color:white;font-weight:650;cursor:pointer}
.warning{padding:10px 12px;border-left:3px solid #c57d55;background:#2a211c;color:#f0c4a4;font-size:13px}
</style>
</head>
<body><main>
<p class="eyebrow">HOEDOWN SHOWDOWN</p>
<h1>${escapeHtml(appName)}</h1>
<p class="file">${escapeHtml(link.fileName)}</p>
<p>This one-time download link expires ${escapeHtml(link.expiresAt.toISOString())}.</p>
<p class="warning">Pressing Download uses this link immediately. If the download is interrupted, the same link cannot be used again.</p>
<form method="post" action="${downloadPath}"><button type="submit">Download installer</button></form>
</main></body>
</html>`;
      return res.status(200).set({
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff'
      }).type('html').send(page);
    } catch (error) {
      return sendError(res, error, 'One-time app download page failed:');
    }
  });

  app.post('/api/app-downloads/:token', limited(30), async (req, res) => {
    if (!updateFeed || typeof updateFeed.consumeInstallerDownloadLink !== 'function' ||
        !appDownloadLinks) {
      return res.status(503).type('text').send('App downloads are not configured.');
    }
    try {
      const download = await updateFeed.consumeInstallerDownloadLink(req.params.token, appDownloadLinks);
      if (!download) {
        return res.status(404).set({
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        }).type('text').send('This download link is invalid, expired, or has already been used.');
      }
      if (typeof download.fileName !== 'string' ||
          !/^[A-Za-z0-9][A-Za-z0-9 .()_-]{0,180}\.exe$/i.test(download.fileName)) {
        throw new Error('The stored download filename is invalid.');
      }
      res.status(200).set({
        'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename="${download.fileName}"`,
        'Content-Type': 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff'
      });
      if (Number.isSafeInteger(download.contentLength) && download.contentLength >= 0) {
        res.set('Content-Length', String(download.contentLength));
      }
      try {
        await pipeline(download.body, res);
      } catch (error) {
        console.error('One-time app download stream failed after its link was consumed:', error);
        if (!res.headersSent) {
          res.removeHeader('Content-Disposition');
          res.removeHeader('Content-Length');
          res.removeHeader('Content-Type');
          return sendError(res, error, 'One-time app download failed:');
        }
        if (!res.destroyed) res.destroy(error);
      }
    } catch (error) {
      return sendError(res, error, 'One-time app download failed:');
    }
  });

  app.post('/api/member/auth/login', limited(10), async (req, res) => {
    const username = normalizeUsername(req.body && req.body.username);
    const password = req.body && req.body.password;
    if (!USERNAME_PATTERN.test(username) || typeof password !== 'string' ||
        password.length < 1 || Buffer.byteLength(password, 'utf8') > 72) {
      return res.status(400).json({ error: 'Enter a valid username and password.' });
    }
    try {
      const account = await memberAccounts.findOne({ username });
      const passwordMatches = await bcrypt.compare(
        password,
        account && typeof account.passwordHash === 'string' ? account.passwordHash : dummyPasswordHash
      );
      if (!account || account.active === false || !passwordMatches) {
        await recordSignInFailure('member-app', username, 'invalid-credentials');
        return res.status(401).json({ error: 'Username or password is incorrect.' });
      }

      const profile = serializeMemberAccount(account);
      const nextVersion = (Number.isSafeInteger(account.tokenVersion) ? account.tokenVersion : 0) + 1;
      const now = new Date();
      const forcedChange = account.mustChangePassword === true;
      const update = {
        $set: { tokenVersion: nextVersion, lastLoginAt: now }
      };
      const changed = await memberAccounts.updateOne({
        _id: account._id,
        tokenVersion: Number.isSafeInteger(account.tokenVersion) ? account.tokenVersion : 0,
        passwordHash: account.passwordHash,
        active: { $ne: false }
      }, update);
      if (!changed.matchedCount) {
        return res.status(401).json({ error: 'Sign-in could not be completed. Please try again.' });
      }

      if (forcedChange) {
        const resetToken = makeToken({
          sub: account._id.toString(),
          ver: nextVersion,
          purpose: 'member-password-change'
        }, jwtSecret, Math.floor(now.getTime() / 1000), RESET_TTL_SECONDS);
        noStore(res);
        return res.status(200).json({ passwordChangeRequired: true, resetToken });
      }
      const expiresAt = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000);
      const token = makeToken({
        sub: account._id.toString(),
        ver: nextVersion,
        purpose: 'member-session'
      }, jwtSecret, Math.floor(now.getTime() / 1000));
      noStore(res);
      return res.status(200).json({ token, profile, expiresAt: expiresAt.toISOString() });
    } catch (error) {
      return sendError(res, error, 'Member authentication failed:');
    }
  });

  app.post('/api/member/auth/change-password', limited(10), async (req, res) => {
    const payload = readToken(bearerToken(req), jwtSecret);
    if (!payload || payload.purpose !== 'member-password-change') {
      return res.status(401).json({ error: 'Password-change request expired. Please sign in again.' });
    }
    const password = req.body && req.body.password;
    if (!validPassword(password)) {
      return res.status(400).json({ error: 'New password must be at least 12 characters and no more than 72 UTF-8 bytes.' });
    }
    try {
      const account = await memberAccounts.findOne({ _id: new ObjectId(payload.sub) });
      if (!account || account.active === false || account.tokenVersion !== payload.ver ||
          account.mustChangePassword !== true) {
        return res.status(401).json({ error: 'Password-change request expired. Please sign in again.' });
      }
      if (await bcrypt.compare(password, account.passwordHash)) {
        return res.status(400).json({ error: 'Choose a password different from your temporary password.' });
      }
      const nextVersion = payload.ver + 1;
      const now = new Date();
      const result = await memberAccounts.updateOne({
        _id: account._id,
        tokenVersion: payload.ver,
        passwordHash: account.passwordHash,
        mustChangePassword: true,
        active: { $ne: false }
      }, {
        $set: {
          passwordHash: await bcrypt.hash(password, 12),
          mustChangePassword: false,
          tokenVersion: nextVersion,
          passwordChangedAt: now
        }
      });
      if (!result.matchedCount) {
        return res.status(401).json({ error: 'Password-change request expired. Please sign in again.' });
      }
      const profile = serializeMemberAccount(account);
      const token = makeToken({
        sub: account._id.toString(),
        ver: nextVersion,
        purpose: 'member-session'
      }, jwtSecret, Math.floor(now.getTime() / 1000));
      noStore(res);
      return res.status(200).json({
        passwordChanged: true,
        token,
        profile,
        expiresAt: new Date(now.getTime() + SESSION_TTL_SECONDS * 1000).toISOString()
      });
    } catch (error) {
      return sendError(res, error, 'Member password change failed:');
    }
  });

  app.post('/api/member/auth/update-password', limited(10), async (req, res) => {
    const newPassword = req.body && req.body.password;
    const currentPassword = req.body && req.body.currentPassword;
    if (typeof currentPassword !== 'string' || currentPassword.length < 1 ||
        Buffer.byteLength(currentPassword, 'utf8') > 72) {
      return res.status(400).json({ error: 'Enter your current password.' });
    }
    if (!validPassword(newPassword)) {
      return res.status(400).json({ error: 'New password must be at least 12 characters and no more than 72 UTF-8 bytes.' });
    }
    try {
      const session = await readMemberSession(req, res);
      if (!session) return;
      if (!await bcrypt.compare(currentPassword, session.account.passwordHash)) {
        return res.status(401).json({ error: 'Current password is incorrect.' });
      }
      if (await bcrypt.compare(newPassword, session.account.passwordHash)) {
        return res.status(400).json({ error: 'Choose a password different from your current password.' });
      }
      const nextVersion = session.payload.ver + 1;
      const now = new Date();
      const result = await memberAccounts.updateOne({
        _id: session.account._id,
        tokenVersion: session.payload.ver,
        passwordHash: session.account.passwordHash,
        active: { $ne: false },
        mustChangePassword: { $ne: true }
      }, {
        $set: {
          passwordHash: await bcrypt.hash(newPassword, 12),
          tokenVersion: nextVersion,
          passwordChangedAt: now
        }
      });
      if (!result.matchedCount) {
        return res.status(401).json({ error: 'Member session expired. Please sign in again.' });
      }
      const token = makeToken({
        sub: session.account._id.toString(),
        ver: nextVersion,
        purpose: 'member-session'
      }, jwtSecret, Math.floor(now.getTime() / 1000));
      noStore(res);
      return res.status(200).json({
        passwordChanged: true,
        token,
        profile: serializeMemberAccount(session.account),
        expiresAt: new Date(now.getTime() + SESSION_TTL_SECONDS * 1000).toISOString()
      });
    } catch (error) {
      return sendError(res, error, 'Member password update failed:');
    }
  });

  app.get('/api/member/auth/profile', limited(60), async (req, res) => {
    try {
      const session = await readMemberSession(req, res);
      if (!session) return;
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        profile: serializeMemberAccount(session.account),
        expiresAt: new Date(session.payload.exp * 1000).toISOString()
      });
    } catch (error) {
      return sendError(res, error, 'Member profile lookup failed:');
    }
  });

  app.get('/api/member/auth/past-teams', limited(30), async (req, res) => {
    try {
      const session = await readMemberSession(req, res);
      if (!session) return;
      noStore(res);

      const eventId = req.query.eventId;
      if (eventId === undefined) {
        return res.status(200).json({ events: PAST_HOEDOWN_EVENTS });
      }
      if (typeof eventId !== 'string') {
        return res.status(400).json({ error: 'Choose a valid Hoedown event.' });
      }
      const event = PAST_HOEDOWN_EVENTS.find((candidate) => candidate.id === eventId);
      if (!event) return res.status(400).json({ error: 'Choose a valid Hoedown event.' });
      if (!hoedownDatabase) {
        return res.status(503).json({ error: 'Past Hoedown team history is not available.' });
      }

      const teams = await findPastHoedownTeams(hoedownDatabase, event.id, session.account.discordId);
      return res.status(200).json({
        event,
        teams: teams.map((team) => ({
          round: team.round,
          team: team.team,
          members: Array.isArray(team.members)
            ? team.members.map((member) => {
              if (typeof member === 'string') return member;
              if (!member || typeof member !== 'object') return 'Unknown member';
              if (typeof member.name === 'string' && member.name.trim()) return member.name;
              return typeof member.discordId === 'string' ? member.discordId : 'Unknown member';
            })
            : []
        }))
      });
    } catch (error) {
      return sendError(res, error, 'Past Hoedown team lookup failed:');
    }
  });

  app.get('/api/member/auth/settings/profile', limited(30), async (req, res) => {
    try {
      const session = await readMemberSession(req, res);
      if (!session) return;
      if (!members) return res.status(503).json({ error: 'The Hoedown member roster is not available.' });
      const member = await members.findOne({ _id: session.account.discordId }, {
        projection: { _id: 1, region: 1, steamId: 1, streamLink: 1 }
      });
      if (!member) return res.status(404).json({ error: 'Your Hoedown member profile was not found.' });
      noStore(res);
      return res.status(200).json({ profile: serializeMemberProfileFields(member) });
    } catch (error) {
      return sendError(res, error, 'Member profile settings lookup failed:');
    }
  });

  app.put('/api/member/auth/settings/profile', limited(30), async (req, res) => {
    try {
      const session = await readMemberSession(req, res);
      if (!session) return;
      if (!members) return res.status(503).json({ error: 'The Hoedown member roster is not available.' });
      const editableFields = ['region', 'steamId', 'streamLink'];
      const fields = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? Object.keys(req.body)
        : [];
      if (fields.length !== editableFields.length ||
          fields.some((field) => !editableFields.includes(field))) {
        return res.status(400).json({ error: 'Only region, Steam ID, and stream link can be edited.' });
      }
      let updates;
      try {
        updates = normalizeMemberUpdates(req.body);
      } catch (error) {
        return res.status(400).json({ error: error.message });
      }
      const result = await members.updateOne(
        { _id: session.account.discordId },
        { $set: updates }
      );
      if (!result.matchedCount) {
        return res.status(404).json({ error: 'Your Hoedown member profile was not found.' });
      }
      const member = await members.findOne({ _id: session.account.discordId }, {
        projection: { _id: 1, region: 1, steamId: 1, streamLink: 1 }
      });
      if (!member) return res.status(404).json({ error: 'Your Hoedown member profile could not be reloaded.' });
      noStore(res);
      return res.status(200).json({ profile: serializeMemberProfileFields(member) });
    } catch (error) {
      return sendError(res, error, 'Member profile settings update failed:');
    }
  });

  app.get('/api/member/auth/settings/badges', limited(30), async (req, res) => {
    try {
      const session = await readMemberSession(req, res);
      if (!session) return;
      if (!badges || !members) {
        return res.status(503).json({ error: 'Badge display settings are not configured.' });
      }
      const member = await members.findOne({ _id: session.account.discordId }, {
        projection: { badgeDisplayId: 1 }
      });
      if (!member) return res.status(404).json({ error: 'Your Hoedown member profile was not found.' });
      const earnedBadges = await badges.find({
        'holders.discordId': session.account.discordId
      }).toArray();
      noStore(res);
      return res.status(200).json({
        selectedBadgeId: typeof member.badgeDisplayId === 'string' ? member.badgeDisplayId : null,
        badges: earnedBadges
          .filter((badge) => typeof badge.emoji === 'string' && badge.emoji)
          .map((badge) => ({
            id: badge._id.toString(),
            name: typeof badge.name === 'string' ? badge.name : '',
            emoji: badge.emoji
          }))
      });
    } catch (error) {
      return sendError(res, error, 'Member badge display lookup failed:');
    }
  });

  app.put('/api/member/auth/settings/badges', limited(30), async (req, res) => {
    try {
      const session = await readMemberSession(req, res);
      if (!session) return;
      if (!badges || !members) {
        return res.status(503).json({ error: 'Badge display settings are not configured.' });
      }
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body) ||
          Object.keys(req.body).length !== 1 || !Object.hasOwn(req.body, 'badgeId') ||
          !(req.body.badgeId === null ||
            (typeof req.body.badgeId === 'string' && BADGE_ID_PATTERN.test(req.body.badgeId)))) {
        return res.status(400).json({ error: 'Choose an earned badge or select no badge.' });
      }
      const member = await members.findOne({ _id: session.account.discordId });
      if (!member) return res.status(404).json({ error: 'Your Hoedown member profile was not found.' });

      let selectedBadge = null;
      if (req.body.badgeId !== null) {
        selectedBadge = await badges.findOne({
          _id: new ObjectId(req.body.badgeId),
          'holders.discordId': session.account.discordId
        });
        if (!selectedBadge) {
          return res.status(404).json({ error: 'You can only display an emoji badge you have earned.' });
        }
        if (typeof selectedBadge.emoji !== 'string' || !selectedBadge.emoji) {
          return res.status(409).json({ error: 'That badge does not have a display emoji.' });
        }
      }

      let baseNickname = typeof member.badgeDisplayBaseNickname === 'string'
        ? member.badgeDisplayBaseNickname
        : '';
      if (!baseNickname) {
        baseNickname = String(member.nickname || member.username || session.account.discordId).trim();
        if (typeof member.badgeDisplayId === 'string' &&
            BADGE_ID_PATTERN.test(member.badgeDisplayId)) {
          const currentBadge = await badges.findOne({
            _id: new ObjectId(member.badgeDisplayId)
          });
          const currentPrefixes = currentBadge?.emoji
            ? [`${currentBadge.emoji} `, currentBadge.emoji]
            : [];
          const currentPrefix = currentPrefixes.find((prefix) => baseNickname.startsWith(prefix));
          if (currentPrefix) {
            baseNickname = baseNickname.slice(currentPrefix.length);
          }
        }
      }
      const nickname = selectedBadge
        ? `${selectedBadge.emoji}${baseNickname}`
        : baseNickname;
      if (nickname.length > MEMBER_FIELD_LIMITS.nickname) {
        return res.status(400).json({
          error: 'The name is too long to add this badge emoji (32-character nickname limit).'
        });
      }
      if (typeof updateDiscordNickname !== 'function') {
        return res.status(503).json({ error: 'Discord nickname updates are not configured.' });
      }

      try {
        await updateDiscordNickname(session.account.discordId, nickname);
      } catch (error) {
        console.error('Member badge display nickname update failed:', error);
        return res.status(502).json({ error: 'Could not update your Discord nickname. Your badge selection was not saved.' });
      }

      const update = selectedBadge
        ? {
          $set: {
            nickname,
            badgeDisplayId: selectedBadge._id.toString(),
            badgeDisplayBaseNickname: baseNickname
          },
          $unset: { badgeDisplayCleared: '' }
        }
        : {
          $set: { nickname, badgeDisplayCleared: true },
          $unset: { badgeDisplayId: '', badgeDisplayBaseNickname: '' }
        };
      try {
        const result = await members.updateOne({ _id: member._id }, update);
        if (!result.matchedCount) {
          return res.status(503).json({
            error: 'Discord nickname updated, but your member profile could not be saved. Please contact staff.'
          });
        }
      } catch (error) {
        console.error('Discord nickname updated, but the member badge display could not be saved:', error);
        return res.status(503).json({
          error: 'Discord nickname updated, but your badge selection could not be saved. Please contact staff.'
        });
      }

      noStore(res);
      return res.status(200).json({
        selectedBadgeId: selectedBadge ? selectedBadge._id.toString() : null,
        nickname
      });
    } catch (error) {
      return sendError(res, error, 'Member badge display update failed:');
    }
  });

  app.get('/api/member/auth/settings', limited(30), async (req, res) => {
    try {
      const session = await readMemberSession(req, res);
      if (!session) return;
      noStore(res);
      return res.status(200).json({
        themeColors: readStoredThemeColors(session.account.settings?.themeColors)
      });
    } catch (error) {
      return sendError(res, error, 'Member settings lookup failed:');
    }
  });

  app.put('/api/member/auth/settings/theme-colors', limited(30), async (req, res) => {
    try {
      const session = await readMemberSession(req, res);
      if (!session) return;
      let colors;
      try {
        colors = normalizeThemeColors(req.body?.colors);
      } catch (error) {
        return res.status(400).json({ error: error.message });
      }
      const result = await memberAccounts.updateOne({
        _id: session.account._id,
        tokenVersion: session.payload.ver,
        active: { $ne: false },
        mustChangePassword: { $ne: true }
      }, { $set: { 'settings.themeColors': colors } });
      if (!result.matchedCount) {
        return res.status(401).json({ error: 'Member session expired. Please sign in again.' });
      }
      noStore(res);
      return res.status(200).json({ themeColors: colors });
    } catch (error) {
      return sendError(res, error, 'Member theme save failed:');
    }
  });

  app.delete('/api/member/auth/settings/theme-colors', limited(30), async (req, res) => {
    try {
      const session = await readMemberSession(req, res);
      if (!session) return;
      const result = await memberAccounts.updateOne({
        _id: session.account._id,
        tokenVersion: session.payload.ver,
        active: { $ne: false },
        mustChangePassword: { $ne: true }
      }, { $unset: { 'settings.themeColors': '' } });
      if (!result.matchedCount) {
        return res.status(401).json({ error: 'Member session expired. Please sign in again.' });
      }
      noStore(res);
      return res.status(200).json({ themeColors: null });
    } catch (error) {
      return sendError(res, error, 'Member theme reset failed:');
    }
  });

  app.get('/api/member/games/tictactoe/my-lobby', limited(2400), async (req, res) => {
    try {
      const session = await readTicTacToeSession(req, res);
      if (!session) return;
      const lobby = await memberTicTacToeLobbies.findOne({
        'participants.accountId': session.account._id,
        expiresAt: { $gt: new Date() }
      });
      noStore(res);
      return res.status(200).json({
        lobby: lobby
          ? await serializeTicTacToeLobbyWithRecords(lobby, session.account._id)
          : null
      });
    } catch (error) {
      return sendError(res, error, 'Tic-Tac-Toe lobby lookup failed:');
    }
  });

  app.get('/api/member/games/tictactoe/lobbies/:code/stream', limited(120), async (req, res) => {
    try {
      const session = await readTicTacToeSession(req, res);
      if (!session) return;
      const code = String(req.params.code || '').toUpperCase();
      if (!TIC_TAC_TOE_LOBBY_CODE_PATTERN.test(code)) {
        return res.status(400).json({ error: 'Enter a valid six-character lobby code.' });
      }
      const lobby = await findTicTacToeLobby(code);
      if (!lobby) return res.status(404).json({ error: 'That lobby was not found or has expired.' });
      if (!lobby.participants.some((participant) =>
        String(participant.accountId) === String(session.account._id))) {
        return res.status(403).json({ error: 'Join this lobby before receiving game updates.' });
      }
      const serializedLobby = await serializeTicTacToeLobbyWithRecords(lobby, session.account._id);

      noStore(res);
      res.status(200).set({
        'Cache-Control': 'private, no-store, no-transform',
        Connection: 'keep-alive',
        'Content-Type': 'text/event-stream; charset=utf-8',
        'X-Accel-Buffering': 'no'
      });
      res.flushHeaders();
      const stream = {
        code,
        lobbyId: String(lobby._id),
        accountId: String(session.account._id),
        response: res,
        request: req,
        version: 0,
        heartbeat: null,
        checking: false
      };
      ticTacToeStreams.add(stream);
      writeTicTacToeLobbyEvent(stream, lobby, serializedLobby);
      res.on('close', () => removeTicTacToeStream(stream));
      stream.heartbeat = setInterval(async () => {
        if (stream.checking || res.writableEnded || res.destroyed) return;
        stream.checking = true;
        try {
          res.write(': keep-alive\n\n');
          const currentLobby = await findTicTacToeLobby(code);
          const currentPayload = readToken(bearerToken(req), jwtSecret);
          const account = await memberAccounts.findOne({ _id: session.account._id });
          if (!currentPayload || currentPayload.sub !== session.payload.sub ||
              currentPayload.ver !== session.payload.ver ||
              !account || account.active === false ||
              account.tokenVersion !== session.payload.ver ||
              account.mustChangePassword === true) {
            res.write(`event: session-expired\ndata: ${JSON.stringify({
              error: 'Member session expired. Please sign in again.'
            })}\n\n`);
            removeTicTacToeStream(stream);
            res.end();
            return;
          }
          if (!currentLobby || !currentLobby.participants.some((participant) =>
            String(participant.accountId) === stream.accountId)) {
            writeTicTacToeLobbyEvent(stream, null, null);
            removeTicTacToeStream(stream);
            res.end();
            return;
          }
          if (currentLobby.version > stream.version) {
            await publishTicTacToeLobby(currentLobby);
          }
        } catch (error) {
          console.error('Tic-Tac-Toe live-update check failed:', error);
          removeTicTacToeStream(stream);
          res.end();
        } finally {
          stream.checking = false;
        }
      }, 20000);
      stream.heartbeat.unref?.();
    } catch (error) {
      return sendError(res, error, 'Tic-Tac-Toe live-update stream failed:');
    }
  });

  app.post('/api/member/games/tictactoe/my-lobby/rejoin', limited(40), async (req, res) => {
    try {
      const session = await readTicTacToeSession(req, res);
      if (!session) return;
      const now = new Date();
      await removeExpiredTicTacToeMembership(session.account._id, now);
      const lobby = await memberTicTacToeLobbies.findOne({
        'participants.accountId': session.account._id,
        expiresAt: { $gt: now }
      });
      if (!lobby) {
        noStore(res);
        return res.status(200).json({ lobby: null });
      }
      const rejoined = await rejoinTicTacToeLobby(lobby, session.account._id, now);
      if (!rejoined) {
        return res.status(409).json({ error: 'The lobby changed while you were reconnecting. Please retry.' });
      }
      await publishTicTacToeLobby(rejoined);
      return await sendTicTacToeLobby(res, rejoined, session.account._id);
    } catch (error) {
      return sendError(res, error, 'Tic-Tac-Toe lobby rejoin failed:');
    }
  });

  app.post('/api/member/games/tictactoe/lobbies', limited(20), async (req, res) => {
    try {
      const session = await readTicTacToeSession(req, res);
      if (!session) return;
      const now = new Date();
      await removeExpiredTicTacToeMembership(session.account._id, now);
      const existing = await memberTicTacToeLobbies.findOne({
        'participants.accountId': session.account._id,
        expiresAt: { $gt: now }
      });
      if (existing) {
        return res.status(409).json({ error: `You are already in lobby ${existing.code}. Reconnect to that lobby first.` });
      }

      const profile = serializeMemberAccount(session.account);
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const code = createTicTacToeLobbyCode(crypto.randomInt);
        const lobby = {
          code,
          hostAccountId: session.account._id,
          participants: [{
            accountId: session.account._id,
            username: profile.username,
            avatarUrl: profile.avatarUrl,
            role: 'spectator',
            mark: null,
            joinedAt: now
          }],
          board: Array(9).fill(null),
          currentTurn: null,
          status: 'waiting',
          winner: null,
          winningLine: [],
          version: 1,
          createdAt: now,
          updatedAt: now,
          expiresAt: new Date(now.getTime() + TIC_TAC_TOE_LOBBY_TTL_MS)
        };
        try {
          await memberTicTacToeLobbies.insertOne(lobby);
          await publishTicTacToeLobby(lobby);
          return await sendTicTacToeLobby(res, lobby, session.account._id);
        } catch (error) {
          if (error.code !== 11000) throw error;
          const accountLobby = await memberTicTacToeLobbies.findOne({
            'participants.accountId': session.account._id,
            expiresAt: { $gt: now }
          });
          if (accountLobby) {
            return res.status(409).json({
              error: `You are already in lobby ${accountLobby.code}. Reconnect to that lobby first.`
            });
          }
        }
      }
      return res.status(503).json({ error: 'Could not create a unique lobby code. Try again.' });
    } catch (error) {
      return sendError(res, error, 'Tic-Tac-Toe lobby creation failed:');
    }
  });

  app.post('/api/member/games/tictactoe/lobbies/:code/join', limited(40), async (req, res) => {
    try {
      const session = await readTicTacToeSession(req, res);
      if (!session) return;
      const code = String(req.params.code || '').toUpperCase();
      if (!TIC_TAC_TOE_LOBBY_CODE_PATTERN.test(code)) {
        return res.status(400).json({ error: 'Enter a valid six-character lobby code.' });
      }
      const now = new Date();
      await removeExpiredTicTacToeMembership(session.account._id, now);
      const currentLobby = await findTicTacToeLobby(code, now);
      if (!currentLobby) return res.status(404).json({ error: 'That lobby was not found or has expired.' });
      const existingLobby = await memberTicTacToeLobbies.findOne({
        'participants.accountId': session.account._id,
        expiresAt: { $gt: now }
      });
      if (existingLobby && existingLobby.code !== code) {
        return res.status(409).json({
          error: `You are already in lobby ${existingLobby.code}. Leave it before joining another.`
        });
      }
      if (currentLobby.participants.some((participant) =>
        String(participant.accountId) === String(session.account._id))) {
        const rejoined = await rejoinTicTacToeLobby(currentLobby, session.account._id, now);
        if (!rejoined) {
          return res.status(409).json({ error: 'The lobby changed while you were rejoining. Please retry.' });
        }
        await publishTicTacToeLobby(rejoined);
        return await sendTicTacToeLobby(res, rejoined, session.account._id);
      }
      const spectatorCount = currentLobby.participants.filter((participant) =>
        participant.role === 'spectator').length;
      if (currentLobby.participants.length >= 3 || spectatorCount >= 3) {
        return res.status(409).json({ error: 'This lobby is full.' });
      }

      const profile = serializeMemberAccount(session.account);
      const participants = [...currentLobby.participants, {
        accountId: session.account._id,
        username: profile.username,
        avatarUrl: profile.avatarUrl,
        role: 'spectator',
        mark: null,
        joinedAt: now
      }];
      const update = await memberTicTacToeLobbies.updateOne({
        _id: currentLobby._id,
        version: currentLobby.version,
        expiresAt: { $gt: now },
        'participants.accountId': { $ne: session.account._id }
      }, {
        $set: {
          participants,
          updatedAt: now,
          expiresAt: new Date(now.getTime() + TIC_TAC_TOE_LOBBY_TTL_MS)
        },
        $inc: { version: 1 }
      });
      if (!update.matchedCount) {
        const refreshedLobby = await findTicTacToeLobby(code);
        if (refreshedLobby && refreshedLobby.participants.some((participant) =>
          String(participant.accountId) === String(session.account._id))) {
          return await sendTicTacToeLobby(res, refreshedLobby, session.account._id);
        }
        return res.status(409).json({ error: 'The lobby changed before you could join. Please retry.' });
      }
      const joinedLobby = await findTicTacToeLobby(code);
      await publishTicTacToeLobby(joinedLobby);
      return await sendTicTacToeLobby(res, joinedLobby, session.account._id);
    } catch (error) {
      if (error.code === 11000) {
        return res.status(409).json({ error: 'You are already in another Tic-Tac-Toe lobby.' });
      }
      return sendError(res, error, 'Tic-Tac-Toe lobby join failed:');
    }
  });

  app.get('/api/member/games/tictactoe/lobbies/:code', limited(2400), async (req, res) => {
    try {
      const session = await readTicTacToeSession(req, res);
      if (!session) return;
      const code = String(req.params.code || '').toUpperCase();
      if (!TIC_TAC_TOE_LOBBY_CODE_PATTERN.test(code)) {
        return res.status(400).json({ error: 'Enter a valid six-character lobby code.' });
      }
      const lobby = await findTicTacToeLobby(code);
      if (!lobby) return res.status(404).json({ error: 'That lobby was not found or has expired.' });
      if (!lobby.participants.some((participant) =>
        String(participant.accountId) === String(session.account._id))) {
        return res.status(403).json({ error: 'Join this lobby before viewing its game.' });
      }
      return await sendTicTacToeLobby(res, lobby, session.account._id);
    } catch (error) {
      return sendError(res, error, 'Tic-Tac-Toe game lookup failed:');
    }
  });

  app.post('/api/member/games/tictactoe/lobbies/:code/moves', limited(120), async (req, res) => {
    try {
      const session = await readTicTacToeSession(req, res);
      if (!session) return;
      const code = String(req.params.code || '').toUpperCase();
      const cell = req.body && req.body.cell;
      if (!TIC_TAC_TOE_LOBBY_CODE_PATTERN.test(code)) {
        return res.status(400).json({ error: 'Enter a valid six-character lobby code.' });
      }
      if (!Number.isInteger(cell) || cell < 0 || cell > 8) {
        return res.status(400).json({ error: 'Choose a valid board square.' });
      }
      const now = new Date();
      const lobby = await findTicTacToeLobby(code, now);
      if (!lobby) return res.status(404).json({ error: 'That lobby was not found or has expired.' });
      const participant = lobby.participants.find((entry) =>
        String(entry.accountId) === String(session.account._id));
      if (!participant) return res.status(403).json({ error: 'Join this lobby before playing.' });
      if (participant.role !== 'player') return res.status(403).json({ error: 'Spectators cannot make moves.' });
      if (lobby.status !== 'playing') return res.status(409).json({ error: 'The game is not accepting moves.' });
      if (lobby.currentTurn !== participant.mark) return res.status(409).json({ error: 'Wait for your turn.' });
      if (lobby.board[cell] !== null) return res.status(409).json({ error: 'That square is already taken.' });

      const board = [...lobby.board];
      board[cell] = participant.mark;
      const outcome = evaluateTicTacToeBoard(board);
      const update = await memberTicTacToeLobbies.updateOne({
        _id: lobby._id,
        version: lobby.version,
        status: 'playing',
        currentTurn: participant.mark,
        [`board.${cell}`]: null,
        expiresAt: { $gt: now }
      }, {
        $set: {
          board,
          status: outcome.status,
          winner: outcome.winner,
          winningLine: outcome.winningLine,
          currentTurn: outcome.status === 'playing' ? (participant.mark === 'X' ? 'O' : 'X') : null,
          updatedAt: now,
          expiresAt: new Date(now.getTime() + TIC_TAC_TOE_LOBBY_TTL_MS)
        },
        $inc: { version: 1 }
      });
      if (!update.matchedCount) return res.status(409).json({ error: 'The board changed. Refresh and try again.' });
      const updatedLobby = await findTicTacToeLobby(code);
      await publishTicTacToeLobby(updatedLobby);
      return await sendTicTacToeLobby(res, updatedLobby, session.account._id);
    } catch (error) {
      return sendError(res, error, 'Tic-Tac-Toe move failed:');
    }
  });

  app.post('/api/member/games/tictactoe/lobbies/:code/reset', limited(40), async (req, res) => {
    try {
      const session = await readTicTacToeSession(req, res);
      if (!session) return;
      const code = String(req.params.code || '').toUpperCase();
      if (!TIC_TAC_TOE_LOBBY_CODE_PATTERN.test(code)) {
        return res.status(400).json({ error: 'Enter a valid six-character lobby code.' });
      }
      const now = new Date();
      const lobby = await findTicTacToeLobby(code, now);
      if (!lobby) return res.status(404).json({ error: 'That lobby was not found or has expired.' });
      if (!lobby.participants.some((participant) =>
        String(participant.accountId) === String(session.account._id))) {
        return res.status(403).json({ error: 'Join this lobby before resetting the game.' });
      }
      const nextState = prepareTicTacToeLobbyReset(lobby);
      if (!nextState) return res.status(409).json({ error: 'The game can only be reset after it is finished.' });
      const update = await memberTicTacToeLobbies.updateOne({
        _id: lobby._id,
        version: lobby.version,
        status: 'finished',
        expiresAt: { $gt: now }
      }, {
        $set: {
          ...nextState,
          updatedAt: now,
          expiresAt: new Date(now.getTime() + TIC_TAC_TOE_LOBBY_TTL_MS)
        },
        $inc: { version: 1 }
      });
      if (!update.matchedCount) {
        return res.status(409).json({ error: 'The game changed before it could be reset. Refresh and retry.' });
      }
      const updatedLobby = await findTicTacToeLobby(code);
      await publishTicTacToeLobby(updatedLobby);
      return await sendTicTacToeLobby(res, updatedLobby, session.account._id);
    } catch (error) {
      return sendError(res, error, 'Tic-Tac-Toe reset failed:');
    }
  });

  app.post('/api/member/games/tictactoe/lobbies/:code/role', limited(40), async (req, res) => {
    try {
      const session = await readTicTacToeSession(req, res);
      if (!session) return;
      const code = String(req.params.code || '').toUpperCase();
      if (!TIC_TAC_TOE_LOBBY_CODE_PATTERN.test(code)) {
        return res.status(400).json({ error: 'Enter a valid six-character lobby code.' });
      }
      const role = req.body?.role;
      if (role !== 'X' && role !== 'O' && role !== 'spectator') {
        return res.status(400).json({ error: 'Choose X, O, or Spectator.' });
      }
      const now = new Date();
      const lobby = await findTicTacToeLobby(code, now);
      if (!lobby) return res.status(404).json({ error: 'That lobby was not found or has expired.' });
      const participant = lobby.participants.find((entry) =>
        String(entry.accountId) === String(session.account._id));
      if (!participant) return res.status(403).json({ error: 'Join this lobby before choosing a role.' });
      const nextState = prepareTicTacToeLobbyRoleChange(lobby, session.account._id, role);
      if (!nextState) {
        return res.status(409).json({
          error: role === 'spectator'
            ? 'The spectator spots are full or you already have that role.'
            : `${role} is already occupied or is already your role.`
        });
      }
      const update = await memberTicTacToeLobbies.updateOne({
        _id: lobby._id,
        version: lobby.version,
        expiresAt: { $gt: now },
        'participants.accountId': session.account._id
      }, {
        $set: {
          ...nextState,
          updatedAt: now,
          expiresAt: new Date(now.getTime() + TIC_TAC_TOE_LOBBY_TTL_MS)
        },
        $inc: { version: 1 }
      });
      if (!update.matchedCount) {
        return res.status(409).json({ error: 'The lobby changed before your role could be updated. Refresh and retry.' });
      }
      const updatedLobby = await findTicTacToeLobby(code);
      await publishTicTacToeLobby(updatedLobby);
      return await sendTicTacToeLobby(res, updatedLobby, session.account._id);
    } catch (error) {
      return sendError(res, error, 'Tic-Tac-Toe role change failed:');
    }
  });

  app.post('/api/member/games/tictactoe/lobbies/:code/leave', limited(40), async (req, res) => {
    try {
      const session = await readTicTacToeSession(req, res);
      if (!session) return;
      const code = String(req.params.code || '').toUpperCase();
      if (!TIC_TAC_TOE_LOBBY_CODE_PATTERN.test(code)) {
        return res.status(400).json({ error: 'Enter a valid six-character lobby code.' });
      }
      const now = new Date();
      const lobby = await findTicTacToeLobby(code, now);
      if (!lobby) return res.status(404).json({ error: 'That lobby was not found or has expired.' });
      const nextState = prepareTicTacToeLobbyLeave(lobby, session.account._id);
      if (!nextState) return res.status(403).json({ error: 'You are not in this lobby.' });
      if (nextState.empty) {
        const deleted = await memberTicTacToeLobbies.deleteOne({ _id: lobby._id, version: lobby.version });
        if (!deleted.deletedCount) return res.status(409).json({ error: 'The lobby changed. Please retry leaving.' });
        await publishTicTacToeLobby(null, code);
        noStore(res);
        return res.status(200).json({ lobby: null, left: true });
      }
      const update = await memberTicTacToeLobbies.updateOne({
        _id: lobby._id,
        version: lobby.version,
        expiresAt: { $gt: now },
        'participants.accountId': session.account._id
      }, {
        $set: {
          ...nextState,
          updatedAt: now,
          expiresAt: new Date(now.getTime() + TIC_TAC_TOE_LOBBY_TTL_MS)
        },
        $inc: { version: 1 }
      });
      if (!update.matchedCount) return res.status(409).json({ error: 'The lobby changed. Please retry leaving.' });
      await publishTicTacToeLobby(await findTicTacToeLobby(code), code);
      noStore(res);
      return res.status(200).json({ lobby: null, left: true });
    } catch (error) {
      return sendError(res, error, 'Tic-Tac-Toe leave failed:');
    }
  });

  const sendBingoError = (res, error, message) => {
    if (error.statusCode === 503 && error.message === 'The Custom Bingo prompt pool needs at least 24 active prompts.') {
      return res.status(503).json({ error: error.message });
    }
    return sendError(res, error, message);
  };
  const createBingoPlayer = async (lobby, account, now) => {
    const profile = serializeMemberAccount(account);
    const card = await createBingoPlayerCard();
    return {
      _id: new ObjectId(),
      lobbyId: lobby._id,
      accountId: account._id,
      username: profile.username,
      avatarUrl: profile.avatarUrl,
      cells: card.cells,
      marks: card.marks,
      markedAt: Array(25).fill(null),
      cardGeneration: 0,
      version: 1,
      cardCreatedAt: now,
      presenceExpiresAt: new Date(0),
      joinedAt: now,
      updatedAt: now
    };
  };
  const getOrCreateBingoPlayer = async (lobby, account, now) => {
    let player = await memberBingoPlayers.findOne({ accountId: account._id });
    if (player) {
      const profile = serializeMemberAccount(account);
      const needsMigration = String(player.lobbyId) !== String(lobby._id);
      await memberBingoPlayers.updateOne({ _id: player._id }, {
        $set: {
          lobbyId: lobby._id,
          username: profile.username,
          avatarUrl: profile.avatarUrl,
          markedAt: Array.isArray(player.markedAt) ? player.markedAt : Array(25).fill(null),
          cardCreatedAt: player.cardCreatedAt || player.joinedAt || now,
          updatedAt: now
        },
        $unset: {
          code: '',
          expiresAt: '',
          ...(needsMigration ? { presenceId: '' } : {})
        }
      });
      if (needsMigration) {
        await memberBingoPlayers.updateOne({ _id: player._id }, {
          $set: { presenceExpiresAt: new Date(0) }
        });
      }
      return memberBingoPlayers.findOne({ _id: player._id });
    }
    const newPlayer = await createBingoPlayer(lobby, account, now);
    try {
      await memberBingoPlayers.insertOne(newPlayer);
      return newPlayer;
    } catch (error) {
      if (error.code !== 11000) throw error;
      player = await memberBingoPlayers.findOne({ accountId: account._id });
      if (!player) throw error;
      return getOrCreateBingoPlayer(lobby, account, now);
    }
  };

  app.get('/api/member/games/bingo/my-lobby', limited(120), async (req, res) => {
    try {
      const session = await readBingoSession(req, res);
      if (!session) return;
      const now = new Date();
      const lobby = await getOrCreateBingoLobby(now);
      await getOrCreateBingoPlayer(lobby, session.account, now);
      noStore(res);
      return res.status(200).json({ lobby: await serializeBingoLobby(lobby, session.account._id) });
    } catch (error) {
      return sendBingoError(res, error, 'Custom Bingo lobby lookup failed:');
    }
  });

  app.get('/api/member/games/bingo/lobbies/:code/stream', limited(120), async (req, res) => {
    try {
      const session = await readBingoSession(req, res);
      if (!session) return;
      const code = String(req.params.code || '').toUpperCase();
      if (code !== BINGO_GLOBAL_LOBBY_CODE) return res.status(404).json({ error: 'The shared Bingo game was not found.' });
      const now = new Date();
      const lobby = await findBingoLobby(code);
      if (!lobby) return res.status(404).json({ error: 'The shared Bingo game was not found.' });
      const player = await memberBingoPlayers.findOne({
        lobbyId: lobby._id,
        accountId: session.account._id
      });
      if (!player) return res.status(403).json({ error: 'Open the shared Bingo game before receiving updates.' });
      const presenceId = new ObjectId().toHexString();
      const activated = await memberBingoPlayers.updateOne({ _id: player._id }, {
        $set: {
          presenceId,
          presenceExpiresAt: new Date(now.getTime() + BINGO_PRESENCE_TTL_MS)
        }
      });
      if (!activated.matchedCount) return res.status(409).json({ error: 'Your Bingo card changed. Reopen the game.' });
      const activeLobby = await refreshBingoLobby(lobby, now);
      if (!activeLobby) return res.status(503).json({ error: 'The shared Bingo game could not be refreshed.' });
      const serializedLobby = await serializeBingoLobby(activeLobby, session.account._id);

      noStore(res);
      res.status(200).set({
        'Cache-Control': 'private, no-store, no-transform',
        Connection: 'keep-alive',
        'Content-Type': 'text/event-stream; charset=utf-8',
        'X-Accel-Buffering': 'no'
      });
      res.flushHeaders();
      const stream = {
        code,
        lobbyId: String(activeLobby._id),
        accountId: String(session.account._id),
        playerId: player._id,
        presenceId,
        response: res,
        request: req,
        version: 0,
        heartbeat: null,
        checking: false
      };
      bingoStreams.add(stream);
      writeBingoLobbyEvent(stream, activeLobby, serializedLobby);
      res.on('close', () => {
        removeBingoStream(stream);
        endBingoPresence(lobby, player, presenceId).catch((error) => {
          console.error('Could not clear Custom Bingo presence:', error);
        });
      });
      publishBingoLobby(activeLobby).catch((error) => {
        console.error('Could not publish a Custom Bingo presence update:', error);
      });
      stream.heartbeat = setInterval(async () => {
        if (stream.checking || res.writableEnded || res.destroyed) return;
        stream.checking = true;
        try {
          res.write(': keep-alive\n\n');
          let currentLobby = await findBingoLobby(code);
          const currentPayload = readToken(bearerToken(req), jwtSecret);
          const account = await memberAccounts.findOne({ _id: session.account._id });
          const currentPlayer = currentLobby && await memberBingoPlayers.findOne({
            _id: stream.playerId,
            lobbyId: currentLobby._id,
            accountId: session.account._id,
            presenceId: stream.presenceId
          });
          if (!currentPayload || currentPayload.sub !== session.payload.sub ||
              currentPayload.ver !== session.payload.ver ||
              !account || account.active === false ||
              account.tokenVersion !== session.payload.ver ||
              account.mustChangePassword === true) {
            res.write(`event: session-expired\ndata: ${JSON.stringify({
              error: 'Member session expired. Please sign in again.'
            })}\n\n`);
            removeBingoStream(stream);
            res.end();
            return;
          }
          if (!currentLobby || !currentPlayer) {
            removeBingoStream(stream);
            res.end();
            return;
          }
          const heartbeatAt = new Date();
          const touched = await memberBingoPlayers.updateOne({
            _id: stream.playerId,
            presenceId: stream.presenceId
          }, {
            $set: {
              presenceExpiresAt: new Date(heartbeatAt.getTime() + BINGO_PRESENCE_TTL_MS)
            }
          });
          if (!touched.matchedCount) {
            removeBingoStream(stream);
            res.end();
            return;
          }
          currentLobby = await clearExpiredBingoPresence(currentLobby);
          if (currentLobby.version > stream.version) await publishBingoLobby(currentLobby);
        } catch (error) {
          console.error('Custom Bingo live-update check failed:', error);
          removeBingoStream(stream);
          res.end();
        } finally {
          stream.checking = false;
        }
      }, 20000);
      stream.heartbeat.unref?.();
    } catch (error) {
      return sendBingoError(res, error, 'Custom Bingo live-update stream failed:');
    }
  });

  app.post('/api/member/games/bingo/lobbies', limited(20), async (req, res) => {
    try {
      const session = await readBingoSession(req, res);
      if (!session) return;
      const now = new Date();
      const lobby = await getOrCreateBingoLobby(now);
      await getOrCreateBingoPlayer(lobby, session.account, now);
      noStore(res);
      return res.status(200).json({ lobby: await serializeBingoLobby(lobby, session.account._id) });
    } catch (error) {
      return sendBingoError(res, error, 'Custom Bingo lobby creation failed:');
    }
  });

  app.post('/api/member/games/bingo/lobbies/:code/join', limited(40), async (req, res) => {
    try {
      const session = await readBingoSession(req, res);
      if (!session) return;
      const code = String(req.params.code || '').toUpperCase();
      if (code !== BINGO_GLOBAL_LOBBY_CODE) return res.status(404).json({ error: 'The shared Bingo game was not found.' });
      const now = new Date();
      const lobby = await findBingoLobby(code);
      if (!lobby) return res.status(404).json({ error: 'The shared Bingo game was not found.' });
      await getOrCreateBingoPlayer(lobby, session.account, now);
      return res.status(200).json({
        lobby: await serializeBingoLobby(lobby, session.account._id)
      });
    } catch (error) {
      return sendBingoError(res, error, 'Custom Bingo lobby join failed:');
    }
  });

  app.get('/api/member/games/bingo/lobbies/:code', limited(1200), async (req, res) => {
    try {
      const session = await readBingoSession(req, res);
      if (!session) return;
      const code = String(req.params.code || '').toUpperCase();
      if (code !== BINGO_GLOBAL_LOBBY_CODE) return res.status(404).json({ error: 'The shared Bingo game was not found.' });
      const lobby = await findBingoLobby(code);
      if (!lobby) return res.status(404).json({ error: 'The shared Bingo game was not found.' });
      const player = await memberBingoPlayers.findOne({
        lobbyId: lobby._id,
        accountId: session.account._id
      });
      if (!player) return res.status(403).json({ error: 'Open the shared Bingo game before viewing your card.' });
      noStore(res);
      return res.status(200).json({
        lobby: await serializeBingoLobby(lobby, session.account._id)
      });
    } catch (error) {
      return sendBingoError(res, error, 'Custom Bingo game lookup failed:');
    }
  });

  app.post('/api/member/games/bingo/lobbies/:code/marks', limited(240), async (req, res) => {
    try {
      const session = await readBingoSession(req, res);
      if (!session) return;
      const code = String(req.params.code || '').toUpperCase();
      const cell = req.body?.cell;
      if (code !== BINGO_GLOBAL_LOBBY_CODE) return res.status(404).json({ error: 'The shared Bingo game was not found.' });
      if (!Number.isInteger(cell) || cell < 0 || cell > 24 || cell === BINGO_FREE_INDEX) {
        return res.status(400).json({ error: 'Choose a valid, non-free Bingo square.' });
      }
      const now = new Date();
      const lobby = await findBingoLobby(code);
      if (!lobby) return res.status(404).json({ error: 'The shared Bingo game was not found.' });
      const player = await memberBingoPlayers.findOne({
        lobbyId: lobby._id,
        accountId: session.account._id
      });
      if (!player) return res.status(403).json({ error: 'Open the shared Bingo game before marking your card.' });
      const marks = [...player.marks];
      marks[cell] = !marks[cell];
      marks[BINGO_FREE_INDEX] = true;
      const markedAt = Array.isArray(player.markedAt) ? [...player.markedAt] : Array(25).fill(null);
      markedAt[cell] = marks[cell] ? now : null;
      const winningLine = findBingoLine(marks);
      const completedCard = Boolean(winningLine);
      const nextCard = completedCard ? await createBingoPlayerCard() : null;
      const nextPlayerState = completedCard
        ? {
          cells: nextCard.cells,
          marks: nextCard.marks,
          markedAt: Array(25).fill(null),
          cardGeneration: player.cardGeneration + 1,
          cardCreatedAt: now
        }
        : { marks, markedAt };
      const playerFilter = {
        _id: player._id,
        version: player.version,
        cardGeneration: player.cardGeneration
      };
      const playerUpdate = {
        $set: {
          ...nextPlayerState,
          updatedAt: now
        },
        $inc: { version: 1 }
      };
      if (completedCard) {
        const resultId = `bingo:${String(player._id)}:${player.cardGeneration}`;
        const persisted = await persistBingoCardTransition({
          filter: playerFilter,
          update: playerUpdate,
          archive: createBingoCardArchive({
            player,
            account: session.account,
            lobby,
            outcome: 'win',
            marks,
            markedAt,
            winningLine,
            completedAt: now
          }),
          gameResult: {
            _id: resultId,
            gameType: 'bingo',
            accountId: session.account._id,
            outcome: 'win',
            lobbyId: lobby._id,
            cardGeneration: player.cardGeneration,
            cardCreatedAt: player.cardCreatedAt || player.joinedAt,
            completedAt: now
          }
        });
        if (!persisted) {
          return res.status(409).json({ error: 'Your Bingo card changed. Refresh and try again.' });
        }
      } else {
        const updated = await memberBingoPlayers.updateOne(playerFilter, playerUpdate);
        if (!updated.matchedCount) {
          return res.status(409).json({ error: 'Your Bingo card changed. Refresh and try again.' });
        }
      }
      const updatedLobby = await refreshBingoLobby(lobby, now, completedCard
        ? { lastBingo: { username: player.username, completedAt: now } }
        : {});
      if (!updatedLobby) {
        return res.status(503).json({ error: 'The shared Bingo game changed while you were marking your card.' });
      }
      const currentLobby = await memberBingoLobbies.findOne({ _id: lobby._id });
      await publishBingoLobby(currentLobby);
      noStore(res);
      return res.status(200).json({
        lobby: await serializeBingoLobby(currentLobby, session.account._id),
        completedCard
      });
    } catch (error) {
      return sendBingoError(res, error, 'Custom Bingo mark failed:');
    }
  });

  app.post('/api/member/games/bingo/lobbies/:code/reset', limited(20), async (req, res) => {
    try {
      const session = await readBingoSession(req, res);
      if (!session) return;
      const code = String(req.params.code || '').toUpperCase();
      if (code !== BINGO_GLOBAL_LOBBY_CODE) return res.status(404).json({ error: 'The shared Bingo game was not found.' });
      const now = new Date();
      const lobby = await findBingoLobby(code);
      if (!lobby) return res.status(404).json({ error: 'The shared Bingo game was not found.' });
      const player = await memberBingoPlayers.findOne({
        lobbyId: lobby._id,
        accountId: session.account._id
      });
      if (!player) return res.status(403).json({ error: 'Open the shared Bingo game before resetting your card.' });
      if (player.resetAvailableAt instanceof Date && player.resetAvailableAt > now) {
        return res.status(429).json({
          error: `You can reset your Bingo card again at ${player.resetAvailableAt.toISOString()}.`
        });
      }
      const card = await createBingoPlayerCard();
      const resetAvailableAt = new Date(now.getTime() + BINGO_RESET_COOLDOWN_MS);
      const playerFilter = {
        _id: player._id,
        version: player.version,
        cardGeneration: player.cardGeneration
      };
      const playerUpdate = {
        $set: {
          cells: card.cells,
          marks: card.marks,
          markedAt: Array(25).fill(null),
          cardGeneration: player.cardGeneration + 1,
          cardCreatedAt: now,
          resetAvailableAt,
          updatedAt: now
        },
        $inc: { version: 1 }
      };
      const persisted = await persistBingoCardTransition({
        filter: playerFilter,
        update: playerUpdate,
        archive: createBingoCardArchive({
          player,
          account: session.account,
          lobby,
          outcome: 'reset',
          marks: player.marks,
          markedAt: Array.isArray(player.markedAt) ? player.markedAt : Array(25).fill(null),
          winningLine: null,
          completedAt: now
        })
      });
      if (!persisted) {
        return res.status(409).json({ error: 'Your Bingo card changed. Refresh and try again.' });
      }
      const updatedLobby = await refreshBingoLobby(lobby, now);
      if (!updatedLobby) return res.status(503).json({ error: 'The shared Bingo game could not be refreshed.' });
      await publishBingoLobby(updatedLobby);
      noStore(res);
      return res.status(200).json({
        lobby: await serializeBingoLobby(updatedLobby, session.account._id)
      });
    } catch (error) {
      return sendBingoError(res, error, 'Custom Bingo card reset failed:');
    }
  });

  app.post('/api/member/games/bingo/lobbies/:code/leave', limited(40), async (req, res) => {
    try {
      const session = await readBingoSession(req, res);
      if (!session) return;
      const code = String(req.params.code || '').toUpperCase();
      if (code !== BINGO_GLOBAL_LOBBY_CODE) return res.status(404).json({ error: 'The shared Bingo game was not found.' });
      const lobby = await findBingoLobby(code);
      if (!lobby) return res.status(404).json({ error: 'The shared Bingo game was not found.' });
      const player = await memberBingoPlayers.findOne({
        lobbyId: lobby._id,
        accountId: session.account._id
      });
      if (!player) return res.status(403).json({ error: 'You do not have a saved card in this Bingo game.' });
      if (player.presenceId) await endBingoPresence(lobby, player, player.presenceId);
      noStore(res);
      return res.status(200).json({ left: true, lobby: null });
    } catch (error) {
      return sendBingoError(res, error, 'Custom Bingo leave failed:');
    }
  });

  app.post('/api/member/auth/logout', limited(30), async (req, res) => {
    try {
      const session = await readMemberSession(req, res);
      if (!session) return;
      const result = await memberAccounts.updateOne({
        _id: session.account._id,
        tokenVersion: session.payload.ver,
        active: { $ne: false }
      }, { $inc: { tokenVersion: 1 } });
      if (!result.matchedCount) {
        return res.status(401).json({ error: 'Member session expired. Please sign in again.' });
      }
      return res.status(200).json({ signedOut: true });
    } catch (error) {
      return sendError(res, error, 'Member sign-out failed:');
    }
  });

  app.post('/api/auth/login', limited(10), async (req, res) => {
    const username = normalizeUsername(req.body && req.body.username);
    const password = req.body && req.body.password;
    if (!USERNAME_PATTERN.test(username) || typeof password !== 'string' ||
        password.length < 1 || Buffer.byteLength(password, 'utf8') > 72) {
      return res.status(400).json({ error: 'Enter a valid username and password.' });
    }
    let device;
    try {
      device = normalizeDevice(req.body);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    try {
      const user = await teamAccounts.findOne({ username });
      const passwordMatches = await bcrypt.compare(
        password,
        user && typeof user.passwordHash === 'string' ? user.passwordHash : dummyPasswordHash
      );
      if (!user || user.active === false || !passwordMatches) {
        await recordSignInFailure('team-app', username, 'invalid-credentials');
        return res.status(401).json({ error: 'Username or password is incorrect.' });
      }

      const nextVersion = (Number.isSafeInteger(user.tokenVersion) ? user.tokenVersion : 0) + 1;
      const now = new Date();
      const expiresAt = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000);
      const appVersion = normalizeAppVersion(req.body.appVersion);
      const update = {
        $set: {
          tokenVersion: nextVersion,
          lastLoginAt: now,
          ...(appVersion ? { lastAppVersion: appVersion } : {}),
          activeDeviceId: device.deviceId,
          activeSessionExpiresAt: expiresAt
        },
        $unset: {}
      };
      if (user.mustChangePassword === true) {
        delete update.$set.activeDeviceId;
        delete update.$set.activeSessionExpiresAt;
        update.$unset.activeDeviceId = '';
        update.$unset.activeSessionExpiresAt = '';
      }
      const changed = await teamAccounts.updateOne(
        { _id: user._id, tokenVersion: user.tokenVersion || 0, active: { $ne: false }, passwordHash: user.passwordHash },
        update
      );
      if (!changed.matchedCount) {
        return res.status(401).json({ error: 'Sign-in could not be completed. Please try again.' });
      }

      const deviceEntry = await devices.findOne({ userId: user._id, deviceId: device.deviceId });
      const deviceUpdate = {
        userId: user._id,
        deviceId: device.deviceId,
        deviceName: device.deviceName,
        platform: device.platform,
        firstSeenAt: deviceEntry ? deviceEntry.firstSeenAt : now,
        firstIpAddress: deviceEntry ? deviceEntry.firstIpAddress : req.ip,
        firstLoginAt: deviceEntry && deviceEntry.firstLoginAt ? deviceEntry.firstLoginAt : now,
        lastSeenAt: now,
        lastLoginAt: now,
        lastLaunchAt: now,
        lastLaunchId: device.launchId,
        lastIpAddress: req.ip,
        ...(appVersion ? { lastAppVersion: appVersion } : {})
      };
      await devices.updateOne(
        { userId: user._id, deviceId: device.deviceId },
        {
          $set: deviceUpdate,
          $inc: { loginCount: 1, ...(deviceEntry && deviceEntry.lastLaunchId === device.launchId ? {} : { launchCount: 1 }) }
        },
        { upsert: true }
      );

      if (user.mustChangePassword === true) {
        const resetToken = makeToken({
          sub: user._id.toString(),
          ver: nextVersion,
          deviceId: device.deviceId,
          purpose: 'password-change'
        }, jwtSecret, Math.floor(now.getTime() / 1000), RESET_TTL_SECONDS);
        return res.status(200).json({
          passwordChangeRequired: true,
          resetToken,
          avatarUrl: validDiscordAvatarUrl(user.discordAvatarUrl) ? user.discordAvatarUrl : ''
        });
      }
      const token = makeToken({
        sub: user._id.toString(),
        ver: nextVersion,
        deviceId: device.deviceId,
        purpose: 'session'
      }, jwtSecret, Math.floor(now.getTime() / 1000));
      return res.status(200).json({
        token,
        username,
        avatarUrl: validDiscordAvatarUrl(user.discordAvatarUrl) ? user.discordAvatarUrl : '',
        expiresAt: expiresAt.toISOString()
      });
    } catch (error) {
      return sendError(res, error, 'Authentication lookup failed:');
    }
  });

  app.post('/api/auth/change-password', limited(10), async (req, res) => {
    const payload = readToken(bearerToken(req), jwtSecret);
    if (!payload) return res.status(401).json({ error: 'Password-change request expired. Please sign in again.' });
    if (!validPassword(req.body && req.body.password)) {
      return res.status(400).json({ error: 'New password must be at least 12 characters and no more than 72 UTF-8 bytes.' });
    }
    try {
      const user = await teamAccounts.findOne({ _id: new ObjectId(payload.sub) });
      if (!user || user.active === false || user.tokenVersion !== payload.ver ||
          user.activeDeviceId && user.activeDeviceId !== payload.deviceId) {
        return res.status(401).json({ error: 'Password-change request expired. Please sign in again.' });
      }
      const forcedChange = payload.purpose === 'password-change';
      if (forcedChange && user.mustChangePassword !== true) {
        return res.status(401).json({ error: 'Password-change request expired. Please sign in again.' });
      }
      if (!forcedChange) {
        if (typeof req.body.currentPassword !== 'string' ||
            !await bcrypt.compare(req.body.currentPassword, user.passwordHash)) {
          return res.status(401).json({ error: 'Current password is incorrect.' });
        }
      }
      const sessionIssuedAt = Math.floor(Date.now() / 1000);
      const update = {
        $set: { passwordHash: await bcrypt.hash(req.body.password, 12), mustChangePassword: false },
        $inc: { tokenVersion: 1 }
      };
      if (forcedChange) update.$unset = { activeDeviceId: '', activeSessionExpiresAt: '' };
      else update.$set.activeSessionExpiresAt = new Date((sessionIssuedAt + SESSION_TTL_SECONDS) * 1000);
      const result = await teamAccounts.updateOne(
        { _id: user._id, tokenVersion: payload.ver, passwordHash: user.passwordHash, active: { $ne: false } },
        update
      );
      if (!result.matchedCount) return res.status(401).json({ error: 'Password-change request expired. Please sign in again.' });
      if (forcedChange) return res.status(200).json({ passwordChanged: true });

      const nextVersion = payload.ver + 1;
      const token = makeToken({
        sub: user._id.toString(),
        ver: nextVersion,
        deviceId: payload.deviceId,
        purpose: 'session'
      }, jwtSecret, sessionIssuedAt);
      return res.status(200).json({ passwordChanged: true, token, sessionsRevoked: true });
    } catch (error) {
      return sendError(res, error, 'Password change failed:');
    }
  });

  app.get('/api/auth/session', limited(60), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      let device;
      try {
        device = normalizeDevice({
          deviceId: req.get('x-app-device-id'),
          launchId: req.get('x-app-launch-id'),
          deviceName: req.get('x-app-device-name'),
          platform: req.get('x-app-platform')
        });
      } catch (error) {
        return res.status(400).json({ error: error.message });
      }
      if (device.deviceId !== session.payload.deviceId) {
        return res.status(401).json({ error: 'Session expired. Please sign in again.' });
      }
      const now = new Date();
      const deviceResult = await devices.updateOne(
        { userId: session.user._id, deviceId: device.deviceId },
        {
          $set: {
            deviceName: device.deviceName,
            platform: device.platform,
            lastSeenAt: now,
            lastIpAddress: req.ip,
            ...(normalizeAppVersion(req.get('x-app-version'))
              ? { lastAppVersion: normalizeAppVersion(req.get('x-app-version')) }
              : {})
          },
          $setOnInsert: { userId: session.user._id, deviceId: device.deviceId, firstSeenAt: now, firstIpAddress: req.ip }
        },
        { upsert: true }
      );
      if (req.get('x-app-launch') === 'true' && deviceResult) {
        await devices.updateOne(
          { userId: session.user._id, deviceId: device.deviceId, lastLaunchId: { $ne: device.launchId } },
          {
            $set: { lastLaunchAt: now, lastLaunchId: device.launchId },
            $inc: { launchCount: 1 }
          }
        );
        const appVersion = normalizeAppVersion(req.get('x-app-version'));
        await teamAccounts.updateOne(
          { _id: session.user._id, tokenVersion: session.payload.ver },
          { $set: { lastLoginAt: now, ...(appVersion ? { lastAppVersion: appVersion } : {}) } }
        );
      }
      return res.status(200).json({
        username: session.user.username,
        avatarUrl: validDiscordAvatarUrl(session.user.discordAvatarUrl) ? session.user.discordAvatarUrl : '',
        expiresAt: new Date(session.payload.exp * 1000).toISOString()
      });
    } catch (error) {
      return sendError(res, error, 'Session check failed:');
    }
  });

  app.get('/api/settings', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        themeColors: readStoredThemeColors(session.user.settings?.themeColors),
        notifications: normalizeNotificationSettings(session.user.settings?.notifications)
      });
    } catch (error) {
      return sendError(res, error, 'App settings lookup failed:');
    }
  });

  app.put('/api/settings/theme-colors', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      let colors;
      try {
        colors = normalizeThemeColors(req.body?.colors);
      } catch (error) {
        return res.status(400).json({ error: error.message });
      }
      const result = await teamAccounts.updateOne(
        { _id: session.user._id, tokenVersion: session.payload.ver, active: { $ne: false } },
        { $set: { 'settings.themeColors': colors } }
      );
      if (!result.matchedCount) {
        return res.status(401).json({ error: 'Session expired. Please sign in again.' });
      }
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({ themeColors: colors });
    } catch (error) {
      return sendError(res, error, 'App theme save failed:');
    }
  });

  app.delete('/api/settings/theme-colors', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      const result = await teamAccounts.updateOne(
        { _id: session.user._id, tokenVersion: session.payload.ver, active: { $ne: false } },
        { $unset: { 'settings.themeColors': '' } }
      );
      if (!result.matchedCount) {
        return res.status(401).json({ error: 'Session expired. Please sign in again.' });
      }
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({ themeColors: null });
    } catch (error) {
      return sendError(res, error, 'App theme reset failed:');
    }
  });

  app.put('/api/settings/notifications', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      let notifications;
      try {
        const input = req.body?.notifications;
        const validInputObject = input && typeof input === 'object' && !Array.isArray(input);
        const existing = session.user.settings?.notifications;
        const compatibleInput = validInputObject
          ? {
            ...input,
            events: input.events && typeof input.events === 'object' &&
              !Array.isArray(input.events) && !Object.hasOwn(input.events, 'staffReply')
              ? { ...input.events, staffReply: existing?.events?.staffReply === true }
              : input.events,
            repeats: input.repeats && typeof input.repeats === 'object' &&
              !Array.isArray(input.repeats)
              ? {
                ...input.repeats,
                ...(!Object.hasOwn(input.repeats, 'staffReply')
                  ? {
                    staffReply: existing?.repeats?.staffReply ||
                      getDefaultNotificationSettings().repeats.staffReply
                  }
                  : {})
              }
              : existing?.repeats || getDefaultNotificationSettings().repeats
          }
          : input;
        notifications = normalizeNotificationSettings(compatibleInput);
      } catch (error) {
        return res.status(400).json({ error: error.message });
      }
      const result = await teamAccounts.updateOne(
        { _id: session.user._id, tokenVersion: session.payload.ver, active: { $ne: false } },
        { $set: { 'settings.notifications': notifications } }
      );
      if (!result.matchedCount) {
        return res.status(401).json({ error: 'Session expired. Please sign in again.' });
      }
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({ notifications });
    } catch (error) {
      return sendError(res, error, 'App notification settings save failed:');
    }
  });

  app.post(['/api/invite', '/api/alert-me-invite'], limited(10), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!MEMBER_ID_PATTERN.test(session.user.discordId || '')) {
        return res.status(403).json({ error: 'Link your Discord account before creating an invite.' });
      }
      const requestedByDiscordId = typeof req.body?.requestedByDiscordId === 'string'
        ? req.body.requestedByDiscordId
        : '';
      if (!MEMBER_ID_PATTERN.test(requestedByDiscordId)) {
        return res.status(400).json({ error: 'Select the member who requested or vouched for this invite.' });
      }
      const roleChoice = typeof req.body?.roleChoice === 'string' ? req.body.roleChoice : 'alert-me';
      const roleId = ALERT_ME_INVITE_ROLE_IDS.get(roleChoice);
      if (!roleId) {
        return res.status(400).json({ error: 'Select either the Alert Me! or Fill In role.' });
      }
      if (typeof createInviteAction !== 'function') {
        return res.status(503).json({ error: 'Invite creation is not configured.' });
      }
      if (!invites) {
        return res.status(503).json({ error: 'Invite tracking is not configured.' });
      }

      const invite = await createInviteAction({
        discordId: session.user.discordId,
        username: session.user.username,
        requestedByDiscordId,
        roleId
      });
      if (!invite || typeof invite.inviteUrl !== 'string' ||
          !/^https:\/\/discord\.gg\/[A-Za-z0-9-]+$/.test(invite.inviteUrl) ||
          typeof invite.inviteCode !== 'string' ||
          !MEMBER_ID_PATTERN.test(String(invite.requestedByDiscordId || '')) ||
          typeof invite.channelId !== 'string' || typeof invite.roleId !== 'string') {
        console.error('Alert Me! invite creation returned invalid data.');
        return res.status(502).json({ error: 'The invite service returned an invalid response.' });
      }

      try {
        await saveInvite(invites, {
          guildId: invite.guildId,
          inviteCode: invite.inviteCode,
          requestedByDiscordId: invite.requestedByDiscordId,
          requestedByUsername: invite.requestedByName,
          createdByDiscordId: session.user.discordId,
          createdByUsername: invite.createdByUsername || session.user.discordUsername || session.user.username,
          source: 'team-app-members-button',
          channelId: invite.channelId,
          roleId: invite.roleId
        });
      } catch (saveError) {
        console.error('Team App Alert Me! invite attribution save failed:', safeErrorSummary(saveError));
        if (typeof deleteInviteAction === 'function') {
          try {
            await deleteInviteAction({
              inviteCode: invite.inviteCode,
              reason: 'Invite attribution could not be saved'
            });
          } catch (deleteError) {
            console.error('Team App Alert Me! invite cleanup failed:', safeErrorSummary(deleteError));
          }
        }
        return res.status(503).json({ error: 'Invite tracking could not be saved, so no invite link was issued.' });
      }

      let auditLogged = true;
      try {
        await recordInviteAudit(audit, {
          actor: 'team-app',
          username: session.user.username,
          discordId: session.user.discordId,
          source: 'team-app-members-button',
          inviteCode: invite.inviteCode,
          requestedByDiscordId: invite.requestedByDiscordId,
          channelId: invite.channelId,
          roleId: invite.roleId
        });
      } catch (auditError) {
        auditLogged = false;
        console.error('Team App Alert Me! invite audit write failed:', safeErrorSummary(auditError));
        alertAuditWriteFailure('invite audit');
      }

      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({ ...invite, auditLogged });
    } catch (error) {
      if (Number.isInteger(error.statusCode) && error.statusCode >= 400 && error.statusCode < 600) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      return sendError(res, error, 'Team App Alert Me! invite creation failed:');
    }
  });

  app.get('/badges/:badgeId/image', async (req, res) => {
    try {
      const badgeId = String(req.params.badgeId || '').toLowerCase();
      if (!BADGE_ID_PATTERN.test(badgeId)) return res.status(404).end();
      if (!badges || !badgeImageStorage) {
        return res.status(503).json({ error: 'Badge image storage is unavailable.' });
      }
      const badge = await badges.findOne(
        { _id: new ObjectId(badgeId) },
        { projection: { imageKey: 1 } }
      );
      if (!badge || !isBadgeImageKey(badgeId, badge.imageKey)) {
        return res.status(404).end();
      }

      const image = await badgeImageStorage.get({ badgeId, imageKey: badge.imageKey });
      if (!image?.Body || typeof image.Body.transformToByteArray !== 'function') {
        throw new Error('Badge image object has no readable body.');
      }
      const contentType = String(image.ContentType || '')
        .split(';')[0].trim().toLowerCase();
      const body = Buffer.from(await image.Body.transformToByteArray());
      if (body.length === 0 || body.length > BADGE_IMAGE_MAX_BYTES ||
          !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(contentType) ||
          detectBadgeImageContentType(body) !== contentType) {
        throw new Error('Badge image object has invalid content.');
      }
      res.set({
        'Cache-Control': 'public, max-age=300',
        'Content-Type': contentType,
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'X-Content-Type-Options': 'nosniff'
      });
      return res.status(200).send(body);
    } catch (error) {
      if (error?.name === 'NoSuchKey' || error?.Code === 'NoSuchKey' ||
          error?.$metadata?.httpStatusCode === 404) {
        return res.status(404).end();
      }
      console.error('Public badge image request failed:', error);
      return res.status(502).json({ error: 'Badge image could not be loaded.' });
    }
  });

  app.get('/api/badges', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!badges) return res.status(503).json({ error: 'Badge data is not configured.' });

      const records = await badges.find({}).sort({ nameNormalized: 1, _id: 1 }).toArray();
      const holderIds = [...new Set(records.flatMap((badge) =>
        (Array.isArray(badge.holders) ? badge.holders : [])
          .map((holder) => holder.discordId)
          .filter((discordId) => typeof discordId === 'string')
      ))];
      const holderProfiles = members && holderIds.length
        ? await members.find({ _id: { $in: holderIds } }).toArray()
        : [];
      const liveHolderNames = new Map(holderProfiles.map((profile) => {
        const discordId = String(profile._id || profile.discordId || '');
        const firstBadge = firstOwnedEmojiBadge(records, discordId);
        const selectedBadge = records.find((badge) =>
          badge._id.toString() === profile.badgeDisplayId &&
          typeof badge.emoji === 'string' && badge.emoji &&
          Array.isArray(badge.holders) &&
          badge.holders.some((holder) => holder.discordId === discordId)
        ) || (profile.badgeDisplayCleared === true ? null : firstBadge);
        let baseNickname = typeof profile.badgeDisplayBaseNickname === 'string'
          ? profile.badgeDisplayBaseNickname
          : String(profile.nickname || profile.username || discordId).trim();
        if (typeof profile.badgeDisplayBaseNickname !== 'string') {
          const previousBadge = records.find((badge) =>
            badge._id.toString() === profile.badgeDisplayId
          );
          const prefixes = [previousBadge?.emoji, firstBadge?.emoji]
            .filter((emoji) => typeof emoji === 'string' && emoji)
            .flatMap((emoji) => [`${emoji} `, emoji]);
          const prefix = prefixes.find((candidate) => baseNickname.startsWith(candidate));
          if (prefix) baseNickname = baseNickname.slice(prefix.length);
        }
        const nickname = selectedBadge
          ? `${selectedBadge.emoji}${baseNickname}`
          : String(profile.nickname || profile.username || discordId).trim();
        return [discordId, {
          displayName: nickname,
          username: String(profile.username || '').trim()
        }];
      }));
      noStore(res);
      return res.status(200).json({
        badges: records.map((badge) => {
          const serialized = serializeBadge(badge, adminPublicOrigin);
          return {
            ...serialized,
            holders: serialized.holders.map((holder) => {
              const profile = liveHolderNames.get(holder.discordId);
              return profile
                ? { ...holder, displayName: profile.displayName, username: profile.username }
                : holder;
            })
          };
        })
      });
    } catch (error) {
      return sendError(res, error, 'Team App badge list lookup failed:');
    }
  });

  app.post('/api/badges', limited(20), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!badges) return res.status(503).json({ error: 'Badge data is not configured.' });

      let fields;
      try {
        fields = normalizeBadgeFields(req.body);
      } catch (error) {
        return res.status(400).json({ error: error.message });
      }
      const now = new Date();
      const badge = {
        ...fields,
        active: true,
        holders: [],
        imageKey: null,
        imageUpdatedAt: null,
        createdAt: now,
        updatedAt: now,
        createdBy: {
          discordId: session.user.discordId || '',
          username: session.user.username
        },
        updatedBy: {
          discordId: session.user.discordId || '',
          username: session.user.username
        }
      };
      const result = await badges.insertOne(badge);
      badge._id = result.insertedId;
      const auditLogged = await recordBadgeAudit(session.user, 'badge-create', result.insertedId.toString(), {
        name: badge.name
      });
      noStore(res);
      return res.status(201).json({
        badge: serializeBadge(badge, adminPublicOrigin),
        auditLogged
      });
    } catch (error) {
      if (error?.code === 11000) {
        return res.status(409).json({ error: 'A badge with that name already exists.' });
      }
      return sendError(res, error, 'Team App badge creation failed:');
    }
  });

  app.patch('/api/badges/:badgeId', limited(20), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!badges) return res.status(503).json({ error: 'Badge data is not configured.' });
      const badgeId = String(req.params.badgeId || '').toLowerCase();
      if (!BADGE_ID_PATTERN.test(badgeId)) {
        return res.status(400).json({ error: 'A valid badge ID is required.' });
      }

      let fields;
      try {
        fields = normalizeBadgeFields(req.body);
      } catch (error) {
        return res.status(400).json({ error: error.message });
      }
      const objectId = new ObjectId(badgeId);
      const currentBadge = await badges.findOne({ _id: objectId });
      if (!currentBadge) return res.status(404).json({ error: 'Badge was not found.' });
      if (req.body?.emoji === undefined) {
        fields.emoji = typeof currentBadge.emoji === 'string' ? currentBadge.emoji : '';
      }
      const currentImageKey = isBadgeImageKey(badgeId, currentBadge.imageKey)
        ? currentBadge.imageKey
        : null;
      const nameChanged = fields.nameNormalized !== currentBadge.nameNormalized;
      let nextImageKey = currentImageKey;
      let moveImage = Boolean(currentImageKey && nameChanged);
      if (moveImage && !badgeImageStorage) {
        return res.status(503).json({
          error: 'Configure R2 credentials before renaming a badge with artwork.'
        });
      }
      if (moveImage) {
        try {
          const contentType = await badgeImageStorage.getContentType({
            badgeId,
            imageKey: currentImageKey
          });
          nextImageKey = getBadgeImageKey(fields.name, contentType);
          moveImage = nextImageKey !== currentImageKey;
          if (moveImage) {
            await badgeImageStorage.copy({
              badgeId,
              sourceKey: currentImageKey,
              destinationKey: nextImageKey
            });
          }
        } catch (error) {
          console.error('Badge artwork could not be copied during rename:', error);
          return res.status(502).json({
            error: 'Badge artwork could not be moved, so the badge name was not changed.'
          });
        }
      }
      const updatedAt = new Date();
      let result;
      try {
        result = await badges.updateOne({ _id: objectId }, {
          $set: {
            ...fields,
            ...(moveImage ? { imageKey: nextImageKey } : {}),
            updatedAt,
            updatedBy: {
              discordId: session.user.discordId || '',
              username: session.user.username
            }
          }
        });
      } catch (error) {
        if (moveImage) {
          try {
            await badgeImageStorage.delete({ badgeId, imageKey: nextImageKey });
          } catch (cleanupError) {
            console.error('Copied badge artwork cleanup failed after badge update error:', cleanupError);
          }
        }
        if (error?.code === 11000) {
          return res.status(409).json({ error: 'A badge with that name already exists.' });
        }
        throw error;
      }
      if (!result.matchedCount) {
        if (moveImage) {
          try {
            await badgeImageStorage.delete({ badgeId, imageKey: nextImageKey });
          } catch (cleanupError) {
            console.error('Copied badge artwork cleanup failed after badge disappeared:', cleanupError);
          }
        }
        return res.status(404).json({ error: 'Badge was not found.' });
      }
      let artworkCleanupPending = false;
      if (moveImage) {
        try {
          await badgeImageStorage.delete({ badgeId, imageKey: currentImageKey });
        } catch (error) {
          artworkCleanupPending = true;
          console.error('Badge was renamed, but its previous R2 image key could not be removed:', error);
        }
      }
      const badge = await badges.findOne({ _id: objectId });
      const auditLogged = await recordBadgeAudit(session.user, 'badge-update', badgeId, {
        name: badge.name
      });
      noStore(res);
      return res.status(200).json({
        badge: serializeBadge(badge, adminPublicOrigin),
        auditLogged,
        ...(artworkCleanupPending
          ? { artworkCleanupWarning: 'Badge was renamed, but the previous R2 image object remains.' }
          : {})
      });
    } catch (error) {
      return sendError(res, error, 'Team App badge update failed:');
    }
  });

  app.delete('/api/badges/:badgeId', limited(10), async (req, res) => {
    let imageRemoved = false;
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!badges || !audit || !mongoClient || typeof mongoClient.startSession !== 'function') {
        return res.status(503).json({ error: 'Badge deletion is not configured.' });
      }
      const badgeId = String(req.params.badgeId || '').toLowerCase();
      if (!BADGE_ID_PATTERN.test(badgeId)) {
        return res.status(400).json({ error: 'A valid badge ID is required.' });
      }
      const objectId = new ObjectId(badgeId);
      const badge = await badges.findOne({ _id: objectId });
      if (!badge) return res.status(404).json({ error: 'Badge was not found.' });

      if (isBadgeImageKey(badgeId, badge.imageKey)) {
        if (!badgeImageStorage) {
          return res.status(503).json({
            error: 'Configure R2 credentials before deleting a badge with artwork.'
          });
        }
        await badgeImageStorage.delete({ badgeId, imageKey: badge.imageKey });
        imageRemoved = true;
      }

      const mongoSession = mongoClient.startSession();
      let deleted = false;
      try {
        deleted = await mongoSession.withTransaction(async () => {
          const result = await badges.deleteOne({ _id: objectId }, { session: mongoSession });
          if (!result.deletedCount) return false;
          await audit.deleteMany({ username: `badge:${badgeId}` }, { session: mongoSession });
          await audit.insertOne(withPermanentAuditTimestamp({
            actor: 'team-app',
            actorUsername: session.user.username,
            actorDiscordId: session.user.discordId || null,
            action: 'badge-delete',
            username: `badge:${badgeId}`,
            at: new Date(),
            details: {
              name: badge.name,
              holderCount: Array.isArray(badge.holders) ? badge.holders.length : 0
            }
          }), { session: mongoSession });
          return true;
        });
      } finally {
        await mongoSession.endSession();
      }
      if (!deleted) return res.status(404).json({ error: 'Badge was not found.' });

      noStore(res);
      return res.status(200).json({ deleted: true });
    } catch (error) {
      if (imageRemoved) {
        console.error('Badge deletion failed after its image was removed:', error);
        return res.status(500).json({
          error: 'Badge artwork was deleted, but its badge and holder records could not be removed. Retry deletion.'
        });
      }
      return sendError(res, error, 'Team App badge deletion failed:');
    }
  });

  const parseBadgeImageBody = express.raw({
    type: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
    limit: BADGE_IMAGE_MAX_BYTES
  });
  app.post('/api/badges/:badgeId/image', limited(5), (req, res, next) => {
    parseBadgeImageBody(req, res, (error) => {
      if (!error) return next();
      if (error.status === 413 || error.type === 'entity.too.large') {
        return res.status(413).json({ error: 'Badge images must be 3 MB or smaller.' });
      }
      console.error('Badge image request body parsing failed:', error);
      return res.status(400).json({ error: 'Badge image request could not be read.' });
    });
  }, async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!badges) return res.status(503).json({ error: 'Badge data is not configured.' });
      if (!badgeImageStorage) {
        return res.status(503).json({
          error: 'Configure R2 credentials for badge image storage.'
        });
      }
      const badgeId = String(req.params.badgeId || '').toLowerCase();
      if (!BADGE_ID_PATTERN.test(badgeId)) {
        return res.status(400).json({ error: 'A valid badge ID is required.' });
      }
      const contentType = String(req.get('Content-Type') || '')
        .split(';')[0].trim().toLowerCase();
      if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(contentType)) {
        return res.status(415).json({ error: 'Upload a PNG, JPEG, GIF, or WebP image.' });
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return res.status(400).json({ error: 'Select a non-empty image file.' });
      }
      if (req.body.length > BADGE_IMAGE_MAX_BYTES) {
        return res.status(413).json({ error: 'Badge images must be 3 MB or smaller.' });
      }
      if (detectBadgeImageContentType(req.body) !== contentType) {
        return res.status(415).json({ error: 'Upload a valid PNG, JPEG, GIF, or WebP image.' });
      }
      const objectId = new ObjectId(badgeId);
      const badge = await badges.findOne({ _id: objectId });
      if (!badge) {
        return res.status(404).json({ error: 'Badge was not found.' });
      }

      try {
        await badgeImageStorage.upload({
          badgeId,
          badgeName: badge.name,
          contentType,
          body: req.body
        });
      } catch (error) {
        console.error('R2 badge image upload failed:', error);
        return res.status(502).json({
          error: error.message || 'R2 badge image upload failed.'
        });
      }
      const imageUpdatedAt = new Date();
      const imageKey = getBadgeImageKey(badge.name, contentType);
      let result;
      try {
        result = await badges.updateOne({ _id: objectId }, {
          $set: {
            imageKey,
            imageUpdatedAt,
            updatedAt: imageUpdatedAt,
            updatedBy: {
              discordId: session.user.discordId || '',
              username: session.user.username
            }
          }
        });
      } catch (error) {
        if (isBadgeImageKey(badgeId, badge.imageKey) && badge.imageKey !== imageKey) {
          try {
            await badgeImageStorage.delete({ badgeId, imageKey });
          } catch (cleanupError) {
            console.error('New badge artwork cleanup failed after database update error:', cleanupError);
          }
        }
        throw error;
      }
      if (!result.matchedCount) {
        if (isBadgeImageKey(badgeId, badge.imageKey) && badge.imageKey !== imageKey) {
          try {
            await badgeImageStorage.delete({ badgeId, imageKey });
          } catch (cleanupError) {
            console.error('New badge artwork cleanup failed after badge disappeared:', cleanupError);
          }
        }
        return res.status(404).json({ error: 'Badge was removed during image upload.' });
      }
      let artworkCleanupPending = false;
      if (isBadgeImageKey(badgeId, badge.imageKey) && badge.imageKey !== imageKey) {
        try {
          await badgeImageStorage.delete({ badgeId, imageKey: badge.imageKey });
        } catch (error) {
          artworkCleanupPending = true;
          console.error('Badge artwork was replaced, but its previous R2 image key could not be removed:', error);
        }
      }
      const updatedBadge = await badges.findOne({ _id: objectId });
      const auditLogged = await recordBadgeAudit(session.user, 'badge-image-upload', badgeId, {
        contentType,
        sizeBytes: req.body.length
      });
      noStore(res);
      return res.status(200).json({
        badge: serializeBadge(updatedBadge, adminPublicOrigin),
        auditLogged,
        ...(artworkCleanupPending
          ? { artworkCleanupWarning: 'New artwork was saved, but the previous R2 image object remains.' }
          : {})
      });
    } catch (error) {
      return sendError(res, error, 'Team App badge image update failed:');
    }
  });

  app.post('/api/badges/:badgeId/holders', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!badges || !members) {
        return res.status(503).json({ error: 'Badge member assignment is not configured.' });
      }
      const badgeId = String(req.params.badgeId || '').toLowerCase();
      const discordId = typeof req.body?.discordId === 'string'
        ? req.body.discordId.trim()
        : '';
      if (!BADGE_ID_PATTERN.test(badgeId) || !MEMBER_ID_PATTERN.test(discordId)) {
        return res.status(400).json({ error: 'Select a valid badge and member.' });
      }
      const objectId = new ObjectId(badgeId);
      const badge = await badges.findOne({ _id: objectId });
      if (!badge) return res.status(404).json({ error: 'Badge was not found.' });
      if (badge.active === false) {
        return res.status(409).json({ error: 'Archived badges cannot be awarded. Restore the badge first.' });
      }
      if ((Array.isArray(badge.holders) ? badge.holders : [])
        .some((holder) => holder.discordId === discordId)) {
        return res.status(409).json({ error: 'That member already has this badge.' });
      }
      if ((Array.isArray(badge.holders) ? badge.holders.length : 0) >= BADGE_HOLDER_LIMIT) {
        return res.status(409).json({ error: 'This badge has reached its 1,000-holder limit.' });
      }
      const profile = await members.findOne({ _id: discordId }) ||
        await members.findOne({ discordId });
      if (!profile) {
        return res.status(400).json({ error: 'That Discord ID is not in the Hoedown member roster.' });
      }
      const holder = {
        discordId,
        displayName: String(profile.nickname || profile.username || discordId).trim(),
        username: String(profile.username || '').trim(),
        awardedAt: new Date(),
        awardedBy: {
          discordId: session.user.discordId || '',
          username: session.user.username
        }
      };
      const result = await badges.updateOne({
        _id: objectId,
        'holders.discordId': { $ne: discordId },
        $expr: {
          $lt: [{ $size: { $ifNull: ['$holders', []] } }, BADGE_HOLDER_LIMIT]
        }
      }, {
        $push: { holders: holder },
        $set: { updatedAt: holder.awardedAt }
      });
      if (!result.matchedCount) {
        return res.status(409).json({
          error: 'The badge was already awarded or has reached its 1,000-holder limit. Refresh and try again.'
        });
      }
      const updatedBadge = await badges.findOne({ _id: objectId });
      let badgeDisplayWarning = null;
      if (badge.emoji && !profile.badgeDisplayId && profile.badgeDisplayCleared !== true) {
        const ownedBadges = await badges.find({ 'holders.discordId': discordId }).toArray();
        const firstBadgeWithEmoji = firstOwnedEmojiBadge(ownedBadges, discordId);
        if (firstBadgeWithEmoji) {
          const displayBadgeId = firstBadgeWithEmoji._id.toString();
          const baseNickname = String(profile.nickname || profile.username || discordId).trim();
          const selection = await members.updateOne(
            {
              _id: profile._id,
              badgeDisplayId: { $exists: false },
              badgeDisplayCleared: { $ne: true }
            },
            {
              $set: { badgeDisplayId: displayBadgeId, badgeDisplayBaseNickname: baseNickname },
              $unset: { badgeDisplayCleared: '' }
            }
          );
          if (selection.matchedCount) {
            const prefix = firstBadgeWithEmoji.emoji;
            const nickname = baseNickname.startsWith(prefix)
              ? baseNickname
              : `${prefix}${baseNickname}`;
            if (nickname.length > MEMBER_FIELD_LIMITS.nickname) {
              badgeDisplayWarning =
                'The member name is too long to add the badge emoji (32-character nickname limit).';
            } else if (typeof updateDiscordNickname !== 'function') {
              badgeDisplayWarning =
                'The badge was awarded, but Discord nickname updates are not configured.';
            } else {
              try {
                await updateDiscordNickname(discordId, nickname);
              } catch (error) {
                console.error('Discord nickname update failed while applying badge emoji:', error);
                badgeDisplayWarning =
                  'The badge was awarded, but its emoji could not be added to the Discord nickname.';
              }
              if (!badgeDisplayWarning) {
                try {
                  const nicknameUpdate = await members.updateOne(
                    { _id: profile._id },
                    { $set: { nickname } }
                  );
                  if (!nicknameUpdate.matchedCount) {
                    badgeDisplayWarning =
                      'The badge was awarded and the Discord nickname updated, but the roster profile could not be saved.';
                  }
                } catch (error) {
                  console.error('Discord nickname was updated, but the member roster update failed:', error);
                  badgeDisplayWarning =
                    'The badge was awarded and the Discord nickname updated, but the roster profile could not be saved.';
                }
              }
            }
          }
        }
      }
      const auditLogged = await recordBadgeAudit(session.user, 'badge-award', badgeId, {
        discordId,
        displayName: holder.displayName
      });
      noStore(res);
      return res.status(200).json({
        badge: serializeBadge(updatedBadge, adminPublicOrigin),
        auditLogged,
        ...(badgeDisplayWarning ? { badgeDisplayWarning } : {})
      });
    } catch (error) {
      return sendError(res, error, 'Team App badge assignment failed:');
    }
  });

  app.delete('/api/badges/:badgeId/holders/:discordId', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!badges) return res.status(503).json({ error: 'Badge data is not configured.' });
      if (!members) return res.status(503).json({ error: 'Member data is not configured.' });
      const badgeId = String(req.params.badgeId || '').toLowerCase();
      const discordId = String(req.params.discordId || '');
      if (!BADGE_ID_PATTERN.test(badgeId) || !MEMBER_ID_PATTERN.test(discordId)) {
        return res.status(400).json({ error: 'A valid badge and member are required.' });
      }
      const objectId = new ObjectId(badgeId);
      const currentBadge = await badges.findOne({ _id: objectId });
      if (!currentBadge) return res.status(404).json({ error: 'Badge was not found.' });
      if (!Array.isArray(currentBadge.holders) ||
          !currentBadge.holders.some((holder) => holder.discordId === discordId)) {
        return res.status(404).json({ error: 'That member does not have this badge.' });
      }

      const member = await members.findOne({ _id: discordId });
      const isDisplayedBadge = member?.badgeDisplayId === badgeId;
      let baseNickname = '';
      let nextDisplayBadge = null;
      let nickname = '';
      let badgeDisplayWarning = null;
      if (isDisplayedBadge) {
        baseNickname = typeof member.badgeDisplayBaseNickname === 'string'
          ? member.badgeDisplayBaseNickname
          : String(member.nickname || member.username || discordId).trim();
        if (typeof member.badgeDisplayBaseNickname !== 'string' && currentBadge.emoji) {
          for (const prefix of [`${currentBadge.emoji} `, currentBadge.emoji]) {
            if (baseNickname.startsWith(prefix)) {
              baseNickname = baseNickname.slice(prefix.length);
              break;
            }
          }
        }
        const remainingBadges = await badges.find({
          'holders.discordId': discordId,
          _id: { $ne: objectId }
        }).toArray();
        nextDisplayBadge = firstOwnedEmojiBadge(remainingBadges, discordId);
        if (nextDisplayBadge &&
            `${nextDisplayBadge.emoji}${baseNickname}`.length > MEMBER_FIELD_LIMITS.nickname) {
          nextDisplayBadge = null;
          badgeDisplayWarning =
            'The selected badge was removed, but the next earned badge could not fit within Discord’s 32-character nickname limit.';
        }
        nickname = nextDisplayBadge
          ? `${nextDisplayBadge.emoji}${baseNickname}`
          : baseNickname;
        if (typeof updateDiscordNickname !== 'function') {
          return res.status(503).json({ error: 'Discord nickname updates are not configured.' });
        }
        try {
          await updateDiscordNickname(discordId, nickname);
        } catch (error) {
          console.error('Discord nickname update failed while removing a displayed badge:', error);
          return res.status(502).json({
            error: 'Could not update the Discord nickname after removing the badge. The badge was not removed.'
          });
        }
      }

      const result = await badges.updateOne({
        _id: objectId,
        'holders.discordId': discordId
      }, {
        $pull: { holders: { discordId } },
        $set: { updatedAt: new Date() }
      });
      if (!result.matchedCount) {
        if (isDisplayedBadge && member.nickname !== nickname) {
          try {
            await updateDiscordNickname(discordId, member.nickname || '');
          } catch (error) {
            console.error('Discord nickname rollback failed after badge removal race:', error);
          }
        }
        return res.status(404).json({ error: 'That member does not have this badge.' });
      }
      if (isDisplayedBadge) {
        const memberUpdate = nextDisplayBadge
          ? await members.updateOne({ _id: discordId }, {
            $set: {
              nickname,
              badgeDisplayId: nextDisplayBadge._id.toString(),
              badgeDisplayBaseNickname: baseNickname
            },
            $unset: { badgeDisplayCleared: '' }
          })
          : await members.updateOne({ _id: discordId }, {
            $set: { nickname },
            $unset: {
              badgeDisplayId: '',
              badgeDisplayBaseNickname: '',
              badgeDisplayCleared: ''
            }
          });
        if (!memberUpdate.matchedCount) {
          return res.status(500).json({
            error: 'The badge was removed and the Discord nickname was updated, but the member profile could not be updated.'
          });
        }
      }
      const badge = await badges.findOne({ _id: objectId });
      const auditLogged = await recordBadgeAudit(session.user, 'badge-revoke', badgeId, {
        discordId
      });
      noStore(res);
      return res.status(200).json({
        badge: serializeBadge(badge, adminPublicOrigin),
        auditLogged,
        ...(badgeDisplayWarning ? { badgeDisplayWarning } : {})
      });
    } catch (error) {
      return sendError(res, error, 'Team App badge removal failed:');
    }
  });

  app.patch('/api/badges/:badgeId/status', limited(20), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!badges) return res.status(503).json({ error: 'Badge data is not configured.' });
      const badgeId = String(req.params.badgeId || '').toLowerCase();
      if (!BADGE_ID_PATTERN.test(badgeId)) {
        return res.status(400).json({ error: 'A valid badge ID is required.' });
      }
      if (typeof req.body?.active !== 'boolean') {
        return res.status(400).json({ error: 'Badge status must be active or archived.' });
      }
      const objectId = new ObjectId(badgeId);
      const badge = await badges.findOne({ _id: objectId });
      if (!badge) return res.status(404).json({ error: 'Badge was not found.' });
      const active = req.body.active;
      const updatedAt = new Date();
      const update = {
        $set: {
          active,
          updatedAt,
          statusChangedAt: updatedAt,
          statusChangedBy: {
            discordId: session.user.discordId || '',
            username: session.user.username
          }
        }
      };
      if (active) {
        update.$unset = { archivedAt: '', archivedBy: '' };
      } else {
        update.$set.archivedAt = updatedAt;
        update.$set.archivedBy = {
          discordId: session.user.discordId || '',
          username: session.user.username
        };
      }
      await badges.updateOne({ _id: objectId }, update);
      const updatedBadge = await badges.findOne({ _id: objectId });
      const auditLogged = await recordBadgeAudit(
        session.user,
        active ? 'badge-restore' : 'badge-archive',
        badgeId,
        {
        name: badge.name,
          holderCount: Array.isArray(badge.holders) ? badge.holders.length : 0
        }
      );
      noStore(res);
      return res.status(200).json({
        badge: serializeBadge(updatedBadge, adminPublicOrigin),
        auditLogged
      });
    } catch (error) {
      return sendError(res, error, 'Team App badge status change failed:');
    }
  });

  app.get('/api/bingo/cards', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!bingoCardSuggestions || !bingoCardDenials || !bingoCardDelays || !memberBingoPrompts) {
        return res.status(503).json({ error: 'Bingo card management is not configured.' });
      }
      const [suggestions, denials, delays, prompts] = await Promise.all([
        bingoCardSuggestions.find({}).sort({ submittedAt: -1, _id: -1 }).toArray(),
        bingoCardDenials.find({}).sort({ reviewedAt: -1, _id: -1 }).toArray(),
        bingoCardDelays.find({}).sort({ reviewedAt: -1, _id: -1 }).toArray(),
        memberBingoPrompts.find({}).toArray()
      ]);
      const newestFirst = (left, right, field) =>
        (right[field] instanceof Date ? right[field].getTime() : 0) -
        (left[field] instanceof Date ? left[field].getTime() : 0);
      noStore(res);
      return res.status(200).json({
        suggestions: suggestions
          .sort((left, right) => newestFirst(left, right, 'submittedAt'))
          .map(serializeBingoSubmission),
        denials: denials
          .sort((left, right) => newestFirst(left, right, 'reviewedAt'))
          .map(serializeBingoSubmission),
        delays: delays
          .sort((left, right) => newestFirst(left, right, 'reviewedAt'))
          .map(serializeBingoSubmission),
        prompts: prompts
          .sort((left, right) => {
            const leftNumber = /^prompt-(\d+)$/i.exec(left.normalizedText || '');
            const rightNumber = /^prompt-(\d+)$/i.exec(right.normalizedText || '');
            return (leftNumber ? Number(leftNumber[1]) : Number.MAX_SAFE_INTEGER) -
              (rightNumber ? Number(rightNumber[1]) : Number.MAX_SAFE_INTEGER);
          })
          .map(serializeBingoPrompt)
      });
    } catch (error) {
      return sendError(res, error, 'Bingo card management lookup failed:');
    }
  });

  app.post('/api/bingo/suggestions/:suggestionId/review', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!bingoCardSuggestions || !bingoCardDenials || !bingoCardDelays || !memberBingoPrompts) {
        return res.status(503).json({ error: 'Bingo card management is not configured.' });
      }
      const suggestionId = String(req.params.suggestionId || '').toLowerCase();
      if (!/^[\da-f]{24}$/.test(suggestionId)) {
        return res.status(400).json({ error: 'A valid Bingo suggestion ID is required.' });
      }
      const decision = req.body?.decision;
      if (!['approve', 'deny', 'delay'].includes(decision)) {
        return res.status(400).json({ error: 'Choose approve, deny, or delay.' });
      }
      const reviewedAt = new Date();
      const reviewedBy = {
        discordId: session.user.discordId || '',
        username: session.user.username
      };
      const result = await withMongoTransaction(mongoClient, async (mongoSession) => {
        const objectId = new ObjectId(suggestionId);
        const suggestion = await bingoCardSuggestions.findOne(
          { _id: objectId },
          { session: mongoSession }
        );
        if (!suggestion) return null;

        let promptNormalizedText = null;
        if (decision === 'approve') {
          const promptNumber = await getNextBingoPromptNumber(memberBingoPrompts, mongoSession);
          promptNormalizedText = `prompt-${promptNumber}`;
          await memberBingoPrompts.insertOne({
            normalizedText: promptNormalizedText,
            text: normalizeBingoPromptText(suggestion.suggestion),
            active: true,
            createdAt: reviewedAt,
            updatedAt: reviewedAt,
            createdBy: reviewedBy,
            updatedBy: reviewedBy,
            sourceSuggestionId: objectId
          }, { session: mongoSession });
        } else {
          const archive = {
            ...suggestion,
            decision,
            reviewedAt,
            reviewedBy
          };
          if (decision === 'deny') {
            await bingoCardDenials.insertOne(archive, { session: mongoSession });
          } else {
            await bingoCardDelays.insertOne(archive, { session: mongoSession });
          }
        }

        const deleted = await bingoCardSuggestions.deleteOne(
          { _id: objectId },
          { session: mongoSession }
        );
        if (deleted.deletedCount !== 1) {
          throw new Error('Bingo suggestion changed before it could be reviewed.');
        }
        return { decision, promptNormalizedText };
      });
      if (!result) return res.status(404).json({ error: 'Bingo suggestion was not found.' });
      noStore(res);
      return res.status(200).json(result);
    } catch (error) {
      if (error?.code === 11000) {
        return res.status(409).json({ error: 'The next Bingo prompt number is already in use. Try again.' });
      }
      return sendError(res, error, 'Bingo suggestion review failed:');
    }
  });

  app.post('/api/bingo/prompts', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!memberBingoPrompts) {
        return res.status(503).json({ error: 'Bingo prompts are not configured.' });
      }
      let text;
      try {
        text = normalizeBingoPromptText(req.body?.text);
      } catch (error) {
        return res.status(400).json({ error: error.message });
      }
      const now = new Date();
      const actor = {
        discordId: session.user.discordId || '',
        username: session.user.username
      };
      const prompt = await withMongoTransaction(mongoClient, async (mongoSession) => {
        const promptNumber = await getNextBingoPromptNumber(memberBingoPrompts, mongoSession);
        const document = {
          normalizedText: `prompt-${promptNumber}`,
          text,
          active: true,
          createdAt: now,
          updatedAt: now,
          createdBy: actor,
          updatedBy: actor
        };
        const result = await memberBingoPrompts.insertOne(document, { session: mongoSession });
        return { ...document, _id: result.insertedId };
      });
      noStore(res);
      return res.status(201).json({ prompt: serializeBingoPrompt(prompt) });
    } catch (error) {
      if (error?.code === 11000) {
        return res.status(409).json({ error: 'The next Bingo prompt number is already in use. Try again.' });
      }
      return sendError(res, error, 'Bingo prompt creation failed:');
    }
  });

  app.patch('/api/bingo/prompts/:promptId', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!memberBingoPrompts) {
        return res.status(503).json({ error: 'Bingo prompts are not configured.' });
      }
      const promptId = String(req.params.promptId || '').toLowerCase();
      if (!/^[\da-f]{24}$/.test(promptId)) {
        return res.status(400).json({ error: 'A valid Bingo prompt ID is required.' });
      }
      if (typeof req.body?.active !== 'boolean') {
        return res.status(400).json({ error: 'Bingo prompt status must be active or inactive.' });
      }
      let text;
      try {
        text = normalizeBingoPromptText(req.body.text);
      } catch (error) {
        return res.status(400).json({ error: error.message });
      }
      const objectId = new ObjectId(promptId);
      const updatedAt = new Date();
      const updated = await memberBingoPrompts.updateOne(
        { _id: objectId },
        {
          $set: {
            text,
            active: req.body.active,
            updatedAt,
            updatedBy: {
              discordId: session.user.discordId || '',
              username: session.user.username
            }
          }
        }
      );
      if (!updated.matchedCount) return res.status(404).json({ error: 'Bingo prompt was not found.' });
      const prompt = await memberBingoPrompts.findOne({ _id: objectId });
      noStore(res);
      return res.status(200).json({ prompt: serializeBingoPrompt(prompt) });
    } catch (error) {
      return sendError(res, error, 'Bingo prompt update failed:');
    }
  });

  app.delete('/api/bingo/prompts/:promptId', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!memberBingoPrompts) {
        return res.status(503).json({ error: 'Bingo prompts are not configured.' });
      }
      const promptId = String(req.params.promptId || '').toLowerCase();
      if (!/^[\da-f]{24}$/.test(promptId)) {
        return res.status(400).json({ error: 'A valid Bingo prompt ID is required.' });
      }
      const deleted = await memberBingoPrompts.deleteOne({ _id: new ObjectId(promptId) });
      if (!deleted.deletedCount) return res.status(404).json({ error: 'Bingo prompt was not found.' });
      noStore(res);
      return res.status(200).json({ deleted: true });
    } catch (error) {
      return sendError(res, error, 'Bingo prompt deletion failed:');
    }
  });

  app.get('/api/members', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!members) return res.status(503).json({ error: 'Member data is not configured.' });

      const profiles = await members.find({}, {
        projection: {
          _id: 1,
          discordId: 1,
          username: 1,
          nickname: 1,
          region: 1,
          steamId: 1,
          streamLink: 1
        }
      }).sort({ username: 1 }).limit(5001).toArray();
      const visibleProfiles = profiles.slice(0, 5000);
      const visibleMemberIds = visibleProfiles
        .map((profile) => String(profile.discordId || profile._id || ''))
        .filter((discordId) => MEMBER_ID_PATTERN.test(discordId));
      const linkedAccounts = memberAccounts && visibleMemberIds.length
        ? await memberAccounts.find({ discordId: { $in: visibleMemberIds } }, {
          projection: { _id: 1, discordId: 1 }
        }).toArray()
        : [];
      const accountIds = linkedAccounts.map((account) => account._id);
      const [ticTacToeRecords, bingoWins] = await Promise.all([
        loadTicTacToeRecordsForAccounts(accountIds),
        loadBingoWins(accountIds)
      ]);
      const gameRecordsByDiscordId = new Map(visibleMemberIds.map((discordId) => [
        discordId,
        {
          tictactoe: { wins: 0, losses: 0, ties: 0 },
          bingo: { wins: 0 }
        }
      ]));
      for (const account of linkedAccounts) {
        const gameRecords = gameRecordsByDiscordId.get(String(account.discordId));
        if (!gameRecords) continue;
        const accountId = String(account._id);
        const ticTacToeRecord = ticTacToeRecords.get(accountId);
        if (ticTacToeRecord) {
          gameRecords.tictactoe.wins += ticTacToeRecord.wins;
          gameRecords.tictactoe.losses += ticTacToeRecord.losses;
          gameRecords.tictactoe.ties += ticTacToeRecord.ties;
        }
        gameRecords.bingo.wins += bingoWins.get(accountId) || 0;
      }
      let incomingInvites = [];
      let outgoingInvites = [];
      if (invites && visibleMemberIds.length) {
        await ensureInviteIndexes(invites);
        const inviteProjection = {
          requestedByDiscordId: 1,
          requestedByUsername: 1,
          joinedMemberDiscordId: 1,
          joinedMemberUsername: 1,
          joinedAt: 1,
          matchedAt: 1,
          createdAt: 1
        };
        [incomingInvites, outgoingInvites] = await Promise.all([
          invites.find({
            joinedMemberDiscordId: { $in: visibleMemberIds }
          }, {
            projection: inviteProjection
          }).toArray(),
          invites.find({
            requestedByDiscordId: { $in: visibleMemberIds },
            joinedMemberDiscordId: { $exists: true }
          }, {
            projection: inviteProjection
          }).toArray()
        ]);
      }
      let memberJoinRecords = [];
      if (memberJoinHistory && visibleMemberIds.length) {
        await ensureMemberJoinHistoryCollectionIndexes(memberJoinHistory);
        const joinFilter = { discordId: { $in: visibleMemberIds } };
        if (typeof discordGuildId === 'string' && MEMBER_ID_PATTERN.test(discordGuildId)) {
          joinFilter.guildId = discordGuildId;
        }
        memberJoinRecords = await memberJoinHistory.find(joinFilter, {
          projection: { discordId: 1, joinedAt: 1 }
        }).toArray();
      }
      const visibleProfilesById = new Map(visibleProfiles.map((profile) => [
        String(profile.discordId || profile._id || ''),
        profile
      ]));
      const inviteMember = (discordId, fallbackUsername) => {
        const id = String(discordId || '');
        const profile = visibleProfilesById.get(id);
        return {
          discordId: id,
          username: profile?.username || fallbackUsername || '',
          nickname: profile?.nickname || ''
        };
      };
      const inviteTimestamp = (invite) => {
        for (const value of [invite.joinedAt, invite.matchedAt, invite.createdAt]) {
          if (value instanceof Date && Number.isFinite(value.getTime())) return value.getTime();
        }
        return 0;
      };
      const latestInviteByMember = new Map();
      const invitedMembersByInviter = new Map();
      const allAttributedInvites = new Map();
      for (const invite of [...incomingInvites, ...outgoingInvites]) {
        if (typeof invite.joinedMemberDiscordId !== 'string' ||
            !MEMBER_ID_PATTERN.test(invite.joinedMemberDiscordId) ||
            typeof invite.requestedByDiscordId !== 'string' ||
            !MEMBER_ID_PATTERN.test(invite.requestedByDiscordId)) {
          continue;
        }
        const inviteKey = `${invite.requestedByDiscordId}:${invite.joinedMemberDiscordId}`;
        const existingInvite = allAttributedInvites.get(inviteKey);
        if (!existingInvite || inviteTimestamp(invite) >= inviteTimestamp(existingInvite)) {
          allAttributedInvites.set(inviteKey, invite);
        }
        const latestInvite = latestInviteByMember.get(invite.joinedMemberDiscordId);
        if (!latestInvite || inviteTimestamp(invite) >= inviteTimestamp(latestInvite)) {
          latestInviteByMember.set(invite.joinedMemberDiscordId, invite);
        }
      }
      for (const invite of allAttributedInvites.values()) {
        const inviterId = invite.requestedByDiscordId;
        let invitedMembers = invitedMembersByInviter.get(inviterId);
        if (!invitedMembers) {
          invitedMembers = new Map();
          invitedMembersByInviter.set(inviterId, invitedMembers);
        }
        invitedMembers.set(
          invite.joinedMemberDiscordId,
          inviteMember(invite.joinedMemberDiscordId, invite.joinedMemberUsername)
        );
      }
      const joinedAtByMember = new Map();
      for (const record of memberJoinRecords) {
        const joinedAt = record.joinedAt;
        if (typeof record.discordId !== 'string' ||
            !MEMBER_ID_PATTERN.test(record.discordId) ||
            !(joinedAt instanceof Date) ||
            !Number.isFinite(joinedAt.getTime())) {
          continue;
        }
        const currentJoinedAt = joinedAtByMember.get(record.discordId);
        if (!currentJoinedAt || joinedAt > currentJoinedAt) {
          joinedAtByMember.set(record.discordId, joinedAt);
        }
      }
      const serializedMembers = visibleProfiles.map((profile) => {
        const member = serializeMember(profile);
        const invite = latestInviteByMember.get(member.discordId);
        const invitedById = invite?.requestedByDiscordId;
        const invited = invitedMembersByInviter.get(member.discordId);
        return {
          ...member,
          joinedAt: joinedAtByMember.get(member.discordId)?.toISOString() || null,
          gameRecords: gameRecordsByDiscordId.get(member.discordId) || {
            tictactoe: { wins: 0, losses: 0, ties: 0 },
            bingo: { wins: 0 }
          },
          invitedBy: invitedById
            ? inviteMember(invitedById, invite.requestedByUsername)
            : null,
          invited: invited ? [...invited.values()] : []
        };
      });
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        members: serializedMembers,
        truncated: profiles.length > 5000
      });
    } catch (error) {
      return sendError(res, error, 'Member list lookup failed:');
    }
  });

  app.get('/api/members/:discordId/bingo-cards', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      const discordId = String(req.params.discordId || '');
      if (!MEMBER_ID_PATTERN.test(discordId)) {
        return res.status(400).json({ error: 'A valid Discord ID is required.' });
      }
      if (!members || !memberBingoCardHistory) {
        return res.status(503).json({ error: 'Bingo card history is not configured.' });
      }
      const profile = await members.findOne({ discordId }) ||
        await members.findOne({ _id: discordId });
      if (!profile) return res.status(404).json({ error: 'Member was not found.' });

      const offsetText = req.query.offset;
      const offset = offsetText === undefined ? 0 : Number(offsetText);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) {
        return res.status(400).json({ error: 'Bingo card history offset is invalid.' });
      }
      const pageSize = 25;
      const records = await memberBingoCardHistory.find({ discordId }, {
        projection: {
          cardGeneration: 1,
          cells: 1,
          marks: 1,
          markedAt: 1,
          outcome: 1,
          winningLine: 1,
          cardCreatedAt: 1,
          completedAt: 1,
          elapsedMs: 1
        }
      }).sort({ completedAt: -1, _id: -1 }).skip(offset).limit(pageSize + 1).toArray();
      const hasMore = records.length > pageSize;
      const cards = records.slice(0, pageSize).map((record) => ({
        cardGeneration: record.cardGeneration,
        cells: record.cells,
        marks: record.marks,
        markedAt: record.markedAt,
        outcome: record.outcome,
        winningLine: record.winningLine,
        cardCreatedAt: record.cardCreatedAt instanceof Date
          ? record.cardCreatedAt.toISOString()
          : null,
        completedAt: record.completedAt instanceof Date
          ? record.completedAt.toISOString()
          : null,
        elapsedMs: record.elapsedMs
      }));
      noStore(res);
      return res.status(200).json({ cards, hasMore, nextOffset: offset + cards.length });
    } catch (error) {
      return sendError(res, error, 'Bingo card history lookup failed:');
    }
  });

  app.get('/api/avoids', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!avoids || !members) {
        return res.status(503).json({ error: 'Avoid data is not configured.' });
      }

      const [documents, profiles] = await Promise.all([
        avoids.find({}, { projection: { _id: 1, name: 1, avoids: 1 } }).toArray(),
        members.find({}, {
          projection: { _id: 1, discordId: 1, username: 1, nickname: 1 }
        }).toArray()
      ]);
      const profilesById = new Map(profiles.map((profile) => [
        String(profile.discordId || profile._id || ''),
        profile
      ]));
      const pairs = [];
      for (const document of documents) {
        const avoiderDiscordId = String(document._id || document.discordId || '');
        if (!avoiderDiscordId || !Array.isArray(document.avoids)) continue;
        const avoiderProfile = profilesById.get(avoiderDiscordId);
        const avoiderNickname = typeof avoiderProfile?.nickname === 'string'
          ? avoiderProfile.nickname
          : '';
        const avoiderUsername = typeof avoiderProfile?.username === 'string' && avoiderProfile.username
          ? avoiderProfile.username
          : typeof document.name === 'string' ? document.name : '';
        const avoiderName = avoiderNickname || avoiderUsername || avoiderDiscordId;

        for (const avoided of document.avoids) {
          const avoidedDiscordId = typeof avoided === 'string'
            ? avoided
            : String(avoided?.discordId || '');
          if (!avoidedDiscordId) continue;
          const avoidedProfile = profilesById.get(avoidedDiscordId);
          const avoidedNickname = typeof avoidedProfile?.nickname === 'string'
            ? avoidedProfile.nickname
            : '';
          const storedAvoidedUsername = typeof avoided === 'object' && avoided &&
            typeof avoided.name === 'string' ? avoided.name : '';
          const avoidedUsername = typeof avoidedProfile?.username === 'string' && avoidedProfile.username
            ? avoidedProfile.username
            : storedAvoidedUsername;
          pairs.push({
            avoiderDiscordId,
            avoiderNickname,
            avoiderUsername,
            avoiderName,
            avoidedDiscordId,
            avoidedNickname,
            avoidedUsername,
            avoidedName: avoidedNickname || avoidedUsername || avoidedDiscordId
          });
        }
      }
      pairs.sort((left, right) =>
        left.avoiderName.localeCompare(right.avoiderName, 'en', { sensitivity: 'base' }) ||
        left.avoidedName.localeCompare(right.avoidedName, 'en', { sensitivity: 'base' }) ||
        left.avoiderDiscordId.localeCompare(right.avoiderDiscordId) ||
        left.avoidedDiscordId.localeCompare(right.avoidedDiscordId)
      );
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({ pairs });
    } catch (error) {
      return sendError(res, error, 'Avoid list lookup failed:');
    }
  });

  app.post('/api/tickets/open', limited(10), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!MEMBER_ID_PATTERN.test(session.user.discordId || '')) {
        return res.status(403).json({ error: 'Link your Discord account before opening a ticket.' });
      }
      if (typeof createStaffTicketCallback !== 'function') {
        return res.status(503).json({ error: 'Staff ticket creation is not available right now.' });
      }
      if (typeof canGrabRoundReactions !== 'function' ||
          !await canGrabRoundReactions(session.user.discordId)) {
        return res.status(403).json({ error: 'Your linked Discord account does not have an allowed staff role.' });
      }

      const targetDiscordId = typeof req.body?.targetDiscordId === 'string'
        ? req.body.targetDiscordId.trim()
        : '';
      if (!MEMBER_ID_PATTERN.test(targetDiscordId)) {
        return res.status(400).json({ error: 'Select a valid member to open a ticket with.' });
      }
      if (!members) return res.status(503).json({ error: 'The member directory is not configured.' });
      const member = await members.findOne({ _id: targetDiscordId }, { projection: { _id: 1 } });
      if (!member) return res.status(404).json({ error: 'That member is not in the member directory.' });

      const result = await createStaffTicketCallback({
        targetDiscordId,
        staffDiscordId: session.user.discordId
      });
      if (!result || result.ok !== true) {
        const statusCode = Number.isInteger(result?.statusCode)
          ? result.statusCode
          : result?.partial
            ? 502
            : 503;
        return res.status(statusCode).json({
          error: result?.error || 'Could not open a ticket for this member.',
          partial: result?.partial === true
        });
      }
      if (!result.ticket || typeof result.ticket.collectionName !== 'string' ||
          typeof result.ticket.ticketId !== 'string') {
        throw new Error('Ticket creation returned an invalid ticket reference.');
      }

      broadcastTicketsResync();
      return res.status(201).json({
        ticket: result.ticket,
        warning: typeof result.warning === 'string' ? result.warning : ''
      });
    } catch (error) {
      return sendError(res, error, 'Staff ticket creation failed:');
    }
  });

  app.get('/api/ticket-people', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!ticketDatabase) return res.status(503).json({ error: 'Ticket data is not configured.' });

      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const from = typeof req.query.from === 'string' ? req.query.from : '';
      const to = typeof req.query.to === 'string' ? req.query.to : '';
      const pageValue = typeof req.query.page === 'string' ? req.query.page : '1';
      if (search.length > 100) return res.status(400).json({ error: 'Ticket search must be 100 characters or fewer.' });
      if ((from && !validDateFilter(from)) || (to && !validDateFilter(to))) {
        return res.status(400).json({ error: 'Use valid dates in YYYY-MM-DD format.' });
      }
      if (from && to && from > to) {
        return res.status(400).json({ error: 'The start date must be on or before the end date.' });
      }
      if (!/^[1-9]\d{0,4}$/.test(pageValue) || Number(pageValue) > 10000) {
        return res.status(400).json({ error: 'Ticket page must be between 1 and 10,000.' });
      }

      const collectionInfos = await ticketDatabase.listCollections({}, { nameOnly: true }).toArray();
      const ticketCollections = collectionInfos.filter(({ name }) => isTicketCollectionName(name));
      const peopleById = new Map();
      for (const { name: collectionName } of ticketCollections) {
        const collectionTickets = await ticketDatabase.collection(collectionName).find({}, {
          projection: { username: 1, userID: 1, createdAt: 1, status: 1 }
        }).toArray();
        for (const ticket of collectionTickets) {
          const personId = ticketPersonId(ticket);
          if (!personId) continue;

          let person = peopleById.get(personId);
          if (!person) {
            person = {
              personId,
              userID: typeof ticket.userID === 'string' ? ticket.userID : '',
              username: '',
              latestCreatedAt: '',
              latestDateKey: '',
              ticketCount: 0,
              openTicketCount: 0,
              closedTicketCount: 0,
              matchesDateRange: !from && !to,
              searchNames: new Set(),
              collectionNames: new Set()
            };
            peopleById.set(personId, person);
          }

          const username = typeof ticket.username === 'string' ? ticket.username : '';
          if (username) person.searchNames.add(username.toLocaleLowerCase('en'));
          person.collectionNames.add(collectionName);
          person.ticketCount += 1;
          if (typeof ticket.status === 'string' && ticket.status.toLocaleLowerCase('en') === 'open') {
            person.openTicketCount += 1;
          } else {
            person.closedTicketCount += 1;
          }

          const date = ticketDateKey(ticket.createdAt);
          if ((!from && !to) || (date && (!from || date >= from) && (!to || date <= to))) {
            person.matchesDateRange = true;
          }
          if (!person.latestDateKey || date >= person.latestDateKey) {
            person.latestDateKey = date;
            person.latestCreatedAt = typeof ticket.createdAt === 'string' ? ticket.createdAt : '';
            if (username) person.username = username;
          }
        }
      }

      const normalizedSearch = search.toLocaleLowerCase('en');
      const people = [...peopleById.values()]
        .filter((person) => person.matchesDateRange && (
          !normalizedSearch ||
          person.userID.toLocaleLowerCase('en').includes(normalizedSearch) ||
          [...person.searchNames].some((name) => name.includes(normalizedSearch))
        ))
        .sort((left, right) =>
          right.latestDateKey.localeCompare(left.latestDateKey) ||
          left.username.localeCompare(right.username, 'en')
        )
        .map((person) => ({
          personId: person.personId,
          userID: person.userID,
          username: person.username,
          latestCreatedAt: person.latestCreatedAt,
          ticketCount: person.ticketCount,
          openTicketCount: person.openTicketCount,
          closedTicketCount: person.closedTicketCount,
          collectionNames: [...person.collectionNames].sort()
        }));

      const total = people.length;
      const start = (Number(pageValue) - 1) * TICKET_PAGE_SIZE;
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        people: people.slice(start, start + TICKET_PAGE_SIZE),
        total,
        collectionCount: ticketCollections.length,
        page: Number(pageValue),
        pageSize: TICKET_PAGE_SIZE
      });
    } catch (error) {
      return sendError(res, error, 'Ticket people lookup failed:');
    }
  });

  app.get('/api/ticket-people/:personId/tickets', limited(600), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!ticketDatabase) return res.status(503).json({ error: 'Ticket data is not configured.' });

      const { personId } = req.params;
      const fallbackUsername = personId.startsWith('username:') ? personId.slice('username:'.length) : '';
      const isDiscordId = /^\d{1,20}$/.test(personId);
      const isUsernameKey = Boolean(fallbackUsername) &&
        Buffer.byteLength(personId, 'utf8') <= 120 &&
        !personId.includes('\0') &&
        !personId.includes('$');
      if (!isDiscordId && !isUsernameKey) {
        return res.status(400).json({ error: 'A valid ticket owner is required.' });
      }

      const collectionInfos = await ticketDatabase.listCollections({}, { nameOnly: true }).toArray();
      const ticketCollections = collectionInfos.filter(({ name }) => isTicketCollectionName(name));
      const tickets = [];
      const collectionNames = new Set();
      let username = '';
      let latestUsernameDate = '';
      for (const { name: collectionName } of ticketCollections) {
        const collectionTickets = await ticketDatabase.collection(collectionName).find({}, {
          projection: {
            _id: 1,
            ticketID: 1,
            username: 1,
            userID: 1,
            createdAt: 1,
            closedAt: 1,
            status: 1,
            staffIDs: 1
          }
        }).toArray();
        for (const ticket of collectionTickets) {
          const matchesPerson = isDiscordId
            ? ticket.userID === personId
            : (typeof ticket.userID !== 'string' || !ticket.userID.trim()) &&
              typeof ticket.username === 'string' &&
              ticket.username.toLocaleLowerCase('en') === fallbackUsername;
          if (!matchesPerson) continue;

          tickets.push(serializeTicketSummary(ticket, collectionName));
          collectionNames.add(collectionName);
          const createdDate = ticketDateKey(ticket.createdAt);
          if (!username || createdDate >= latestUsernameDate) {
            username = typeof ticket.username === 'string' ? ticket.username : username;
            latestUsernameDate = createdDate;
          }
        }
      }

      tickets.sort((left, right) => {
        const leftIsOpen = typeof left.status === 'string' && left.status.toLocaleLowerCase('en') === 'open';
        const rightIsOpen = typeof right.status === 'string' && right.status.toLocaleLowerCase('en') === 'open';
        const openOrder = Number(rightIsOpen) - Number(leftIsOpen);
        return openOrder ||
          ticketDateKey(right.createdAt).localeCompare(ticketDateKey(left.createdAt)) ||
          right.ticketId.localeCompare(left.ticketId);
      });
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        person: {
          personId,
          userID: isDiscordId ? personId : '',
          username: username || fallbackUsername,
          collectionNames: [...collectionNames].sort()
        },
        tickets,
        total: tickets.length
      });
    } catch (error) {
      return sendError(res, error, 'Ticket owner history lookup failed:');
    }
  });

  app.get('/api/tickets', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!ticketDatabase) return res.status(503).json({ error: 'Ticket data is not configured.' });

      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const from = typeof req.query.from === 'string' ? req.query.from : '';
      const to = typeof req.query.to === 'string' ? req.query.to : '';
      const pageValue = typeof req.query.page === 'string' ? req.query.page : '1';
      if (search.length > 100) return res.status(400).json({ error: 'Ticket search must be 100 characters or fewer.' });
      if ((from && !validDateFilter(from)) || (to && !validDateFilter(to))) {
        return res.status(400).json({ error: 'Use valid dates in YYYY-MM-DD format.' });
      }
      if (from && to && from > to) {
        return res.status(400).json({ error: 'The start date must be on or before the end date.' });
      }
      if (!/^[1-9]\d{0,4}$/.test(pageValue) || Number(pageValue) > 10000) {
        return res.status(400).json({ error: 'Ticket page must be between 1 and 10,000.' });
      }

      const collectionInfos = await ticketDatabase.listCollections({}, { nameOnly: true }).toArray();
      const ticketCollections = collectionInfos
        .filter(({ name }) => isTicketCollectionName(name));
      const tickets = [];
      const normalizedSearch = search.toLocaleLowerCase('en');
      for (const { name: collectionName } of ticketCollections) {
        const collectionTickets = await ticketDatabase.collection(collectionName).find({}, {
          projection: {
            _id: 1,
            ticketID: 1,
            username: 1,
            userID: 1,
            createdAt: 1,
            closedAt: 1,
            status: 1,
            staffIDs: 1
          }
        }).toArray();
        for (const ticket of collectionTickets) {
          const summary = serializeTicketSummary(ticket, collectionName);
          if (!summary.ticketId) continue;
          const searchable = [
            summary.ticketID,
            summary.username,
            summary.userID,
            summary.status,
            ...summary.staffIDs
          ].join(' ').toLocaleLowerCase('en');
          if (normalizedSearch && !searchable.includes(normalizedSearch)) continue;
          const date = ticketDateKey(summary.createdAt);
          if (from && (!date || date < from)) continue;
          if (to && (!date || date > to)) continue;
          tickets.push(summary);
        }
      }

      tickets.sort((left, right) =>
        ticketDateKey(right.createdAt).localeCompare(ticketDateKey(left.createdAt)) ||
        right.ticketId.localeCompare(left.ticketId)
      );
      const total = tickets.length;
      const start = (Number(pageValue) - 1) * TICKET_PAGE_SIZE;
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        tickets: tickets.slice(start, start + TICKET_PAGE_SIZE),
        total,
        collectionCount: ticketCollections.length,
        page: Number(pageValue),
        pageSize: TICKET_PAGE_SIZE
      });
    } catch (error) {
      return sendError(res, error, 'Ticket list lookup failed:');
    }
  });

  app.get('/api/tickets/:collectionName/:ticketId', limited(600), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!ticketDatabase) return res.status(503).json({ error: 'Ticket data is not configured.' });

      const { collectionName, ticketId } = req.params;
      if (!isTicketCollectionName(collectionName) || !/^[a-f\d]{24}$/i.test(ticketId)) {
        return res.status(400).json({ error: 'A valid ticket reference is required.' });
      }
      const collections = await ticketDatabase.listCollections({ name: collectionName }, {
        nameOnly: true
      }).toArray();
      if (!collections.length) return res.status(404).json({ error: 'Ticket not found.' });

      let ticket = await ticketDatabase.collection(collectionName).findOne({
        _id: new ObjectId(ticketId)
      }, {
        projection: {
          _id: 1,
          ticketID: 1,
          username: 1,
          userID: 1,
          createdAt: 1,
          closedAt: 1,
          status: 1,
          staffIDs: 1,
          messages: 1
        }
      });
      if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });

      let syncWarning = '';
      if (req.query.syncStaffChat === 'true' &&
          typeof ticket.status === 'string' &&
          ticket.status.toLocaleLowerCase('en') === 'open') {
        if (typeof syncTicketStaffChatCallback !== 'function') {
          syncWarning = 'Live staff chat history could not be synchronized.';
        } else {
          const syncResult = await syncTicketStaffChatCallback({ ticket, collectionName });
          if (!syncResult || syncResult.ok !== true) {
            syncWarning = syncResult?.error || 'Live staff chat history could not be synchronized.';
          } else {
            ticket = await ticketDatabase.collection(collectionName).findOne({
              _id: new ObjectId(ticketId)
            }, {
              projection: {
                _id: 1,
                ticketID: 1,
                username: 1,
                userID: 1,
                createdAt: 1,
                closedAt: 1,
                status: 1,
                staffIDs: 1,
                messages: 1
              }
            });
          }
        }
      }

      const ticketIsOpen = typeof ticket.status === 'string' &&
        ticket.status.toLocaleLowerCase('en') === 'open';
      const staffIDs = Array.isArray(ticket.staffIDs) ? ticket.staffIDs : [];
      const messages = Array.isArray(ticket.messages) ? ticket.messages.map((message) => {
        const authorID = typeof message.authorID === 'string' ? message.authorID : '';
        const isStaffChat = message.messageType === 'staff-chat' ||
          (authorID !== ticket.userID &&
            MEMBER_ID_PATTERN.test(authorID) &&
            message.sourceMessageID === message.mirrorMessageID);
        const isStaffReply = authorID !== ticket.userID &&
          (staffIDs.includes(authorID) || authorID.startsWith('app:'));
        return {
          authorID,
          authorName: typeof message.authorName === 'string' ? message.authorName : '',
          content: typeof message.content === 'string' ? message.content : '',
          timestamp: typeof message.timestamp === 'string' ? message.timestamp : '',
          authorAvatarUrl: validDiscordAvatarUrl(message.authorAvatarUrl)
            ? message.authorAvatarUrl
            : '',
          mirrorMessageID: typeof message.mirrorMessageID === 'string' ? message.mirrorMessageID : '',
          editedByID: typeof message.editedByID === 'string' ? message.editedByID : '',
          editedByName: typeof message.editedByName === 'string' ? message.editedByName : '',
          editedAt: typeof message.editedAt === 'string' ? message.editedAt : '',
          ...(isStaffChat ? { messageType: 'staff-chat' } : {}),
          canEdit: ticketIsOpen && !isStaffChat && isStaffReply &&
            MEMBER_ID_PATTERN.test(message.sourceMessageID || '') &&
            MEMBER_ID_PATTERN.test(message.mirrorMessageID || '')
        };
      }) : [];
      if (messages.every((message) => /^\d{17,20}$/.test(message.mirrorMessageID))) {
        messages.sort((left, right) => {
          const leftId = BigInt(left.mirrorMessageID);
          const rightId = BigInt(right.mirrorMessageID);
          return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
        });
      }
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        ticket: {
          ...serializeTicketSummary(ticket, collectionName),
          messages
        },
        canReply: MEMBER_ID_PATTERN.test(session.user.discordId || ''),
        ...(syncWarning ? { syncWarning } : {})
      });
    } catch (error) {
      return sendError(res, error, 'Ticket transcript lookup failed:');
    }
  });

  app.post('/api/tickets/:collectionName/:ticketId/reply', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!ticketDatabase) return res.status(503).json({ error: 'Ticket data is not configured.' });
      if (typeof sendTicketReplyCallback !== 'function') {
        return res.status(503).json({ error: 'Ticket replies are not available.' });
      }

      const { collectionName, ticketId } = req.params;
      if (!isTicketCollectionName(collectionName) || !/^[a-f\d]{24}$/i.test(ticketId)) {
        return res.status(400).json({ error: 'A valid ticket reference is required.' });
      }
      const replyText = typeof req.body?.replyText === 'string' ? req.body.replyText.trim() : '';
      if (!replyText || replyText.length > 1800) {
        return res.status(400).json({ error: 'Replies must contain 1–1800 characters.' });
      }

      const ticket = await ticketDatabase.collection(collectionName).findOne({
        _id: new ObjectId(ticketId)
      });
      if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
      if (typeof ticket.status !== 'string' || ticket.status.toLocaleLowerCase('en') !== 'open') {
        return res.status(409).json({ error: 'Replies can only be sent on open tickets.' });
      }
      if (!MEMBER_ID_PATTERN.test(session.user.discordId || '')) {
        return res.status(409).json({ error: 'An administrator must link a Discord account before you can reply.' });
      }
      if (!/^\d{17,20}$/.test(ticket.userID || '') ||
          typeof ticket.ticketChannelID !== 'string' || !ticket.ticketChannelID) {
        return res.status(409).json({ error: 'This ticket is missing its Discord recipient or channel.' });
      }

      const result = await sendTicketReplyCallback({
        ticket,
        collectionName,
        appUsername: session.user.username,
        staffDiscordId: session.user.discordId,
        replyText
      });
      if (!result || result.ok !== true) {
        return res.status(result?.partial ? 502 : 503).json({
          error: result?.error || 'The reply could not be sent.',
          partial: result?.partial === true
        });
      }
      return res.status(200).json({
        authorName: typeof result.authorName === 'string' && result.authorName
          ? result.authorName
          : session.user.username
      });
    } catch (error) {
      return sendError(res, error, 'Ticket reply delivery failed:');
    }
  });

  app.post('/api/tickets/:collectionName/:ticketId/staff-chat', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!ticketDatabase) return res.status(503).json({ error: 'Ticket data is not configured.' });
      if (typeof sendTicketStaffMessageCallback !== 'function') {
        return res.status(503).json({ error: 'Staff chat is not available.' });
      }

      const { collectionName, ticketId } = req.params;
      if (!isTicketCollectionName(collectionName) || !/^[a-f\d]{24}$/i.test(ticketId)) {
        return res.status(400).json({ error: 'A valid ticket reference is required.' });
      }
      const messageText = typeof req.body?.messageText === 'string' ? req.body.messageText.trim() : '';
      if (!messageText || messageText.length > 1800) {
        return res.status(400).json({ error: 'Staff messages must contain 1–1800 characters.' });
      }
      if (!MEMBER_ID_PATTERN.test(session.user.discordId || '')) {
        return res.status(409).json({ error: 'An administrator must link a Discord account before you can use staff chat.' });
      }

      const ticket = await ticketDatabase.collection(collectionName).findOne({
        _id: new ObjectId(ticketId)
      });
      if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
      if (typeof ticket.status !== 'string' || ticket.status.toLocaleLowerCase('en') !== 'open') {
        return res.status(409).json({ error: 'Staff chat is only available on open tickets.' });
      }
      if (!MEMBER_ID_PATTERN.test(ticket.userID || '') ||
          !MEMBER_ID_PATTERN.test(ticket.ticketChannelID || '')) {
        return res.status(409).json({ error: 'This ticket is missing its Discord recipient or channel.' });
      }

      const result = await sendTicketStaffMessageCallback({
        ticket,
        collectionName,
        staffDiscordId: session.user.discordId,
        messageText
      });
      if (!result || result.ok !== true) {
        return res.status(result?.partial ? 502 : 503).json({
          error: result?.error || 'The staff message could not be sent.',
          partial: result?.partial === true
        });
      }
      if (typeof result.authorName !== 'string' || !result.authorName) {
        return res.status(502).json({
          error: 'The staff message was sent, but its attribution could not be verified.',
          partial: true
        });
      }
      return res.status(200).json({ authorName: result.authorName });
    } catch (error) {
      return sendError(res, error, 'Ticket staff chat delivery failed:');
    }
  });

  app.post('/api/tickets/:collectionName/:ticketId/close', limited(10), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!ticketDatabase) return res.status(503).json({ error: 'Ticket data is not configured.' });
      if (typeof closeTicketCallback !== 'function') {
        return res.status(503).json({ error: 'Ticket closing is not available.' });
      }

      const { collectionName, ticketId } = req.params;
      const mode = req.body?.mode;
      if (!isTicketCollectionName(collectionName) ||
          !/^[a-f\d]{24}$/i.test(ticketId) ||
          !['normal', 'silent'].includes(mode)) {
        return res.status(400).json({ error: 'A valid ticket and close mode are required.' });
      }
      if (!MEMBER_ID_PATTERN.test(session.user.discordId || '')) {
        return res.status(409).json({ error: 'An administrator must link a Discord account before you can close tickets.' });
      }

      const ticket = await ticketDatabase.collection(collectionName).findOne({
        _id: new ObjectId(ticketId)
      });
      if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
      if (typeof ticket.status !== 'string' || ticket.status.toLocaleLowerCase('en') !== 'open') {
        return res.status(409).json({ error: 'This ticket is already closed.' });
      }
      if (!MEMBER_ID_PATTERN.test(ticket.userID || '') ||
          typeof ticket.ticketChannelID !== 'string' || !ticket.ticketChannelID) {
        return res.status(409).json({ error: 'This ticket is missing its Discord recipient or channel.' });
      }

      const result = await closeTicketCallback({
        ticket,
        collectionName,
        mode,
        closedByID: session.user.discordId
      });
      if (!result || result.ok !== true) {
        return res.status(result?.partial ? 502 : 503).json({
          error: result?.error || 'The ticket could not be closed.',
          partial: result?.partial === true
        });
      }
      return res.status(200).json({
        mode,
        warning: typeof result.warning === 'string' ? result.warning : ''
      });
    } catch (error) {
      return sendError(res, error, 'Ticket close failed:');
    }
  });

  app.post('/api/tickets/:collectionName/:ticketId/clear-bot-messages', limited(10), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!ticketDatabase) return res.status(503).json({ error: 'Ticket data is not configured.' });
      if (typeof clearTicketBotMessagesCallback !== 'function') {
        return res.status(503).json({ error: 'Clearing ticket bot messages is not available.' });
      }

      const { collectionName, ticketId } = req.params;
      if (!isTicketCollectionName(collectionName) || !/^[a-f\d]{24}$/i.test(ticketId)) {
        return res.status(400).json({ error: 'A valid ticket reference is required.' });
      }
      if (!MEMBER_ID_PATTERN.test(session.user.discordId || '')) {
        return res.status(409).json({ error: 'An administrator must link a Discord account before clearing ticket messages.' });
      }

      const ticket = await ticketDatabase.collection(collectionName).findOne({
        _id: new ObjectId(ticketId)
      });
      if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
      if (typeof ticket.status !== 'string' || ticket.status.toLocaleLowerCase('en') !== 'open') {
        return res.status(409).json({ error: 'Bot messages can only be cleared from an open ticket.' });
      }
      if (!MEMBER_ID_PATTERN.test(ticket.userID || '') ||
          typeof ticket.ticketChannelID !== 'string' || !ticket.ticketChannelID) {
        return res.status(409).json({ error: 'This ticket is missing its Discord recipient or channel.' });
      }

      const result = await clearTicketBotMessagesCallback({
        ticket,
        collectionName,
        staffDiscordId: session.user.discordId
      });
      if (!result || result.ok !== true) {
        return res.status(result?.partial ? 502 : 503).json({
          error: result?.error || 'The bot messages could not be cleared.',
          partial: result?.partial === true
        });
      }
      if (!Number.isSafeInteger(result.deletedCount) || result.deletedCount < 0 ||
          !Number.isSafeInteger(result.failedCount) || result.failedCount < 0) {
        return res.status(502).json({
          error: 'The clear operation completed, but its result could not be verified.',
          partial: true
        });
      }
      return res.status(200).json({
        deletedCount: result.deletedCount,
        failedCount: result.failedCount
      });
    } catch (error) {
      return sendError(res, error, 'Ticket bot-message clearing failed:');
    }
  });

  app.patch('/api/tickets/:collectionName/:ticketId/messages/:mirrorMessageID', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!ticketDatabase) return res.status(503).json({ error: 'Ticket data is not configured.' });
      if (typeof editTicketReplyCallback !== 'function') {
        return res.status(503).json({ error: 'Ticket reply editing is not available.' });
      }

      const { collectionName, ticketId, mirrorMessageID } = req.params;
      if (!isTicketCollectionName(collectionName) ||
          !/^[a-f\d]{24}$/i.test(ticketId) ||
          !MEMBER_ID_PATTERN.test(mirrorMessageID)) {
        return res.status(400).json({ error: 'A valid ticket message reference is required.' });
      }
      const replyText = typeof req.body?.replyText === 'string' ? req.body.replyText.trim() : '';
      if (!replyText || replyText.length > 1800) {
        return res.status(400).json({ error: 'Edited replies must contain 1–1800 characters.' });
      }
      if (!MEMBER_ID_PATTERN.test(session.user.discordId || '')) {
        return res.status(409).json({ error: 'An administrator must link a Discord account before you can edit replies.' });
      }

      const tickets = ticketDatabase.collection(collectionName);
      const ticket = await tickets.findOne({ _id: new ObjectId(ticketId) });
      if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
      if (typeof ticket.status !== 'string' || ticket.status.toLocaleLowerCase('en') !== 'open') {
        return res.status(409).json({ error: 'Replies can only be edited on open tickets.' });
      }
      const message = Array.isArray(ticket.messages)
        ? ticket.messages.find((item) => item.mirrorMessageID === mirrorMessageID)
        : null;
      if (!message) return res.status(404).json({ error: 'Ticket reply was not found.' });
      const messageAuthorID = typeof message.authorID === 'string' ? message.authorID : '';
      const isStaffReply = messageAuthorID !== ticket.userID &&
        ((Array.isArray(ticket.staffIDs) && ticket.staffIDs.includes(messageAuthorID)) ||
          messageAuthorID.startsWith('app:'));
      if (!isStaffReply ||
          !MEMBER_ID_PATTERN.test(message.sourceMessageID || '') ||
          !MEMBER_ID_PATTERN.test(message.mirrorMessageID || '')) {
        return res.status(403).json({ error: 'Only staff replies can be edited.' });
      }
      if (message.content === replyText) {
        return res.status(200).json({ authorName: message.authorName || '' });
      }

      const editedAt = new Date().toISOString();
      const result = await editTicketReplyCallback({
        ticket,
        collectionName,
        message,
        editorDiscordId: session.user.discordId,
        editedAt,
        replyText
      });
      if (!result || result.ok !== true) {
        return res.status(result?.partial ? 502 : 503).json({
          error: result?.error || 'The reply could not be edited.',
          partial: result?.partial === true
        });
      }
      if (typeof result.editedByName !== 'string' || !result.editedByName ||
          result.editedByID !== session.user.discordId || result.editedAt !== editedAt) {
        return res.status(502).json({
          error: 'The Discord messages were edited, but the edit attribution could not be verified.',
          partial: true
        });
      }

      const saved = await tickets.updateOne(
        { _id: ticket._id, status: ticket.status },
        {
          $set: {
            'messages.$[message].content': replyText,
            'messages.$[message].editedByID': result.editedByID,
            'messages.$[message].editedByName': result.editedByName,
            'messages.$[message].editedAt': result.editedAt
          }
        },
        { arrayFilters: [{ 'message.mirrorMessageID': mirrorMessageID, 'message.authorID': message.authorID }] }
      );
      if (saved.matchedCount !== 1 || saved.modifiedCount === 0) {
        return res.status(502).json({
          error: 'The Discord messages were edited, but the ticket transcript could not be updated.',
          partial: true
        });
      }
      return res.status(200).json({
        authorName: message.authorName || '',
        editedByName: result.editedByName
      });
    } catch (error) {
      return sendError(res, error, 'Ticket reply edit failed:');
    }
  });

  app.post('/api/avoids', limited(10), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!avoids || !members ||
          typeof saveAvoidRelationships !== 'function') {
        return res.status(503).json({ error: 'Avoid updates are not configured.' });
      }

      const avoiderDiscordId = req.body && req.body.avoiderDiscordId;
      const avoidedDiscordIds = req.body && req.body.avoidedDiscordIds;
      if (typeof avoiderDiscordId !== 'string' || !MEMBER_ID_PATTERN.test(avoiderDiscordId) ||
          !Array.isArray(avoidedDiscordIds) || avoidedDiscordIds.length === 0 ||
          avoidedDiscordIds.some((discordId) =>
            typeof discordId !== 'string' || !MEMBER_ID_PATTERN.test(discordId))) {
        return res.status(400).json({ error: 'Select an avoider and at least one valid Avoiding member.' });
      }
      if (new Set(avoidedDiscordIds).size !== avoidedDiscordIds.length) {
        return res.status(400).json({ error: 'Each Avoiding member can be selected only once.' });
      }
      if (avoidedDiscordIds.includes(avoiderDiscordId)) {
        return res.status(400).json({ error: 'The avoider cannot also be selected as an Avoiding member.' });
      }

      const discordIds = [avoiderDiscordId, ...avoidedDiscordIds];
      const profiles = await members.find(
        { _id: { $in: discordIds } },
        { projection: { _id: 1, discordId: 1, username: 1 } }
      ).toArray();
      const profilesById = new Map(profiles.map((profile) => [
        String(profile.discordId || profile._id || ''),
        profile
      ]));
      const users = [];
      for (const id of discordIds) {
        const profile = profilesById.get(id);
        if (!profile || typeof profile.username !== 'string' || !profile.username.trim()) {
          return res.status(400).json({ error: 'Every selected member must have a registered Discord username.' });
        }
        users.push({ id, username: profile.username.trim() });
      }

      let mongoResult;
      try {
        mongoResult = await saveAvoidRelationships(users);
      } catch (error) {
        console.error('Avoid MongoDB update failed:', error);
        return res.status(502).json({
          error: `MongoDB Avoids update failed: ${error.message}`
        });
      }
      if (!mongoResult || mongoResult.collectionName !== 'Avoids' ||
          !Number.isSafeInteger(mongoResult.relationshipCount)) {
        console.error('Avoid MongoDB update returned an invalid result.');
        return res.status(502).json({
          error: 'MongoDB Avoids update returned an invalid result.'
        });
      }

      return res.status(200).json({
        success: true,
        mongodb: { relationshipCount: mongoResult.relationshipCount }
      });
    } catch (error) {
      return sendError(res, error, 'Avoid update failed:');
    }
  });
  app.delete('/api/avoids', limited(20), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!avoids) return res.status(503).json({ error: 'Avoid data is not configured.' });

      const avoiderDiscordId = req.body && req.body.avoiderDiscordId;
      const avoidedDiscordId = req.body && req.body.avoidedDiscordId;
      if (typeof avoiderDiscordId !== 'string' || !MEMBER_ID_PATTERN.test(avoiderDiscordId) ||
          typeof avoidedDiscordId !== 'string' || !MEMBER_ID_PATTERN.test(avoidedDiscordId)) {
        return res.status(400).json({ error: 'Choose a valid avoider and Avoiding member.' });
      }
      if (avoiderDiscordId === avoidedDiscordId) {
        return res.status(400).json({ error: 'An avoider cannot remove themselves from their Avoiding list.' });
      }

      const result = await removeAvoidRelationship(
        { collection: () => avoids },
        { id: avoiderDiscordId },
        { id: avoidedDiscordId }
      );
      if (!result.foundDocument || !result.removed) {
        return res.status(404).json({ error: 'That Avoid relationship no longer exists.' });
      }
      return res.status(200).json({ success: true, removed: true });
    } catch (error) {
      return sendError(res, error, 'Avoid removal failed:');
    }
  });

  app.get('/api/rounds/grab-reactions/status', limited(60), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      res.set('Cache-Control', 'private, no-store');
      if (roundsActionState.lastClickedBy || !roundDraftCollection) {
        return res.status(200).json(roundsActionState);
      }

      const currentDraft = await roundDraftCollection.findOne({ _id: 'current' });
      const generationActivity = currentDraft?.generationActivity;
      const actor = generationActivity?.actor;
      if (!actor || typeof actor !== 'object') {
        return res.status(200).json(roundsActionState);
      }

      const startedAt = generationActivity.startedAt instanceof Date
        ? generationActivity.startedAt.toISOString()
        : typeof generationActivity.startedAt === 'string'
          ? generationActivity.startedAt
          : null;
      return res.status(200).json({
        running: false,
        lastClickedBy: {
          username: String(actor.username || 'Unknown account').slice(0, 64),
          discordUsername: String(actor.discordUsername || actor.discordId || '').slice(0, 64),
          avatarUrl: validDiscordAvatarUrl(actor.avatarUrl) ? actor.avatarUrl : ''
        },
        lastClickedAt: startedAt,
        lastOutcome: ['pending', 'approving', 'approved'].includes(currentDraft.status)
          ? 'success'
          : 'failed'
      });
    } catch (error) {
      return sendError(res, error, 'Round action status lookup failed:');
    }
  });

  app.get('/api/rounds/draft/current', limited(60), async (req, res) => {
    try {
      const session = await readRoundDraftSession(req, res);
      if (!session) return;
      const draft = await roundDraftCollection.findOne({ _id: 'current' });
      if (!draft || !['pending', 'approving', 'approved'].includes(draft.status)) {
        return res.status(404).json({ error: 'There is no pending Team Check draft to preview.' });
      }
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        draft: await serializeCurrentRoundDraft(draft, session.user.discordId)
      });
    } catch (error) {
      return sendError(res, error, 'Team Check draft lookup failed:');
    }
  });

  app.post('/api/rounds/draft/current/open', limited(60), async (req, res) => {
    try {
      const session = await readRoundDraftSession(req, res);
      if (!session) return;
      const currentDraft = await roundDraftCollection.findOne({ _id: 'current' });
      if (!currentDraft || !['pending', 'approving', 'approved'].includes(currentDraft.status)) {
        return res.status(404).json({ error: 'There is no pending Team Check draft to preview.' });
      }
      const generationId = currentDraft.generationId;
      const reviewer = {
        discordId: session.user.discordId,
        username: session.user.username,
        discordUsername: session.user.discordUsername || session.user.discordId,
        avatarUrl: validDiscordAvatarUrl(session.user.discordAvatarUrl)
          ? session.user.discordAvatarUrl
          : ''
      };
      if (currentDraft.status === 'pending') {
        await recordCurrentDraftViewer({
          teamCheckCollection: roundDraftCollection,
          generationId,
          reviewer
        });
      }
      if (currentDraft.status === 'approved') {
        res.set('Cache-Control', 'private, no-store');
        return res.status(200).json({
          draft: await serializeCurrentRoundDraft(currentDraft, session.user.discordId)
        });
      }
      const draft = await updateCurrentDraftViewerPresence({
        teamCheckCollection: roundDraftCollection,
        generationId,
        viewer: reviewer,
        viewing: true,
        staleAfterMs: ROUND_DRAFT_VIEWER_TTL_MS
      });
      broadcastMemberEvent('round-draft-updated', { generationId });
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        draft: await serializeCurrentRoundDraft(draft, session.user.discordId)
      });
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
      return sendError(res, error, 'Team Check draft open failed:');
    }
  });

  app.post('/api/rounds/draft/current/presence', limited(120), async (req, res) => {
    try {
      const session = await readRoundDraftSession(req, res);
      if (!session) return;
      const { generationId, viewing } = req.body || {};
      if (typeof generationId !== 'string' || generationId.length > 64 ||
          typeof viewing !== 'boolean') {
        return res.status(400).json({ error: 'Choose a valid draft and viewer presence state.' });
      }
      const viewer = {
        discordId: session.user.discordId,
        username: session.user.username,
        discordUsername: session.user.discordUsername || session.user.discordId,
        avatarUrl: validDiscordAvatarUrl(session.user.discordAvatarUrl)
          ? session.user.discordAvatarUrl
          : ''
      };
      const draft = await updateCurrentDraftViewerPresence({
        teamCheckCollection: roundDraftCollection,
        generationId,
        viewer,
        viewing,
        staleAfterMs: ROUND_DRAFT_VIEWER_TTL_MS
      });
      if (!viewing) broadcastMemberEvent('round-draft-updated', { generationId });
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        draft: await serializeCurrentRoundDraft(draft, session.user.discordId)
      });
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
      return sendError(res, error, 'Team Check viewer presence update failed:');
    }
  });

  app.post('/api/rounds/draft/current/approve', limited(10), async (req, res) => {
    try {
      const session = await readRoundDraftSession(req, res);
      if (!session) return;
      if (typeof approveCurrentRound !== 'function') {
        return res.status(503).json({ error: 'Round approval is not available right now.' });
      }
      const { generationId } = req.body || {};
      if (typeof generationId !== 'string' || generationId.length < 1 || generationId.length > 64) {
        return res.status(400).json({ error: 'Choose a valid pending round to approve.' });
      }
      const currentDraft = await roundDraftCollection.findOne({ _id: 'current' });
      if (!currentDraft || !['pending', 'approving'].includes(currentDraft.status) ||
          currentDraft.generationId !== generationId) {
        return res.status(409).json({ error: 'The current round changed. Reload the preview and try again.' });
      }
      const result = await approveCurrentRound({
        generationId,
        actor: {
          discordId: session.user.discordId,
          username: session.user.username,
          discordUsername: session.user.discordUsername || session.user.discordId,
          avatarUrl: validDiscordAvatarUrl(session.user.discordAvatarUrl)
            ? session.user.discordAvatarUrl
            : ''
        }
      });
      const draft = result.draft
        ? await serializeCurrentRoundDraft(result.draft, session.user.discordId)
        : null;
      if (!result.approved) {
        return res.status(409).json({
          error: `Approval is incomplete and can be retried. ${(result.failures || []).join(' ')}`,
          partial: true,
          ...(draft ? { draft } : {})
        });
      }
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        draft,
        message: result.warnings?.length
          ? `Round #${result.round} approved with warnings: ${result.warnings.join(' ')}`
          : `Round #${result.round} approved successfully.`
      });
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
      return sendError(res, error, 'Current round approval failed:');
    }
  });

  app.post('/api/rounds/draft/current/review', limited(60), async (req, res) => {
    try {
      const session = await readRoundDraftSession(req, res);
      if (!session) return;
      const { generationId, vote } = req.body || {};
      if (typeof generationId !== 'string' || generationId.length > 64 ||
          !['approve', 'changes'].includes(vote)) {
        return res.status(400).json({ error: 'Choose a valid review mark for the current draft.' });
      }
      const reviewer = {
        discordId: session.user.discordId,
        username: session.user.username,
        discordUsername: session.user.discordUsername || session.user.discordId,
        avatarUrl: validDiscordAvatarUrl(session.user.discordAvatarUrl)
          ? session.user.discordAvatarUrl
          : ''
      };
      const draft = await recordCurrentDraftReview({
        teamCheckCollection: roundDraftCollection,
        generationId,
        reviewer,
        vote
      });
      broadcastMemberEvent('round-draft-updated', { generationId });
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        draft: await serializeCurrentRoundDraft(draft, session.user.discordId)
      });
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
      return sendError(res, error, 'Team Check review update failed:');
    }
  });

  app.post('/api/rounds/draft/current/add-filler-team', limited(30), async (req, res) => {
    let mutationLockAcquired = false;
    try {
      const session = await readRoundDraftSession(req, res);
      if (!session) return;
      const { generationId } = req.body || {};
      if (typeof generationId !== 'string' || generationId.length > 64) {
        return res.status(400).json({ error: 'Choose a valid pending Team Check draft.' });
      }
      if (roundDraftMutationRunning) {
        return res.status(409).json({ error: 'Another team adjustment is being saved. Try again shortly.' });
      }
      roundDraftMutationRunning = true;
      mutationLockAcquired = true;
      const updatedDraft = await addCurrentDraftFillerTeam({
        teamCheckCollection: roundDraftCollection,
        avoidsCollection: roundAvoidsCollection,
        previousPairingsCollection,
        generationId
      });
      return await respondWithUpdatedRoundDraft(updatedDraft, session, res, 'filler team addition');
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
      return sendError(res, error, 'Adding a filler team failed:');
    } finally {
      if (mutationLockAcquired) roundDraftMutationRunning = false;
    }
  });

  app.post('/api/rounds/draft/current/delete-filler-team', limited(30), async (req, res) => {
    let mutationLockAcquired = false;
    try {
      const session = await readRoundDraftSession(req, res);
      if (!session) return;
      const { generationId, teamName } = req.body || {};
      if (typeof generationId !== 'string' || generationId.length > 64 ||
          typeof teamName !== 'string' || !teamName.trim() || teamName.length > 32) {
        return res.status(400).json({ error: 'Choose a valid filler team to delete.' });
      }
      if (roundDraftMutationRunning) {
        return res.status(409).json({ error: 'Another team adjustment is being saved. Try again shortly.' });
      }
      roundDraftMutationRunning = true;
      mutationLockAcquired = true;
      const updatedDraft = await deleteCurrentDraftFillerTeam({
        teamCheckCollection: roundDraftCollection,
        avoidsCollection: roundAvoidsCollection,
        previousPairingsCollection,
        generationId,
        teamName: teamName.trim()
      });
      return await respondWithUpdatedRoundDraft(updatedDraft, session, res, 'filler team deletion');
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
      return sendError(res, error, 'Deleting the filler team failed:');
    } finally {
      if (mutationLockAcquired) roundDraftMutationRunning = false;
    }
  });

  app.post('/api/rounds/draft/current/replace-player', limited(30), async (req, res) => {
    let mutationLockAcquired = false;
    try {
      const session = await readRoundDraftSession(req, res);
      if (!session) return;
      if (!members) return res.status(503).json({ error: 'Member data is not configured.' });
      const { generationId, playerDiscordId, replacementDiscordId } = req.body || {};
      if (typeof generationId !== 'string' || generationId.length > 64 ||
          typeof playerDiscordId !== 'string' || !MEMBER_ID_PATTERN.test(playerDiscordId) ||
          typeof replacementDiscordId !== 'string' ||
          !MEMBER_ID_PATTERN.test(replacementDiscordId)) {
        return res.status(400).json({ error: 'Choose a valid player and replacement member.' });
      }
      if (roundDraftMutationRunning) {
        return res.status(409).json({ error: 'Another team adjustment is being saved. Try again shortly.' });
      }
      roundDraftMutationRunning = true;
      mutationLockAcquired = true;
      const updatedDraft = await replaceCurrentDraftPlayer({
        teamCheckCollection: roundDraftCollection,
        membersCollection: members,
        avoidsCollection: roundAvoidsCollection,
        previousPairingsCollection,
        generationId,
        playerDiscordId,
        replacementDiscordId
      });
      return await respondWithUpdatedRoundDraft(updatedDraft, session, res, 'player replacement');
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
      return sendError(res, error, 'Replacing a draft player failed:');
    } finally {
      if (mutationLockAcquired) roundDraftMutationRunning = false;
    }
  });

  app.post('/api/rounds/draft/current/replace-player-with-filler', limited(30), async (req, res) => {
    let mutationLockAcquired = false;
    try {
      const session = await readRoundDraftSession(req, res);
      if (!session) return;
      const { generationId, playerDiscordId } = req.body || {};
      if (typeof generationId !== 'string' || generationId.length > 64 ||
          !MEMBER_ID_PATTERN.test(playerDiscordId || '')) {
        return res.status(400).json({ error: 'Choose a valid player to replace with a filler.' });
      }
      if (roundDraftMutationRunning) {
        return res.status(409).json({ error: 'Another team adjustment is being saved. Try again shortly.' });
      }
      roundDraftMutationRunning = true;
      mutationLockAcquired = true;
      const updatedDraft = await replaceCurrentDraftPlayerWithFiller({
        teamCheckCollection: roundDraftCollection,
        avoidsCollection: roundAvoidsCollection,
        previousPairingsCollection,
        generationId,
        playerDiscordId
      });
      return await respondWithUpdatedRoundDraft(updatedDraft, session, res, 'player-to-filler replacement');
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
      return sendError(res, error, 'Replacing a draft player with a filler failed:');
    } finally {
      if (mutationLockAcquired) roundDraftMutationRunning = false;
    }
  });

  app.post('/api/rounds/draft/current/fill-slot', limited(30), async (req, res) => {
    let mutationLockAcquired = false;
    try {
      const session = await readRoundDraftSession(req, res);
      if (!session) return;
      if (!members) return res.status(503).json({ error: 'Member data is not configured.' });
      const {
        generationId,
        targetTeam,
        targetSlotIndex,
        replacementDiscordId
      } = req.body || {};
      if (typeof generationId !== 'string' || generationId.length > 64 ||
          typeof targetTeam !== 'string' || !targetTeam.trim() || targetTeam.length > 32 ||
          !Number.isInteger(targetSlotIndex) ||
          typeof replacementDiscordId !== 'string' ||
          !MEMBER_ID_PATTERN.test(replacementDiscordId)) {
        return res.status(400).json({ error: 'Choose a valid filler slot and replacement member.' });
      }
      if (roundDraftMutationRunning) {
        return res.status(409).json({ error: 'Another team adjustment is being saved. Try again shortly.' });
      }
      roundDraftMutationRunning = true;
      mutationLockAcquired = true;
      const updatedDraft = await addCurrentDraftMemberToFillerSlot({
        teamCheckCollection: roundDraftCollection,
        membersCollection: members,
        avoidsCollection: roundAvoidsCollection,
        previousPairingsCollection,
        generationId,
        targetTeamName: targetTeam.trim(),
        targetSlotIndex,
        replacementDiscordId
      });
      return await respondWithUpdatedRoundDraft(updatedDraft, session, res, 'filler replacement');
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
      return sendError(res, error, 'Filling the Team Check slot failed:');
    } finally {
      if (mutationLockAcquired) roundDraftMutationRunning = false;
    }
  });

  app.post('/api/rounds/draft/current/swap', limited(30), async (req, res) => {
    let updatedDraft = null;
    let mutationLockAcquired = false;
    try {
      const session = await readRoundDraftSession(req, res);
      if (!session) return;
      const {
        generationId,
        playerDiscordId,
        sourceTeam,
        sourceSlotIndex,
        sourceDiscordId,
        targetTeam,
        targetSlotIndex,
        targetDiscordId
      } = req.body || {};
      const hasPlayerId = MEMBER_ID_PATTERN.test(playerDiscordId || '');
      const hasSourceSlot = typeof sourceTeam === 'string' && sourceTeam.trim() &&
        sourceTeam.length <= 32 && Number.isInteger(sourceSlotIndex) &&
        (sourceDiscordId === '' || MEMBER_ID_PATTERN.test(sourceDiscordId || ''));
      if (typeof generationId !== 'string' || generationId.length > 64 ||
          (!hasPlayerId && !hasSourceSlot) ||
          typeof targetTeam !== 'string' || !targetTeam.trim() || targetTeam.length > 32 ||
          !Number.isInteger(targetSlotIndex) ||
          (targetDiscordId !== '' && !MEMBER_ID_PATTERN.test(targetDiscordId || ''))) {
        return res.status(400).json({ error: 'Choose a valid player and destination team slot.' });
      }
      if (roundDraftMutationRunning) {
        return res.status(409).json({ error: 'Another team adjustment is being saved. Try again shortly.' });
      }
      roundDraftMutationRunning = true;
      mutationLockAcquired = true;
      updatedDraft = await swapCurrentDraftPlayers({
        teamCheckCollection: roundDraftCollection,
        avoidsCollection: roundAvoidsCollection,
        previousPairingsCollection,
        generationId,
        playerDiscordId,
        sourceTeamName: sourceTeam,
        sourceSlotIndex,
        sourceDiscordId,
        targetTeamName: targetTeam.trim(),
        targetSlotIndex,
        targetDiscordId
      });

      return await respondWithUpdatedRoundDraft(updatedDraft, session, res, 'team swap');
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
      return sendError(res, error, 'Team Check adjustment failed:');
    } finally {
      if (mutationLockAcquired) roundDraftMutationRunning = false;
    }
  });

  app.post('/api/rounds/grab-reactions', limited(3), async (req, res) => {
    let actionLockAcquired = false;
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!MEMBER_ID_PATTERN.test(session.user.discordId || '')) {
        return res.status(403).json({
          error: 'Link your Discord account before generating a round.'
        });
      }
      if (typeof canGrabRoundReactions !== 'function' ||
          typeof grabRoundReactions !== 'function') {
        return res.status(503).json({ error: 'Round generation is not configured.' });
      }
      if (!await canGrabRoundReactions(session.user.discordId)) {
        return res.status(403).json({
          error: 'Your linked Discord account does not have an allowed bot role.'
        });
      }
      if (roundsActionState.running) {
        res.set('Cache-Control', 'private, no-store');
        return res.status(409).json({
          error: 'Round generation is already in progress.',
          roundActionState: roundsActionState
        });
      }

      const actor = {
        discordId: session.user.discordId,
        username: session.user.username,
        discordUsername: session.user.discordUsername || session.user.discordId,
        avatarUrl: validDiscordAvatarUrl(session.user.discordAvatarUrl)
          ? session.user.discordAvatarUrl
          : ''
      };
      roundsActionState = {
        running: true,
        lastClickedBy: {
          username: actor.username,
          discordUsername: actor.discordUsername,
          avatarUrl: actor.avatarUrl
        },
        lastClickedAt: new Date().toISOString(),
        lastOutcome: 'running'
      };
      actionLockAcquired = true;
      broadcastMemberEvent('rounds-action-status', roundsActionState);
      const { draft, postingStatus } = await grabRoundReactions(actor);
      const finalChecks = draft.checks?.final;
      if (!finalChecks ||
          !Array.isArray(finalChecks.previousConflicts) ||
          !Array.isArray(finalChecks.avoidConflicts) ||
          !Array.isArray(finalChecks.regionErrors)) {
        throw new Error('Team generation returned an invalid conflict audit.');
      }
      const cleanLabel = (label) => String(label || 'Unknown')
        .replace(/[\r\n]/g, ' ')
        .slice(0, 80);
      const conflictDetails = [
        ...finalChecks.previousConflicts.map(({ team, playerA, playerB }) =>
          `Previous pairing in Team ${cleanLabel(team)}: ${cleanLabel(playerA)} and ${cleanLabel(playerB)}`),
        ...finalChecks.avoidConflicts.map(({ team, playerA, playerB }) =>
          `Avoid conflict in Team ${cleanLabel(team)}: ${cleanLabel(playerA)} and ${cleanLabel(playerB)}`),
        ...finalChecks.regionErrors.map((team) =>
          `Region conflict in Team ${cleanLabel(team)}`)
      ];
      const conflictsFound = conflictDetails.length > 0;
      broadcastMemberEvent('round-draft-updated', { generationId: draft.generationId });
      roundsActionState = { ...roundsActionState, running: false, lastOutcome: 'success' };
      broadcastMemberEvent('rounds-action-status', roundsActionState);
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        round: draft.round,
        reactedPlayerCount: draft.reactedPlayerCount,
        eligiblePlayerCount: draft.eligiblePlayerCount,
        excludedPlayerCount: draft.excludedPlayers.length,
        conflictsFound,
        conflictDetails,
        postingStatus,
        roundActionState: roundsActionState
      });
    } catch (error) {
      if (error instanceof TeamGenerationError) {
        if (actionLockAcquired) {
          roundsActionState = { ...roundsActionState, running: false, lastOutcome: 'failed' };
          broadcastMemberEvent('rounds-action-status', roundsActionState);
        }
        console.error('Rounds-tab team generation failed:', error);
        return res.status(error.statusCode).json({
          error: error.message,
          partial: error.partial,
          round: error.round,
          ...(actionLockAcquired ? { roundActionState: roundsActionState } : {})
        });
      }
      if (actionLockAcquired) {
        roundsActionState = { ...roundsActionState, running: false, lastOutcome: 'failed' };
        broadcastMemberEvent('rounds-action-status', roundsActionState);
      }
      return sendError(res, error, 'Rounds-tab team generation failed:');
    }
  });

  app.post('/api/rounds/unoptin', limited(10), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!MEMBER_ID_PATTERN.test(session.user.discordId || '')) {
        return res.status(403).json({
          error: 'Link your Discord account before removing a member from Opt-In slots.'
        });
      }
      if (typeof canGrabRoundReactions !== 'function' ||
          typeof unoptInPlayer !== 'function') {
        return res.status(503).json({ error: 'Opt-In removal is not configured.' });
      }
      if (!await canGrabRoundReactions(session.user.discordId)) {
        return res.status(403).json({
          error: 'Your linked Discord account does not have an allowed bot role.'
        });
      }

      const targetDiscordId = req.body?.targetDiscordId;
      if (typeof targetDiscordId !== 'string' || !MEMBER_ID_PATTERN.test(targetDiscordId)) {
        return res.status(400).json({ error: 'Select a valid member to remove from Opt-In slots.' });
      }
      if (!members) return res.status(503).json({ error: 'Member data is not configured.' });
      const targetProfile = await members.findOne({ _id: targetDiscordId }) ||
        await members.findOne({ discordId: targetDiscordId });
      if (!targetProfile) return res.status(404).json({ error: 'The selected member was not found.' });

      const result = await unoptInPlayer(targetDiscordId);
      if (!result ||
          !Number.isSafeInteger(result.removedCount) || result.removedCount < 0 ||
          !Number.isSafeInteger(result.failedCount) || result.failedCount < 0 ||
          !Number.isSafeInteger(result.slotCount) || result.slotCount < 0) {
        throw new Error('Opt-In removal returned an invalid result.');
      }
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({ targetDiscordId, ...result });
    } catch (error) {
      return sendError(res, error, 'Rounds-tab Opt-In removal failed:');
    }
  });

  const readMessageStaffSession = async (req, res) => {
    const session = await readSession(req, res);
    if (!session) return null;
    if (!MEMBER_ID_PATTERN.test(session.user.discordId || '')) {
      res.status(403).json({ error: 'Link your Discord account before using the message tool.' });
      return null;
    }
    if (typeof canGrabRoundReactions !== 'function') {
      res.status(503).json({ error: 'Message permissions are not configured.' });
      return null;
    }
    if (!await canGrabRoundReactions(session.user.discordId)) {
      res.status(403).json({
        error: 'Your linked Discord account does not have an allowed bot role.'
      });
      return null;
    }
    return session;
  };
  const parseMessageRequestBody = (req, res, next) => {
    express.raw({ type: MESSAGE_UPLOAD_CONTENT_TYPE, limit: '30mb' })(req, res, (error) => {
      if (error && error.type === 'entity.too.large') {
        return res.status(413).json({ error: 'The selected message attachments are too large.' });
      }
      if (error) return next(error);
      return next();
    });
  };

  app.get('/api/messages/options', limited(30), async (req, res) => {
    try {
      const session = await readMessageStaffSession(req, res);
      if (!session) return;
      if (!messageChannels) {
        return res.status(503).json({ error: 'Saved message channels are not configured.' });
      }
      const savedChannels = await messageChannels.find({}).toArray();
      if (savedChannels.some((channel) =>
        !channel || !MEMBER_ID_PATTERN.test(channel._id || '') ||
        typeof channel.name !== 'string' || !channel.name.trim())) {
        throw new Error('The saved message channel list contains invalid data.');
      }
      let options = { channels: [], roles: [] };
      let warning = '';
      if (typeof getMessageComposerOptions === 'function') {
        try {
          const liveOptions = await getMessageComposerOptions();
          if (!liveOptions || !Array.isArray(liveOptions.channels) ||
              !Array.isArray(liveOptions.roles) ||
              liveOptions.channels.some((channel) =>
                !channel || !MEMBER_ID_PATTERN.test(channel.id || '') ||
                typeof channel.name !== 'string') ||
              liveOptions.roles.some((role) =>
                !role || !MEMBER_ID_PATTERN.test(role.id || '') ||
                typeof role.name !== 'string')) {
            throw new Error('The message composer returned invalid channel or role options.');
          }
          options = liveOptions;
        } catch (error) {
          console.error('Message composer live options lookup failed:', error);
          warning = 'Live Discord channels and roles could not be loaded. Saved channels are shown; role mentions may be unavailable.';
        }
      } else {
        warning = 'Live Discord channels and roles are not configured. Saved channels are shown.';
      }
      const channelsById = new Map(options.channels.map((channel) => [channel.id, channel]));
      for (const channel of savedChannels) {
        const liveChannel = channelsById.get(channel._id);
        channelsById.set(channel._id, {
          id: channel._id,
          name: channel.name,
          saved: true,
          ...(liveChannel ? { liveName: liveChannel.name } : {})
        });
      }
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        ...options,
        channels: [...channelsById.values()]
          .sort((left, right) => left.name.localeCompare(right.name)),
        warning
      });
    } catch (error) {
      return sendError(res, error, 'Message composer options lookup failed:');
    }
  });

  app.get('/api/messages/channels/:channelId', limited(30), async (req, res) => {
    try {
      const session = await readMessageStaffSession(req, res);
      if (!session) return;
      if (typeof getMessageChannel !== 'function') {
        return res.status(503).json({ error: 'Message channel lookup is not configured.' });
      }
      const { channelId } = req.params;
      if (!MEMBER_ID_PATTERN.test(channelId || '')) {
        return res.status(400).json({ error: 'Enter a valid Discord channel ID.' });
      }
      const channel = await getMessageChannel(channelId);
      if (!channel || channel.id !== channelId || typeof channel.name !== 'string' ||
          !channel.name.trim()) {
        throw new Error('The Discord bot returned invalid channel data.');
      }
      const name = formatMessageChannelName(channel.name);
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({ channel: { id: channelId, name } });
    } catch (error) {
      if ([400, 404].includes(error.statusCode)) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      return sendError(res, error, 'Message channel lookup failed:');
    }
  });

  app.post('/api/messages/channels', limited(20), async (req, res) => {
    try {
      const session = await readMessageStaffSession(req, res);
      if (!session) return;
      if (!messageChannels || typeof getMessageChannel !== 'function') {
        return res.status(503).json({ error: 'Adding message channels is not configured.' });
      }
      const { channelId } = req.body || {};
      if (typeof channelId !== 'string' || !MEMBER_ID_PATTERN.test(channelId)) {
        return res.status(400).json({ error: 'Enter a valid Discord channel ID.' });
      }
      const channel = await getMessageChannel(channelId);
      if (!channel || channel.id !== channelId || typeof channel.name !== 'string' ||
          !channel.name.trim()) {
        throw new Error('The Discord bot returned invalid channel data.');
      }
      const name = formatMessageChannelName(channel.name);
      const writeResult = await messageChannels.updateOne(
        { _id: channelId },
        { $set: { name } },
        { upsert: true }
      );
      if (!writeResult || writeResult.acknowledged === false ||
          (!writeResult.matchedCount && !writeResult.upsertedCount)) {
        throw new Error('MongoDB did not confirm saving the message channel.');
      }
      const savedChannel = await messageChannels.findOne({ _id: channelId });
      if (!savedChannel || savedChannel.name !== name) {
        throw new Error('The saved message channel could not be verified.');
      }
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({ channel: { id: channelId, name, saved: true } });
    } catch (error) {
      if ([400, 404].includes(error.statusCode)) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      return sendError(res, error, 'Adding a message target channel failed:');
    }
  });

  app.delete('/api/messages/channels/:channelId', limited(20), async (req, res) => {
    try {
      const session = await readMessageStaffSession(req, res);
      if (!session) return;
      if (!messageChannels) {
        return res.status(503).json({ error: 'Saved message channels are not configured.' });
      }
      const { channelId } = req.params;
      if (!MEMBER_ID_PATTERN.test(channelId || '')) {
        return res.status(400).json({ error: 'Select a saved message channel to delete.' });
      }
      const result = await messageChannels.deleteOne({ _id: channelId });
      if (result.deletedCount !== 1) {
        return res.status(404).json({ error: 'The selected channel is not a saved message target.' });
      }
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({ channelId });
    } catch (error) {
      return sendError(res, error, 'Deleting a message target channel failed:');
    }
  });

  app.post('/api/messages', limited(6), parseMessageRequestBody, async (req, res) => {
    try {
      const session = await readMessageStaffSession(req, res);
      if (!session) return;
      if (!Buffer.isBuffer(req.body)) {
        return res.status(400).json({ error: 'The message request is invalid.' });
      }

      let body;
      try {
        body = JSON.parse(req.body.toString('utf8'));
      } catch {
        return res.status(400).json({ error: 'The message request is not valid JSON.' });
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return res.status(400).json({ error: 'The message request is invalid.' });
      }
      const {
        channelId,
        messageId = '',
        title = '',
        description = '',
        color = 'Gray',
        roleIds = [],
        imageFiles = [],
        txtFileContent = ''
      } = body;
      if (!MEMBER_ID_PATTERN.test(channelId || '') ||
          (messageId !== '' && !MEMBER_ID_PATTERN.test(messageId)) ||
          typeof title !== 'string' || title.length > 256 ||
          typeof description !== 'string' || description.length > 4096 ||
          typeof color !== 'string' ||
          !Object.prototype.hasOwnProperty.call(MESSAGE_COLOR_MAP, color) ||
          !Array.isArray(roleIds) || roleIds.length > 100 ||
          roleIds.some((roleId) => typeof roleId !== 'string' || !MEMBER_ID_PATTERN.test(roleId)) ||
          new Set(roleIds).size !== roleIds.length ||
          !Array.isArray(imageFiles) || imageFiles.length > MAX_MESSAGE_IMAGES ||
          typeof txtFileContent !== 'string' ||
          Buffer.byteLength(txtFileContent, 'utf8') > MAX_MESSAGE_TEXT_FILE_BYTES) {
        return res.status(400).json({ error: 'Review the message fields and try again.' });
      }

      let imageBytes = 0;
      const imageNames = new Set();
      const decodedImageFiles = [];
      for (const file of imageFiles) {
        if (!file || typeof file.name !== 'string' ||
            !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(file.name) ||
            !Object.prototype.hasOwnProperty.call(
              MESSAGE_IMAGE_CONTENT_TYPES,
              path.extname(file.name).toLowerCase()
            ) ||
            typeof file.contentType !== 'string' ||
            MESSAGE_IMAGE_CONTENT_TYPES[path.extname(file.name).toLowerCase()] !== file.contentType ||
            typeof file.base64 !== 'string' ||
            !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.base64) ||
            file.base64.length > Math.ceil(MAX_MESSAGE_IMAGE_FILE_BYTES / 3) * 4) {
          return res.status(400).json({ error: 'Choose up to 10 supported image files.' });
        }
        if (imageNames.has(file.name.toLowerCase())) {
          return res.status(400).json({ error: 'Each image attachment must have a unique file name.' });
        }
        imageNames.add(file.name.toLowerCase());
        const bytes = Buffer.from(file.base64, 'base64');
        if (!bytes.length || bytes.length > MAX_MESSAGE_IMAGE_FILE_BYTES ||
            bytes.toString('base64') !== file.base64 ||
            detectBadgeImageContentType(bytes) !== file.contentType) {
          return res.status(400).json({
            error: 'An image file is invalid or exceeds the 8 MB per-image limit.'
          });
        }
        imageBytes += bytes.length;
        if (imageBytes > MAX_MESSAGE_IMAGE_TOTAL_BYTES) {
          return res.status(400).json({
            error: 'Keep the total image size at or below 20 MB.'
          });
        }
        decodedImageFiles.push({ name: file.name, contentType: file.contentType, bytes });
      }
      const appendedDescription = txtFileContent
        ? description ? `${description}\n\n${txtFileContent}` : txtFileContent
        : description;
      if (appendedDescription.length > 4096) {
        return res.status(400).json({
          error: 'The description and .txt file must fit within Discord’s 4,096-character embed limit.'
        });
      }
      if (typeof sendBotMessage !== 'function') {
        return res.status(503).json({ error: 'The message tool is not configured.' });
      }
      const result = await sendBotMessage({
        channelId,
        messageId,
        title,
        description: appendedDescription,
        color,
        roleIds,
        imageFiles: decodedImageFiles,
        actorLabel: session.user.username
      });
      if (!result || !MEMBER_ID_PATTERN.test(result.messageId || '') ||
          result.edited !== (messageId !== '')) {
        throw new Error('The bot returned an invalid message operation result.');
      }
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({ messageId: result.messageId, edited: result.edited });
    } catch (error) {
      if ([400, 404, 409].includes(error.statusCode)) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      return sendError(res, error, 'Bot message operation failed:');
    }
  });

  app.get('/api/rounds/temp-vc/channels', limited(60), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!MEMBER_ID_PATTERN.test(session.user.discordId || '')) {
        return res.status(403).json({
          error: 'Link your Discord account before using Temporary Voice Chat.'
        });
      }
      if (typeof canGrabRoundReactions !== 'function' ||
          typeof listTempVcChannels !== 'function') {
        return res.status(503).json({ error: 'Temporary Voice Chat is not configured.' });
      }
      if (!await canGrabRoundReactions(session.user.discordId)) {
        return res.status(403).json({
          error: 'Your linked Discord account does not have an allowed bot role.'
        });
      }

      const channels = await listTempVcChannels();
      if (!Array.isArray(channels) ||
          channels.some((channel) =>
            !channel || typeof channel.key !== 'string' || typeof channel.name !== 'string')) {
        throw new Error('Configured voice channels returned an invalid result.');
      }
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({ channels });
    } catch (error) {
      return sendError(res, error, 'Temporary Voice Chat channel lookup failed:');
    }
  });

  app.post('/api/rounds/temp-vc', limited(10), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!MEMBER_ID_PATTERN.test(session.user.discordId || '')) {
        return res.status(403).json({
          error: 'Link your Discord account before using Temporary Voice Chat.'
        });
      }
      if (typeof canGrabRoundReactions !== 'function' ||
          typeof listTempVcChannels !== 'function' ||
          typeof grantTempVcAccess !== 'function') {
        return res.status(503).json({ error: 'Temporary Voice Chat is not configured.' });
      }
      if (!await canGrabRoundReactions(session.user.discordId)) {
        return res.status(403).json({
          error: 'Your linked Discord account does not have an allowed bot role.'
        });
      }

      const channelKey = typeof req.body?.channelKey === 'string'
        ? req.body.channelKey.trim()
        : '';
      const userDiscordIds = req.body?.userDiscordIds;
      if (!channelKey || channelKey.length > 100) {
        return res.status(400).json({ error: 'Choose a configured voice channel.' });
      }
      if (!Array.isArray(userDiscordIds) || userDiscordIds.length > 3 ||
          userDiscordIds.some((discordId) =>
            typeof discordId !== 'string' || !MEMBER_ID_PATTERN.test(discordId)) ||
          new Set(userDiscordIds).size !== userDiscordIds.length) {
        return res.status(400).json({
          error: 'Choose up to three different valid Hoedown members.'
        });
      }
      if (!members) return res.status(503).json({ error: 'Member data is not configured.' });
      for (const discordId of userDiscordIds) {
        const member = await members.findOne({ _id: discordId }) ||
          await members.findOne({ discordId });
        if (!member) {
          return res.status(404).json({ error: 'One of the selected members was not found.' });
        }
      }

      const configuredChannels = await listTempVcChannels();
      if (!Array.isArray(configuredChannels) ||
          !configuredChannels.some((channel) => channel.key === channelKey)) {
        return res.status(400).json({ error: 'Choose an available configured voice channel.' });
      }
      const result = await grantTempVcAccess({
        channelKey,
        userIds: userDiscordIds,
        actorLabel: session.user.username
      });
      if (!result ||
          typeof result.channelName !== 'string' ||
          !Number.isSafeInteger(result.userGrantedCount) || result.userGrantedCount < 0 ||
          typeof result.fillInGranted !== 'boolean' ||
          !Number.isSafeInteger(result.failedCount) || result.failedCount < 0) {
        throw new Error('Temporary Voice Chat returned an invalid result.');
      }
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        channelName: result.channelName,
        userGrantedCount: result.userGrantedCount,
        fillInGranted: result.fillInGranted,
        failedCount: result.failedCount
      });
    } catch (error) {
      return sendError(res, error, 'Temporary Voice Chat action failed:');
    }
  });

  app.get('/api/rounds/hoedown-reset/impact', limited(30), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!MEMBER_ID_PATTERN.test(session.user.discordId || '')) {
        return res.status(403).json({
          error: 'Link your Discord account before using Hoedown Reset.'
        });
      }
      if (typeof canGrabRoundReactions !== 'function' ||
          typeof getHoedownResetImpactAction !== 'function') {
        return res.status(503).json({ error: 'Hoedown Reset is not configured.' });
      }
      if (!await canGrabRoundReactions(session.user.discordId)) {
        return res.status(403).json({
          error: 'Your linked Discord account does not have an allowed bot role.'
        });
      }

      const impact = await getHoedownResetImpactAction();
      if (!impact || !Array.isArray(impact.actions) ||
          impact.actions.some((action) =>
            !action || typeof action.description !== 'string' ||
            typeof action.channelKey !== 'string' || typeof action.action !== 'string')) {
        throw new Error('Hoedown Reset returned an invalid impact summary.');
      }
      const impactId = getHoedownResetImpactId(impact.actions);
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        impactId,
        actions: summarizeHoedownResetImpact(impact.actions)
      });
    } catch (error) {
      return sendError(res, error, 'Hoedown Reset impact lookup failed:');
    }
  });

  app.post('/api/rounds/hoedown-reset', limited(3), async (req, res) => {
    let resetLockAcquired = false;
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!MEMBER_ID_PATTERN.test(session.user.discordId || '')) {
        return res.status(403).json({
          error: 'Link your Discord account before using Hoedown Reset.'
        });
      }
      if (typeof canGrabRoundReactions !== 'function' ||
          typeof getHoedownResetImpactAction !== 'function' ||
          typeof performHoedownResetAction !== 'function' ||
          typeof logHoedownResetUsageAction !== 'function') {
        return res.status(503).json({ error: 'Hoedown Reset is not configured.' });
      }
      if (!await canGrabRoundReactions(session.user.discordId)) {
        return res.status(403).json({
          error: 'Your linked Discord account does not have an allowed bot role.'
        });
      }
      if (hoedownResetRunning) {
        return res.status(409).json({ error: 'A Hoedown Reset is already in progress.' });
      }

      const password = req.body?.password;
      const confirmationId = req.body?.impactId;
      if (typeof password !== 'string' || !password || password.length > 256) {
        return res.status(400).json({ error: 'Enter your Team App account password to confirm.' });
      }
      if (typeof confirmationId !== 'string' || !/^[a-f0-9]{64}$/.test(confirmationId)) {
        return res.status(400).json({ error: 'Review the reset impact before confirming.' });
      }

      const impact = await getHoedownResetImpactAction();
      if (!impact || !Array.isArray(impact.actions)) {
        throw new Error('Hoedown Reset returned an invalid impact summary.');
      }
      const currentImpactId = getHoedownResetImpactId(impact.actions);
      if (confirmationId !== currentImpactId) {
        return res.status(409).json({
          error: 'The reset settings changed. Review the updated impact before confirming.'
        });
      }
      if (impact.actions.length === 0) {
        return res.status(409).json({ error: 'No Hoedown Reset actions are currently enabled.' });
      }
      if (!await bcrypt.compare(password, session.user.passwordHash)) {
        await logHoedownResetUsageAction({
          settings: impact.settings,
          actor: {
            username: session.user.username,
            discordId: session.user.discordId
          },
          message: '(denied: incorrect Team App password)'
        });
        return res.status(401).json({ error: 'Team App account password is incorrect.' });
      }
      if (hoedownResetRunning) {
        return res.status(409).json({ error: 'A Hoedown Reset is already in progress.' });
      }

      hoedownResetRunning = true;
      resetLockAcquired = true;
      await logHoedownResetUsageAction({
        settings: impact.settings,
        actor: {
          username: session.user.username,
          discordId: session.user.discordId
        },
        message: '(attempt from Team App)'
      });
      const result = await performHoedownResetAction({
        settings: impact.settings,
        actor: {
          username: session.user.username,
          discordId: session.user.discordId
        }
      });
      if (!result ||
          !Number.isSafeInteger(result.plannedCount) || result.plannedCount < 0 ||
          !Number.isSafeInteger(result.completedCount) || result.completedCount < 0 ||
          !Number.isSafeInteger(result.failedCount) || result.failedCount < 0 ||
          !Array.isArray(result.failed)) {
        throw new Error('Hoedown Reset returned an invalid execution result.');
      }
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        plannedCount: result.plannedCount,
        completedCount: result.completedCount,
        failedCount: result.failedCount,
        failed: result.failed.map((action) => ({
          description: action.description,
          error: action.error
        }))
      });
    } catch (error) {
      return sendError(res, error, 'Hoedown Reset action failed:');
    } finally {
      if (resetLockAcquired) hoedownResetRunning = false;
    }
  });

  app.post('/api/members/:discordId/reset-member-app-password', limited(5), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!memberAccounts) return res.status(503).json({ error: 'Member App accounts are not configured.' });

      const { discordId } = req.params;
      if (!MEMBER_ID_PATTERN.test(discordId)) {
        return res.status(400).json({ error: 'A valid Discord ID is required.' });
      }
      const account = await memberAccounts.findOne({ discordId });
      if (!account) return res.status(404).json({ error: 'This member does not have a Member App account.' });

      const temporaryPassword = generatePassword();
      const result = await memberAccounts.updateOne({ _id: account._id }, {
        $set: {
          passwordHash: await bcrypt.hash(temporaryPassword, 12),
          mustChangePassword: true
        },
        $inc: { tokenVersion: 1 }
      });
      if (!result.matchedCount) {
        return res.status(404).json({ error: 'This member’s Member App account no longer exists.' });
      }

      let auditLogged = false;
      try {
        await audit.insertOne(withPermanentAuditTimestamp({
          actor: 'team-app',
          actorUsername: session.user.username,
          actorDiscordId: session.user.discordId || null,
          action: 'reset-member-app-password',
          username: account.username,
          at: new Date(),
          details: { discordId, sessionsRevoked: true }
        }));
        auditLogged = true;
      } catch (error) {
        console.error('Team App member password reset audit write failed:', safeErrorSummary(error));
        alertAuditWriteFailure('Member App password reset audit');
      }

      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        username: account.username,
        discordId,
        temporaryPassword,
        sessionsRevoked: true,
        auditLogged
      });
    } catch (error) {
      return sendError(res, error, 'Team App Member App password reset failed:');
    }
  });

  app.patch('/api/members/:discordId', limited(30), async (req, res) => {
    let discordNicknameUpdated = false;
    try {
      const session = await readSession(req, res);
      if (!session) return;
      if (!members) return res.status(503).json({ error: 'Member data is not configured.' });

      const { discordId } = req.params;
      if (!MEMBER_ID_PATTERN.test(discordId)) {
        return res.status(400).json({ error: 'A valid Discord ID is required.' });
      }
      let updates;
      try {
        updates = normalizeMemberUpdates(req.body);
      } catch (error) {
        return res.status(400).json({ error: error.message });
      }

      const currentProfile = await members.findOne({ _id: discordId });
      if (!currentProfile) return res.status(404).json({ error: 'Member not found.' });
      if (Object.hasOwn(updates, 'nickname') &&
          typeof currentProfile.badgeDisplayId === 'string' &&
          BADGE_ID_PATTERN.test(currentProfile.badgeDisplayId)) {
        const displayedBadge = badges && await badges.findOne({
          _id: new ObjectId(currentProfile.badgeDisplayId)
        });
        if (displayedBadge?.emoji) {
          const prefix = displayedBadge.emoji;
          const legacyPrefix = `${prefix} `;
          const requestedBaseNickname = updates.nickname.startsWith(legacyPrefix)
            ? updates.nickname.slice(legacyPrefix.length)
            : updates.nickname.startsWith(prefix)
              ? updates.nickname.slice(prefix.length)
            : updates.nickname;
          const baseNickname = requestedBaseNickname ||
            String(currentProfile.username || discordId).trim();
          const nickname = `${prefix}${baseNickname}`;
          if (nickname.length > MEMBER_FIELD_LIMITS.nickname) {
            return res.status(400).json({
              error: 'The member name is too long to add the badge emoji (32-character nickname limit).'
            });
          }
          updates.nickname = nickname;
          updates.badgeDisplayBaseNickname = baseNickname;
        }
      }
      if (Object.hasOwn(updates, 'nickname') && updates.nickname !== (currentProfile.nickname || '')) {
        if (typeof updateDiscordNickname !== 'function') {
          return res.status(503).json({ error: 'Discord nickname syncing is not configured.' });
        }
        try {
          await updateDiscordNickname(discordId, updates.nickname);
          discordNicknameUpdated = true;
        } catch (error) {
          console.error('Discord nickname update failed:', error);
          const code = Number(error.code);
          const message = code === 50013
            ? 'The bot cannot change this member’s nickname. Check its Manage Nicknames permission and role hierarchy.'
            : code === 10007
              ? 'This Discord user is not a member of the configured server.'
              : 'Could not update the Discord nickname. The member profile was not saved.';
          return res.status(502).json({ error: message });
        }
      }

      const result = await members.updateOne({ _id: discordId }, { $set: updates });
      if (!result.matchedCount) {
        if (discordNicknameUpdated) {
          return res.status(503).json({
            error: 'Discord nickname was updated, but the member profile no longer exists in MongoDB.'
          });
        }
        return res.status(404).json({ error: 'Member not found.' });
      }
      const profile = await members.findOne({ _id: discordId });
      if (!profile) {
        if (discordNicknameUpdated) {
          return res.status(503).json({
            error: 'Discord nickname was updated, but the member profile could not be reloaded from MongoDB.'
          });
        }
        return res.status(404).json({ error: 'Member not found.' });
      }
      res.set('Cache-Control', 'private, no-store');
      return res.status(200).json({
        member: serializeMember(profile),
        discordNicknameUpdated
      });
    } catch (error) {
      if (discordNicknameUpdated) {
        console.error('Member profile save failed after Discord nickname was updated:', error);
        return res.status(503).json({
          error: 'Discord nickname was updated, but the member profile could not be saved to MongoDB. Please retry the update.'
        });
      }
      return sendError(res, error, 'Member update failed:');
    }
  });

  app.post('/api/auth/logout', limited(60), async (req, res) => {
    try {
      const session = await readSession(req, res);
      if (!session) return;
      const result = await teamAccounts.updateOne(
        { _id: session.user._id, tokenVersion: session.payload.ver },
        { $inc: { tokenVersion: 1 }, $unset: { activeDeviceId: '', activeSessionExpiresAt: '' } }
      );
      if (!result.matchedCount) return res.status(401).json({ error: 'Session expired. Please sign in again.' });
      await devices.updateOne(
        { userId: session.user._id, deviceId: session.payload.deviceId },
        { $set: { lastLogoutAt: new Date(), lastSeenAt: new Date() } }
      );
      return res.status(200).json({ loggedOut: true });
    } catch (error) {
      return sendError(res, error, 'Session sign-out failed:');
    }
  });

  app.get('/api/admin/users', limited(60), async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    try {
      const accounts = await teamAccounts.find({}, {
        projection: {
          _id: 0,
          username: 1,
          discordId: 1,
          discordUsername: 1,
          discordAvatarUrl: 1,
          active: 1,
          createdAt: 1,
          lastLoginAt: 1,
          lastAppVersion: 1
        }
      }).sort({ username: 1 }).toArray();
      return res.status(200).json({
        accounts: accounts.map((item) => ({
          username: item.username,
          discordId: typeof item.discordId === 'string' ? item.discordId : '',
          discordUsername: typeof item.discordUsername === 'string' ? item.discordUsername : '',
          discordAvatarUrl: validDiscordAvatarUrl(item.discordAvatarUrl) ? item.discordAvatarUrl : '',
          active: item.active !== false,
          createdAt: item.createdAt instanceof Date ? item.createdAt.toISOString() : null,
          lastLoginAt: item.lastLoginAt instanceof Date ? item.lastLoginAt.toISOString() : null,
          lastAppVersion: typeof item.lastAppVersion === 'string' ? item.lastAppVersion : null
        }))
      });
    } catch (error) {
      return sendError(res, error, 'Admin account listing failed:');
    }
  });

  app.get('/api/admin/member-accounts', limited(60), async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    try {
      const accounts = await memberAccounts.find({}, {
        projection: {
          _id: 0,
          username: 1,
          discordId: 1,
          discordUsername: 1,
          discordAvatarUrl: 1,
          active: 1,
          createdAt: 1,
          lastLoginAt: 1
        }
      }).sort({ username: 1 }).toArray();
      return res.status(200).json({
        accounts: accounts.map((item) => ({
          username: item.username,
          discordId: typeof item.discordId === 'string' ? item.discordId : '',
          discordUsername: typeof item.discordUsername === 'string' ? item.discordUsername : '',
          discordAvatarUrl: validDiscordAvatarUrl(item.discordAvatarUrl) ? item.discordAvatarUrl : '',
          active: item.active !== false,
          createdAt: item.createdAt instanceof Date ? item.createdAt.toISOString() : null,
          lastLoginAt: item.lastLoginAt instanceof Date ? item.lastLoginAt.toISOString() : null
        }))
      });
    } catch (error) {
      return sendError(res, error, 'Admin Member App account listing failed:');
    }
  });

  app.get('/api/admin/beta-testers', limited(60), async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    if (!betaTesters) return res.status(503).json({ error: 'Beta Tester applications are not available.' });
    try {
      const applications = await betaTesters.find({}, {
        projection: { _id: 0, discordId: 1, username: 1, nickname: 1, status: 1, appliedAt: 1, reviewedAt: 1 }
      }).sort({ appliedAt: -1 }).toArray();
      const serializeDate = (value) => value instanceof Date && Number.isFinite(value.getTime())
        ? value.toISOString()
        : null;
      return res.status(200).json({
        applications: applications.map((application) => ({
          discordId: typeof application.discordId === 'string' ? application.discordId : '',
          username: typeof application.username === 'string' ? application.username : '',
          nickname: typeof application.nickname === 'string' ? application.nickname : '',
          status: ['pending', 'approved', 'denied'].includes(application.status)
            ? application.status
            : 'pending',
          appliedAt: serializeDate(application.appliedAt),
          reviewedAt: serializeDate(application.reviewedAt)
        }))
      });
    } catch (error) {
      return sendError(res, error, 'Beta Tester application listing failed:');
    }
  });

  app.post('/api/admin/beta-testers/:discordId/:action(approve|deny)', adminMutationLimit, async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    const discordId = String(req.params.discordId || '');
    if (!MEMBER_ID_PATTERN.test(discordId)) {
      return res.status(400).json({ error: 'A valid Discord user ID is required.' });
    }
    if (!betaTesters) return res.status(503).json({ error: 'Beta Tester applications are not available.' });
    if (typeof manageBetaTesterRoleCallback !== 'function') {
      return res.status(503).json({ error: 'Discord role management is not available.' });
    }
    const nextStatus = req.params.action === 'approve' ? 'approved' : 'denied';
    let application;
    let previousStatus = 'pending';
    let roleSynchronized = false;
    let roleSyncResult;
    try {
      application = await betaTesters.findOne({ _id: discordId });
      if (!application) return res.status(404).json({ error: 'Beta Tester application was not found.' });
      previousStatus = ['pending', 'approved', 'denied'].includes(application.status)
        ? application.status
        : 'pending';
      roleSyncResult = await manageBetaTesterRoleCallback({
        discordId,
        shouldHaveRole: nextStatus === 'approved'
      });
      roleSynchronized = true;

      const now = new Date();
      const statusFilter = Object.prototype.hasOwnProperty.call(application, 'status')
        ? { status: application.status }
        : { status: { $exists: false } };
      const result = await betaTesters.updateOne(
        { _id: discordId, ...statusFilter },
        { $set: { status: nextStatus, reviewedAt: now, updatedAt: now }, $inc: { version: 1 } }
      );
      if (!result.matchedCount) {
        const latestApplication = await betaTesters.findOne({ _id: discordId });
        await manageBetaTesterRoleCallback({
          discordId,
          shouldHaveRole: latestApplication?.status === 'approved'
        });
        roleSynchronized = false;
        return res.status(409).json({ error: 'The application changed during review. Refresh and try again.' });
      }

      await recordAdminAction('review-beta-tester', discordId, {
        status: nextStatus,
        previousStatus,
        roleId: MEMBER_APP_BETA_TESTER_ROLE_ID
      });
      let welcomeMessageSent;
      if (nextStatus === 'approved' && roleSyncResult?.changed) {
        try {
          if (typeof sendBetaTesterWelcomeCallback !== 'function') {
            throw new Error('Beta Tester welcome message sending is not available.');
          }
          await sendBetaTesterWelcomeCallback({ discordId });
          welcomeMessageSent = true;
        } catch (welcomeError) {
          console.error('Could not send Beta Tester welcome message:', safeErrorSummary(welcomeError));
          welcomeMessageSent = false;
        }
      }
      return res.status(200).json({
        discordId,
        status: nextStatus,
        reviewedAt: now.toISOString(),
        ...(typeof welcomeMessageSent === 'boolean' ? { welcomeMessageSent } : {})
      });
    } catch (error) {
      if (roleSynchronized) {
        try {
          const latestApplication = await betaTesters.findOne({ _id: discordId });
          await manageBetaTesterRoleCallback({
            discordId,
            shouldHaveRole: latestApplication
              ? latestApplication.status === 'approved'
              : previousStatus === 'approved'
          });
        } catch (syncError) {
          console.error('Could not restore Beta Tester role state:', safeErrorSummary(syncError));
        }
      }
      return sendError(res, error, 'Beta Tester review failed:');
    }
  });

  app.get('/api/admin/users/:username/devices', limited(60), async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    const username = normalizeUsername(req.params.username);
    if (!USERNAME_PATTERN.test(username)) return res.status(400).json({ error: 'A valid username is required.' });
    try {
      const user = await teamAccounts.findOne({ username });
      if (!user) return res.status(404).json({ error: 'Account was not found.' });
      const history = await devices.find({ userId: user._id }, {
        projection: { _id: 0, userId: 0 }
      }).sort({ lastSeenAt: -1 }).toArray();
      const sessionExpiry = user.activeSessionExpiresAt instanceof Date
        ? user.activeSessionExpiresAt.getTime()
        : Date.parse(user.activeSessionExpiresAt);
      return res.status(200).json({
        username,
        devices: history.map((entry) => ({
          ...entry,
          isCurrent: user.active !== false && user.activeDeviceId === entry.deviceId &&
            Number.isFinite(sessionExpiry) && sessionExpiry > Date.now(),
          sessionExpiresAt: user.activeDeviceId === entry.deviceId &&
            Number.isFinite(sessionExpiry) && sessionExpiry > Date.now()
            ? new Date(sessionExpiry)
            : null
        }))
      });
    } catch (error) {
      return sendError(res, error, 'Admin device listing failed:');
    }
  });

  app.post('/api/admin/users', adminMutationLimit, async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    const username = normalizeUsername(req.body && req.body.username);
    if (!USERNAME_PATTERN.test(username)) return res.status(400).json({ error: 'Username must be 1-64 letters, numbers, dots, underscores, or hyphens.' });
    const rawDiscordId = req.body?.discordId;
    if (rawDiscordId !== undefined && typeof rawDiscordId !== 'string') {
      return res.status(400).json({ error: 'Discord ID must be text.' });
    }
    const discordId = typeof rawDiscordId === 'string' ? rawDiscordId.trim() : '';
    if (discordId && !MEMBER_ID_PATTERN.test(discordId)) {
      return res.status(400).json({ error: 'Enter a valid Discord user ID.' });
    }
    try {
      let discordProfile = null;
      if (discordId) {
        const existingLink = await teamAccounts.findOne({ discordId });
        if (existingLink) return res.status(409).json({ error: 'That Discord ID is already linked to an app account.' });
        if (typeof getDiscordProfile !== 'function') {
          return res.status(503).json({ error: 'Discord profile lookup is not available.' });
        }
        try {
          discordProfile = await getDiscordProfile(discordId);
        } catch (error) {
          console.error('Discord profile lookup failed during account creation:', error);
          return res.status(502).json({ error: 'The bot could not verify that Discord ID.' });
        }
        if (!discordProfile || typeof discordProfile.username !== 'string' ||
            !validDiscordAvatarUrl(discordProfile.avatarUrl)) {
          return res.status(502).json({ error: 'The bot returned an invalid Discord profile.' });
        }
      }
      const password = generatePassword();
      await teamAccounts.insertOne({
        username,
        passwordHash: await bcrypt.hash(password, 12),
        active: true,
        tokenVersion: 0,
        mustChangePassword: true,
        createdAt: new Date(),
        ...(discordProfile ? {
          discordId,
          discordUsername: discordProfile.username,
          discordAvatarUrl: discordProfile.avatarUrl
        } : {})
      });
      const auditLogged = await recordAdminAction('create-account', username);
      return res.status(201).json({
        username,
        password,
        discordId,
        discordUsername: discordProfile?.username || '',
        discordAvatarUrl: discordProfile?.avatarUrl || '',
        auditLogged
      });
    } catch (error) {
      if (error.code === 11000) return res.status(409).json({ error: 'That username already exists.' });
      return sendError(res, error, 'Admin account creation failed:');
    }
  });

  app.post('/api/admin/member-accounts', adminMutationLimit, async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    if (typeof req.body?.discordId !== 'string') {
      return res.status(400).json({ error: 'Discord ID must be text.' });
    }
    const discordId = req.body.discordId.trim();
    if (!MEMBER_ID_PATTERN.test(discordId)) {
      return res.status(400).json({ error: 'Enter a valid Discord user ID.' });
    }
    if (!members) return res.status(503).json({ error: 'The Hoedown member roster is not available.' });
    if (typeof getDiscordProfile !== 'function') {
      return res.status(503).json({ error: 'Discord profile lookup is not available.' });
    }

    try {
      const rosterMember = await members.findOne({ _id: discordId }, { projection: { _id: 1 } });
      if (!rosterMember) {
        return res.status(400).json({ error: 'That Discord ID is not listed in the Hoedown member roster.' });
      }
      if (await memberAccounts.findOne({ discordId })) {
        return res.status(409).json({ error: 'A Member App account already exists for that Discord ID.' });
      }

      let discordProfile;
      try {
        discordProfile = await getDiscordProfile(discordId);
      } catch (error) {
        console.error('Discord profile lookup failed during Member App account creation:', error);
        return res.status(502).json({ error: 'The bot could not verify that Discord ID.' });
      }
      const discordUsername = typeof discordProfile?.username === 'string'
        ? discordProfile.username.trim()
        : '';
      if (!USERNAME_PATTERN.test(discordUsername) ||
          !validDiscordAvatarUrl(discordProfile?.avatarUrl)) {
        return res.status(502).json({ error: 'The bot returned an invalid Discord profile.' });
      }
      const username = normalizeUsername(discordUsername);
      if (await memberAccounts.findOne({ username })) {
        return res.status(409).json({ error: 'That Discord username already has a Member App account.' });
      }

      const account = await createMemberAccount(memberAccounts, {
        discordId,
        discordUsername,
        discordAvatarUrl: discordProfile.avatarUrl
      });
      const auditLogged = await recordAdminAction('provision-member-account', account.username, {
        discordId,
        discordUsername,
        source: 'account-manager'
      });
      return res.status(201).json({
        username: account.username,
        password: account.password,
        discordId,
        discordUsername,
        discordAvatarUrl: discordProfile.avatarUrl,
        auditLogged
      });
    } catch (error) {
      if (error.code === 11000) {
        return res.status(409).json({ error: 'A Member App account already exists for that Discord ID or username.' });
      }
      return sendError(res, error, 'Admin Member App account creation failed:');
    }
  });

  app.post('/api/admin/member-accounts/link-discord', adminMutationLimit, async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    const username = normalizeUsername(req.body && req.body.username);
    const discordId = typeof req.body?.discordId === 'string' ? req.body.discordId.trim() : '';
    if (!USERNAME_PATTERN.test(username) || !MEMBER_ID_PATTERN.test(discordId)) {
      return res.status(400).json({ error: 'A valid Member App username and Discord ID are required.' });
    }
    if (!members) return res.status(503).json({ error: 'The Hoedown member roster is not available.' });
    if (typeof getDiscordProfile !== 'function') {
      return res.status(503).json({ error: 'Discord profile lookup is not available.' });
    }

    try {
      const account = await memberAccounts.findOne({ username });
      if (!account) return res.status(404).json({ error: 'Member App account was not found.' });
      if (!await members.findOne({ _id: discordId }, { projection: { _id: 1 } })) {
        return res.status(400).json({ error: 'That Discord ID is not listed in the Hoedown member roster.' });
      }
      const existingLink = await memberAccounts.findOne({
        discordId,
        _id: { $ne: account._id }
      });
      if (existingLink) {
        return res.status(409).json({ error: 'That Discord ID is already linked to another Member App account.' });
      }

      let discordProfile;
      try {
        discordProfile = await getDiscordProfile(discordId);
      } catch (error) {
        console.error('Discord profile lookup failed while linking a Member App account:', error);
        return res.status(502).json({ error: 'The bot could not verify that Discord ID.' });
      }
      if (!discordProfile || typeof discordProfile.username !== 'string' ||
          !validDiscordAvatarUrl(discordProfile.avatarUrl)) {
        return res.status(502).json({ error: 'The bot returned an invalid Discord profile.' });
      }
      const result = await memberAccounts.updateOne({ _id: account._id }, {
        $set: {
          discordId,
          discordUsername: discordProfile.username,
          discordAvatarUrl: discordProfile.avatarUrl
        },
        $inc: { tokenVersion: 1 }
      });
      if (!result.matchedCount) return res.status(404).json({ error: 'Member App account was not found.' });
      const auditLogged = await recordAdminAction('link-discord-account', username, {
        discordId,
        accountType: 'member',
        sessionsRevoked: true
      });
      return res.status(200).json({
        username,
        discordId,
        discordUsername: discordProfile.username,
        discordAvatarUrl: discordProfile.avatarUrl,
        auditLogged
      });
    } catch (error) {
      if (error.code === 11000) {
        return res.status(409).json({ error: 'That Discord ID is already linked to another Member App account.' });
      }
      return sendError(res, error, 'Member App Discord link update failed:');
    }
  });

  app.get('/api/admin/member-accounts/:username/devices', limited(60), async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    const username = normalizeUsername(req.params.username);
    if (!USERNAME_PATTERN.test(username)) return res.status(400).json({ error: 'A valid username is required.' });
    try {
      const account = await memberAccounts.findOne({ username });
      if (!account) return res.status(404).json({ error: 'Member App account was not found.' });
      const history = await devices.find({ userId: account._id }, {
        projection: { _id: 0, userId: 0 }
      }).sort({ lastSeenAt: -1 }).toArray();
      return res.status(200).json({ username, devices: history.map((entry) => ({ ...entry, isCurrent: false })) });
    } catch (error) {
      return sendError(res, error, 'Admin Member App device listing failed:');
    }
  });

  app.post('/api/admin/member-accounts/:action(set-active|revoke-sessions|reset-password)', adminMutationLimit, async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    const action = req.params.action;
    const username = normalizeUsername(req.body && req.body.username);
    if (!USERNAME_PATTERN.test(username)) return res.status(400).json({ error: 'A valid username is required.' });
    try {
      let update;
      const response = { username };
      if (action === 'set-active') {
        if (typeof req.body.active !== 'boolean') {
          return res.status(400).json({ error: 'Active status must be true or false.' });
        }
        update = req.body.active
          ? { $set: { active: true } }
          : { $set: { active: false }, $inc: { tokenVersion: 1 } };
        response.active = req.body.active;
        response.sessionsRevoked = !req.body.active;
      } else if (action === 'revoke-sessions') {
        update = { $inc: { tokenVersion: 1 } };
        response.sessionsRevoked = true;
      } else {
        const password = generatePassword();
        update = {
          $set: { passwordHash: await bcrypt.hash(password, 12), mustChangePassword: true },
          $inc: { tokenVersion: 1 }
        };
        response.password = password;
        response.sessionsRevoked = true;
      }
      const result = await memberAccounts.updateOne({ username }, update);
      if (!result.matchedCount) return res.status(404).json({ error: 'Member App account was not found.' });
      response.auditLogged = await recordAdminAction(action, username, { accountType: 'member' });
      return res.status(200).json(response);
    } catch (error) {
      return sendError(res, error, `Admin Member App ${action} failed:`);
    }
  });

  app.post('/api/admin/member-accounts/delete', adminMutationLimit, async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    const username = normalizeUsername(req.body && req.body.username);
    if (!USERNAME_PATTERN.test(username)) return res.status(400).json({ error: 'A valid Member App username is required.' });
    try {
      const deletion = await deleteAccountAndDeviceHistory(memberAccounts, username);
      if (!deletion) return res.status(404).json({ error: 'Member App account was not found.' });
      const auditLogged = await recordAdminAction('delete-account', username, {
        accountType: 'member',
        deviceHistoryDeleted: deletion.deviceHistoryDeleted
      });
      return res.status(200).json({
        username,
        deleted: true,
        deviceHistoryDeleted: deletion.deviceHistoryDeleted,
        auditLogged
      });
    } catch (error) {
      return sendError(res, error, 'Admin Member App account deletion failed:');
    }
  });

  app.post('/api/admin/member-accounts/revoke-device', adminMutationLimit, async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    const username = normalizeUsername(req.body && req.body.username);
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.toLowerCase() : '';
    if (!USERNAME_PATTERN.test(username) || !DEVICE_ID_PATTERN.test(deviceId)) {
      return res.status(400).json({ error: 'A valid username and device ID are required.' });
    }
    try {
      const account = await memberAccounts.findOne({ username });
      if (!account) return res.status(404).json({ error: 'Member App account was not found.' });
      const device = await devices.findOne({ userId: account._id, deviceId });
      if (!device) return res.status(404).json({ error: 'Device was not found.' });
      return res.status(409).json({
        error: 'Member App sessions are account-wide. Use Revoke sessions to sign out all active sessions.'
      });
    } catch (error) {
      return sendError(res, error, 'Admin Member App device revocation failed:');
    }
  });

  app.post('/api/admin/users/link-discord', adminMutationLimit, async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    const username = normalizeUsername(req.body && req.body.username);
    if (!USERNAME_PATTERN.test(username)) {
      return res.status(400).json({ error: 'A valid account username is required.' });
    }
    if (typeof req.body?.discordId !== 'string') {
      return res.status(400).json({ error: 'Discord ID must be text.' });
    }
    const discordId = req.body.discordId.trim();
    if (discordId && !MEMBER_ID_PATTERN.test(discordId)) {
      return res.status(400).json({ error: 'Enter a valid Discord user ID.' });
    }

    try {
      let update;
      let discordProfile = null;
      if (discordId) {
        const existingLink = await teamAccounts.findOne({ discordId, username: { $ne: username } });
        if (existingLink) return res.status(409).json({ error: 'That Discord ID is already linked to another app account.' });
        if (typeof getDiscordProfile !== 'function') {
          return res.status(503).json({ error: 'Discord profile lookup is not available.' });
        }
        try {
          discordProfile = await getDiscordProfile(discordId);
        } catch (error) {
          console.error('Discord profile lookup failed while linking an app account:', error);
          return res.status(502).json({ error: 'The bot could not verify that Discord ID.' });
        }
        if (!discordProfile || typeof discordProfile.username !== 'string' ||
            !validDiscordAvatarUrl(discordProfile.avatarUrl)) {
          return res.status(502).json({ error: 'The bot returned an invalid Discord profile.' });
        }
        update = {
          $set: {
            discordId,
            discordUsername: discordProfile.username,
            discordAvatarUrl: discordProfile.avatarUrl
          }
        };
      } else {
        update = { $unset: { discordId: '', discordUsername: '', discordAvatarUrl: '' } };
      }
      update.$inc = { tokenVersion: 1 };
      update.$unset = {
        ...(update.$unset || {}),
        activeDeviceId: '',
        activeSessionExpiresAt: ''
      };

      const result = await teamAccounts.updateOne({ username }, update);
      if (!result.matchedCount) return res.status(404).json({ error: 'Account was not found.' });
      const auditLogged = await recordAdminAction(
        discordId ? 'link-discord-account' : 'unlink-discord-account',
        username,
        { sessionsRevoked: true }
      );
      return res.status(200).json({
        username,
        discordId,
        discordUsername: discordProfile?.username || '',
        discordAvatarUrl: discordProfile?.avatarUrl || '',
        auditLogged
      });
    } catch (error) {
      return sendError(res, error, 'Discord account link update failed:');
    }
  });

  app.post('/api/admin/users/:action(set-active|revoke-sessions|reset-password)', adminMutationLimit, async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    const action = req.params.action;
    const username = normalizeUsername(req.body && req.body.username);
    if (!USERNAME_PATTERN.test(username)) return res.status(400).json({ error: 'A valid username is required.' });
    if (!['set-active', 'revoke-sessions', 'reset-password'].includes(action)) {
      return res.status(404).json({ error: 'Admin action not found.' });
    }
    try {
      let update;
      let response = { username };
      if (action === 'set-active') {
        if (typeof req.body.active !== 'boolean') return res.status(400).json({ error: 'Active status must be true or false.' });
        update = req.body.active
          ? { $set: { active: true } }
          : { $set: { active: false }, $inc: { tokenVersion: 1 }, $unset: { activeDeviceId: '', activeSessionExpiresAt: '' } };
        response.active = req.body.active;
        response.sessionsRevoked = !req.body.active;
      } else if (action === 'revoke-sessions') {
        update = { $inc: { tokenVersion: 1 }, $unset: { activeDeviceId: '', activeSessionExpiresAt: '' } };
        response.sessionsRevoked = true;
      } else {
        const password = generatePassword();
        update = {
          $set: { passwordHash: await bcrypt.hash(password, 12), mustChangePassword: true },
          $inc: { tokenVersion: 1 },
          $unset: { activeDeviceId: '', activeSessionExpiresAt: '' }
        };
        response.password = password;
        response.sessionsRevoked = true;
      }
      const result = await teamAccounts.updateOne({ username }, update);
      if (!result.matchedCount) return res.status(404).json({ error: 'Account was not found.' });
      response.auditLogged = await recordAdminAction(action, username);
      return res.status(200).json(response);
    } catch (error) {
      return sendError(res, error, `Admin ${action} failed:`);
    }
  });

  app.post('/api/admin/users/delete', adminMutationLimit, async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    const username = normalizeUsername(req.body && req.body.username);
    if (!USERNAME_PATTERN.test(username)) return res.status(400).json({ error: 'A valid account username is required.' });
    try {
      const deletion = await deleteAccountAndDeviceHistory(teamAccounts, username);
      if (!deletion) return res.status(404).json({ error: 'Account was not found.' });
      const auditLogged = await recordAdminAction('delete-account', username, {
        accountType: 'team',
        deviceHistoryDeleted: deletion.deviceHistoryDeleted
      });
      return res.status(200).json({
        username,
        deleted: true,
        deviceHistoryDeleted: deletion.deviceHistoryDeleted,
        auditLogged
      });
    } catch (error) {
      return sendError(res, error, 'Admin account deletion failed:');
    }
  });

  app.post('/api/admin/users/revoke-device', adminMutationLimit, async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    const username = normalizeUsername(req.body && req.body.username);
    const deviceId = typeof req.body.deviceId === 'string' ? req.body.deviceId.toLowerCase() : '';
    if (!USERNAME_PATTERN.test(username) || !DEVICE_ID_PATTERN.test(deviceId)) {
      return res.status(400).json({ error: 'A valid username and device ID are required.' });
    }
    try {
      const user = await teamAccounts.findOne({ username });
      if (!user) return res.status(404).json({ error: 'Account was not found.' });
      const device = await devices.findOne({ userId: user._id, deviceId });
      if (!device) return res.status(404).json({ error: 'Device was not found.' });
      const sessionRevoked = user.activeDeviceId === deviceId;
      if (sessionRevoked) {
        await teamAccounts.updateOne(
          { _id: user._id, activeDeviceId: deviceId },
          { $inc: { tokenVersion: 1 }, $unset: { activeDeviceId: '', activeSessionExpiresAt: '' } }
        );
        const revokedAt = new Date();
        await devices.updateOne(
          { userId: user._id, deviceId },
          { $set: { lastLogoutAt: revokedAt, lastSeenAt: revokedAt } }
        );
      }
      const auditLogged = sessionRevoked
        ? await recordAdminAction('revoke-device-session', username)
        : true;
      return res.status(200).json({ username, deviceId, sessionRevoked, auditLogged });
    } catch (error) {
      return sendError(res, error, 'Admin device revocation failed:');
    }
  });

  app.get('/api/admin/audit', limited(60), async (req, res) => {
    if (!authorizeAdmin(req, res)) return;
    const { from, to, search: rawSearch } = req.query;
    if ((from !== undefined && typeof from !== 'string') ||
        (to !== undefined && typeof to !== 'string') ||
        (rawSearch !== undefined && (typeof rawSearch !== 'string' || rawSearch.length > 64))) {
      return res.status(400).json({ error: 'Audit filters are invalid.' });
    }
    const fromIsDateOnly = typeof from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(from);
    const toIsDateOnly = typeof to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(to);
    if ((from !== undefined && fromIsDateOnly && !validDateFilter(from)) ||
        (to !== undefined && toIsDateOnly && !validDateFilter(to))) {
      return res.status(400).json({ error: 'Audit date range is invalid.' });
    }
    const fromDate = from === undefined
      ? null
      : fromIsDateOnly ? easternDateBoundary(from) : new Date(from);
    let toDate = to === undefined
      ? null
      : toIsDateOnly ? easternDateBoundary(nextCalendarDate(to)) : new Date(to);
    if ((fromDate && Number.isNaN(fromDate.getTime())) ||
        (toDate && Number.isNaN(toDate.getTime()))) {
      return res.status(400).json({ error: 'Audit date range is invalid.' });
    }
    if (fromDate && toDate && fromDate >= toDate) {
      return res.status(400).json({ error: 'Audit date range is invalid.' });
    }
    const search = typeof rawSearch === 'string' ? rawSearch.trim() : '';
    const filter = {};
    if (fromDate || toDate) {
      filter.at = {};
      if (fromDate) filter.at.$gte = fromDate;
      if (toDate) filter.at.$lt = toDate;
    }
    const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (search) {
      filter.$or = [
        { username: { $regex: escapedSearch, $options: 'i' } },
        { action: { $regex: escapedSearch, $options: 'i' } }
      ];
    }
    try {
      const events = await audit.find(filter, {
        projection: {
          _id: 0,
          actor: 1,
          actorUsername: 1,
          actorDiscordId: 1,
          action: 1,
          username: 1,
          at: 1,
          details: 1
        }
      }).sort({ at: -1 }).limit(1001).toArray();
      return res.status(200).json({
        events: events.slice(0, 1000).map((event) => ({
          actor: event.actor,
          actorUsername: typeof event.actorUsername === 'string' ? event.actorUsername : null,
          actorDiscordId: typeof event.actorDiscordId === 'string' ? event.actorDiscordId : null,
          action: event.action,
          username: event.username,
          at: event.at instanceof Date ? event.at.toISOString() : null,
          details: event.details && typeof event.details === 'object' ? event.details : null
        })),
        truncated: events.length > 1000
      });
    } catch (error) {
      return sendError(res, error, 'Admin audit search failed:');
    }
  });

  return app;
}

async function createRuntime({
  discordClient,
  discordGuildId = process.env.GUILD_ID,
  onDatabaseRestoreChange,
  sendSecurityAlert
} = {}) {
  const {
    MONGO_URI,
    MONGODB_ADMIN,
    MONGODB_GAMES,
    MONGODB_HOEDOWNINFO,
    MONGODB_ROUNDS,
    MONGODB_TICKETS,
    MONGODB_BACKUPS,
    JWT_SECRET,
    ADMIN_API_KEY,
    ADMIN_PUBLIC_ORIGIN
  } = process.env;
  if (!MONGO_URI || !MONGODB_ADMIN || !JWT_SECRET || JWT_SECRET.length < 32) {
    throw new Error('Set MONGO_URI, MONGODB_ADMIN, and a JWT_SECRET of at least 32 characters.');
  }
  if (ADMIN_API_KEY && ADMIN_API_KEY.length < 32) {
    throw new Error('ADMIN_API_KEY must be at least 32 characters when set.');
  }
  if (!validAdminPublicOrigin(ADMIN_PUBLIC_ORIGIN)) {
    throw new Error('Set ADMIN_PUBLIC_ORIGIN to the exact HTTPS service origin (HTTP localhost is allowed for development).');
  }
  const badgeImageStorage = createBadgeImageStorage();
  const configuredBackupDatabaseName = resolveBackupDatabaseName(MONGODB_BACKUPS);
  const gamesDatabaseName = resolveGamesDatabaseName(MONGODB_GAMES);
  const adminDatabaseName = MONGODB_ADMIN.trim();
  if (gamesDatabaseName === adminDatabaseName) {
    throw new Error('MONGODB_GAMES must be different from MONGODB_ADMIN.');
  }
  const client = new MongoClient(MONGO_URI);
  let unregisterTeamCheckPreviewSync = () => {};
  try {
    await client.connect();
    const database = client.db(MONGODB_ADMIN);
    const gamesDatabase = client.db(gamesDatabaseName);
    const teamAccounts = await getTeamAccountsCollection(database);
    const memberAccounts = database.collection('memberAccounts');
    const memberTicTacToeLobbies = gamesDatabase.collection('memberTicTacToeLobbies');
    const memberGameResults = gamesDatabase.collection('memberGameResults');
    const memberBingoLobbies = gamesDatabase.collection('memberBingoLobbies');
    const memberBingoPlayers = gamesDatabase.collection('memberBingoPlayers');
    const memberBingoCardHistory = gamesDatabase.collection('memberBingoCards');
    const memberBingoPrompts = gamesDatabase.collection('memberBingoPrompts');
    const bingoCardSuggestions = gamesDatabase.collection('BingoCardSuggestions');
    const bingoCardDenials = gamesDatabase.collection('BingoCardDenials');
    const bingoCardDelays = gamesDatabase.collection('BingoCardDelays');
    const devices = database.collection('userDevices');
    const audit = database.collection('adminAudit');
    const messageChannels = database.collection('messageChannels');
    const adminPasskeyCredentials = database.collection('adminPasskeyCredentials');
    const adminPasskeyChallenges = database.collection('adminPasskeyChallenges');
    const adminPasskeyTickets = database.collection('adminPasskeyTickets');
    const adminHandoffCodes = database.collection('adminHandoffCodes');
    const adminSessions = database.collection('adminSessions');
    const adminPasskeyState = database.collection('adminPasskeyState');
    const appDownloadLinks = database.collection('appDownloadLinks');
    const botSettingsCollection = database.collection(BOT_SETTINGS_COLLECTION);
    const hoedownDatabaseName = typeof MONGODB_HOEDOWNINFO === 'string'
      ? MONGODB_HOEDOWNINFO.trim()
      : '';
    const hoedownDatabase = hoedownDatabaseName
      ? client.db(hoedownDatabaseName)
      : null;
    if (hoedownDatabase) await migrateLegacyInviteCollection(hoedownDatabase);
    const roundsDatabaseName = typeof MONGODB_ROUNDS === 'string'
      ? MONGODB_ROUNDS.trim()
      : '';
    const roundsDatabase = roundsDatabaseName ? client.db(roundsDatabaseName) : null;
    const roundCollections = roundsDatabase
      ? {
        playersThatReacted: roundsDatabase.collection('PlayersThatReacted'),
        teamCheck: roundsDatabase.collection('TeamCheck')
      }
      : null;
    const ticketDatabaseName = typeof MONGODB_TICKETS === 'string'
      ? MONGODB_TICKETS.trim()
      : '';
    const ticketDatabase = ticketDatabaseName ? client.db(ticketDatabaseName) : null;
    const applicationDatabaseNames = [
      adminDatabaseName,
      gamesDatabaseName,
      hoedownDatabaseName,
      roundsDatabaseName,
      ticketDatabaseName
    ].filter(Boolean);
    const backupDatabaseName = resolveBackupDatabaseName(
      configuredBackupDatabaseName,
      applicationDatabaseNames
    );
    const backupSources = [
      { databaseName: gamesDatabaseName, database: gamesDatabase },
      { databaseName: hoedownDatabaseName, database: hoedownDatabase },
      { databaseName: roundsDatabaseName, database: roundsDatabase },
      { databaseName: ticketDatabaseName, database: ticketDatabase }
    ].filter(({ databaseName, database }) =>
      database && databaseName && databaseName !== adminDatabaseName && databaseName !== backupDatabaseName);
    const backupDatabase = client.db(backupDatabaseName);
    const exportDatabaseMap = new Map([
      { databaseName: adminDatabaseName, database },
      { databaseName: gamesDatabaseName, database: gamesDatabase },
      { databaseName: hoedownDatabaseName, database: hoedownDatabase },
      { databaseName: roundsDatabaseName, database: roundsDatabase },
      { databaseName: ticketDatabaseName, database: ticketDatabase },
      { databaseName: backupDatabaseName, database: backupDatabase }
    ]
      .filter(({ databaseName, database }) => databaseName && database)
      .map((entry) => [entry.databaseName, entry]));
    const exportDatabases = [...exportDatabaseMap.values()];
    const members = hoedownDatabase ? hoedownDatabase.collection('Members') : null;
    const badges = hoedownDatabase ? await getBadgesCollection(hoedownDatabase) : null;
    if (badges) {
      await badges.createIndex({ nameNormalized: 1 }, { unique: true });
      await badges.createIndex({ 'holders.discordId': 1 });
    }
    const betaTesters = hoedownDatabase ? hoedownDatabase.collection('BetaTesters') : null;
    const memberJoinHistory = hoedownDatabase
      ? hoedownDatabase.collection('MemberJoinHistory')
      : null;
    const avoids = hoedownDatabase ? hoedownDatabase.collection('Avoids') : null;
    const sendTicketReply = discordClient && ticketDatabase
      ? async ({ ticket, collectionName, appUsername, staffDiscordId, replyText }) => {
        if (!discordClient.isReady()) {
          return { ok: false, error: 'The Discord bot is not ready to send replies.' };
        }

        let recipient;
        let channel;
        let staffProfile;
        try {
          [recipient, channel, staffProfile] = await Promise.all([
            discordClient.users.fetch(ticket.userID),
            discordClient.channels.fetch(ticket.ticketChannelID),
            discordClient.users.fetch(staffDiscordId)
          ]);
        } catch (error) {
          console.error('Could not load a Discord account or destination for a ticket reply:', error);
          return { ok: false, error: 'Could not access the linked Discord account, ticket recipient, or channel.' };
        }
        if (!recipient || !channel || typeof channel.send !== 'function' ||
            typeof channel.isTextBased !== 'function' || !channel.isTextBased() ||
            !staffProfile || typeof staffProfile.displayAvatarURL !== 'function') {
          return { ok: false, error: 'The linked Discord account, recipient, or text channel is unavailable.' };
        }

        let dmMessage;
        try {
          dmMessage = await recipient.send(`${SUPPORT_REPLY_PREFIX}${replyText}`);
        } catch (error) {
          console.error('Could not send a ticket reply to the member DM:', error);
          return { ok: false, error: 'Could not send the reply to the member’s DMs.' };
        }

        const timestamp = dmMessage.createdAt instanceof Date
          ? dmMessage.createdAt.toLocaleString('en-US', { timeZone: 'America/New_York', timeZoneName: 'short' })
          : new Date().toLocaleString('en-US', { timeZone: 'America/New_York', timeZoneName: 'short' });
        const staffAvatarUrl = staffProfile.displayAvatarURL({ extension: 'png', size: 64 });
        const staffName = staffProfile.tag;
        const mirrorEmbed = {
          color: 0x3498db,
          author: { name: staffName, icon_url: staffAvatarUrl },
          description: replyText,
          footer: { text: `Sent DM Message ID: ${dmMessage.id} | Staff ID: ${staffDiscordId} | App Username: ${appUsername}` },
          timestamp: dmMessage.createdAt instanceof Date
            ? dmMessage.createdAt.toISOString()
            : new Date().toISOString()
        };
        let mirroredMessage;
        try {
          mirroredMessage = await channel.send({ embeds: [mirrorEmbed] });
        } catch (error) {
          console.error('Ticket reply DM was sent but its channel mirror failed:', error);
          return {
            ok: false,
            partial: true,
            error: 'The DM was sent, but the ticket-channel mirror failed. Do not resend this reply.'
          };
        }

        try {
          const result = await ticketDatabase.collection(collectionName).updateOne(
            { _id: ticket._id, status: ticket.status },
            {
              $addToSet: {
                messages: {
                  sourceMessageID: dmMessage.id,
                  mirrorMessageID: mirroredMessage.id,
                  authorID: staffDiscordId,
                  authorName: staffName,
                  authorAvatarUrl: staffAvatarUrl,
                  content: replyText,
                  timestamp
                },
                staffIDs: staffDiscordId
              }
            }
          );
          if (result.matchedCount !== 1) {
            return {
              ok: false,
              partial: true,
              error: 'The DM and channel mirror were sent, but the ticket changed before the transcript could be saved.'
            };
          }
        } catch (error) {
          console.error('Ticket reply was delivered but could not be saved to the transcript:', error);
          return {
            ok: false,
            partial: true,
            error: 'The DM and channel mirror were sent, but the transcript could not be saved.'
          };
        }
        return { ok: true, authorName: staffName };
      }
      : null;
    const editTicketReply = discordClient && ticketDatabase
      ? async ({ ticket, message, editorDiscordId, editedAt, replyText }) => {
        if (!discordClient.isReady()) {
          return { ok: false, error: 'The Discord bot is not ready to edit replies.' };
        }

        let recipient;
        let channel;
        let editorProfile;
        try {
          [recipient, channel, editorProfile] = await Promise.all([
            discordClient.users.fetch(ticket.userID),
            discordClient.channels.fetch(ticket.ticketChannelID),
            discordClient.users.fetch(editorDiscordId)
          ]);
        } catch (error) {
          console.error('Could not load a Discord account or destination for a ticket reply edit:', error);
          return { ok: false, error: 'Could not access the linked editor account, ticket recipient, or channel.' };
        }
        if (!recipient || !channel || typeof channel.isTextBased !== 'function' ||
            !channel.isTextBased() || !channel.messages?.fetch) {
          return { ok: false, error: 'The ticket recipient or text channel is unavailable.' };
        }

        let dmMessage;
        let mirroredMessage;
        try {
          const dmChannel = recipient.dmChannel || await recipient.createDM();
          [dmMessage, mirroredMessage] = await Promise.all([
            dmChannel.messages.fetch(message.sourceMessageID),
            channel.messages.fetch(message.mirrorMessageID)
          ]);
        } catch (error) {
          console.error('Could not load the Discord messages for a ticket reply edit:', error);
          return { ok: false, error: 'Could not find both original reply messages to edit.' };
        }

        const botId = discordClient.user && discordClient.user.id;
        const mirrorEmbed = mirroredMessage.embeds[0];
        const mirrorFooter = mirrorEmbed?.footer?.text || '';
        const footerStaffId = /Staff ID:\s*(\d+)/.exec(mirrorFooter)?.[1] || '';
        const footerAppUsername = /App Username:\s*([A-Za-z0-9._-]{1,64})/.exec(mirrorFooter)?.[1] || '';
        const expectedAttribution = message.authorID.startsWith('app:')
          ? footerAppUsername === message.authorID.slice('app:'.length)
          : footerStaffId === message.authorID;
        if (!botId || dmMessage.author.id !== botId || mirroredMessage.author.id !== botId ||
            !editorProfile || typeof editorProfile.tag !== 'string' || !editorProfile.tag ||
            !dmMessage.content.startsWith(SUPPORT_REPLY_PREFIX) ||
            dmMessage.content !== `${SUPPORT_REPLY_PREFIX}${message.content}` ||
            !mirrorEmbed || typeof mirrorEmbed.toJSON !== 'function' ||
            mirrorEmbed.description !== message.content || !expectedAttribution) {
          return { ok: false, error: 'The original Discord messages no longer match this archived support reply.' };
        }

        const previousDmContent = dmMessage.content;
        const embedData = mirrorEmbed.toJSON();
        const previousFooter = mirrorFooter
          .replace(/\s*\|\s*Edited by:\s*[^|]*/g, '')
          .replace(/\s*\|\s*Edited by ID:\s*\d+/g, '')
          .replace(/\s*\|\s*Edited at ISO:\s*[^|]*/g, '')
          .replace(/\s*\|\s*Edited at:\s*[^|]*/g, '')
          .trim();
        const editedAtDisplay = new Date(editedAt).toLocaleString('en-US', {
          timeZone: 'America/New_York',
          timeZoneName: 'short'
        });
        const updatedEmbed = {
          ...embedData,
          description: replyText,
          footer: {
            ...(embedData.footer || {}),
            text: [
              previousFooter,
              `Edited by: ${editorProfile.tag}`,
              `Edited by ID: ${editorDiscordId}`,
              `Edited at: ${editedAtDisplay}`
            ].filter(Boolean).join(' | ')
          }
        };
        let dmUpdated = false;
        try {
          await dmMessage.edit({ content: `${SUPPORT_REPLY_PREFIX}${replyText}` });
          dmUpdated = true;
          await mirroredMessage.edit({ embeds: [updatedEmbed] });
        } catch (error) {
          console.error('Could not edit a Discord ticket reply:', error);
          if (dmUpdated) {
            try {
              await dmMessage.edit({ content: previousDmContent });
            } catch (rollbackError) {
              console.error('Could not restore the member DM after a partial ticket reply edit:', rollbackError);
              return {
                ok: false,
                partial: true,
                error: 'The DM was edited, but the channel mirror failed and the original DM could not be restored.'
              };
            }
          }
          return { ok: false, error: 'Could not update both original Discord messages; no transcript change was saved.' };
        }
        return {
          ok: true,
          editedByID: editorDiscordId,
          editedByName: editorProfile.tag,
          editedAt
        };
      }
      : null;
    const ticketManager = discordClient && ticketDatabase
      ? require('../../database/ticketManager')
      : null;
    const createStaffTicket = ticketManager && typeof ticketManager.ensureTicketOpen === 'function' &&
      discordClient && discordGuildId && ticketDatabase
      ? async ({ targetDiscordId, staffDiscordId }) => {
        if (!discordClient.isReady()) {
          return { ok: false, statusCode: 503, error: 'The Discord bot is not ready to open tickets.' };
        }

        let guild;
        let target;
        let staff;
        try {
          guild = discordClient.guilds.cache.get(discordGuildId)
            || await discordClient.guilds.fetch(discordGuildId);
          [target, staff] = await Promise.all([
            discordClient.users.fetch(targetDiscordId),
            discordClient.users.fetch(staffDiscordId)
          ]);
        } catch (error) {
          console.error('Could not load a Discord account for ticket creation:', error);
          return { ok: false, error: 'Could not access the selected member or your linked Discord account.' };
        }
        if (!target || !staff || typeof target.username !== 'string' || !target.username) {
          return { ok: false, error: 'The selected member or your linked Discord account is unavailable.' };
        }

        const collectionName = `${target.username}_Tickets`;
        if (!isTicketCollectionName(collectionName)) {
          return { ok: false, error: 'The selected Discord username cannot be used for a ticket archive.' };
        }
        const ticketCollection = ticketDatabase.collection(collectionName);
        const existingTicket = await ticketCollection.findOne({
          userID: target.id,
          status: 'Open'
        });
        if (existingTicket) {
          return {
            ok: false,
            statusCode: 409,
            error: 'This member already has an open ticket. Select them from ticket history to open it.'
          };
        }

        const categoryName = 'Support Tickets';
        const category = guild.channels.cache.find((channel) =>
          channel.name === categoryName && channel.type === ChannelType.GuildCategory
        ) || await guild.channels.create({
          name: categoryName,
          type: ChannelType.GuildCategory
        });
        const channelName = target.username.toLowerCase()
          .replace(/[^a-z0-9-_]/g, '-')
          .replace(/-+/g, '-')
          .slice(0, 90) || `ticket-${target.id.slice(-6)}`;
        const existingChannel = guild.channels.cache.find((channel) =>
          channel.name === channelName && channel.parentId === category.id
        );
        if (existingChannel) {
          return {
            ok: false,
            statusCode: 409,
            error: 'A ticket channel already exists for this member. Open their existing ticket from ticket history.'
          };
        }

        const staffRoleIds = [...new Set((Array.isArray(config.allowedRoles) ? config.allowedRoles : [])
          .filter((roleId) => MEMBER_ID_PATTERN.test(roleId)))];
        const channel = await guild.channels.create({
          name: channelName,
          type: ChannelType.GuildText,
          parent: category.id,
          topic: `Ticket for ${target.tag} (${target.id})`,
          permissionOverwrites: [
            { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
            ...staffRoleIds.map((roleId) => ({
              id: roleId,
              allow: [
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
                PermissionFlagsBits.ReadMessageHistory
              ]
            }))
          ]
        });

        try {
          await ticketManager.ensureTicketOpen(channel, target, staffDiscordId);
        } catch (error) {
          console.error('Ticket channel was created but the ticket archive could not be saved:', error);
          return {
            ok: false,
            partial: true,
            statusCode: 502,
            error: 'The ticket channel was created, but its archive could not be saved. Do not retry; contact an administrator.'
          };
        }

        const ticket = await ticketCollection.findOne({ ticketChannelID: channel.id });
        if (!ticket) {
          return {
            ok: false,
            partial: true,
            statusCode: 502,
            error: 'The ticket channel was created, but its archive could not be loaded. Do not retry; contact an administrator.'
          };
        }

        let warning = '';
        try {
          const embed = new EmbedBuilder()
            .setColor('Green')
            .setAuthor({ name: staff.tag, iconURL: staff.displayAvatarURL() })
            .setDescription(`Ticket manually created for **${target.tag}** by staff.`)
            .setTimestamp();
          await channel.send({
            content: `🎟️ **New Support Ticket (Created by Staff)**\nFor: **${target.tag}**\nID: ${target.id}`,
            embeds: [embed]
          });
        } catch (error) {
          console.error('Ticket was created, but its channel welcome message could not be posted:', error);
          warning = 'The ticket was opened, but its staff-channel welcome message could not be posted.';
        }
        try {
          await target.send('📩 A support ticket has been created for you by staff.');
        } catch (error) {
          console.error('Ticket was created, but the member could not be notified by DM:', error);
          warning = [warning, 'The member could not be notified by DM.'].filter(Boolean).join(' ');
        }

        return {
          ok: true,
          ticket: serializeTicketSummary(ticket, collectionName),
          warning
        };
      }
      : null;
    const closeTicketAndSave = ticketManager && ticketManager.closeTicketAndSave;
    const recordTicketMessage = ticketManager && ticketManager.recordTicketMessage;
    const staffChatSyncs = new Map();
    const syncTicketStaffChat = typeof recordTicketMessage === 'function'
      ? async ({ ticket, collectionName }) => {
        if (!discordClient.isReady()) {
          return { ok: false, error: 'The Discord bot is not ready to load staff chat history.' };
        }
        if (staffChatSyncs.has(ticket.ticketChannelID)) {
          return staffChatSyncs.get(ticket.ticketChannelID);
        }

        const sync = (async () => {
          const channel = await discordClient.channels.fetch(ticket.ticketChannelID);
          if (!channel || !channel.messages?.fetch) {
            throw new Error('The ticket text channel is unavailable.');
          }

          const channelMessages = [];
          let lastID = null;
          while (true) {
            const options = { limit: 100 };
            if (lastID) options.before = lastID;
            const fetched = await channel.messages.fetch(options);
            if (fetched.size === 0) break;
            channelMessages.push(...fetched.values());
            lastID = fetched.last().id;
          }

          const knownMessageIDs = new Set(
            (Array.isArray(ticket.messages) ? ticket.messages : [])
              .flatMap((message) => [message.sourceMessageID, message.mirrorMessageID])
              .filter(Boolean)
          );
          const username = typeof ticket.username === 'string' && ticket.username
            ? ticket.username
            : collectionName.slice(0, -'_Tickets'.length);
          const user = { id: ticket.userID, username };
          for (const message of channelMessages.reverse()) {
            const footer = message.embeds.map((embed) => embed.footer?.text || '').join(' ');
            const isAppStaffChat = /Message Type:\s*Staff Chat/i.test(footer);
            const isHumanStaffChat = message.author.bot === false &&
              message.author.id !== ticket.userID &&
              !message.content?.trim().startsWith('!');
            if ((!isAppStaffChat && !isHumanStaffChat) || knownMessageIDs.has(message.id)) continue;

            const staffId = /Staff ID:\s*(\d+)/.exec(footer)?.[1] || message.author.id;
            const embedAuthor = message.embeds.find((embed) => embed.author?.name)?.author;
            const attachments = [...message.attachments.values()]
              .map((attachment) => `[Attachment: ${attachment.url}]`)
              .join('\n');
            await recordTicketMessage(channel, user, {
              sourceMessageID: message.id,
              mirrorMessageID: message.id,
              authorID: staffId,
              authorName: embedAuthor?.name || message.author.tag || message.author.username,
              authorAvatarUrl: embedAuthor?.iconURL ||
                message.author.displayAvatarURL({ extension: 'png', size: 64 }),
              content: isAppStaffChat
                ? message.embeds.find((embed) => embed.description)?.description || '*No text content*'
                : message.content?.trim() || attachments || '*No text content*',
              timestamp: message.createdAt.toLocaleString('en-US', {
                timeZone: 'America/New_York',
                timeZoneName: 'short'
              }),
              messageType: 'staff-chat',
              staffID: staffId
            });
            knownMessageIDs.add(message.id);
          }
          return { ok: true };
        })();
        staffChatSyncs.set(ticket.ticketChannelID, sync);
        try {
          return await sync;
        } catch (error) {
          staffChatSyncs.delete(ticket.ticketChannelID);
          console.error('Could not synchronize existing Discord staff chat messages:', error);
          return { ok: false, error: 'Could not load existing staff chat from the ticket channel.' };
        }
      }
      : null;
    const sendTicketStaffMessage = discordClient && ticketDatabase
      ? async ({ ticket, collectionName, staffDiscordId, messageText }) => {
        if (!discordClient.isReady()) {
          return { ok: false, error: 'The Discord bot is not ready to send staff chat messages.' };
        }

        let channel;
        let staffProfile;
        try {
          [channel, staffProfile] = await Promise.all([
            discordClient.channels.fetch(ticket.ticketChannelID),
            discordClient.users.fetch(staffDiscordId)
          ]);
        } catch (error) {
          console.error('Could not load a Discord channel or staff profile for staff chat:', error);
          return { ok: false, error: 'Could not access the linked Discord account or ticket channel.' };
        }
        if (!channel || typeof channel.send !== 'function' ||
            typeof channel.isTextBased !== 'function' || !channel.isTextBased() ||
            !staffProfile || typeof staffProfile.displayAvatarURL !== 'function' ||
            typeof staffProfile.tag !== 'string' || !staffProfile.tag) {
          return { ok: false, error: 'The linked Discord account or ticket channel is unavailable.' };
        }

        const authorAvatarUrl = staffProfile.displayAvatarURL({ extension: 'png', size: 64 });
        const timestamp = new Date();
        let channelMessage;
        try {
          channelMessage = await channel.send({
            embeds: [{
              color: 0x5865f2,
              author: { name: staffProfile.tag, icon_url: authorAvatarUrl },
              description: messageText,
              footer: { text: `Message Type: Staff Chat | Staff ID: ${staffDiscordId}` },
              timestamp: timestamp.toISOString()
            }]
          });
        } catch (error) {
          console.error('Could not post a staff chat message in the ticket channel:', error);
          return { ok: false, error: 'Could not post the staff message in the ticket channel.' };
        }

        try {
          const result = await ticketDatabase.collection(collectionName).updateOne(
            { _id: ticket._id, status: ticket.status },
            {
              $addToSet: {
                messages: {
                  sourceMessageID: channelMessage.id,
                  mirrorMessageID: channelMessage.id,
                  authorID: staffDiscordId,
                  authorName: staffProfile.tag,
                  authorAvatarUrl,
                  messageType: 'staff-chat',
                  content: messageText,
                  timestamp: timestamp.toLocaleString('en-US', {
                    timeZone: 'America/New_York',
                    timeZoneName: 'short'
                  })
                },
                staffIDs: staffDiscordId
              }
            }
          );
          if (result.matchedCount !== 1) {
            return {
              ok: false,
              partial: true,
              error: 'The staff message was posted, but the ticket changed before it could be saved. Do not resend it.'
            };
          }
        } catch (error) {
          console.error('Staff chat message was posted but could not be saved to the transcript:', error);
          return {
            ok: false,
            partial: true,
            error: 'The staff message was posted, but could not be saved to the transcript. Do not resend it.'
          };
        }
        return { ok: true, authorName: staffProfile.tag };
      }
      : null;
    const clearTicketBotMessages = discordClient && ticketDatabase
      ? async ({ ticket }) => {
        if (!discordClient.isReady()) {
          return { ok: false, error: 'The Discord bot is not ready to clear ticket messages.' };
        }

        let recipient;
        try {
          recipient = await discordClient.users.fetch(ticket.userID);
        } catch (error) {
          console.error('Could not load the member account for ticket message clearing:', error);
          return { ok: false, error: 'Could not access the ticket recipient.' };
        }
        if (!recipient || typeof recipient.createDM !== 'function') {
          return { ok: false, error: 'The ticket recipient is unavailable.' };
        }

        let dmChannel;
        let recentMessages;
        try {
          dmChannel = await recipient.createDM();
          recentMessages = await dmChannel.messages.fetch({ limit: 100 });
        } catch (error) {
          console.error('Could not load recent member DM messages for ticket clearing:', error);
          return { ok: false, error: 'Could not access the member’s recent DMs.' };
        }
        const botUserId = discordClient.user?.id;
        if (typeof botUserId !== 'string' || typeof recentMessages?.values !== 'function') {
          return { ok: false, error: 'The bot or member DM history is unavailable.' };
        }

        const botMessages = [...recentMessages.values()]
          .filter((message) => message.author?.id === botUserId);
        const deleteResults = await Promise.allSettled(
          botMessages.map((message) => message.delete())
        );
        let deletedCount = 0;
        let failedCount = 0;
        deleteResults.forEach((result, index) => {
          if (result.status === 'fulfilled') {
            deletedCount += 1;
            return;
          }
          failedCount += 1;
          console.error(
            `Could not delete bot DM ${botMessages[index].id} for ticket ${ticket.ticketChannelID}:`,
            result.reason
          );
        });
        return { ok: true, deletedCount, failedCount };
      }
      : null;
    const closeTicket = typeof closeTicketAndSave === 'function'
      ? async ({ ticket, collectionName, mode, closedByID }) => {
        if (!discordClient.isReady()) {
          return { ok: false, error: 'The Discord bot is not ready to close tickets.' };
        }

        let recipient;
        let channel;
        try {
          [recipient, channel] = await Promise.all([
            discordClient.users.fetch(ticket.userID),
            discordClient.channels.fetch(ticket.ticketChannelID)
          ]);
        } catch (error) {
          console.error('Could not load a Discord account or channel for ticket closure:', error);
          return { ok: false, error: 'Could not access the ticket recipient or channel.' };
        }
        if (!recipient || !channel || typeof channel.delete !== 'function' ||
            !channel.messages?.fetch) {
          return { ok: false, error: 'The ticket recipient or channel is unavailable.' };
        }

        const collectionSuffix = '_Tickets';
        const username = typeof ticket.username === 'string' && ticket.username
          ? ticket.username
          : collectionName.slice(0, -collectionSuffix.length);
        try {
          await closeTicketAndSave(channel, { id: recipient.id, username }, closedByID);
        } catch (error) {
          console.error('Could not archive a ticket before closing its channel:', error);
          return { ok: false, error: 'Could not save the ticket transcript; the channel was left open.' };
        }

        let warning = '';
        if (mode === 'normal') {
          try {
            await recipient.send('📩 Your support ticket has been closed.');
          } catch (error) {
            console.error('Ticket was archived, but the member closure notice could not be sent:', error);
            warning = 'The ticket was closed, but the member could not be notified.';
          }
        }

        try {
          await channel.delete();
        } catch (error) {
          console.error('Ticket was archived, but its Discord channel could not be deleted:', error);
          return {
            ok: false,
            partial: true,
            error: warning
              ? `${warning} The ticket was archived, but its Discord channel could not be deleted.`
              : 'The ticket was archived, but its Discord channel could not be deleted.'
          };
        }
        return { ok: true, warning };
      }
      : null;
    const canGrabRoundReactions = discordClient && discordGuildId
      ? async (discordId) => {
        if (!discordClient.isReady()) return false;
        const guild = discordClient.guilds.cache.get(discordGuildId)
          || await discordClient.guilds.fetch(discordGuildId);
        let member;
        try {
          member = await guild.members.fetch(discordId);
        } catch (error) {
          if (error.code === 10007) return false;
          throw error;
        }
        const allowedRoles = Array.isArray(config.allowedRoles) ? config.allowedRoles : [];
        return member.roles.cache.some((role) => allowedRoles.includes(role.id));
      }
      : null;
    const grabRoundReactions = async (actor) => {
      if (!discordClient || !discordClient.isReady() || !roundsDatabase ||
          !roundCollections || !members || !avoids || !hoedownDatabase) {
        throw new TeamGenerationError('Round generation is not available right now.');
      }

      const botSettings = await readBotSettings(botSettingsCollection);
      const optInChannelId = botSettings.channels.OptInChannelID || config.OptInChannelID;
      if (!optInChannelId) {
        throw new TeamGenerationError('The Opt-In channel is not configured in bot settings or config.json.');
      }

      let round;
      try {
        round = await findNextRound(roundsDatabase);
      } catch (error) {
        if (error.message === 'All 16 round collections already contain approved data.') {
          throw new TeamGenerationError(error.message, 409);
        }
        throw error;
      }

      const message = await findLatestRoundOptInMessage({
        client: discordClient,
        channelId: optInChannelId,
        guildId: discordGuildId,
        roundNumber: round
      });
      if (!message) {
        throw new TeamGenerationError(
          `Could not find a bot-posted Opt-In message titled "Round ${round}!" in the configured channel.`,
          404
        );
      }

      return generateTeamDraftFromMessage({
        message,
        client: discordClient,
        botSettings,
        config,
        collections: {
          members,
          avoids,
          previousPairings: hoedownDatabase.collection('PreviousPairings'),
          ...roundCollections
        },
        roundsDatabase,
        actor,
        targetRound: round
      });
    };
    const unoptInPlayer = discordClient && discordGuildId
      ? async (targetDiscordId) => {
        if (!discordClient.isReady()) {
          throw new Error('The Discord bot is not ready to remove Opt-In reactions.');
        }
        const guild = discordClient.guilds.cache.get(discordGuildId)
          || await discordClient.guilds.fetch(discordGuildId);
        const settings = await readBotSettings(botSettingsCollection);
        const optInChannelId = settings.channels.OptInChannelID || config.OptInChannelID;
        return removeOptInReactions(
          discordClient,
          guild,
          { id: targetDiscordId },
          optInChannelId
        );
      }
      : null;
    const listTempVcChannels = discordClient && discordGuildId
      ? async () => {
        if (!discordClient.isReady()) {
          const error = new Error('The Discord bot is not ready to load voice channels.');
          error.statusCode = 503;
          throw error;
        }
        const guild = discordClient.guilds.cache.get(discordGuildId)
          || await discordClient.guilds.fetch(discordGuildId);
        return getConfiguredTempVoiceChannels(guild, config);
      }
      : null;
    const fetchMessageTextChannel = async (channelId, purpose) => {
      if (!discordClient.isReady()) {
        const error = new Error(`The Discord bot is not ready to ${purpose}.`);
        error.statusCode = 503;
        throw error;
      }
      const guild = discordClient.guilds.cache.get(discordGuildId)
        || await discordClient.guilds.fetch(discordGuildId);
      let channel;
      try {
        channel = await discordClient.channels.fetch(channelId);
      } catch (error) {
        if (error.code === 10003) {
          const notFound = new Error('The selected text channel was not found.');
          notFound.statusCode = 404;
          throw notFound;
        }
        throw error;
      }
      if (!channel || channel.guildId !== guild.id ||
          ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type) ||
          !channel.isTextBased() || typeof channel.send !== 'function' ||
          !channel.messages?.fetch) {
        const invalid = new Error('Choose an available text channel in the Hoedown server.');
        invalid.statusCode = 400;
        throw invalid;
      }
      return { guild, channel };
    };
    const getMessageComposerOptions = discordClient && discordGuildId
      ? async () => {
        if (!discordClient.isReady()) {
          const error = new Error('The Discord bot is not ready to load message options.');
          error.statusCode = 503;
          throw error;
        }
        const guild = discordClient.guilds.cache.get(discordGuildId)
          || await discordClient.guilds.fetch(discordGuildId);
        const [channels, roles] = await Promise.all([
          guild.channels.fetch(),
          guild.roles.fetch()
        ]);
        return {
          channels: [...channels.values()]
            .filter((channel) =>
              [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type) &&
              channel.isTextBased() && typeof channel.send === 'function')
            .map((channel) => ({ id: channel.id, name: channel.name }))
            .sort((left, right) => left.name.localeCompare(right.name)),
          roles: [...roles.values()]
            .filter((role) => role.id !== guild.id && !role.managed)
            .map((role) => ({ id: role.id, name: role.name }))
            .sort((left, right) => left.name.localeCompare(right.name))
        };
      }
      : null;
    const sendBotMessage = discordClient && discordGuildId
      ? async ({
        channelId,
        messageId,
        title,
        description,
        color,
        roleIds,
        imageFiles,
        actorLabel
      }) => {
        const { guild, channel } = await fetchMessageTextChannel(channelId, 'send a message');
        if (!discordClient.user?.id) {
          const error = new Error('The Discord bot identity is unavailable.');
          error.statusCode = 503;
          throw error;
        }
        const availableRoles = await guild.roles.fetch();
        if (roleIds.some((roleId) =>
          roleId === guild.id || !availableRoles.has(roleId) || availableRoles.get(roleId).managed)) {
          const error = new Error('One or more selected roles are no longer available.');
          error.statusCode = 400;
          throw error;
        }
        const messageFiles = imageFiles.map(({ name, bytes }) =>
          new AttachmentBuilder(bytes, { name }));
        const embeds = buildMessageEmbeds({
          title,
          description,
          color,
          imageUrls: imageFiles.map(({ name }) => `attachment://${name}`)
        });
        const content = roleIds.map((roleId) => `<@&${roleId}>`).join(' ');
        const payload = {
          content,
          embeds,
          files: messageFiles,
          allowedMentions: {
            parse: [],
            roles: roleIds,
            users: [],
            repliedUser: false
          }
        };

        if (messageId) {
          let message;
          try {
            message = await channel.messages.fetch(messageId);
          } catch (error) {
            if (error.code === 10008) {
              const notFound = new Error('The selected bot message was not found.');
              notFound.statusCode = 404;
              throw notFound;
            }
            throw error;
          }
          if (message.author.id !== discordClient.user.id || !message.editable) {
            const notEditable = new Error('Only editable messages posted by this bot can be updated.');
            notEditable.statusCode = 400;
            throw notEditable;
          }
          const updated = await message.edit({ ...payload, attachments: [] });
          console.log(`[message] Edited message ${updated.id} from the Team App by ${actorLabel}.`);
          return { messageId: updated.id, edited: true };
        }

        const sent = await channel.send(payload);
        console.log(`[message] Sent message ${sent.id} from the Team App by ${actorLabel}.`);
        return { messageId: sent.id, edited: false };
      }
      : null;
    const grantTempVcAccess = discordClient && discordGuildId
      ? async ({ channelKey, userIds, actorLabel }) => {
        if (!discordClient.isReady()) {
          const error = new Error('The Discord bot is not ready to grant voice-channel access.');
          error.statusCode = 503;
          throw error;
        }
        const guild = discordClient.guilds.cache.get(discordGuildId)
          || await discordClient.guilds.fetch(discordGuildId);
        return grantTempVoiceAccess({
          client: discordClient,
          guild,
          config,
          channelKey,
          userIds,
          actorLabel,
          configuredOnly: true
        });
      }
      : null;
    const getHoedownResetImpactAction = discordClient && discordGuildId
      ? async () => {
        if (!discordClient.isReady()) {
          const error = new Error('The Discord bot is not ready to load Hoedown Reset settings.');
          error.statusCode = 503;
          throw error;
        }
        const settings = await readBotSettings(botSettingsCollection);
        return {
          settings: settings.hoedownReset,
          actions: getHoedownResetImpact(config, settings.hoedownReset)
        };
      }
      : null;
    const performHoedownResetAction = discordClient && discordGuildId
      ? async ({ settings, actor }) => {
        if (!discordClient.isReady()) {
          const error = new Error('The Discord bot is not ready to perform Hoedown Reset.');
          error.statusCode = 503;
          throw error;
        }
        const guild = discordClient.guilds.cache.get(discordGuildId)
          || await discordClient.guilds.fetch(discordGuildId);
        return executeHoedownReset({
          client: discordClient,
          guild,
          config,
          settings,
          onAction: (action) => logHoedownResetUsage({
            client: discordClient,
            config,
            settings,
            actorLabel: actor.username,
            message: action.status === 'failed'
              ? `(failed ${action.action} on ${action.channelKey}: ${action.error})`
              : `(${action.action} on ${action.channelKey})`
          })
        });
      }
      : null;
    const logHoedownResetUsageAction = discordClient
      ? ({ settings, actor, message }) => logHoedownResetUsage({
        client: discordClient,
        config,
        settings,
        actorLabel: actor.username,
        message
      })
      : null;
    const syncRoundDraftPreview = async (draft) => {
      if (!discordClient || !discordClient.isReady() || !roundCollections?.teamCheck) {
        throw new Error('The Discord bot is not ready to update the Team Check preview.');
      }
      const settings = await readBotSettings(botSettingsCollection);
      const channelId = draft.previewChannelId ||
        settings.channels.TeamCheckChannelID ||
        config.TeamCheckChannelID ||
        process.env.TEAM_CHECK_CHANNEL_ID;
      if (!channelId) throw new Error('The Team Check channel is not configured.');
      const channel = await discordClient.channels.fetch(channelId);
      if (!channel || !channel.isTextBased()) {
        throw new Error(`Team Check channel is not a text channel: ${channelId}`);
      }

      const messageIds = Array.isArray(draft.previewMessageIds) ? [...draft.previewMessageIds] : [];
      const contents = splitDiscordMessage(formatTeamCheckPreview(draft));
      for (let index = 0; index < contents.length; index += 1) {
        let message = null;
        if (messageIds[index]) {
          try {
            message = await channel.messages.fetch(messageIds[index]);
          } catch (error) {
            if (error.code !== 10008) throw error;
          }
        }
        if (message) {
          await message.edit(contents[index]);
        } else {
          const posted = await channel.send(contents[index]);
          messageIds[index] = posted.id;
        }
        const saved = await roundCollections.teamCheck.updateOne({
          _id: 'current',
          generationId: draft.generationId,
          status: 'pending'
        }, {
          $set: { previewMessageIds: messageIds, previewStatus: 'posting' }
        });
        if (!saved.matchedCount) {
          throw new Error('The Team Check draft changed while refreshing its Discord preview.');
        }
      }

      for (const extraMessageId of messageIds.slice(contents.length)) {
        try {
          const message = await channel.messages.fetch(extraMessageId);
          await message.delete();
        } catch (error) {
          if (error.code !== 10008) throw error;
        }
      }
      return { previewMessageIds: messageIds.slice(0, contents.length) };
    };
    const refreshTeamCheckPreview = async (draft) => {
      const generationId = draft.generationId;
      try {
        const currentDraft = await roundCollections.teamCheck.findOne({
          _id: 'current',
          generationId,
          status: 'pending'
        });
        if (!currentDraft) {
          throw new Error('The pending Team Check draft changed before its preview could be refreshed.');
        }
        if (currentDraft.previewStatus === 'disabled') return currentDraft;
        const synced = await syncRoundDraftPreview(currentDraft);
        const savedPreview = await roundCollections.teamCheck.updateOne({
          _id: 'current',
          generationId,
          status: 'pending'
        }, {
          $set: {
            previewMessageIds: synced.previewMessageIds,
            previewStatus: 'posted'
          },
          $unset: { previewError: '' }
        });
        if (!savedPreview.matchedCount) {
          throw new Error('The saved draft changed while the Discord preview was being updated.');
        }
        const updatedDraft = {
          ...currentDraft,
          previewMessageIds: synced.previewMessageIds,
          previewStatus: 'posted'
        };
        app.locals.broadcastRoundDraftUpdate(generationId);
        return updatedDraft;
      } catch (error) {
        const previewError = String(error.message || 'Unknown Discord preview error').slice(0, 1000);
        let failureMessage = `Discord Team Check preview refresh failed: ${previewError}`;
        try {
          const markedFailed = await roundCollections.teamCheck.updateOne({
            _id: 'current',
            generationId,
            status: 'pending'
          }, {
            $set: { previewStatus: 'failed', previewError, updatedAt: new Date() }
          });
          if (!markedFailed.matchedCount) {
            failureMessage += ' The draft also changed before its preview failure could be recorded.';
          }
        } catch (markError) {
          failureMessage += ` The preview failure could not be recorded: ${markError.message}`;
        }
        app.locals.broadcastRoundDraftUpdate(generationId);
        const syncError = new Error(failureMessage);
        syncError.statusCode = 502;
        throw syncError;
      }
    };
    await teamAccounts.createIndex({ username: 1 }, { unique: true });
    await teamAccounts.createIndex({ discordId: 1 }, { unique: true, sparse: true });
    await memberAccounts.createIndex({ username: 1 }, { unique: true });
    await memberAccounts.createIndex({ discordId: 1 }, { unique: true });
    await memberTicTacToeLobbies.createIndex({ code: 1 }, { unique: true });
    await memberTicTacToeLobbies.createIndex({ 'participants.accountId': 1 }, { unique: true });
    await memberTicTacToeLobbies.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await memberGameResults.createIndex({ gameType: 1, 'participants.accountId': 1 });
    await memberGameResults.createIndex({ gameType: 1, accountId: 1 });
    await memberBingoLobbies.createIndex({ code: 1 }, { unique: true });
    await memberBingoLobbies.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await memberBingoPlayers.createIndex({ accountId: 1 }, { unique: true });
    await memberBingoPlayers.createIndex({ lobbyId: 1, joinedAt: 1 });
    await memberBingoPlayers.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await memberBingoCardHistory.createIndex({ discordId: 1, completedAt: -1 });
    await memberBingoPrompts.createIndex({ normalizedText: 1 }, { unique: true });
    await memberBingoPrompts.createIndex({ active: 1 });
    await bingoCardSuggestions.createIndex({ submittedAt: -1 });
    await bingoCardDenials.createIndex({ reviewedAt: -1 });
    await bingoCardDelays.createIndex({ reviewedAt: -1 });
    await devices.createIndex({ userId: 1, deviceId: 1 }, { unique: true });
    await devices.createIndex({ userId: 1, lastSeenAt: -1 });
    await audit.createIndex(
      { action: 1, 'details.accountType': 1, username: 1, at: -1 },
      { name: 'sign_in_failure_alert_lookup' }
    );
    await audit.createIndex(
      { username: 1, 'details.accountType': 1, 'details.alertBucket': 1 },
      {
        name: 'sign_in_failure_alert_window_unique',
        unique: true,
        partialFilterExpression: { action: 'sign-in-failure-alert' }
      }
    );
    await ensureAuditPermanence(audit);
    await adminPasskeyCredentials.createIndex({ credentialId: 1 }, { unique: true });
    await adminPasskeyChallenges.createIndex({ challengeId: 1 }, { unique: true });
    await adminPasskeyChallenges.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await adminPasskeyTickets.createIndex({ ticketHash: 1 }, { unique: true });
    await adminPasskeyTickets.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await adminHandoffCodes.createIndex({ codeHash: 1 }, { unique: true });
    await adminHandoffCodes.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await adminSessions.createIndex({ tokenHash: 1 }, { unique: true });
    await adminSessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await adminSessions.createIndex({ deviceId: 1, createdAt: -1 });
    await appDownloadLinks.createIndex({ tokenHash: 1 }, { unique: true });
    const appDownloadLinkIndexes = await appDownloadLinks.indexes();
    const legacyExpiryIndex = appDownloadLinkIndexes.find((index) =>
      index.key?.expiresAt === 1 && typeof index.expireAfterSeconds === 'number'
    );
    if (legacyExpiryIndex) await appDownloadLinks.dropIndex(legacyExpiryIndex.name);
    await appDownloadLinks.updateMany(
      { historyExpiresAt: { $exists: false }, expiresAt: { $exists: true } },
      [{
        $set: {
          status: { $ifNull: ['$status', 'active'] },
          historyExpiresAt: { $add: ['$expiresAt', DOWNLOAD_LINK_HISTORY_TTL_MS] }
        }
      }]
    );
    await appDownloadLinks.createIndex({ historyExpiresAt: 1 }, { expireAfterSeconds: 0 });
    if (!await adminPasskeyState.findOne({ _id: 'owner' })) {
      await adminPasskeyState.insertOne({ _id: 'owner', bootstrapped: false });
    }
    if (!await adminPasskeyCredentials.findOne({ owner: 'owner' })) {
      await adminPasskeyState.updateOne(
        { _id: 'owner', bootstrapped: true },
        { $set: { bootstrapped: false }, $unset: { credentialId: '' } }
      );
      if (!ADMIN_API_KEY) {
        throw new Error('Set ADMIN_API_KEY until the first owner passkey is enrolled.');
      }
    }
    const dummyPasswordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12);
    const createInviteAction = discordClient && discordGuildId
      ? async ({ discordId, username, requestedByDiscordId, roleId = config.ALERT_ME_ROLE_ID }) => {
        if (!discordClient.isReady()) {
          const error = new Error('The Discord bot is not ready to create an invite.');
          error.statusCode = 503;
          throw error;
        }
        const guild = discordClient.guilds.cache.get(discordGuildId)
          || await discordClient.guilds.fetch(discordGuildId);
        return createInvite({
          discordClient,
          guild,
          actorDiscordId: discordId,
          actorLabel: username,
          requestedByDiscordId,
          roleId
        });
      }
      : null;
    const deleteInviteAction = discordClient && discordGuildId
      ? async ({ inviteCode, reason }) => {
        if (!discordClient.isReady()) {
          const error = new Error('The Discord bot is not ready to remove the invite.');
          error.statusCode = 503;
          throw error;
        }
        const guild = discordClient.guilds.cache.get(discordGuildId)
          || await discordClient.guilds.fetch(discordGuildId);
        return guild.invites.delete(inviteCode, reason);
      }
      : null;
    const manageBetaTesterRole = discordClient && discordGuildId
      ? async ({ discordId, shouldHaveRole }) => {
        if (!discordClient.isReady()) {
          throw new Error('The Discord bot is not ready to manage the Member App beta role.');
        }
        const guild = discordClient.guilds.cache.get(discordGuildId)
          || await discordClient.guilds.fetch(discordGuildId);
        let role;
        try {
          role = guild.roles.cache.get(MEMBER_APP_BETA_TESTER_ROLE_ID)
            || await guild.roles.fetch(MEMBER_APP_BETA_TESTER_ROLE_ID);
        } catch (error) {
          if (!shouldHaveRole && error.code === 10011) return { roleMissing: true };
          throw error;
        }
        if (!role) {
          if (!shouldHaveRole) return { roleMissing: true };
          throw new Error(`Member App beta role ${MEMBER_APP_BETA_TESTER_ROLE_ID} was not found.`);
        }
        let member;
        try {
          member = await guild.members.fetch(discordId);
        } catch (error) {
          if (!shouldHaveRole && error.code === 10007) return { memberMissing: true };
          throw error;
        }
        const hasRole = member.roles.cache.has(MEMBER_APP_BETA_TESTER_ROLE_ID);
        if (hasRole === shouldHaveRole) return { changed: false };
        if (shouldHaveRole) {
          await member.roles.add(role, 'Approved as a Member App beta tester in Account Manager');
        } else {
          await member.roles.remove(role, 'Denied as a Member App beta tester in Account Manager');
        }
        return { changed: true };
      }
      : null;
    const sendBetaTesterWelcome = discordClient
      ? ({ discordId }) => sendBetaTesterWelcomeMessage(discordClient, discordId)
      : null;
    const approveCurrentRound = discordClient && discordGuildId &&
      roundCollections?.teamCheck && roundsDatabase && hoedownDatabase
      ? async ({ generationId, actor }) => {
        if (!discordClient.isReady()) {
          const error = new Error('The Discord bot is not ready to approve a round.');
          error.statusCode = 503;
          throw error;
        }
        const guild = discordClient.guilds.cache.get(discordGuildId)
          || await discordClient.guilds.fetch(discordGuildId);
        const settings = await readBotSettings(botSettingsCollection);
        return approveLatestRound({
          teamCheckCollection: roundCollections.teamCheck,
          roundsDatabase,
          previousPairingsCollection: hoedownDatabase.collection('PreviousPairings'),
          botSettings: settings,
          discordClient,
          guild,
          generationId,
          actor
        });
      }
      : null;
    const app = createApp({
      mongoClient: client,
      teamAccounts,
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
      badgeImageStorage,
      avoids,
      hoedownDatabase,
      ticketDatabase,
      botSettings: botSettingsCollection,
      backupDatabase,
      backupDatabaseName,
      backupSources,
      exportDatabases,
      adminDatabaseName,
      hoedownInfoDatabaseName: hoedownDatabaseName,
      adminPublicOrigin: ADMIN_PUBLIC_ORIGIN,
      sendSecurityAlert,
      adminPasskeyCredentials,
      adminPasskeyChallenges,
      adminPasskeyTickets,
      adminHandoffCodes,
      adminSessions,
      adminPasskeyState,
      appDownloadLinks,
      saveAvoidRelationships: hoedownDatabase
        ? (users) => addAvoidRelationships(hoedownDatabase, users)
        : null,
      roundDraftCollection: roundCollections?.teamCheck,
      roundAvoidsCollection: avoids,
      previousPairingsCollection: hoedownDatabase
        ? hoedownDatabase.collection('PreviousPairings')
        : null,
      syncRoundDraftPreview,
      sendTicketReply,
      sendTicketStaffMessage,
      syncTicketStaffChat,
      editTicketReply,
      closeTicket,
      clearTicketBotMessages,
      createStaffTicket,
      grabRoundReactions,
      canGrabRoundReactions,
      unoptInPlayer,
      listTempVcChannels,
      grantTempVcAccess,
      getHoedownResetImpact: getHoedownResetImpactAction,
      performHoedownReset: performHoedownResetAction,
      logHoedownResetUsage: logHoedownResetUsageAction,
      createInvite: createInviteAction,
      deleteInvite: deleteInviteAction,
      getMessageComposerOptions,
      messageChannels,
      getMessageChannel: discordClient && discordGuildId
        ? async (channelId) => {
          const { channel } = await fetchMessageTextChannel(
            channelId,
            'look up a message target channel'
          );
          return { id: channel.id, name: channel.name };
        }
        : null,
      sendBotMessage,
      invites: hoedownDatabase?.collection('Invites'),
      memberJoinHistory,
      discordGuildId,
      approveCurrentRound,
      onDatabaseRestoreChange,
      jwtSecret: JWT_SECRET,
      adminApiKey: ADMIN_API_KEY,
      dummyPasswordHash,
      updateFeed: createUpdateFeed(),
      updateDiscordNickname: discordClient && discordGuildId
        ? async (discordId, nickname) => {
          if (!discordClient.isReady()) {
            throw new Error('The Discord bot is not ready to update nicknames.');
          }
          const guild = discordClient.guilds.cache.get(discordGuildId)
            || await discordClient.guilds.fetch(discordGuildId);
          const member = await guild.members.fetch(discordId);
          await member.setNickname(nickname || null, 'Updated through the Hoedown desktop app');
        }
        : null,
      getDiscordProfile: discordClient
        ? async (discordId) => {
          if (!discordClient.isReady()) throw new Error('The Discord bot is not ready to look up profiles.');
          const user = await discordClient.users.fetch(discordId);
          return {
            username: user.username,
            avatarUrl: user.displayAvatarURL({ extension: 'png', size: 64 })
          };
        }
        : null
    });
    unregisterTeamCheckPreviewSync = discordClient
      ? registerTeamCheckPreviewSync(discordClient, refreshTeamCheckPreview)
      : () => {};
    const unsubscribeRoundApprovalUpdates = subscribeRoundApprovalUpdates(
      app.locals.broadcastRoundDraftUpdate
    );
    return {
      app,
      closeMembersLiveUpdates: app.locals.closeMembersLiveUpdates,
      close: async () => {
        unregisterTeamCheckPreviewSync();
        unsubscribeRoundApprovalUpdates();
        await app.locals.closeMembersLiveUpdates();
        await client.close();
      }
    };
  } catch (error) {
    unregisterTeamCheckPreviewSync();
    await client.close();
    throw error;
  }
}

async function start() {
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port.');
  const runtime = await createRuntime();
  const server = runtime.app.listen(port, '0.0.0.0', () => console.log(`Authentication service listening on port ${port}`));
  const shutdown = async () => {
    await runtime.closeMembersLiveUpdates();
    server.close(async () => {
      await runtime.close();
      process.exit(0);
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

if (require.main === module) {
  start().catch((error) => {
    console.error('Authentication service failed to start:', error);
    process.exitCode = 1;
  });
}

module.exports = {
  createApp,
  createRuntime,
  makeToken,
  normalizeDevice,
  normalizeMemberUpdates,
  normalizeUsername,
  readToken,
  resolveBackupDatabaseName,
  resolveGamesDatabaseName,
  sendBetaTesterWelcomeMessage,
  validPassword
};
