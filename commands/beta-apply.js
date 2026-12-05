const { SlashCommandBuilder } = require('@discordjs/builders');
const { connectHoedownInfoDatabase } = require('../database/hoedownInfo');
const { getBotSettings } = require('../database/botSettings');
const config = require('../config.json');

const DISCORD_ID_PATTERN = /^\d{17,20}$/;

async function executeBetaApplyCommand(interaction, overrides = {}) {
  const dependencies = {
    connectHoedownInfoDatabase,
    getBotSettings,
    ...overrides
  };
  const env = overrides.env || process.env;
  const logApplication = async ({ discordId, username, nickname, status }) => {
    let logChannelId = config.LOG_CHANNEL_ID;
    try {
      const settings = await dependencies.getBotSettings();
      if (typeof settings?.channels?.LOG_CHANNEL_ID === 'string' &&
          settings.channels.LOG_CHANNEL_ID) {
        logChannelId = settings.channels.LOG_CHANNEL_ID;
      }
    } catch (error) {
      console.error('Could not load bot channels for /beta-apply logging:', error);
    }

    try {
      if (!logChannelId) throw new Error('LOG_CHANNEL_ID is not configured.');
      const logChannel = await interaction.client.channels.fetch(logChannelId);
      if (logChannel) {
        await logChannel.send({
          content: `📝 **/beta-apply** by **${username}** (${discordId}) | Nickname: **${nickname}** | Status: **${status}**`,
          allowedMentions: { parse: [] }
        });
      }
    } catch (error) {
      console.error('Failed to send /beta-apply log:', error);
    }
  };

  try {
    await interaction.deferReply({ flags: 64 });

    if (!interaction.guild) {
      return interaction.editReply('This command must be used in the Hoedown Discord server.');
    }

    const guildId = typeof env.GUILD_ID === 'string' ? env.GUILD_ID.trim() : '';
    if (!DISCORD_ID_PATTERN.test(guildId) || String(interaction.guild.id) !== guildId) {
      return interaction.editReply('Beta applications are only available in the configured Hoedown server.');
    }

    const discordId = String(interaction.user?.id || '');
    const username = typeof interaction.user?.username === 'string'
      ? interaction.user.username.trim()
      : '';
    const nickname = interaction.member?.displayName ||
      interaction.member?.nickname ||
      username;
    if (!DISCORD_ID_PATTERN.test(discordId) || !username || typeof nickname !== 'string') {
      return interaction.editReply('Could not read your Discord account details. Please contact the Hoedown bot for help.');
    }

    const database = await dependencies.connectHoedownInfoDatabase();
    const betaTesters = database.collection('BetaTesters');
    const now = new Date();
    await betaTesters.updateOne(
      { _id: discordId },
      {
        $set: { discordId, username, nickname, updatedAt: now },
        $setOnInsert: {
          status: 'pending',
          appliedAt: now,
          reviewedAt: null,
          version: 1
        }
      },
      { upsert: true }
    );

    const application = await betaTesters.findOne({ _id: discordId });
    if (!application) throw new Error('The saved Beta Tester application could not be read.');

    const status = ['approved', 'denied'].includes(application.status) ? application.status : 'pending';
    await logApplication({ discordId, username, nickname, status });

    if (status === 'approved') {
      return interaction.editReply('You are already approved for the Member App beta.');
    }
    if (status === 'denied') {
      return interaction.editReply('Your application is marked denied. The team can approve it later; you do not need to apply again.');
    }
    return interaction.editReply('Your Member App Beta Tester application is on file and pending review.');
  } catch (error) {
    console.error('Error executing /beta-apply:', error);
    const message = 'Beta applications are temporarily unavailable. Please try again later.';
    if (interaction.deferred || interaction.replied) return interaction.editReply(message);
    return interaction.reply({ content: message, flags: 64 });
  }
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('beta-apply')
    .setDescription('Apply to become a Member App beta tester.'),
  execute: executeBetaApplyCommand,
  executeBetaApplyCommand
};
