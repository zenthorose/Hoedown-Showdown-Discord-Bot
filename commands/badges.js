const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder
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
const BADGES_PER_SELECTION_PAGE = 24;
const ALL_BADGES_VALUE = 'all';
const BADGE_SELECTION_PROMPT = 'Choose a badge to show, or select All badges (collage).';

function escapeMarkdown(value) {
  return String(value).replace(/([\\_*~`|>])/g, '\\$1');
}

function buildBadgeProfilePages({
  displayName,
  avatarUrl,
  badges,
  collageAttachmentName = null,
  singleBadgeImageUrl = null,
  includeDescriptions = true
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
        : 'No badges have been awarded yet.');
    if (badgePages.length > 1) {
      embed.setFooter({ text: `Page ${pageIndex + 1} of ${badgePages.length}` });
    }
    if (avatarUrl) embed.setThumbnail(avatarUrl);
    if (collageAttachmentName) {
      embed.setImage(`attachment://${collageAttachmentName}`);
    } else if (singleBadgeImageUrl) {
      embed.setImage(singleBadgeImageUrl);
    }
    if (pageBadges.length) {
      embed.addFields(pageBadges.map((badge, badgeIndex) => {
        if (!includeDescriptions) {
          return {
            name: `#${pageIndex * BADGES_PER_PAGE + badgeIndex + 1}`,
            value: escapeMarkdown(badge.name || 'Badge').slice(0, 512),
            inline: true
          };
        }
        return {
          name: escapeMarkdown(badge.name || 'Badge').slice(0, 128),
          value: badge.description
            ? escapeMarkdown(badge.description).slice(0, 512)
            : 'A Hoedown Showdown badge.',
          inline: true
        };
      }));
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

function createBadgeSelectionComponents(badges, page) {
  const pageCount = Math.ceil(badges.length / BADGES_PER_SELECTION_PAGE);
  const pageBadges = badges.slice(
    page * BADGES_PER_SELECTION_PAGE,
    (page + 1) * BADGES_PER_SELECTION_PAGE
  );
  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId('badges-select')
    .setPlaceholder('Choose a badge')
    .addOptions(
      {
        label: 'All badges (collage)',
        value: ALL_BADGES_VALUE,
        description: 'Show all your badges together.'
      },
      ...pageBadges.map((badge) => ({
        label: String(badge.name || 'Badge').slice(0, 100),
        value: badge.badgeId
      }))
    );
  const components = [new ActionRowBuilder().addComponents(selectMenu)];
  if (pageCount > 1) {
    components.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('badges-selection-previous')
        .setLabel('Previous')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page <= 0),
      new ButtonBuilder()
        .setCustomId('badges-selection-next')
        .setLabel('Next')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page >= pageCount - 1)
    ));
  }
  return components;
}

async function findOwnedBadgeRecords(database, discordId) {
  const badgeCollection = await getBadgesCollection(database);
  const records = await badgeCollection.find({ 'holders.discordId': discordId })
    .sort({ nameNormalized: 1, _id: 1 })
    .toArray();
  return records.filter((badge) =>
    Array.isArray(badge.holders) &&
    badge.holders.some((holder) => holder.discordId === discordId)
  );
}

function getBadgeId(badge) {
  if (typeof badge._id?.toHexString === 'function') {
    return badge._id.toHexString();
  }
  return typeof badge._id === 'string' ? badge._id : '';
}

async function displayBadgeProfile(interaction, {
  badges,
  displayName,
  avatarUrl,
  includeDescriptions,
  dependencies
}) {
  const numberedBadges = badges.map((badge, index) => ({
    ...badge,
    collageNumber: index + 1
  }));
  const imageUrls = numberedBadges
    .map((badge) => badge.imageUrl)
    .filter((imageUrl) => typeof imageUrl === 'string' && /^https:\/\//.test(imageUrl));
  const singleBadgeImageUrl = imageUrls.length === 1 ? imageUrls[0] : null;
  const collage = numberedBadges.length > 1 && imageUrls.length > 0
    ? await dependencies.createBadgeCollage(numberedBadges, { fetchImpl: dependencies.fetch })
    : null;
  const pages = buildBadgeProfilePages({
    displayName,
    avatarUrl,
    badges: numberedBadges,
    collageAttachmentName: collage ? BADGE_COLLAGE_FILENAME : null,
    singleBadgeImageUrl: collage ? null : singleBadgeImageUrl,
    includeDescriptions
  });
  let activePage = 0;
  const response = {
    content: '',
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
    collector.on('end', (_collected, reason) => {
      if (reason !== 'time') return;
      interaction.editReply({ components: [] }).catch((error) => {
        console.error('Could not disable expired /badges pagination controls:', error);
      });
    });
  }
  return message;
}

function createBadgeSelectionCollector(interaction, message, badges, profile, dependencies) {
  if (!message?.createMessageComponentCollector) return;

  const collector = message.createMessageComponentCollector({ time: 15 * 60 * 1000 });
  let activeSelectionPage = 0;
  collector.on('collect', async (componentInteraction) => {
    if (componentInteraction.user?.id !== interaction.user.id) {
      await componentInteraction.reply({
        content: 'Only the person who ran `/badges` can choose a badge.',
        ephemeral: true
      });
      return;
    }

    if (componentInteraction.customId === 'badges-selection-next' ||
        componentInteraction.customId === 'badges-selection-previous') {
      activeSelectionPage = componentInteraction.customId === 'badges-selection-next'
        ? Math.min(activeSelectionPage + 1, Math.ceil(badges.length / BADGES_PER_SELECTION_PAGE) - 1)
        : Math.max(activeSelectionPage - 1, 0);
      await componentInteraction.update({
        content: BADGE_SELECTION_PROMPT,
        components: createBadgeSelectionComponents(badges, activeSelectionPage),
        allowedMentions: { parse: [] }
      });
      return;
    }

    if (componentInteraction.customId !== 'badges-select') return;
    const selectedBadgeId = componentInteraction.values?.[0];
    const selectedBadges = selectedBadgeId === ALL_BADGES_VALUE
      ? badges
      : badges.filter((badge) => badge.badgeId === selectedBadgeId);
    if (selectedBadges.length === 0) {
      await componentInteraction.reply({
        content: 'Please choose one of the badges in the list.',
        ephemeral: true
      });
      return;
    }

    await componentInteraction.deferUpdate();
    collector.stop('selected');
    try {
      await interaction.editReply({
        content: 'Preparing your badge display...',
        embeds: [],
        components: [],
        allowedMentions: { parse: [] }
      });
      await displayBadgeProfile(interaction, {
        badges: selectedBadges,
        ...profile,
        includeDescriptions: selectedBadgeId !== ALL_BADGES_VALUE || selectedBadges.length === 1,
        dependencies
      });
    } catch (error) {
      console.error('Error displaying selected /badges profile:', error);
      await interaction.editReply({
        content: 'Badge profiles are temporarily unavailable. Please try again later.',
        embeds: [],
        components: [],
        allowedMentions: { parse: [] }
      });
    }
  });
  collector.on('end', (_collected, reason) => {
    if (reason !== 'time') return;
    interaction.editReply({
      content: 'Badge selection expired. Run `/badges` again to choose a badge.',
      components: []
    }).catch((error) => {
      console.error('Could not disable expired /badges selection controls:', error);
    });
  });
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

    const records = await findOwnedBadgeRecords(database, targetDiscordId);
    const imageOrigin = getBadgeImageOrigin(dependencies.env.ADMIN_PUBLIC_ORIGIN);
    const awardedBadges = records.map((badge) => {
      const badgeId = getBadgeId(badge);
      return {
        ...badge,
        badgeId,
        imageUrl: isBadgeImageKey(badgeId, badge.imageKey)
          ? getBadgeImageUrl(imageOrigin, badgeId, badge.imageUpdatedAt)
          : null
      };
    }).filter((badge) => badge.badgeId);
    const displayName = profile.nickname || profile.username || targetUser.username || 'Member';
    const avatarUrl = typeof targetUser.displayAvatarURL === 'function'
      ? targetUser.displayAvatarURL({ extension: 'png', size: 256 })
      : '';
    if (awardedBadges.length === 0) {
      const pages = buildBadgeProfilePages({ displayName, avatarUrl, badges: [] });
      return interaction.editReply({
        embeds: [pages[0]],
        components: [],
        allowedMentions: { parse: [] }
      });
    }

    const message = await interaction.editReply({
      content: BADGE_SELECTION_PROMPT,
      embeds: [],
      components: createBadgeSelectionComponents(awardedBadges, 0),
      allowedMentions: { parse: [] }
    });
    createBadgeSelectionCollector(interaction, message, awardedBadges, {
      displayName,
      avatarUrl
    }, dependencies);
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
  BADGES_PER_SELECTION_PAGE,
  buildBadgeProfilePages,
  createBadgeSelectionComponents,
  data: new SlashCommandBuilder()
    .setName('badges')
    .setDescription('View your Hoedown badges.'),
  execute: executeBadgesCommand,
  executeBadgesCommand
};
