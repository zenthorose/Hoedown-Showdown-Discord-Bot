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
  collageAttachmentName = null,
  singleBadgeImageUrl = null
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

async function autocompleteBadges(interaction, overrides = {}) {
  const dependencies = {
    connectHoedownInfoDatabase,
    ...overrides
  };

  try {
    const database = await dependencies.connectHoedownInfoDatabase();
    const discordId = String(interaction.user?.id || '');
    const focused = String(interaction.options.getFocused() || '').trim().toLowerCase();
    const records = await findOwnedBadgeRecords(database, discordId);
    const choices = records
      .filter((badge) => String(badge.name || '').toLowerCase().includes(focused))
      .map((badge) => ({
        name: String(badge.name || 'Badge').slice(0, 100),
        value: getBadgeId(badge)
      }))
      .filter((choice) => choice.value)
      .slice(0, 25);
    await interaction.respond(choices);
  } catch (error) {
    console.error('Error autocompleting /badges:', error);
    await interaction.respond([]);
  }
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
    const selectedBadgeId = interaction.options.getString('badge');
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
    });
    const selectedBadge = selectedBadgeId
      ? awardedBadges.find((badge) => badge.badgeId === selectedBadgeId)
      : null;
    if (selectedBadgeId && !selectedBadge) {
      return interaction.editReply({
        content: "That badge isn't among your awarded badges.",
        allowedMentions: { parse: [] }
      });
    }
    const badges = selectedBadge ? [selectedBadge] : awardedBadges;
    const displayName = profile.nickname || profile.username || targetUser.username || 'Member';
    const avatarUrl = typeof targetUser.displayAvatarURL === 'function'
      ? targetUser.displayAvatarURL({ extension: 'png', size: 256 })
      : '';
    const imageUrls = badges
      .map((badge) => badge.imageUrl)
      .filter((imageUrl) => typeof imageUrl === 'string' && /^https:\/\//.test(imageUrl));
    const singleBadgeImageUrl = imageUrls.length === 1 ? imageUrls[0] : null;
    const collage = imageUrls.length > 1
      ? await dependencies.createBadgeCollage(badges, { fetchImpl: dependencies.fetch })
      : null;
    const pages = buildBadgeProfilePages({
      displayName,
      avatarUrl,
      badges,
      collageAttachmentName: collage ? BADGE_COLLAGE_FILENAME : null,
      singleBadgeImageUrl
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
  autocompleteBadges,
  buildBadgeProfilePages,
  data: new SlashCommandBuilder()
    .setName('badges')
    .setDescription('View your Hoedown badges.')
    .addStringOption((option) => option
      .setName('badge')
      .setDescription('Choose one of your badges to show; leave blank to show all.')
      .setRequired(false)
      .setAutocomplete(true)),
  autocomplete: autocompleteBadges,
  execute: executeBadgesCommand,
  executeBadgesCommand
};
