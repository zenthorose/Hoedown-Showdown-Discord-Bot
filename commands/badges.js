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
  getBadgeImageOrigin,
  getBadgeImageUrl,
  isBadgeImageKey
} = require('../electron-app/auth-service/badge-image.cjs');
const {
  BADGE_COLLAGE_FILENAME,
  createBadgeCollage
} = require('./badge-collage');

const BADGES_PER_PAGE = 8;

function escapeMarkdown(value) {
  return String(value).replace(/([\\_*~`|>])/g, '\\$1');
}

function buildBadgeProfilePages({
  displayName,
  avatarUrl,
  badges,
  collageAttachmentName = null
}) {
  const badgePages = [];
  for (let index = 0; index < badges.length; index += BADGES_PER_PAGE) {
    badgePages.push(badges.slice(index, index + BADGES_PER_PAGE));
  }
  if (badgePages.length === 0) badgePages.push([]);

  return badgePages.map((pageBadges, pageIndex) => {
    const embed = new EmbedBuilder()
      .setColor(0x7d8f52)
      .setTitle(`${escapeMarkdown(displayName).slice(0, 245)}'s Badges`)
      .setDescription(badges.length
        ? `${badges.length} badge${badges.length === 1 ? '' : 's'}`
        : 'No badges have been awarded yet.')
      .setFooter({ text: `Page ${pageIndex + 1} of ${badgePages.length}` });
    if (avatarUrl) embed.setThumbnail(avatarUrl);
    if (collageAttachmentName) {
      embed.setImage(`attachment://${collageAttachmentName}`);
    }
    if (pageBadges.length) {
      embed.addFields(pageBadges.map((badge) => ({
        name: escapeMarkdown(badge.name || 'Badge').slice(0, 128),
        value: badge.description
          ? escapeMarkdown(badge.description).slice(0, 512)
          : 'A Hoedown Showdown badge.',
        inline: true
      })));
    }
    return embed;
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
    createBadgeCollage,
    fetch: globalThis.fetch,
    env: process.env,
    ...overrides
  };
  const targetUser = interaction.user;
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
        imageUrl: isBadgeImageKey(badgeId, badge.imageKey)
          ? getBadgeImageUrl(imageOrigin, badgeId, badge.imageUpdatedAt)
          : null
      };
    });
    const displayName = profile.nickname || profile.username || targetUser.username || 'Member';
    const avatarUrl = typeof targetUser.displayAvatarURL === 'function'
      ? targetUser.displayAvatarURL({ extension: 'png', size: 256 })
      : '';
    const collage = await dependencies.createBadgeCollage(badges, {
      fetchImpl: dependencies.fetch
    });
    const pages = buildBadgeProfilePages({
      displayName,
      avatarUrl,
      badges,
      collageAttachmentName: collage ? BADGE_COLLAGE_FILENAME : null
    });
    let activePage = 0;
    const response = {
      embeds: [pages[activePage]],
      components: createPaginationComponents(activePage, pages.length),
      allowedMentions: { parse: [] }
    };
    if (collage) {
      response.files = [{
        attachment: collage,
        name: BADGE_COLLAGE_FILENAME
      }];
    }
    const message = await interaction.editReply(response);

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
          embeds: [pages[activePage]],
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
    .setDescription('View your Hoedown badges.'),
  execute: executeBadgesCommand,
  executeBadgesCommand
};
