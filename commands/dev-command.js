const { SlashCommandBuilder } = require('@discordjs/builders');
const config = require('../config.json');
const { deleteAlertMeInvite } = require('../utils/alertMeInvite');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('dev-command')
    .setDescription('Delete a Discord invite by code (developer only).')
    .addStringOption((option) => option
      .setName('invite_code')
      .setDescription('The invite code only, not the full invite URL.')
      .setRequired(true)),

  async execute(interaction) {
    await interaction.deferReply({ flags: 64 });

    if (interaction.user.id !== config.devID) {
      return interaction.editReply('❌ You do not have permission to use this command.');
    }

    const inviteCode = interaction.options.getString('invite_code', true).trim();
    try {
      await deleteAlertMeInvite({
        guild: interaction.guild,
        inviteCode,
        reason: 'Manual developer invite deletion test'
      });
      return interaction.editReply(`✅ Deleted invite \`${inviteCode}\`.`);
    } catch (error) {
      console.error('[dev-command] Failed to delete invite:', error);
      return interaction.editReply(`❌ Invite deletion failed: ${error.message || error}`);
    }
  }
};
