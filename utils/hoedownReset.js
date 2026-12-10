const crypto = require('node:crypto');

function getHoedownResetImpact(config, settings) {
  const actions = [];
  const reset = settings || {};
  const addChannelActions = (channels, options) => {
    for (const [key, channelId] of Object.entries(channels || {})) {
      if (typeof channelId !== 'string' || !/^\d{17,20}$/.test(channelId)) continue;
      if (options.wipe) {
        actions.push({
          channelKey: key,
          channelId,
          action: 'wipe-messages',
          description: `Delete recent messages from ${options.label} ${key}; Discord bulk deletion skips messages older than 14 days.`
        });
      }
      if (options.removeMemberOverwrites) {
        actions.push({
          channelKey: key,
          channelId,
          action: 'remove-member-overwrites',
          description: `Remove member-specific permission overrides from ${options.label} ${key}.`
        });
      }
      if (options.denyEveryone) {
        actions.push({
          channelKey: key,
          channelId,
          action: 'deny-everyone-view',
          description: `Deny @everyone the ability to view ${options.label} ${key}.`
        });
      }
    }
  };

  if (typeof config.OptInChannelID === 'string' && /^\d{17,20}$/.test(config.OptInChannelID)) {
    if (reset.ENABLE_WIPE_OPTIN) {
      actions.push({
        channelKey: 'Opt-In',
        channelId: config.OptInChannelID,
        action: 'wipe-messages',
        description: 'Delete recent messages from the Opt-In channel; Discord bulk deletion skips messages older than 14 days.'
      });
    }
    if (reset.ENABLE_SET_EVERYONE_VIEW_DENY) {
      actions.push({
        channelKey: 'Opt-In',
        channelId: config.OptInChannelID,
        action: 'deny-everyone-view',
        description: 'Deny @everyone the ability to view the Opt-In channel.'
      });
    }
  }

  addChannelActions(config.roundChannels, {
    label: 'round',
    wipe: reset.ENABLE_WIPE_ROUND_CHANNELS,
    removeMemberOverwrites: reset.ENABLE_REMOVE_MEMBER_OVERWRITES,
    denyEveryone: reset.ENABLE_SET_EVERYONE_VIEW_DENY_ROUNDS
  });
  addChannelActions(config.teamChannels, {
    label: 'team',
    wipe: reset.ENABLE_WIPE_TEAM_CHANNELS,
    removeMemberOverwrites: reset.ENABLE_REMOVE_MEMBER_OVERWRITES,
    denyEveryone: reset.ENABLE_SET_EVERYONE_VIEW_DENY_TEAMS
  });
  return actions;
}

function formatNumberRanges(values) {
  const numbers = [...new Set(values.map(Number))]
    .filter(Number.isSafeInteger)
    .sort((left, right) => left - right);
  const ranges = [];
  for (let index = 0; index < numbers.length;) {
    let end = index;
    while (end + 1 < numbers.length && numbers[end + 1] === numbers[end] + 1) end += 1;
    ranges.push(end === index
      ? String(numbers[index])
      : `${numbers[index]}–${numbers[end]}`);
    index = end + 1;
  }
  return ranges.join(', ');
}

function formatLetterRanges(values) {
  const letters = [...new Set(values)].sort();
  const ranges = [];
  for (let index = 0; index < letters.length;) {
    let end = index;
    while (
      end + 1 < letters.length &&
      letters[end + 1].charCodeAt(0) === letters[end].charCodeAt(0) + 1
    ) end += 1;
    ranges.push(end === index
      ? letters[index]
      : `${letters[index]}–${letters[end]}`);
    index = end + 1;
  }
  return ranges.join(', ');
}

function describeHoedownResetTargets(targets) {
  const labels = [];
  if (targets.optIn) labels.push('the Opt-In channel');
  if (targets.rounds.length) {
    labels.push(`Rounds ${formatNumberRanges(targets.rounds)}`);
  }

  const letterGroups = new Map();
  const otherTeams = [];
  for (const teamName of targets.teams) {
    const letters = /^Team ([A-Z]+)$/.exec(teamName)?.[1];
    if (!letters || !/^([A-Z])\1*$/.test(letters)) {
      otherTeams.push(teamName);
      continue;
    }
    const group = letterGroups.get(letters.length) || [];
    group.push(letters[0]);
    letterGroups.set(letters.length, group);
  }
  const letterLabels = [...letterGroups.entries()]
    .sort(([left], [right]) => left - right)
    .map(([length, letters]) => {
      const ranges = formatLetterRanges(letters)
        .split(', ')
        .map((range) => range.split('–').map((letter) => letter.repeat(length)).join('–'));
      return ranges.join(', ');
    });
  if (letterLabels.length) labels.push(`Letter VCs ${letterLabels.join(', ')}`);
  labels.push(...otherTeams);
  return labels.join(', ');
}

function summarizeHoedownResetImpact(actions) {
  const groupedActions = new Map();
  for (const item of actions) {
    let targets = groupedActions.get(item.action);
    if (!targets) {
      targets = { optIn: false, rounds: [], teams: [] };
      groupedActions.set(item.action, targets);
    }
    if (item.channelKey === 'Opt-In') targets.optIn = true;
    else if (/^\d+$/.test(item.channelKey)) targets.rounds.push(item.channelKey);
    else if (/^Team /.test(item.channelKey)) targets.teams.push(item.channelKey);
    else targets.teams.push(item.channelKey);
  }

  const descriptions = {
    'wipe-messages': (targets) =>
      `Delete recent messages from ${describeHoedownResetTargets(targets)}; Discord bulk deletion skips messages older than 14 days.`,
    'deny-everyone-view': (targets) =>
      `Deny @everyone the ability to view ${describeHoedownResetTargets(targets)}.`,
    'remove-member-overwrites': (targets) =>
      `Remove member-specific permission overrides from ${describeHoedownResetTargets(targets)}.`
  };
  return [...groupedActions.entries()].map(([action, targets]) => ({
    action,
    description: descriptions[action](targets)
  }));
}

function getHoedownResetImpactId(actions) {
  return crypto.createHash('sha256')
    .update(JSON.stringify(actions))
    .digest('hex');
}

async function logHoedownResetUsage({ client, config, settings, actorLabel, message }) {
  if (!settings?.ENABLE_LOGGING || !config.LOG_CHANNEL_ID) return;
  try {
    const logChannel = await client.channels.fetch(config.LOG_CHANNEL_ID);
    if (logChannel) {
      await logChannel.send(`📝 **/hoedown-reset** used by **${actorLabel}** ${message}`);
    }
  } catch (error) {
    console.error('Failed to send hoedown-reset log:', error);
  }
}

async function executeHoedownReset({ client, guild, config, settings, onAction = async () => {} }) {
  const actions = getHoedownResetImpact(config, settings);
  const completed = [];
  const failed = [];
  const fetchedChannels = new Map();

  for (const plannedAction of actions) {
    const label = `${plannedAction.action} on ${plannedAction.channelKey}`;
    try {
      let channel = fetchedChannels.get(plannedAction.channelId);
      if (!channel) {
        channel = await client.channels.fetch(plannedAction.channelId);
        if (!channel) throw new Error('Channel was not found.');
        fetchedChannels.set(plannedAction.channelId, channel);
      }

      if (plannedAction.action === 'wipe-messages') {
        if (typeof channel.isTextBased !== 'function' || !channel.isTextBased()) {
          throw new Error('The configured channel is not text-based.');
        }
        let deletedCount = 0;
        while (true) {
          const fetched = await channel.messages.fetch({ limit: 100 });
          if (!fetched.size || fetched.size < 2) break;
          const deleted = await channel.bulkDelete(fetched, true);
          deletedCount += deleted.size;
          if (deleted.size < fetched.size) break;
        }
        const result = { ...plannedAction, deletedCount };
        completed.push(result);
        await onAction({ status: 'completed', ...result });
        continue;
      }

      if (plannedAction.action === 'deny-everyone-view') {
        await channel.permissionOverwrites.edit(guild.roles.everyone, { ViewChannel: false });
        completed.push(plannedAction);
        await onAction({ status: 'completed', ...plannedAction });
        continue;
      }

      if (plannedAction.action === 'remove-member-overwrites') {
        const overwrites = channel.permissionOverwrites?.cache;
        if (!overwrites) throw new Error('Channel permission overwrites are unavailable.');
        let removedCount = 0;
        const overwriteFailures = [];
        const memberOverwrites = [...overwrites.values()].filter((overwrite) =>
          overwrite.type === 1 ||
          String(overwrite.type).toLowerCase() === 'member' ||
          String(overwrite.type).toLowerCase() === 'user'
        );
        for (const overwrite of memberOverwrites) {
          try {
            await channel.permissionOverwrites.delete(overwrite.id);
            removedCount += 1;
          } catch (error) {
            overwriteFailures.push({
              id: overwrite.id,
              message: error.message || 'Unknown permission overwrite error.'
            });
          }
        }
        if (overwriteFailures.length) {
          throw new Error(
            `Removed ${removedCount} of ${memberOverwrites.length} member override(s); ${overwriteFailures.length} could not be removed.`
          );
        }
        const result = { ...plannedAction, removedCount };
        completed.push(result);
        await onAction({ status: 'completed', ...result });
      }
    } catch (error) {
      const failure = { ...plannedAction, error: error.message || 'Unknown reset error.' };
      failed.push(failure);
      await onAction({ status: 'failed', ...failure });
    }
  }

  return {
    plannedCount: actions.length,
    completedCount: completed.length,
    failedCount: failed.length,
    completed,
    failed
  };
}

module.exports = {
  executeHoedownReset,
  getHoedownResetImpact,
  getHoedownResetImpactId,
  logHoedownResetUsage,
  summarizeHoedownResetImpact
};
