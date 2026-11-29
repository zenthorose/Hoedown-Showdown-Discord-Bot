function getInviteValues(invites) {
  if (Array.isArray(invites)) return invites;
  if (invites && typeof invites.values === 'function') return [...invites.values()];
  return [];
}

function inviteSnapshotEntry(invite) {
  const uses = Number(invite?.uses);
  if (!invite?.code || !Number.isSafeInteger(uses) || uses < 0) return null;

  return {
    code: String(invite.code),
    uses,
    inviterDiscordId: invite.inviter?.id ? String(invite.inviter.id) : null,
    inviterUsername: invite.inviter?.tag || invite.inviter?.username || null
  };
}

function createInviteUsageTracker({ fetchInvites, persistJoin, onMatchedJoin, logger = console }) {
  if (typeof fetchInvites !== 'function') throw new TypeError('An invite fetch function is required.');
  if (typeof persistJoin !== 'function') throw new TypeError('A join persistence function is required.');
  if (onMatchedJoin !== undefined && typeof onMatchedJoin !== 'function') {
    throw new TypeError('The matched invite callback must be a function.');
  }

  const snapshots = new Map();
  const joinQueues = new Map();

  function makeSnapshot(invites) {
    const snapshot = new Map();
    for (const invite of getInviteValues(invites)) {
      const entry = inviteSnapshotEntry(invite);
      if (entry) snapshot.set(entry.code, entry);
    }
    return snapshot;
  }

  async function initializeGuild(guild) {
    try {
      snapshots.set(String(guild.id), makeSnapshot(await fetchInvites(guild)));
      return true;
    } catch (error) {
      logger.error(`Failed to initialize invite tracking for guild ${guild.id}:`, error);
      return false;
    }
  }

  async function initializeGuilds(guilds) {
    for (const guild of guilds) {
      await initializeGuild(guild);
    }
  }

  function handleInviteCreate(invite) {
    const guildId = invite.guild?.id || invite.guildId;
    if (!guildId || !invite.code) return;

    const snapshot = snapshots.get(String(guildId));
    if (!snapshot) return;

    const entry = inviteSnapshotEntry({ ...invite, uses: invite.uses ?? 0 });
    if (entry) snapshot.set(entry.code, entry);
  }

  function handleInviteDelete(invite) {
    const guildId = invite.guild?.id || invite.guildId;
    if (!guildId || !invite.code) return;
    snapshots.get(String(guildId))?.delete(String(invite.code));
  }

  async function processMemberJoin(member) {
    const guild = member.guild;
    const guildId = String(guild.id);
    const previousSnapshot = snapshots.get(guildId);
    let attributionStatus = previousSnapshot ? 'unmatched' : 'baseline-unavailable';
    let attributedInvite = null;
    let currentSnapshot;

    try {
      currentSnapshot = makeSnapshot(await fetchInvites(guild));
      if (previousSnapshot) {
        const increasedInvites = [];
        for (const [code, currentInvite] of currentSnapshot) {
          const previousInvite = previousSnapshot.get(code);
          if (!previousInvite) continue;

          const increase = currentInvite.uses - previousInvite.uses;
          if (increase > 0) increasedInvites.push({ currentInvite, increase });
        }

        if (increasedInvites.length === 1 && increasedInvites[0].increase === 1) {
          attributionStatus = 'matched';
          attributedInvite = increasedInvites[0].currentInvite;
        } else if (increasedInvites.length > 0) {
          attributionStatus = 'ambiguous';
        }
      }
      snapshots.set(guildId, currentSnapshot);
    } catch (error) {
      attributionStatus = 'fetch-failed';
      logger.error(`Failed to fetch invite usage for joining member ${member.id}:`, error);
    }

    const joinedAt = member.joinedAt instanceof Date && Number.isFinite(member.joinedAt.getTime())
      ? member.joinedAt
      : null;
    const record = {
      guildId,
      discordId: String(member.id),
      username: member.user?.username || null,
      displayName: member.displayName || null,
      joinedAt,
      recordedAt: new Date(),
      attributionStatus,
      ...(attributedInvite ? {
        inviteCode: attributedInvite.code,
        inviterDiscordId: attributedInvite.inviterDiscordId,
        inviterUsername: attributedInvite.inviterUsername,
        inviteUses: attributedInvite.uses
      } : {})
    };

    await persistJoin(record);
    if (attributedInvite && onMatchedJoin) {
      try {
        await onMatchedJoin({ guild, member, record });
      } catch (error) {
        logger.error(`Failed to process Alert Me! invite attribution for member ${member.id}:`, error);
      }
    }
    return record;
  }

  function recordMemberJoin(member) {
    const guildId = String(member.guild.id);
    const previous = joinQueues.get(guildId) || Promise.resolve();
    const operation = previous.then(
      () => processMemberJoin(member),
      () => processMemberJoin(member)
    );
    const queueTail = operation.then(() => undefined, () => undefined);
    joinQueues.set(guildId, queueTail);
    void queueTail.then(() => {
      if (joinQueues.get(guildId) === queueTail) joinQueues.delete(guildId);
    });
    return operation;
  }

  return {
    handleInviteCreate,
    handleInviteDelete,
    initializeGuild,
    initializeGuilds,
    recordMemberJoin
  };
}

module.exports = { createInviteUsageTracker };
