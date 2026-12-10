const { SlashCommandBuilder } = require('@discordjs/builders');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { checkPermissions } = require('../permissions');
const config = require('../config.json');
const { getBotSettings } = require('../database/botSettings');
const {
  executeHoedownReset,
  logHoedownResetUsage
} = require('../utils/hoedownReset');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('hoedown-reset')
    .setDescription('Performs Hoedown reset actions (wipes opt-in and updates perms).')
    .setDefaultMemberPermissions(0),

  async execute(interaction) {
    let resetSettings;
    const logUsage = (message = '') => logHoedownResetUsage({
      client: interaction.client,
      config,
      settings: resetSettings,
      actorLabel: interaction.user.tag,
      message
    });

    try {
      try {
        resetSettings = (await getBotSettings()).hoedownReset;
      } catch (error) {
        console.error('Could not load hoedown-reset bot settings:', error);
        return interaction.reply({
          content: '❌ Could not load bot settings. The reset was not started.',
          ephemeral: true
        });
      }

      const hasPermission = await checkPermissions(interaction);
      await logUsage('(attempt)');
      if (!hasPermission) {
        await logUsage('(denied)');
        return interaction.reply({
          content: '❌ You do not have permission to use this command.',
          ephemeral: true
        });
      }

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('hoedown_reset_confirm')
          .setLabel('Confirm')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId('hoedown_reset_cancel')
          .setLabel('Cancel')
          .setStyle(ButtonStyle.Secondary)
      );
      await interaction.reply({
        content: '⚠️ Are you sure you want to perform the Hoedown reset? This is irreversible.',
        components: [row],
        ephemeral: true
      });

      const replyMessage = await interaction.fetchReply();
      const filter = (buttonInteraction) =>
        buttonInteraction.user.id === interaction.user.id &&
        ['hoedown_reset_confirm', 'hoedown_reset_cancel'].includes(buttonInteraction.customId);
      const collector = replyMessage.createMessageComponentCollector({
        filter,
        time: 30000,
        max: 1
      });

      collector.on('collect', async (buttonInteraction) => {
        try {
          if (buttonInteraction.customId === 'hoedown_reset_cancel') {
            await buttonInteraction.update({
              content: '❌ Hoedown reset cancelled.',
              components: []
            });
            await logUsage('(cancelled by user)');
            return;
          }

          await buttonInteraction.update({
            content: '⏳ Performing Hoedown reset…',
            components: []
          });
          const result = await executeHoedownReset({
            client: interaction.client,
            guild: interaction.guild,
            config,
            settings: resetSettings,
            onAction: async (action) => {
              const details = action.status === 'failed'
                ? `(failed ${action.action} on ${action.channelKey}: ${action.error})`
                : `(${action.action} on ${action.channelKey})`;
              await logUsage(details);
            }
          });
          await interaction.editReply({
            content: result.failedCount
              ? `⚠️ Hoedown reset finished with ${result.completedCount} action(s) completed and ${result.failedCount} failed. Check bot logs for details.`
              : `✅ Hoedown reset completed. ${result.completedCount} action(s) completed.`,
            components: []
          });
          await logUsage(`(completed: ${result.completedCount} actions, ${result.failedCount} failures)`);
        } catch (error) {
          console.error('Error handling hoedown-reset confirmation:', error);
          try {
            await interaction.editReply({
              content: '❌ An error occurred while performing the reset.',
              components: []
            });
          } catch (replyError) {
            console.error('Could not update Hoedown reset after an error:', replyError);
          }
          await logUsage(`(error during execution: ${error.message})`);
        }
      });

      collector.on('end', async (collected) => {
        if (collected.size !== 0) return;
        try {
          await interaction.editReply({
            content: '⌛ Hoedown reset timed out (no confirmation).',
            components: []
          });
        } catch (error) {
          console.warn('Failed to update timed-out Hoedown reset confirmation:', error);
        }
        await logUsage('(timed out)');
      });
    } catch (error) {
      console.error('Unexpected error in /hoedown-reset:', error);
      await logUsage(`(unexpected error: ${error.message})`);
      try {
        await interaction.reply({
          content: '❌ Unexpected error occurred.',
          ephemeral: true
        });
      } catch (replyError) {
        console.error('Could not send unexpected Hoedown reset error:', replyError);
      }
    }
  }
};
