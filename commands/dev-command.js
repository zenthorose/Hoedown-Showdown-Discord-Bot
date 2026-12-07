const { SlashCommandBuilder } = require('@discordjs/builders');
const { executeWelcomeCommand } = require('./welcome');

async function executeDevCommand(interaction) {
  return executeWelcomeCommand(interaction);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('dev-command')
    .setDescription('Generate the Hoedown Showdown welcome card (developer only).'),
  execute: executeDevCommand
};
