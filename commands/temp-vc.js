const { SlashCommandBuilder } = require('@discordjs/builders');
const { MessageFlags } = require('discord.js');
const config = require('../config.json');
const { checkPermissions } = require('../permissions');
const { grantTempVoiceAccess } = require('../utils/tempVoiceChat');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('temp-vc')
    .setDescription('Grant up to 3 users access to a configured voice channel temporarily')
    .addStringOption(opt => opt.setName('vc').setDescription('The VC key or name (from config)').setRequired(true))
    .addUserOption(opt => opt.setName('user1').setDescription('First user to grant'))
    .addUserOption(opt => opt.setName('user2').setDescription('Second user to grant'))
    .addUserOption(opt => opt.setName('user3').setDescription('Third user to grant')),

  async execute(interaction) {
    try {
      await interaction.reply({ content: '🔄 Processing...', flags: MessageFlags.Ephemeral });
    } catch {}

    const hasPermission = await checkPermissions(interaction);
    if (!hasPermission) return interaction.editReply({ content: '❌ You do not have permission to use this command.' });

    let vcKey = interaction.options.getString('vc').trim();

    // If user passes a short key like "A" or "AA", auto-prefix with "Team "
    if (!vcKey.toLowerCase().startsWith('team ') && /^[a-zA-Z]+$/.test(vcKey)) {
      vcKey = `Team ${vcKey.toUpperCase()}`;
    }
    const users = [
      interaction.options.getUser('user1'),
      interaction.options.getUser('user2'),
      interaction.options.getUser('user3')
    ].filter(Boolean);
    try {
      const result = await grantTempVoiceAccess({
        client: interaction.client,
        guild: interaction.guild,
        config,
        channelKey: vcKey,
        userIds: users.map((user) => user.id),
        actorLabel: interaction.user.tag
      });
      const failureMessage = result.failedCount
        ? ` ${result.failedCount} permission change(s) failed; check the bot logs.`
        : '';
      return interaction.editReply({
        content: `✅ Granted access to ${result.grantedCount} user(s) on **${result.channelName}**.${failureMessage}`
      });
    } catch (error) {
      return interaction.editReply({
        content: `❌ ${error.message || 'Could not grant temporary voice access.'}`
      });
    }
  }
};
