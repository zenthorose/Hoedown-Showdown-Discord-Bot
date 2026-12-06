const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder
} = require('discord.js');
const { SlashCommandBuilder } = require('@discordjs/builders');
const { connectHoedownInfoDatabase } = require('../database/hoedownInfo');
const { getBadgesCollection } = require('../database/badges');
const { findMemberProfile } = require('../database/memberListImport');
const {
  getBadgeImageKey,
  getBadgeImageOrigin,
  getBadgeImageUrl
} = require('../electron-app/auth-service/badge-image.cjs');

const BADGES_PER_PAGE = 9;

function escapeMarkdown(value) {
  return String(value).replace(/([\\_*~`|>])/g, '\\$1');
}

function buildBadgeProfilePages({ displayName, avatarUrl, badges }) {
  const badgePages = [];
  for (let index = 0; index < badges.length; index += BADGES_PER_PAGE) {
    badgePages.push(badges.slice(index, index + BADGES_PER_PAGE));
  }
  if (badgePages.length === 0) badgePages.push([]);

  return badgePages.map((pageBadges, pageIndex) => {
    const header = new EmbedBuilder()
      .setColor(0x7d8f52)
      .setTitle(`${escapeMarkdown(displayName)}'s Badges`)
      .setDescription(badges.length
        ? `${badges.length} badge${badges.length === 1 ? '' : 's'}`
        : 'No badges have been awarded yet.')
      .setFooter({ text: `Page ${pageIndex + 1} of ${badgePages.length}` });
    if (avatarUrl) header.setThumbnail(avatarUrl);

    const badgeEmbeds = pageBadges.map((badge) => {
      const embed = new EmbedBuilder()
        .setColor(0x536044)
        .setTitle(escapeMarkdown(badge.name || 'Badge'))
        .setDescription(badge.description
          ? escapeMarkdown(badge.description)
          : 'A Hoedown Showdown badge.');
      if (typeof badge.imageUrl === 'string' && /^https:\/\//.test(badge.imageUrl)) {
        embed.setImage(badge.imageUrl);
      }
      return embed;
    });
    return [header, ...badgeEmbeds];
  });
}

function createPaginationComponents(page, pageCount) {
  if (pageCount <= 1) return [];
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('badges-previous')
      .setLabel('Previous')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page <= 0),
    new ButtonBuilder()
      .setCustomId('badges-next')
      .setLabel('Next')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page >= pageCount - 1)
  )];
}

async function executeBadgesCommand(interaction, overrides = {}) {
  const dependencies = {
    connectHoedownInfoDatabase,
    findMemberProfile,
    env: process.env,
    ...overrides
  };
  const targetUser = interaction.options.getUser('member') || interaction.user;
  const targetDiscordId = String(targetUser?.id || '');

  try {
    await interaction.deferReply();
    const database = await dependencies.connectHoedownInfoDatabase();
    const profile = await dependencies.findMemberProfile(database, targetDiscordId);
    if (!profile) {
      return interaction.editReply({
        content: 'That member is not listed in the Hoedown member roster.',
        allowedMentions: { parse: [] }
      });
    }

    const badgeCollection = await getBadgesCollection(database);
    const records = await badgeCollection.find({ 'holders.discordId': targetDiscordId })
      .sort({ nameNormalized: 1, _id: 1 })
      .toArray();
    const imageOrigin = getBadgeImageOrigin(dependencies.env.ADMIN_PUBLIC_ORIGIN);
    const badges = records.filter((badge) =>
      Array.isArray(badge.holders) &&
      badge.holders.some((holder) => holder.discordId === targetDiscordId)
    ).map((badge) => {
      const badgeId = typeof badge._id?.toHexString === 'function'
        ? badge._id.toHexString()
        : '';
      return {
        ...badge,
        imageUrl: badge.imageKey === getBadgeImageKey(badgeId)
          ? getBadgeImageUrl(imageOrigin, badgeId, badge.imageUpdatedAt)
          : null
      };
    });
    const displayName = profile.nickname || profile.username || targetUser.username || 'Member';
    const avatarUrl = typeof targetUser.displayAvatarURL === 'function'
      ? targetUser.displayAvatarURL({ extension: 'png', size: 256 })
      : '';
    const pages = buildBadgeProfilePages({ displayName, avatarUrl, badges });
    let activePage = 0;
    const message = await interaction.editReply({
      embeds: pages[activePage],
      components: createPaginationComponents(activePage, pages.length),
      allowedMentions: { parse: [] }
    });

    if (pages.length > 1 && message?.createMessageComponentCollector) {
      const collector = message.createMessageComponentCollector({ time: 15 * 60 * 1000 });
      collector.on('collect', async (buttonInteraction) => {
        if (buttonInteraction.user?.id !== interaction.user.id) {
          await buttonInteraction.reply({
            content: 'Only the person who ran `/badges` can change its page.',
            ephemeral: true
          });
          return;
        }
        activePage = buttonInteraction.customId === 'badges-next'
          ? Math.min(activePage + 1, pages.length - 1)
          : Math.max(activePage - 1, 0);
        await buttonInteraction.update({
          embeds: pages[activePage],
          components: createPaginationComponents(activePage, pages.length),
          allowedMentions: { parse: [] }
        });
      });
      collector.on('end', () => {
        interaction.editReply({ components: [] }).catch((error) => {
          console.error('Could not disable expired /badges pagination controls:', error);
        });
      });
    }
    return message;
  } catch (error) {
    console.error('Error executing /badges:', error);
    const response = {
      content: 'Badge profiles are temporarily unavailable. Please try again later.',
      allowedMentions: { parse: [] }
    };
    if (interaction.deferred || interaction.replied) {
      return interaction.editReply(response);
    }
    return interaction.reply(response);
  }
}

module.exports = {
  BADGES_PER_PAGE,
  buildBadgeProfilePages,
  data: new SlashCommandBuilder()
    .setName('badges')
    .setDescription("View a member's Hoedown badges.")
    .addUserOption((option) => option
      .setName('member')
      .setDescription('The member whose badges to view; defaults to you.')
      .setRequired(false)),
  execute: executeBadgesCommand,
  executeBadgesCommand
};
