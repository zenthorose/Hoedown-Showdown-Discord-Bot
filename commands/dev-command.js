const { AttachmentBuilder } = require('discord.js');
const { SlashCommandBuilder } = require('@discordjs/builders');
const config = require('../config.json');
const { generateWelcomeCardForMember } = require('../utils/welcome');

async function executeDevCommand(interaction, overrides = {}) {
  if (interaction.user?.id !== config.devID) {
    return interaction.reply({
      content: 'You do not have permission to use this command.',
      ephemeral: true,
      allowedMentions: { parse: [] }
    });
  }

  try {
    await interaction.deferReply({ ephemeral: false });
    const card = await generateWelcomeCardForMember(
      interaction.member || interaction.user,
      overrides
    );
    return interaction.editReply({
      files: [new AttachmentBuilder(card, { name: 'welcome-card.png' })],
      allowedMentions: { parse: [] }
    });
  } catch (error) {
    console.error('Error executing /dev-command:', error);
    const response = {
      content: 'Could not generate the welcome card. Please try again later.',
      allowedMentions: { parse: [] }
    };
    if (interaction.deferred || interaction.replied) return interaction.editReply(response);
    return interaction.reply({ ...response, ephemeral: true });
  }
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('dev-command')
    .setDescription('Generate the Hoedown Showdown welcome card (developer only).'),
  execute: executeDevCommand
};
