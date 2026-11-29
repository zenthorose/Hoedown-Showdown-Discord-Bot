const { SlashCommandBuilder } = require('@discordjs/builders');
const { PermissionsBitField } = require('discord.js');
const { checkPermissions } = require('../permissions');
const config = require('../config.json');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('alert-me-invite')
    .setDescription('Create a one-use, 24-hour invite for the Alert Me! channel.')
    .setDefaultMemberPermissions(0),

  async execute(interaction) {
    try {
      await interaction.deferReply({ ephemeral: true });

      if (!(await checkPermissions(interaction))) {
        return interaction.editReply('❌ You do not have permission to use this command.');
      }

      const guild = interaction.guild;
      if (!guild) {
        return interaction.editReply('❌ This command must be run in a server.');
      }

      const [channel, role] = await Promise.all([
        guild.channels.fetch(config.ALERT_ME_INVITE_CHANNEL_ID),
        guild.roles.fetch(config.ALERT_ME_ROLE_ID)
      ]);

      if (!channel) {
        return interaction.editReply('❌ The configured Alert Me! invite channel was not found.');
      }

      if (!role) {
        return interaction.editReply('❌ The configured Alert Me! role was not found.');
      }

      const botMember = await guild.members.fetchMe();
      if (!botMember.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
        return interaction.editReply('❌ I need the Manage Roles permission to assign Alert Me! through the invite.');
      }

      if (role.managed || botMember.roles.highest.comparePositionTo(role) <= 0) {
        return interaction.editReply('❌ The Alert Me! role must be unmanaged and below my highest role.');
      }

      if (typeof channel.createInvite !== 'function') {
        return interaction.editReply('❌ The configured Alert Me! channel cannot create invites.');
      }

      const rolePermissions = channel.permissionsFor(role);
      if (!rolePermissions?.has(PermissionsBitField.Flags.ViewChannel)) {
        return interaction.editReply('❌ The Alert Me! role does not currently have permission to view the invite channel. No permissions were changed.');
      }

      const botPermissions = channel.permissionsFor(botMember);
      if (!botPermissions?.has(PermissionsBitField.Flags.CreateInstantInvite)) {
        return interaction.editReply('❌ I need the Create Instant Invite permission in the configured channel.');
      }

      const invite = await channel.createInvite({
        maxAge: 24 * 60 * 60,
        maxUses: 1,
        unique: true,
        roles: [role],
        reason: `Created by /alert-me-invite by ${interaction.user.tag} (${interaction.user.id})`
      });

      try {
        const logChannel = await interaction.client.channels.fetch(config.LOG_CHANNEL_ID);
        if (logChannel) {
          await logChannel.send(
            `📝 **/alert-me-invite** used by **${interaction.user.tag}** (${interaction.user.id}) for <#${channel.id}>.`
          );
        }
      } catch (logError) {
        console.error('❌ Failed to log /alert-me-invite usage:', logError);
      }

      return interaction.editReply(
        `✅ Invite created for <#${channel.id}>: ${invite.url}\nExpires in 24 hours or after one use. Anyone who redeems it receives <@&${role.id}>, including existing server members.`
      );
    } catch (error) {
      console.error('❌ Error executing /alert-me-invite:', error);
      const message = '❌ Failed to create the invite. Check the bot’s channel permissions and try again.';
      if (interaction.deferred || interaction.replied) {
        return interaction.editReply(message);
      }
      return interaction.reply({ content: message, ephemeral: true });
    }
  }
};
