const TEMP_VC_PERMISSIONS = {
  ViewChannel: true,
  SendMessages: true,
  ReadMessageHistory: true,
  Connect: true,
  Speak: true
};

function getConfiguredTempVoiceChannelEntries(config) {
  return [
    ...Object.entries(config.teamChannels || {}),
    ...Object.entries(config.roundChannels || {})
  ].filter(([key, channelId]) =>
    typeof key === 'string' &&
    key.trim() &&
    typeof channelId === 'string' &&
    /^\d{17,20}$/.test(channelId)
  );
}

function normalizeTempVoiceChannelKey(value) {
  const key = String(value || '').trim();
  if (!key.toLowerCase().startsWith('team ') && /^[a-z]+$/i.test(key)) {
    return `Team ${key.toUpperCase()}`;
  }
  return key;
}

async function getConfiguredTempVoiceChannels(guild, config) {
  await guild.channels.fetch();
  return getConfiguredTempVoiceChannelEntries(config)
    .map(([key, channelId]) => {
      const channel = guild.channels.cache.get(channelId);
      if (!channel || typeof channel.isVoiceBased !== 'function' || !channel.isVoiceBased()) {
        return null;
      }
      return { key, name: channel.name };
    })
    .filter(Boolean)
    .sort((left, right) => left.name.localeCompare(right.name, 'en', { sensitivity: 'base' }));
}

async function resolveTempVoiceChannel({ client, guild, config, channelKey, configuredOnly }) {
  const normalizedKey = normalizeTempVoiceChannelKey(channelKey);
  const entry = getConfiguredTempVoiceChannelEntries(config)
    .find(([key]) => key.toLowerCase() === normalizedKey.toLowerCase());
  if (configuredOnly && !entry) {
    throw new Error('Choose a configured voice channel.');
  }

  let channel = null;
  if (entry) {
    const channelId = entry[1];
    channel = guild.channels.cache.get(channelId) || null;
    if (!channel) {
      try {
        channel = await guild.channels.fetch(channelId);
      } catch (error) {
        console.error(`Failed to fetch configured temporary voice channel ${channelId}:`, error);
      }
    }
  }
  if (!channel && !configuredOnly) {
    channel = guild.channels.cache.find((candidate) =>
      candidate.name?.toLowerCase() === normalizedKey.toLowerCase()
    ) || null;
  }
  if (!channel) throw new Error(`Voice channel not found for "${normalizedKey}".`);
  if (typeof channel.isVoiceBased !== 'function' || !channel.isVoiceBased()) {
    throw new Error(`"${channel.name}" is not a voice channel.`);
  }
  return channel;
}

async function grantTempVoiceAccess({
  client,
  guild,
  config,
  channelKey,
  userIds,
  actorLabel,
  configuredOnly = false
}) {
  const channel = await resolveTempVoiceChannel({
    client,
    guild,
    config,
    channelKey,
    configuredOnly
  });
  const granted = [];
  let failedCount = 0;

  for (const userId of userIds) {
    try {
      const member = guild.members.cache.get(userId) || await guild.members.fetch(userId);
      await channel.permissionOverwrites.edit(userId, TEMP_VC_PERMISSIONS);
      granted.push(member.user.tag);
    } catch (error) {
      failedCount += 1;
      console.error(`Failed to set temporary voice access for ${userId} on ${channel.id}:`, error);
    }
  }

  const fillInRole = guild.roles.cache.find((role) => role.name.toLowerCase() === 'fill in');
  let fillInGranted = false;
  if (fillInRole) {
    try {
      await channel.permissionOverwrites.edit(fillInRole.id, TEMP_VC_PERMISSIONS);
      granted.push('Fill In role');
      fillInGranted = true;
    } catch (error) {
      failedCount += 1;
      console.error('Failed to set permissions for Fill In role on temporary voice channel:', error);
    }
  }

  if (config.LOG_CHANNEL_ID) {
    try {
      const logChannel = await client.channels.fetch(config.LOG_CHANNEL_ID).catch((error) => {
        console.error('Failed to fetch the /temp-vc log channel:', error);
        return null;
      });
      if (logChannel) {
        await logChannel.send(
          `📝 **/temp-vc** used by **${actorLabel}** -> VC: **${channel.name}** (${channel.id}) | Granted: ${granted.length ? granted.join(', ') : 'None'}`
        );
      }
    } catch (error) {
      console.error('Failed to send /temp-vc log:', error);
    }
  }

  return {
    channelName: channel.name,
    userGrantedCount: granted.filter((entry) => entry !== 'Fill In role').length,
    fillInGranted,
    grantedCount: granted.length,
    failedCount
  };
}

module.exports = {
  getConfiguredTempVoiceChannels,
  grantTempVoiceAccess
};
