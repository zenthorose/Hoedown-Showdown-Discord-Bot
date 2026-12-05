const { SlashCommandBuilder } = require('@discordjs/builders');
const { checkPermissions } = require('../permissions');
const config = require('../config.json'); // 👈 make sure LOG_CHANNEL_ID is inside config.json

module.exports = {
  data: new SlashCommandBuilder()
    .setName('commands')
    .setDescription('Shows a list of commands')
    .setDefaultMemberPermissions(0) // Requires Manage Messages permission
    .addStringOption(option =>
      option
        .setName('type')
        .setDescription('Choose which commands to view')
        .setRequired(true)
        .addChoices(
          { name: 'General', value: 'general' },
          { name: 'Admin', value: 'admin' }
        )
    ),

  async execute(interaction) {
    let replied = false;

    async function safeReply(content, isEphemeral = false) {
      const options = typeof content === 'string' ? { content } : content;
      if (isEphemeral) options.flags = 64;
      if (replied) {
        return interaction.followUp(options);
      } else {
        replied = true;
        return interaction.reply(options);
      }
    }

    async function logUsage(extra = "") {
      try {
        const logChannel = await interaction.client.channels.fetch(config.LOG_CHANNEL_ID);
        if (logChannel) {
          const userTag = interaction.user.tag;
          const channelName = interaction.channel?.name || "DM/Unknown";
          await logChannel.send(
            `📝 **/commands** used by **${userTag}** in **#${channelName}** ${extra}`
          );
        }
      } catch (logError) {
        console.error("❌ Failed to send log message:", logError);
      }
    }

    try {
      const type = interaction.options.getString('type');
      const hasPermission = await checkPermissions(interaction);

      // Always log the attempt
      await logUsage(`(type: ${type})`);

      if (!hasPermission) {
        await logUsage("❌ Permission denied");
        return safeReply('❌ You do not have permission to view command lists!', true);
      }

      // Command lists
      const generalCommands = [
        { name: '/info-check', description: 'See what info you’ve submitted.' },
        { name: '/lookup', description: "Lookup a user's Region, Steam Friend Code, and Stream Link." },
        { name: '/past-teams', description: 'Find your teams from past events (select an event).' },
        { name: '/team-info', description: 'Repost the approved team info for this channel (latest round).' },
        { name: '/register', description: 'Register your information for the first time.' },
        { name: '/update-info', description: 'Update your registered information.' },
        { name: '/member-app', description: 'Create your Member App account and get the installer.' },
        { name: '/beta-apply', description: 'Apply to become a Member App beta tester.' },
        { name: '/bingo-card', description: 'Submit a suggestion for a Custom Bingo card.' },
        { name: '/faq', description: 'Frequently asked questions about the community, event, and the bot.' },
      ];

      const adminCommands = [
        { name: '/commands', description: 'Provides bot command information for general or admin commands.' },
        { name: '/message', description: 'Will let you send/edit a message from the bot in an embeded format with the provided channel and message ID’s.' },
        { name: '/ping', description: 'Keeps the bot alive.' },
        { name: '/count', description: 'Can be used to get a count of total members with a single role, multiple roles or without a roll or rolls.' },
        { name: '/member-update', description: 'Syncs members and names with HoedownInfo.' },
        { name: '/unoptin', description: 'Remove a player from all opt-in time slots.' },
        { name: '/message-purge', description: 'Deletes bot messages from the current channel.' },
        { name: '/time-slots', description: 'Posts timeslot messages for opt-in into the opt-in channel.' },
        { name: '/grab-reactions', description: 'Start’s the team creation process. Will post the review list into the team-check channel.' },
        { name: '/replace', description: 'You must enter the Round #, the person to remove from the list and then person to add that isn’t on the list.' },
        { name: '/swap', description: 'Swap’s the postion of 2-10 people on the list.' },
        { name: '/approve-round', description: 'Publishes the final Team List to the correct round channel and @’s everyone for that round.' },
        { name: '/invite', description: 'Creates a tracked invite and lets you choose Alert Me! or Fill In.' },
        { name: '/temp-vc', description: 'Grant up to 3 users access to a configured voice channel temporarily.' },
        { name: '/hoedown-reset', description: 'Resets all hoedown essential channels to a fresh state.' },
        { name: '/avoid', description: 'Let’s you add up to 5 people to the avoid list.' },
        { name: '/unavoid', description: 'Let’s you remove an avoided pair from the bot.' },
        { name: '/avoid-list', description: 'This allows you to pull the entire avoid list or just the list of a user if you add the name.' },
      ];

      let commandList;

      if (type === 'general') {
        commandList = generalCommands.map(cmd => `"${cmd.name}" - ${cmd.description}`).join('\n');
        await logUsage("✅ Returned general commands");
        return safeReply(`\`\`\`\nHere are the general commands:\n\n${commandList}\n\`\`\``);
      }

      if (type === 'admin') {
        commandList = adminCommands.map(cmd => `"${cmd.name}" - ${cmd.description}`).join('\n');
        await logUsage("✅ Returned admin commands");
        return safeReply(`\`\`\`\nHere are the admin commands:\n\n${commandList}\n\`\`\``);
      }

    } catch (error) {
      console.error("❌ Error executing /commands:", error);
      await logUsage("❌ Unexpected error");
      try {
        if (replied || interaction.deferred) {
          await interaction.followUp({ content: '❌ There was an error executing this command!', flags: 64 });
        } else {
          await interaction.reply({ content: '❌ There was an error executing this command!', flags: 64 });
        }
      } catch (err) {
        console.error('❌ Failed to send error message:', err);
      }
    }
  }
};