'use strict';

const { createWelcomeCard } = require('./welcomeCard');

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const AVATAR_TIMEOUT_MS = 10_000;

async function downloadAvatar(url, fetchImpl) {
  const response = await fetchImpl(url, {
    signal: AbortSignal.timeout(AVATAR_TIMEOUT_MS)
  });
  if (!response.ok) {
    throw new Error(`Discord avatar request failed with status ${response.status}.`);
  }

  const avatarBuffer = Buffer.from(await response.arrayBuffer());
  if (avatarBuffer.length === 0 || avatarBuffer.length > MAX_AVATAR_BYTES) {
    throw new Error('Discord avatar image is empty or exceeds the size limit.');
  }
  return avatarBuffer;
}

async function generateWelcomeCardForMember(member, overrides = {}) {
  const dependencies = {
    fetch: globalThis.fetch,
    createWelcomeCard,
    ...overrides
  };
  const user = member?.user || member;
  if (!user || typeof user.displayAvatarURL !== 'function') {
    throw new Error('The member avatar URL is unavailable.');
  }

  const avatarUrl = user.displayAvatarURL({ extension: 'png', size: 512 });
  const avatarBuffer = await downloadAvatar(avatarUrl, dependencies.fetch);
  const displayName = member?.displayName ||
    member?.nickname ||
    member?.nick ||
    user.globalName ||
    user.username ||
    'Partner';
  return dependencies.createWelcomeCard({ avatarBuffer, displayName });
}

module.exports = { generateWelcomeCardForMember };
