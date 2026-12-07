const assert = require('node:assert/strict');
const test = require('node:test');
const config = require('../config.json');
const command = require('./dev-command');

test('exposes an option-free developer welcome-card command', () => {
  const commandData = command.data.toJSON();
  assert.equal(commandData.name, 'dev-command');
  assert.deepEqual(commandData.options, []);
});

test('denies access to users other than the configured developer', async () => {
  let replied;
  let deferred = false;
  const interaction = {
    user: { id: 'unauthorized-user' },
    commandName: 'dev-command',
    async reply(response) { replied = response; },
    async deferReply() { deferred = true; }
  };

  await command.execute(interaction);

  assert.equal(config.devID, '144747826981765120');
  assert.equal(replied.ephemeral, true);
  assert.equal(deferred, false);
});
