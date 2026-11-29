function withPermanentAuditTimestamp(record) {
  const at = record.at instanceof Date ? record.at : new Date();
  const { expiresAt: _expiresAt, ...permanentRecord } = record;
  return {
    ...permanentRecord,
    at
  };
}

async function ensureAuditPermanence(audit) {
  const indexes = await audit.indexes();
  const ttlIndexes = indexes.filter((index) => typeof index.expireAfterSeconds === 'number');
  for (const index of ttlIndexes) {
    await audit.dropIndex(index.name);
  }

  await audit.updateMany(
    { expiresAt: { $exists: true } },
    { $unset: { expiresAt: '' } }
  );
}

module.exports = {
  ensureAuditPermanence,
  withPermanentAuditTimestamp
};
