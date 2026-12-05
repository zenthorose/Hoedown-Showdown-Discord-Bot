const { SlashCommandBuilder } = require('@discordjs/builders');
const { MessageFlags } = require('discord.js');
const { connectGamesDatabase } = require('../database/hoedownInfo');

const BINGO_CARD_SUGGESTIONS_COLLECTION = 'BingoCardSuggestions';

async function executeBingoCardCommand(interaction, dependencies = {}) {
  const suggestion = interaction.options.getString('suggestion', true).trim();
  if (!suggestion) {
    return interaction.reply({
      content: 'Please enter a non-empty Bingo card suggestion.',
      flags: MessageFlags.Ephemeral
    });
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const database = await (dependencies.connectGamesDatabase || connectGamesDatabase)();
    await database.collection(BINGO_CARD_SUGGESTIONS_COLLECTION).insertOne({
      suggestion,
      submittedBy: {
        discordId: interaction.user.id,
        username: interaction.user.username
      },
      guildId: interaction.guildId || null,
      submittedAt: new Date()
    });
  } catch (error) {
    console.error('Failed to save /bingo-card suggestion:', error);
    return interaction.editReply('Could not save your suggestion right now. Please try again later.');
  }

  return interaction.editReply('Thanks! Your Bingo card suggestion has been submitted.');
}

module.exports = {
  BINGO_CARD_SUGGESTIONS_COLLECTION,
  data: new SlashCommandBuilder()
    .setName('bingo-card')
    .setDescription('Submit a suggestion for a Custom Bingo card (Do one suggestion at a time).')
    .addStringOption((option) => option
      .setName('suggestion')
      .setDescription('Your suggestion for a Custom Bingo card.')
      .setRequired(true)),
  execute(interaction) {
    return executeBingoCardCommand(interaction);
  },
  executeBingoCardCommand
};
