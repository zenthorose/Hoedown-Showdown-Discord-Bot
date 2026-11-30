const { SlashCommandBuilder } = require('@discordjs/builders');
const config = require('../config.json');
const adminDatabase = require('../database/hoedownInfo');
const { migrateLegacyInviteCollection, saveInvite } = require('../database/invites');
const { createInvite, deleteInvite } = require('../utils/invite');
const { recordInviteAudit } = require('../utils/inviteAudit');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('invite')
    .setDescription('Create a tracked invite and choose which role it grants.')
    .addUserOption((option) => option
      .setName('requested_by')
      .setDescription('The existing member who requested or vouched for this invite.')
      .setRequired(true))
    .addStringOption((option) => option
      .setName('role')
      .setDescription('The role to grant to the new member.')
      .setRequired(true)
      .addChoices(
        { name: 'Alert Me!', value: config.ALERT_ME_ROLE_ID },
        { name: 'Fill In', value: config.FILL_IN_ROLE_ID }
      ))
    .setDefaultMemberPermissions(0),

  async execute(interaction) {
    try {
      await interaction.deferReply({ ephemeral: true });

      const requestedBy = interaction.options.getUser('requested_by', true);
      const roleId = interaction.options.getString('role', true);
      const invite = await createInvite({
        discordClient: interaction.client,
        guild: interaction.guild,
        actorDiscordId: interaction.user.id,
        actorLabel: interaction.user.tag || interaction.user.username,
        requestedByDiscordId: requestedBy.id,
        requestedByLabel: requestedBy.tag || requestedBy.username,
        roleId
      });

      try {
        const database = await adminDatabase.connectHoedownInfoDatabase();
        await migrateLegacyInviteCollection(database);
        await saveInvite(database.collection('Invites'), {
          guildId: interaction.guild.id,
          inviteCode: invite.inviteCode,
          requestedByDiscordId: requestedBy.id,
          requestedByUsername: requestedBy.tag || requestedBy.username,
          createdByDiscordId: interaction.user.id,
          createdByUsername: invite.createdByUsername,
          source: 'discord-slash-command',
          channelId: invite.channelId,
          roleId: invite.roleId
        });
      } catch (saveError) {
        console.error('❌ Failed to save /invite attribution:', saveError);
        try {
          await deleteInvite({
            guild: interaction.guild,
            inviteCode: invite.inviteCode,
            reason: 'Invite attribution could not be saved'
          });
        } catch (deleteError) {
          console.error('❌ Failed to remove invite after attribution save failed:', deleteError);
        }
        const error = new Error('The invite attribution could not be saved. No invite link was issued.');
        error.statusCode = 503;
        throw error;
      }

      let auditLogged = true;
      try {
        const database = await adminDatabase.connectAdminDatabase();
        await recordInviteAudit(database.collection('adminAudit'), {
          actor: 'discord',
          username: interaction.user.tag || interaction.user.username,
          discordId: interaction.user.id,
          source: 'discord-slash-command',
          inviteCode: invite.inviteCode,
          requestedByDiscordId: requestedBy.id,
          channelId: invite.channelId,
          roleId: invite.roleId
        });
      } catch (auditError) {
        auditLogged = false;
        console.error('❌ Failed to save /invite audit record:', auditError);
      }

      try {
        const logChannel = await interaction.client.channels.fetch(config.LOG_CHANNEL_ID);
        if (logChannel) {
          await logChannel.send(
            `📝 **/invite** used by **${interaction.user.tag}** (${interaction.user.id}) ` +
            `for <@${requestedBy.id}> with role <@&${invite.roleId}> and invite \`${invite.inviteCode}\`.`
          );
        }
      } catch (logError) {
        console.error('❌ Failed to log /invite usage:', logError);
      }

      return interaction.editReply(
        `✅ Invite created for a request from <@${requestedBy.id}>: ${invite.inviteUrl}\n` +
        `It is intended for 1 join and expires in 24 hours; the bot removes it after the first matched join. ` +
        `The new member will receive <@&${invite.roleId}>, including existing server members.` +
        (auditLogged ? '' : '\n⚠️ The invite was created, but its database audit record could not be saved.')
      );
    } catch (error) {
      console.error('❌ Error executing /invite:', error);
      const message = error.statusCode
        ? `❌ ${error.message}`
        : '❌ Failed to create the invite. Check the bot’s channel permissions and try again.';
      if (interaction.deferred || interaction.replied) {
        return interaction.editReply(message);
      }
      return interaction.reply({ content: message, ephemeral: true });
    }
  }
};
