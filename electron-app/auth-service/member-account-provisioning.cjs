const bcrypt = require('bcryptjs');
const { generatePassword } = require('./password.cjs');

const DISCORD_ID_PATTERN = /^\d{17,20}$/;
const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{1,64}$/;
const DISCORD_AVATAR_URL_PATTERN = /^https:\/\/cdn\.discordapp\.com\//;

async function createMemberAccount(memberAccounts, identity, now = new Date()) {
  if (!memberAccounts || typeof memberAccounts.insertOne !== 'function') {
    throw new TypeError('Member account storage is not configured.');
  }

  const discordId = typeof identity?.discordId === 'string' ? identity.discordId.trim() : '';
  const discordUsername = typeof identity?.discordUsername === 'string'
    ? identity.discordUsername.trim()
    : '';
  const discordAvatarUrl = typeof identity?.discordAvatarUrl === 'string'
    ? identity.discordAvatarUrl
    : '';
  const username = discordUsername.toLowerCase();

  if (!DISCORD_ID_PATTERN.test(discordId) ||
      !USERNAME_PATTERN.test(discordUsername) ||
      !DISCORD_AVATAR_URL_PATTERN.test(discordAvatarUrl)) {
    throw new TypeError('A valid Discord ID, username, and avatar URL are required.');
  }

  const password = generatePassword();
  await memberAccounts.insertOne({
    username,
    passwordHash: await bcrypt.hash(password, 12),
    discordId,
    discordUsername,
    discordAvatarUrl,
    active: true,
    tokenVersion: 0,
    mustChangePassword: true,
    createdAt: now
  });

  return { username, password };
}

module.exports = { createMemberAccount };
