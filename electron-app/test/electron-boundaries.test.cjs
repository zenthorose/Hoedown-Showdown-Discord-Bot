const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const electronAppDirectory = path.join(__dirname, '..');
const appNames = ['desktop', 'member-app', 'account-manager'];
const requiredDirectives = [
  "default-src 'self'",
  "img-src 'self' https://cdn.discordapp.com",
  "style-src 'self'",
  "script-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "frame-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
];

for (const appName of appNames) {
  test(`${appName} uses a restrictive renderer policy and secure window settings`, () => {
    const appDirectory = path.join(electronAppDirectory, appName);
    const html = fs.readFileSync(path.join(appDirectory, 'index.html'), 'utf8');
    const main = fs.readFileSync(path.join(appDirectory, 'main.cjs'), 'utf8');
    const policy = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);

    assert.ok(policy, 'Content Security Policy meta tag is required.');
    for (const directive of requiredDirectives) {
      assert.ok(policy[1].split(';').map((item) => item.trim()).includes(directive), directive);
    }
    assert.doesNotMatch(policy[1], /'unsafe-inline'|'unsafe-eval'/);
    assert.match(main, /contextIsolation:\s*true/);
    assert.match(main, /nodeIntegration:\s*false/);
    assert.match(main, /sandbox:\s*true/);
    assert.match(main, /setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/);
    assert.match(main, /webContents\.on\('will-navigate'/);
  });
}
