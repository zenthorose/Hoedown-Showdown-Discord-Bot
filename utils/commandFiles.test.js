const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { getCommandFiles } = require('./commandFiles');

test('command discovery includes valid command modules and excludes tests', () => {
  const commandsDirectory = path.join(__dirname, '..', 'commands');
  const commandFiles = getCommandFiles(commandsDirectory);

  assert.ok(commandFiles.length > 0);
  assert.ok(commandFiles.every((file) => !file.endsWith('.test.js')));
  for (const file of commandFiles) {
    const command = require(path.join(commandsDirectory, file));
    assert.ok(command.data?.name, `${file} must export command data`);
    assert.equal(typeof command.execute, 'function', `${file} must export execute()`);
  }
});
