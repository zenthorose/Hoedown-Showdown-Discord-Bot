const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const appDirectory = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(appDirectory, 'index.html'), 'utf8');
const renderer = fs.readFileSync(path.join(appDirectory, 'renderer.js'), 'utf8');
const preload = fs.readFileSync(path.join(appDirectory, 'preload.cjs'), 'utf8');
const main = fs.readFileSync(path.join(appDirectory, 'main.cjs'), 'utf8');

test('signed-in Member App shell exposes navigation, account settings, and app updates', () => {
  assert.match(html, /id="app-shell" class="app-shell" hidden/);
  for (const page of ['home', 'tictactoe', 'bingo', 'streamers', 'settings']) {
    assert.match(html, new RegExp(`data-page="${page}"`));
  }
  for (const id of [
    'auth-title',
    'home-view',
    'feature-view',
    'settings-view',
    'account-avatar',
    'account-name',
    'open-account-settings',
    'account-settings-dialog',
    'account-password-form',
    'profile-picker',
    'profile-list',
    'profile-empty',
    'add-profile',
    'back-to-profiles',
    'profile-delete-confirmation',
    'confirm-profile-delete',
    'switch-account',
    'save-theme-colors',
    'reset-theme-colors',
    'sign-out',
    'check-updates'
  ]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.doesNotMatch(html, /id="account-discord-id"/);
  assert.match(html, /id="switch-account"[^>]*>⇄ Switch account</);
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
  for (const api of ['selectProfile', 'createProfile', 'deleteProfile', 'backToProfiles']) {
    assert.match(preload, new RegExp(`${api}:`));
    assert.match(renderer, new RegExp(`window\\.memberApp\\.${api}`));
  }
  assert.match(main, /createProfileStore/);
  assert.match(main, /migrateLegacySession/);
});

test('Tic-Tac-Toe view supports creating, joining, reconnecting, and playing in a lobby', () => {
  for (const id of [
    'tictactoe-view',
    'tictactoe-status',
    'create-tictactoe-lobby',
    'join-tictactoe-lobby-form',
    'tictactoe-join-code',
    'tictactoe-room',
    'tictactoe-lobby-code',
    'tictactoe-participants',
    'tictactoe-records-list',
    'tictactoe-turn',
    'tictactoe-board',
    'reset-tictactoe-game',
    'leave-tictactoe-lobby'
  ]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.equal((html.match(/class="tictactoe-cell"/g) || []).length, 9);
  for (const api of [
    'rejoinTicTacToeLobby',
    'startTicTacToeLiveUpdates',
    'stopTicTacToeLiveUpdates',
    'onTicTacToeLobbyUpdate',
    'onTicTacToeStreamStatus',
    'createTicTacToeLobby',
    'joinTicTacToeLobby',
    'getTicTacToeLobby',
    'copyTicTacToeLobbyCode',
    'makeTicTacToeMove',
    'resetTicTacToeGame',
    'setTicTacToeRole',
    'leaveTicTacToeLobby'
  ]) {
    assert.match(preload, new RegExp(`${api}:`));
  }
  assert.match(renderer, /startTicTacToeLiveUpdates\(result\.lobby\.code\)/);
  assert.doesNotMatch(renderer, /setInterval\(refreshTicTacToeLobby/);
  assert.match(renderer, /copyTicTacToeLobbyCode\(currentTicTacToeLobby\.code\)/);
  assert.match(renderer, /tictactoeResetButton\.hidden = lobby\.status !== 'finished'/);
  assert.match(renderer, /dataset\.action = 'set-role'/);
  assert.match(renderer, /dataset\.role = role/);
  assert.match(renderer, /role-slot-avatars/);
  assert.match(renderer, /role-slot-identity/);
  assert.match(renderer, /role-slot-heading/);
  assert.match(renderer, /role === 'spectator' && participants\.length === 1/);
  assert.match(renderer, /role === 'spectator' \? '0\/3' : 'Open'/);
  assert.doesNotMatch(renderer, /\$\{label\} · \$\{participants\.length\}\/3/);
  assert.match(renderer, /participant\.avatarUrl/);
  assert.match(fs.readFileSync(path.join(appDirectory, 'styles.css'), 'utf8'), /white-space:\s*nowrap/);
  assert.match(main, /participant\.avatarUrl\.length <= 512/);
  assert.match(html, /Everyone joins as a spectator/);
});

test('Custom Bingo supports joining a live lobby and marking an individual card', () => {
  for (const id of [
    'bingo-view',
    'bingo-status',
    'bingo-lobby-actions',
    'create-bingo-lobby',
    'join-bingo-lobby-form',
    'bingo-join-code',
    'bingo-card-heading',
    'bingo-room',
    'bingo-lobby-code',
    'bingo-players'
  ]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.equal((html.match(/<th scope="col">[BINGO]<\/th>/g) || []).length, 5);
  assert.equal((html.match(/<td(?:\s[^>]*)?>/g) || []).length, 25);
  assert.equal((html.match(/class="bingo-cell(?:\s[^"]*)?"/g) || []).length, 25);
  assert.equal((html.match(/class="bingo-cell bingo-free-space"/g) || []).length, 1);
  assert.match(html, /<section id="bingo-room"[\s\S]*<header class="bingo-room-header"[\s\S]*<section class="bingo-card-panel"[\s\S]*<h3>Players<\/h3>[\s\S]*<ul id="bingo-players"/);
  assert.match(html, /random selection of prompts from the shared Hoedown bingo pool/);
  assert.doesNotMatch(html, /id="create-bingo-lobby"[^>]*disabled/);
  assert.match(html, /id="bingo-lobby-code"[^>]*Copy Bingo lobby code/);
  assert.match(renderer, /const isBingo = page === 'bingo'/);
  assert.match(renderer, /bingoView\.hidden = !isBingo/);
  assert.match(renderer, /renderBingoLobby\(lobby\)/);
  assert.match(renderer, /startBingoLiveUpdates\(result\.lobby\.code\)/);
  assert.match(renderer, /toggleBingoMark\(\{ code, cell \}\)/);
  const bingoMarkHandler = renderer.slice(
    renderer.lastIndexOf("document.querySelectorAll('.bingo-cell')"),
    renderer.lastIndexOf("document.getElementById('leave-bingo-lobby')")
  );
  assert.ok(
    bingoMarkHandler.indexOf('renderBingoLobby(optimisticLobby)') <
      bingoMarkHandler.indexOf('toggleBingoMark({ code, cell })')
  );
  assert.match(bingoMarkHandler, /getBingoLobby\(code\)/);
  assert.match(renderer, /player\.wins/);
  const styles = fs.readFileSync(path.join(appDirectory, 'styles.css'), 'utf8');
  assert.match(styles, /\.bingo-card \{ width: min\(100%, 580px\)/);
  assert.match(styles, /height: clamp\(64px, 8vw, 104px\)/);
  for (const api of [
    'startBingoLiveUpdates',
    'stopBingoLiveUpdates',
    'onBingoLobbyUpdate',
    'onBingoStreamStatus',
    'rejoinBingoLobby',
    'createBingoLobby',
    'joinBingoLobby',
    'getBingoLobby',
    'copyBingoLobbyCode',
    'toggleBingoMark',
    'leaveBingoLobby'
  ]) {
    assert.match(preload, new RegExp(`${api}:`));
  }
  assert.match(main, /\/api\/member\/games\/bingo\/lobbies\/\$\{code\}\/stream/);
  assert.match(main, /\/api\/member\/games\/bingo\/lobbies\/\$\{code\}\/marks/);
  assert.match(main, /validateBingoLobby\(data\.lobby\)/);
});

test('Live Streamers remains marked as coming soon', () => {
  assert.match(html, /class="coming-soon">Coming soon</);
  assert.match(html, /Live Streamers/);
  assert.doesNotMatch(renderer, /bingo:\s*\{/);
});
