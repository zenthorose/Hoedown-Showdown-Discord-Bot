const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const appDirectory = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(appDirectory, 'index.html'), 'utf8');
const renderer = fs.readFileSync(path.join(appDirectory, 'renderer.js'), 'utf8');

test('signed-in Member App shell exposes navigation, account settings, and app updates', () => {
  assert.match(html, /id="app-shell" class="app-shell" hidden/);
  for (const page of ['home', 'tictactoe', 'bingo', 'streamers', 'settings']) {
    assert.match(html, new RegExp(`data-page="${page}"`));
  }
  for (const id of [
    'home-view',
    'feature-view',
    'settings-view',
    'account-avatar',
    'account-name',
    'open-account-settings',
    'account-settings-dialog',
    'account-password-form',
    'save-theme-colors',
    'reset-theme-colors',
    'sign-out',
    'check-updates'
  ]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.doesNotMatch(html, /id="account-discord-id"/);
  assert.doesNotMatch(html, /switch-account|Switch account/);
  assert.doesNotMatch(html, /sidebar-updates|feature-grid|feature-card/);
  assert.match(html, /class="nav-icon tictactoe-icon"[^>]*>.*class="tictactoe-x">X<\/span>\/<span class="tictactoe-o">O/s);
  assert.match(html, /data-page="streamers">[\s\S]*?📺/);
  assert.match(html, /data-page="settings">[\s\S]*?⚙️/);
  assert.match(html, /aria-label="Account settings" title="Account settings">⚙️<\/button>/);
  assert.match(renderer, /streamers:\s*\{[\s\S]*?icon: '📺'/);
  assert.match(renderer, /button\.dataset\.page/);
  assert.match(renderer, /showPage\('home'\)/);
  assert.match(renderer, /window\.memberApp\.updatePassword/);
  assert.match(renderer, /window\.memberApp\.saveThemeColors/);
});

test('planned feature pages are clearly marked as coming soon', () => {
  assert.match(html, /class="coming-soon">Coming soon</);
  assert.match(html, /Tic-Tac-Toe/);
  assert.match(html, /Custom Bingo/);
  assert.match(html, /Live Streamers/);
});
