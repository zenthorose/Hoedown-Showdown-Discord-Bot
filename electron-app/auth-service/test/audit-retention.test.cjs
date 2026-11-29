const assert = require('node:assert/strict');
const test = require('node:test');
const {
  ensureAuditPermanence,
  withPermanentAuditTimestamp
} = require('../../../database/auditRetention');

test('all admin audit events are stored without expiration', () => {
  const at = new Date('2026-01-01T00:00:00.000Z');
  const invite = withPermanentAuditTimestamp({
    action: 'create-alert-me-invite',
    at,
    expiresAt: new Date('2026-04-01T00:00:00.000Z')
  });
  const ordinary = withPermanentAuditTimestamp({
    action: 'admin-login',
    at,
    expiresAt: new Date('2026-04-01T00:00:00.000Z')
  });

  assert.equal(invite.at, at);
  assert.equal(invite.expiresAt, undefined);
  assert.equal(ordinary.at, at);
  assert.equal(ordinary.expiresAt, undefined);
});

test('removes audit TTL indexes and expiration fields from existing events', async () => {
  const operations = [];
  const audit = {
    async indexes() {
      return [
        { name: '_id_', key: { _id: 1 } },
        { name: 'at_1', key: { at: 1 }, expireAfterSeconds: 7776000 },
        { name: 'expiresAt_1', key: { expiresAt: 1 }, expireAfterSeconds: 0 }
      ];
    },
    async dropIndex(name) {
      operations.push(['dropIndex', name]);
    },
    async updateMany(filter, update) {
      operations.push(['updateMany', filter, update]);
    },
    async createIndex(key, options) {
      operations.push(['createIndex', key, options]);
    }
  };

  await ensureAuditPermanence(audit);

  assert.deepEqual(operations, [
    ['dropIndex', 'at_1'],
    ['dropIndex', 'expiresAt_1'],
    ['updateMany', { expiresAt: { $exists: true } }, { $unset: { expiresAt: '' } }]
  ]);
});
