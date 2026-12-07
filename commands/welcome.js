const { AttachmentBuilder, EmbedBuilder } = require('discord.js');
const { SlashCommandBuilder } = require('@discordjs/builders');
const config = require('../config.json');
const { createWelcomeCard } = require('../utils/welcomeCard');

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const AVATAR_TIMEOUT_MS = 10_000;

async function downloadAvatar(url, fetchImpl) {
  const response = await fetchImpl(url, {
    signal: AbortSignal.timeout(AVATAR_TIMEOUT_MS)
  });
  if (!response.ok) {
    throw new Error(`Discord avatar request failed with status ${response.status}.`);
  }

  const avatarBuffer = Buffer.from(await response.arrayBuffer());
  if (avatarBuffer.length === 0 || avatarBuffer.length > MAX_AVATAR_BYTES) {
    throw new Error('Discord avatar image is empty or exceeds the size limit.');
  }
  return avatarBuffer;
}

async function executeWelcomeCommand(interaction, overrides = {}) {
  const dependencies = {
    fetch: globalThis.fetch,
    createWelcomeCard,
    ...overrides
  };
  if (interaction.user?.id !== config.devID) {
    return interaction.reply({
      content: 'You do not have permission to use this command.',
      ephemeral: true,
      allowedMentions: { parse: [] }
    });
  }

  try {
    await interaction.deferReply({ ephemeral: false });
    const user = interaction.user;
    if (typeof user.displayAvatarURL !== 'function') {
      throw new Error('The caller avatar URL is unavailable.');
    }
    const avatarUrl = user.displayAvatarURL({ extension: 'png', size: 512 });
    const avatarBuffer = await downloadAvatar(avatarUrl, dependencies.fetch);
    const displayName = interaction.member?.displayName ||
      interaction.member?.nick ||
      user.globalName ||
      user.username ||
      'Partner';
    const card = await dependencies.createWelcomeCard({ avatarBuffer, displayName });
    const embed = new EmbedBuilder()
      .setColor(0x9b7a43)
      .setImage('attachment://welcome-card.png');
    return interaction.editReply({
      embeds: [embed],
      files: [new AttachmentBuilder(card, { name: 'welcome-card.png' })],
      allowedMentions: { parse: [] }
    });
  } catch (error) {
    console.error(`Error executing /${interaction.commandName || 'welcome'}:`, error);
    const response = {
      content: 'Could not generate the welcome card. Please try again later.',
      allowedMentions: { parse: [] }
    };
    if (interaction.deferred || interaction.replied) {
      return interaction.editReply(response);
    }
    return interaction.reply({ ...response, ephemeral: true });
  }
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('welcome')
    .setDescription('Generate the Hoedown Showdown welcome card.'),
  execute: executeWelcomeCommand,
  executeWelcomeCommand
};
