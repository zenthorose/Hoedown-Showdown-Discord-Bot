const assert = require('node:assert/strict');
const test = require('node:test');
const config = require('../config.json');
const command = require('./dev-command');

function createInteraction(userId, inviteCode) {
  const replies = [];
  return {
    replies,
    user: { id: userId },
    guild: {
      invites: {
        delete: async (code, reason) => {
          replies.push({ deletedCode: code, reason });
        }
      }
    },
    options: {
      getString: () => inviteCode
    },
    deferReply: async () => {},
    editReply: async (message) => {
      replies.push(message);
      return message;
    }
  };
}

test('exposes a required invite-code option', () => {
  const commandData = command.data.toJSON();
  assert.equal(commandData.name, 'dev-command');
  assert.deepEqual(commandData.options.map((option) => option.name), ['invite_code']);
  assert.equal(commandData.options[0].type, 3);
  assert.equal(commandData.options[0].required, true);
});

test('deletes the supplied invite code for the configured developer', async () => {
  const interaction = createInteraction(config.devID, 'AbC123');

  await command.execute(interaction);

  assert.deepEqual(interaction.replies, [
    { deletedCode: 'AbC123', reason: 'Manual developer invite deletion test' },
    '✅ Deleted invite `AbC123`.'
  ]);
});

test('does not attempt deletion for other users', async () => {
  const interaction = createInteraction('unauthorized-user', 'AbC123');

  await command.execute(interaction);

  assert.deepEqual(interaction.replies, [
    '❌ You do not have permission to use this command.'
  ]);
});
