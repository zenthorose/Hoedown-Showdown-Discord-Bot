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
  for (const page of ['home', 'tictactoe', 'bingo', 'streamers', 'past-teams', 'settings']) {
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
    'open-profile-form',
    'account-profile-form',
    'profile-badge-display',
    'display-badge-select',
    'submit-badge-display',
    'profile-stream-link',
    'profile-steam-id',
    'profile-region',
    'submit-profile-update',
    'cancel-profile-edit',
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
    'current-version',
    'open-uninstall-confirmation',
    'uninstall-confirmation',
    'confirm-uninstall',
    'cancel-uninstall',
    'sign-out',
    'check-updates'
  ]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /<form id="account-profile-form"[\s\S]*?<section id="profile-badge-display"[\s\S]*?<\/form>/);
  assert.doesNotMatch(html, /id="account-badge-display-form"|id="open-badge-display-form"/);
  assert.match(html, /id="submit-badge-display" class="secondary" type="button"/);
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
  assert.match(renderer, /window\.memberApp\.getProfileFields/);
  assert.match(renderer, /window\.memberApp\.saveProfileFields/);
  assert.match(renderer, /window\.memberApp\.getDisplayBadges/);
  assert.match(renderer, /window\.memberApp\.setDisplayBadge/);
  assert.match(renderer, /window\.memberApp\.saveThemeColors/);
  assert.match(preload, /getProfileFields:.*member:get-profile-fields/);
  assert.match(preload, /saveProfileFields:.*member:save-profile-fields/);
  assert.match(preload, /getDisplayBadges:.*member:get-display-badges/);
  assert.match(preload, /setDisplayBadge:.*member:set-display-badge/);
  assert.match(preload, /startBadgeLiveUpdates:.*member:badges-watch/);
  assert.match(preload, /onBadgesChanged:/);
  assert.match(main, /\/api\/member\/auth\/settings\/badges\/stream/);
  assert.match(renderer, /window\.memberApp\.onBadgesChanged/);
  assert.match(main, /ipcMain\.handle\('member:get-profile-fields'/);
  assert.match(main, /ipcMain\.handle\('member:save-profile-fields'/);
  assert.match(main, /ipcMain\.handle\('member:get-display-badges'/);
  assert.match(main, /ipcMain\.handle\('member:set-display-badge'/);
  assert.match(renderer, /window\.memberApp\.getVersion/);
  assert.match(preload, /getVersion:.*member:get-version/);
  assert.match(main, /ipcMain\.handle\('member:get-version'/);
  assert.match(html, /Current Version:/);
  assert.match(renderer, /window\.memberApp\.uninstall/);
  assert.match(preload, /uninstall:.*member:uninstall/);
  assert.match(main, /ipcMain\.handle\('member:uninstall'/);
  assert.match(html, /encrypted sign-in sessions/);
  assert.match(html, /will not be deleted/);
  for (const api of ['selectProfile', 'createProfile', 'deleteProfile', 'backToProfiles']) {
    assert.match(preload, new RegExp(`${api}:`));
    assert.match(renderer, new RegExp(`window\\.memberApp\\.${api}`));
  }
  assert.match(main, /createProfileStore/);
  assert.match(main, /migrateLegacySession/);
});

test('Past Teams is a standalone navigation page backed by the member API', () => {
  for (const id of [
    'past-teams-view',
    'past-teams-event',
    'find-past-teams',
    'past-teams-status',
    'past-teams-results'
  ]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /data-page="streamers"[\s\S]*data-page="past-teams"[\s\S]*data-page="settings"/);
  assert.match(html, /id="past-teams-view" class="page-card past-teams-view"/);
  assert.doesNotMatch(html, /data-streamers-tab|role="tablist"/);
  assert.match(renderer, /const isPastTeams = page === 'past-teams'/);
  assert.match(renderer, /if \(isPastTeams\) \{\s*document\.getElementById\('page-title'\)\.textContent = 'Past Teams';\s*void loadPastTeamsEvents\(\);/);
  assert.match(renderer, /window\.memberApp\.getPastTeams\(eventId\)/);
  assert.match(renderer, /Round #\$\{team\.round\} — Team \$\{team\.team\}/);
  assert.match(preload, /getPastTeams:.*member:get-past-teams/);
  assert.match(main, /ipcMain\.handle\('member:get-past-teams'/);
  assert.match(main, /\/api\/member\/auth\/past-teams/);
});

test('invalid Member App sessions return to sign-in and are rechecked while the app is open', () => {
  assert.match(renderer, /const MEMBER_SESSION_CHECK_INTERVAL_MS = 30_000/);
  assert.match(renderer, /window\.memberApp\.getAuthStatus\(false\)/);
  assert.match(renderer, /if \(!state\.signedIn\) applyAuthState\(state\)/);
  assert.match(renderer, /document\.addEventListener\('visibilitychange'/);
  assert.match(renderer, /if \(isError && \/session expired\/i\.test\(message \|\| ''\)\) void verifyMemberSession\(\)/);
  assert.match(main, /async function getCurrentAuthStatus\(refreshProfile = true\)/);
  assert.match(main, /if \(refreshProfile\) \{\s*activeProfile = await profileStore\.updateAccount/);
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

test('Custom Bingo uses one shared lobby, a personal reset cooldown, and a live winner label', () => {
  for (const id of [
    'bingo-view',
    'bingo-status',
    'bingo-card-heading',
    'bingo-room',
    'bingo-last-winner',
    'reset-bingo-card',
    'bingo-reset-confirmation',
    'confirm-bingo-reset',
    'cancel-bingo-reset',
    'bingo-players'
  ]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.equal((html.match(/<th scope="col">[BINGO]<\/th>/g) || []).length, 5);
  assert.equal((html.match(/<td(?:\s[^>]*)?>/g) || []).length, 25);
  assert.equal((html.match(/class="bingo-cell(?:\s[^"]*)?"/g) || []).length, 25);
  assert.equal((html.match(/class="bingo-cell bingo-free-space"/g) || []).length, 1);
  assert.match(html, /<section id="bingo-room"[\s\S]*LAST BINGO WINNER[\s\S]*<section class="bingo-card-panel"[\s\S]*Reset board[\s\S]*<h3>Playing now<\/h3>[\s\S]*<ul id="bingo-players"/);
  assert.match(html, /<h3 id="bingo-card-heading">Your Bingo card<\/h3>/);
  assert.match(html, /Resetting your board will start a one-hour cooldown before you can manually reset again\./);
  assert.doesNotMatch(html, /YOUR CARD|Your card and marks are saved when you leave this tab|bingo-reset-status/);
  assert.doesNotMatch(renderer, /You can reset your board now|You can reset again in|setInterval/);
  assert.doesNotMatch(html + renderer, /No Bingo yet/);
  assert.match(html, /random selection of prompts from the shared Hoedown bingo pool/);
  assert.doesNotMatch(html, /create-bingo-lobby|join-bingo-lobby|bingo-lobby-code|leave-bingo-lobby/);
  assert.match(renderer, /const isBingo = page === 'bingo'/);
  assert.match(renderer, /bingoView\.hidden = !isBingo/);
  assert.match(renderer, /renderBingoLobby\(lobby\)/);
  assert.doesNotMatch(renderer, /got Bingo! Mark the prompts on your card/);
  assert.match(renderer, /startBingoLiveUpdates\(\)/);
  assert.match(renderer, /toggleBingoMark\(cell\)/);
  assert.match(renderer, /updateBingoResetAvailability/);
  assert.match(renderer, /bingoResetAvailabilityTimeout = setTimeout/);
  const bingoMarkHandler = renderer.slice(
    renderer.lastIndexOf("document.querySelectorAll('.bingo-cell')"),
    renderer.lastIndexOf('window.memberApp.onUpdateStatus')
  );
  assert.ok(
    bingoMarkHandler.indexOf('renderBingoLobby(optimisticLobby)') <
      bingoMarkHandler.indexOf('toggleBingoMark(cell)')
  );
  assert.match(bingoMarkHandler, /getBingoLobby\(\)/);
  assert.match(renderer, /resetBingoCard\(\)/);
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
    'getBingoLobby',
    'toggleBingoMark',
    'resetBingoCard'
  ]) {
    assert.match(preload, new RegExp(`${api}:`));
  }
  assert.match(main, /\/api\/member\/games\/bingo\/lobbies\/\$\{code\}\/stream/);
  assert.match(main, /\/api\/member\/games\/bingo\/lobbies\/\$\{BINGO_GLOBAL_LOBBY_CODE\}\/marks/);
  assert.match(main, /\/api\/member\/games\/bingo\/lobbies\/\$\{BINGO_GLOBAL_LOBBY_CODE\}\/reset/);
  assert.match(main, /card\.markedAt/);
  assert.match(main, /validateBingoLobby\(data\.lobby\)/);
});

test('Live Streamers remains marked as coming soon', () => {
  assert.match(html, /class="coming-soon">Coming soon</);
  assert.match(html, /Live Streamers/);
  assert.doesNotMatch(renderer, /bingo:\s*\{/);
});
