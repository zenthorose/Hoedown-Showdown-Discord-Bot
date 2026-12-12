const fs = require('node:fs');

function getCommandFiles(directory) {
  return fs.readdirSync(directory)
    .filter((file) => file.endsWith('.js') && !file.endsWith('.test.js'));
}

module.exports = { getCommandFiles };
