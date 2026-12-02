const assert = require('node:assert/strict');
const test = require('node:test');
const bcrypt = require('bcryptjs');
const { createMemberAccount } = require('./member-account-provisioning.cjs');

test('creates an active Member App account from a validated Discord identity', async () => {
  const inserted = [];
  const now = new Date('2026-12-01T00:00:00.000Z');
  const result = await createMemberAccount({
    insertOne: async (account) => inserted.push(account)
  }, {
    discordId: '123456789012345678',
    discordUsername: 'Hoedown.Member',
    discordAvatarUrl: 'https://cdn.discordapp.com/avatars/123456789012345678/avatar.png'
  }, now);

  assert.equal(result.username, 'hoedown.member');
  assert.match(result.password, /^[A-Za-z0-9!@#$%]{24}$/);
  assert.equal(await bcrypt.compare(result.password, inserted[0].passwordHash), true);
  assert.deepEqual({
    username: inserted[0].username,
    discordId: inserted[0].discordId,
    discordUsername: inserted[0].discordUsername,
    discordAvatarUrl: inserted[0].discordAvatarUrl,
    active: inserted[0].active,
    tokenVersion: inserted[0].tokenVersion,
    mustChangePassword: inserted[0].mustChangePassword,
    createdAt: inserted[0].createdAt
  }, {
    username: 'hoedown.member',
    discordId: '123456789012345678',
    discordUsername: 'Hoedown.Member',
    discordAvatarUrl: 'https://cdn.discordapp.com/avatars/123456789012345678/avatar.png',
    active: true,
    tokenVersion: 0,
    mustChangePassword: true,
    createdAt: now
  });
});

test('does not insert an account for an invalid Discord identity', async () => {
  let inserted = false;

  await assert.rejects(createMemberAccount({
    insertOne: async () => { inserted = true; }
  }, {
    discordId: 'not-a-discord-id',
    discordUsername: 'member',
    discordAvatarUrl: 'https://cdn.discordapp.com/embed/avatars/0.png'
  }), /valid Discord ID, username, and avatar URL/);

  assert.equal(inserted, false);
});
