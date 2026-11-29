const assert = require('node:assert/strict');
const test = require('node:test');
const { createInviteUsageTracker } = require('./inviteUsageTracker');

function createFixture() {
  const guild = { id: '123456789012345678' };
  const persisted = [];
  const errors = [];
  let invites = [];
  const tracker = createInviteUsageTracker({
    fetchInvites: async () => invites,
    persistJoin: async (record) => persisted.push(record),
    logger: { error: (...args) => errors.push(args) }
  });

  return {
    errors,
    guild,
    persisted,
    setInvites(value) {
      invites = value;
    },
    tracker
  };
}

function makeInvite(code, uses, inviterId = '234567890123456789') {
  return {
    code,
    uses,
    inviter: { id: inviterId, username: 'Invite Creator' }
  };
}

function makeMember(guild, id = '345678901234567890') {
  return {
    id,
    guild,
    user: { username: 'New Member' },
    displayName: 'New Member',
    joinedAt: new Date('2026-01-02T03:04:05.000Z')
  };
}

test('attributes a single invite use increase and persists its creator and latest count', async () => {
  const fixture = createFixture();
  fixture.setInvites([makeInvite('3ckz3UPBQ4', 62)]);
  await fixture.tracker.initializeGuild(fixture.guild);
  fixture.setInvites([makeInvite('3ckz3UPBQ4', 63)]);

  const record = await fixture.tracker.recordMemberJoin(makeMember(fixture.guild));

  assert.equal(record.attributionStatus, 'matched');
  assert.equal(record.inviteCode, '3ckz3UPBQ4');
  assert.equal(record.inviterDiscordId, '234567890123456789');
  assert.equal(record.inviteUses, 63);
  assert.equal(record.joinedAt.toISOString(), '2026-01-02T03:04:05.000Z');
  assert.equal(fixture.persisted[0], record);
});

test('runs matched-invite handling only after the join record is persisted', async () => {
  const operations = [];
  let uses = 0;
  const tracker = createInviteUsageTracker({
    fetchInvites: async () => [makeInvite('trackedCode', uses)],
    persistJoin: async () => operations.push('persist'),
    onMatchedJoin: async () => operations.push('announce')
  });
  const guild = { id: '123456789012345678' };
  await tracker.initializeGuild(guild);
  uses = 1;

  await tracker.recordMemberJoin(makeMember(guild));

  assert.deepEqual(operations, ['persist', 'announce']);
});

test('records ambiguous attribution rather than guessing between invite changes', async () => {
  const fixture = createFixture();
  fixture.setInvites([
    makeInvite('firstCode', 2),
    makeInvite('secondCode', 4)
  ]);
  await fixture.tracker.initializeGuild(fixture.guild);
  fixture.setInvites([
    makeInvite('firstCode', 3),
    makeInvite('secondCode', 5)
  ]);

  const record = await fixture.tracker.recordMemberJoin(makeMember(fixture.guild));

  assert.equal(record.attributionStatus, 'ambiguous');
  assert.equal(record.inviteCode, undefined);
  assert.equal(fixture.persisted.length, 1);
});

test('does not attribute one observed invite use to two simultaneous joins', async () => {
  const fixture = createFixture();
  fixture.setInvites([makeInvite('oneUseInvite', 0)]);
  await fixture.tracker.initializeGuild(fixture.guild);
  fixture.setInvites([makeInvite('oneUseInvite', 1)]);

  const records = await Promise.all([
    fixture.tracker.recordMemberJoin(makeMember(fixture.guild)),
    fixture.tracker.recordMemberJoin(makeMember(fixture.guild, '456789012345678901'))
  ]);

  assert.deepEqual(records.map((record) => record.attributionStatus), ['matched', 'unmatched']);
});

test('records unmatched and baseline-unavailable joins without inventing invite data', async () => {
  const fixture = createFixture();
  fixture.setInvites([makeInvite('unusedCode', 0)]);

  const firstRecord = await fixture.tracker.recordMemberJoin(makeMember(fixture.guild));
  const secondRecord = await fixture.tracker.recordMemberJoin(makeMember(fixture.guild, '456789012345678901'));

  assert.equal(firstRecord.attributionStatus, 'baseline-unavailable');
  assert.equal(secondRecord.attributionStatus, 'unmatched');
  assert.equal(firstRecord.inviteCode, undefined);
  assert.equal(secondRecord.inviteCode, undefined);
});

test('persists join details when the invite lookup fails', async () => {
  const fixture = createFixture();
  fixture.setInvites([makeInvite('sampleCode', 0)]);
  await fixture.tracker.initializeGuild(fixture.guild);
  fixture.tracker = createInviteUsageTracker({
    fetchInvites: async () => { throw new Error('Missing Manage Guild permission'); },
    persistJoin: async (record) => fixture.persisted.push(record),
    logger: { error: (...args) => fixture.errors.push(args) }
  });

  const record = await fixture.tracker.recordMemberJoin(makeMember(fixture.guild));

  assert.equal(record.attributionStatus, 'fetch-failed');
  assert.equal(record.inviteCode, undefined);
  assert.equal(fixture.persisted.length, 1);
  assert.equal(fixture.errors.length, 1);
});

test('invite create and delete events keep the baseline current', async () => {
  const fixture = createFixture();
  fixture.setInvites([]);
  await fixture.tracker.initializeGuild(fixture.guild);
  fixture.tracker.handleInviteCreate({
    guildId: fixture.guild.id,
    code: 'newCode',
    inviter: { id: '234567890123456789', username: 'Invite Creator' }
  });
  fixture.setInvites([makeInvite('newCode', 1)]);

  const record = await fixture.tracker.recordMemberJoin(makeMember(fixture.guild));
  assert.equal(record.attributionStatus, 'matched');
  assert.equal(record.inviteCode, 'newCode');

  fixture.tracker.handleInviteDelete({ guildId: fixture.guild.id, code: 'newCode' });
  fixture.setInvites([]);
  const nextRecord = await fixture.tracker.recordMemberJoin(
    makeMember(fixture.guild, '456789012345678901')
  );
  assert.equal(nextRecord.attributionStatus, 'unmatched');
});
