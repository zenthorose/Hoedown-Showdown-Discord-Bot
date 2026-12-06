const assert = require('node:assert/strict');
const test = require('node:test');
const memberApp = require('../package.json');
const teamApp = require('../../package.json');

test('Member App has an isolated Windows product identity and updater route', () => {
  assert.equal(memberApp.name, 'hoedown-showdown-member-app');
  assert.notEqual(memberApp.build.appId, teamApp.build.appId);
  assert.equal(memberApp.build.productName, 'Hoedown Showdown Member App');
  assert.equal(memberApp.build.nsis.createDesktopShortcut, 'always');
  assert.equal(memberApp.build.nsis.createStartMenuShortcut, true);
  assert.equal(memberApp.build.nsis.deleteAppDataOnUninstall, true);
  assert.equal(memberApp.build.publish.url,
    'https://the-hunt-hoedown-showdown-discord-bot.onrender.com/api/member-app-updates/');
  assert.ok(memberApp.build.files.includes('*.js'));
  assert.match(memberApp.build.nsis.artifactName, /Member App/);
});
