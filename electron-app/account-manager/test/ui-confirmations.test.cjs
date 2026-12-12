const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const appDirectory = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(appDirectory, 'index.html'), 'utf8');
const renderer = fs.readFileSync(path.join(appDirectory, 'renderer.js'), 'utf8');
const styles = fs.readFileSync(path.join(appDirectory, 'styles.css'), 'utf8');
const main = fs.readFileSync(path.join(appDirectory, 'main.cjs'), 'utf8');
const preload = fs.readFileSync(path.join(appDirectory, 'preload.cjs'), 'utf8');

test('Account Manager confirmation prompts use the app-styled dialog', () => {
  assert.match(html, /<dialog id="action-confirm-dialog" class="collection-confirm-dialog action-confirm-dialog"/);
  assert.match(html, /id="action-confirm-title"/);
  assert.match(html, /id="action-confirm-message"/);
  assert.match(html, /id="action-confirm-accept"/);
  assert.match(styles, /\.action-confirm-dialog\s*\{/);
  assert.match(renderer, /function confirmAction\(/);
  assert.equal((renderer.match(/await confirmAction\(/g) || []).length, 7);
  assert.doesNotMatch(renderer, /window\.confirm\s*\(/);
});

test('full database exports use a separate recovery key and gate legacy plaintext restores', () => {
  const packageJson = JSON.parse(fs.readFileSync(path.join(appDirectory, 'package.json'), 'utf8'));
  assert.match(html, /id="database-export-key-dialog"/);
  assert.match(html, /I have saved this key separately from the export file/);
  assert.match(html, /id="database-restore-key-dialog"/);
  assert.match(renderer, /window\.admin\.generateDatabaseExportKey\(\)/);
  assert.match(renderer, /window\.admin\.downloadDatabaseExport\(recoveryKey\)/);
  assert.match(renderer, /Legacy unencrypted \.jsonl\.gz files require a second warning/);
  assert.match(renderer, /allowLegacyUnencrypted: true/);
  assert.match(main, /createArchiveEncryptionTransform\(recoveryKey\)/);
  assert.match(main, /createArchiveDecryptionTransform\(recoveryKey\)/);
  assert.ok(packageJson.build.files.includes('backup-archive.cjs'));
});

test('Beta Tester applications expose review controls and explain role removal', () => {
  assert.match(html, /id="beta-tester-rows"/);
  assert.match(html, /denied applications remain available for later approval/i);
  assert.match(renderer, /window\.admin\.reviewBetaTester\(discordId, action\)/);
  assert.match(renderer, /remove the Beta Tester Discord role/);
});

test('account deletion requires an app-styled confirmation and preserves linked history', () => {
  assert.match(renderer, /addButton\('Delete', 'delete', 'danger'\)/);
  assert.match(renderer, /Permanently delete the \$\{appName\} login/);
  assert.match(renderer, /gameplay records, and audit history will be retained/);
  assert.match(renderer, /manageMemberAccount\('delete', username\)/);
  assert.match(renderer, /manageUser\('delete', username\)/);
});

test('admin activity displays the individual Team App actor for password resets', () => {
  assert.match(renderer, /function formatAuditActor\(entry\)/);
  assert.match(renderer, /entry\.actorUsername/);
  assert.match(renderer, /entry\.actorDiscordId/);
  assert.match(renderer, /addCell\(row, formatAuditActor\(entry\)\)/);
  assert.match(html, /<th>Actor<\/th>/);
});

test('PastHoedownTeams has a separate additive CSV import action', () => {
  assert.match(html, /id="merge-past-teams"[^>]*>Add\/merge Past Teams CSV/);
  assert.match(renderer, /byId\('merge-past-teams'\)\.addEventListener/);
  assert.match(renderer, /Matching teams keep their current details and only previously missing members are added/);
  assert.match(renderer, /window\.admin\.mergePastTeamsCsv/);
  assert.match(preload, /mergePastTeamsCsv:.*admin:merge-past-teams-csv/);
  assert.match(main, /ipcMain\.handle\('admin:merge-past-teams-csv'/);
  assert.match(main, /\/api\/admin\/collections\/merge-past-teams-csv/);
});
