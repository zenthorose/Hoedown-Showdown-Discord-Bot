const { SlashCommandBuilder } = require('@discordjs/builders');
const { connectAdminDatabase, connectHoedownInfoDatabase } = require('../database/hoedownInfo');
const { findMemberProfile } = require('../database/memberListImport');
const { createMemberAccount } = require('../electron-app/auth-service/member-account-provisioning.cjs');
const { createUpdateFeed } = require('../electron-app/auth-service/update-feed.cjs');
const { APP_UPDATE_CHANNEL } = require('../electron-app/auth-service/update-channel.cjs');
const config = require('../config.json');

const MEMBER_APP_ALLOWED_DISCORD_ID = '144747826981765120';
const MEMBER_APP_BETA_TESTER_ROLE_ID = config.MEMBER_APP_BETA_TESTER_ROLE_ID;
const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{1,64}$/;

function hasBetaTesterRole(member) {
  const roles = member?.roles;
  if (roles?.cache && typeof roles.cache.has === 'function') {
    return roles.cache.has(MEMBER_APP_BETA_TESTER_ROLE_ID);
  }
  return Array.isArray(roles) && roles.includes(MEMBER_APP_BETA_TESTER_ROLE_ID);
}

function getServiceOrigin(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value);
    if (url.origin !== value.replace(/\/$/, '') || url.username || url.password ||
        url.pathname !== '/' || url.search || url.hash ||
        (url.protocol !== 'https:' &&
          !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

async function executeMemberAppCommand(interaction, overrides = {}) {
  const dependencies = {
    connectAdminDatabase,
    connectHoedownInfoDatabase,
    findMemberProfile,
    createMemberAccount,
    createUpdateFeed,
    ...overrides
  };
  const env = overrides.env || process.env;

  try {
    await interaction.deferReply({ flags: 64 });

    const discordId = String(interaction.user?.id || '');
    if (discordId !== MEMBER_APP_ALLOWED_DISCORD_ID && !hasBetaTesterRole(interaction.member)) {
      return interaction.editReply('This command is currently restricted.');
    }

    if (!interaction.guild) {
      return interaction.editReply('This command must be used in the Hoedown Discord server.');
    }

    const discordUsername = typeof interaction.user?.username === 'string'
      ? interaction.user.username.trim()
      : '';
    const discordAvatarUrl = typeof interaction.user?.displayAvatarURL === 'function'
      ? interaction.user.displayAvatarURL({ extension: 'png', size: 64 })
      : '';
    if (!USERNAME_PATTERN.test(discordUsername)) {
      return interaction.editReply('Your Discord username cannot be used for a Member App account. Please contact the Hoedown bot for help.');
    }

    const adminDatabase = await dependencies.connectAdminDatabase();
    const memberAccounts = adminDatabase.collection('memberAccounts');
    const existingAccount = await memberAccounts.findOne({ discordId });
    if (existingAccount) {
      return interaction.editReply('You already have a Member App account. Please contact the Hoedown bot for help.');
    }

    const hoedownDatabase = await dependencies.connectHoedownInfoDatabase();
    const rosterMember = await dependencies.findMemberProfile(hoedownDatabase, discordId);
    if (!rosterMember) {
      return interaction.editReply('You are not listed in the Hoedown Members database, so a Member App account cannot be created.');
    }

    const username = discordUsername.toLowerCase();
    if (await memberAccounts.findOne({ username })) {
      return interaction.editReply('Your Discord username is already associated with a Member App account. Please contact the Hoedown bot for help.');
    }

    const serviceOrigin = getServiceOrigin(env.ADMIN_PUBLIC_ORIGIN);
    if (!serviceOrigin) throw new Error('Member App public service origin is not configured.');
    const channel = APP_UPDATE_CHANNEL;

    const updateFeed = dependencies.createUpdateFeed(env);
    if (!updateFeed || typeof updateFeed.installerDownloadLink !== 'function') {
      throw new Error('Member App installer downloads are not configured.');
    }
    const download = await updateFeed.installerDownloadLink(
      'member-app',
      channel,
      adminDatabase.collection('appDownloadLinks')
    );
    const downloadUrl = new URL(
      `/api/app-downloads/${encodeURIComponent(download.token)}`,
      serviceOrigin
    ).href;

    const account = await dependencies.createMemberAccount(memberAccounts, {
      discordId,
      discordUsername,
      discordAvatarUrl
    });

    let auditWarning = '';
    try {
      await adminDatabase.collection('adminAudit').insertOne({
        actor: 'discord',
        action: 'provision-member-account',
        username: account.username,
        at: new Date(),
        details: {
          discordId,
          discordUsername,
          source: 'discord-slash-command',
          channel,
          version: download.version
        }
      });
    } catch (error) {
      console.error('Failed to audit /member-app provisioning:', error?.message || error);
      auditWarning = '\n⚠️ The account was created, but its audit record could not be saved. Please contact the Hoedown bot.';
    }

    return interaction.editReply(
      `✅ Your Member App account is ready.\n` +
      `Username: \`${account.username}\`\n` +
      `Temporary password: ||\`${account.password}\`||\n` +
      `Installer: ${downloadUrl}\n` +
      `The installer link expires in 15 minutes and can be used once. Change your temporary password at first sign-in. Save these credentials now; they will not be shown again.` +
      auditWarning
    );
  } catch (error) {
    console.error('Error executing /member-app:', error?.message || error);
    const content = error?.code === 11000
      ? 'A Member App account already exists or could not be created. Please contact the Hoedown bot for help.'
      : 'Member App setup is temporarily unavailable. Please try again later or contact the Hoedown bot for help.';
    if (interaction.deferred || interaction.replied) {
      return interaction.editReply(content);
    }
    return interaction.reply({ content, flags: 64 });
  }
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('member-app')
    .setDescription('Create your Member App account and get the installer.'),
  execute: executeMemberAppCommand,
  executeMemberAppCommand
};
