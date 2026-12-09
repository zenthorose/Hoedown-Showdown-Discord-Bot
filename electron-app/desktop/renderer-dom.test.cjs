const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');

function findElementAncestors(html, targetId) {
  const voidElements = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
    'meta', 'param', 'source', 'track', 'wbr'
  ]);
  const stack = [];
  let ancestors = null;
  for (const match of html.matchAll(/<\/?([a-z][\w:-]*)\b[^>]*>/gi)) {
    const tag = match[1].toLowerCase();
    const token = match[0];
    if (token.startsWith('</')) {
      assert.equal(stack.at(-1)?.tag, tag, `Unexpected closing tag ${token}`);
      stack.pop();
    } else {
      const id = /\bid=["']([^"']+)["']/i.exec(token)?.[1];
      if (id === targetId) ancestors = stack.map((element) => element.id).filter(Boolean);
      if (!voidElements.has(tag) && !token.endsWith('/>')) stack.push({ tag, id });
    }
  }
  assert.deepEqual(stack, [], 'HTML contains unclosed elements.');
  return ancestors;
}

test('renderer DOM references and member invite and password reset UI are wired', async () => {
  const [renderer, html, styles, preload, main] = await Promise.all([
    fs.readFile(path.join(__dirname, 'renderer.js'), 'utf8'),
    fs.readFile(path.join(__dirname, 'index.html'), 'utf8'),
    fs.readFile(path.join(__dirname, 'styles.css'), 'utf8'),
    fs.readFile(path.join(__dirname, 'preload.cjs'), 'utf8'),
    fs.readFile(path.join(__dirname, 'main.cjs'), 'utf8')
  ]);
  const pageIds = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]));
  const rendererIds = new Set(
    [...renderer.matchAll(/document\.getElementById\(['"]([^'"]+)['"]\)/g)]
      .map((match) => match[1])
  );
  const missingIds = [...rendererIds].filter((id) => !pageIds.has(id));

  assert.deepEqual(missingIds, []);
  assert.ok(html.indexOf('data-tab="tickets"') < html.indexOf('data-tab="badges"'));
  assert.ok(html.indexOf('data-tab="badges"') < html.indexOf('data-tab="bingo-cards"'));
  for (const id of [
    'bingo-cards-view',
    'bingo-suggestions-list',
    'bingo-denials-list',
    'bingo-delays-list',
    'bingo-prompt-form',
    'bingo-prompt-search',
    'bingo-prompt-bulk-toolbar',
    'bingo-prompt-select-visible',
    'bingo-prompt-selection-count',
    'bingo-prompt-save-selected',
    'bingo-prompt-activate-selected',
    'bingo-prompt-deactivate-selected',
    'bingo-prompt-delete-selected',
    'bingo-prompts-list',
    'bingo-prompt-delete-dialog',
    'bingo-prompt-delete-title'
  ]) {
    assert.ok(html.includes(`id="${id}"`));
  }
  assert.match(preload, /getBingoCards:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('bingo-cards:list'\)/);
  assert.match(preload, /reviewBingoSuggestion:/);
  assert.match(preload, /createBingoPrompt:/);
  assert.match(preload, /updateBingoPrompt:/);
  assert.match(preload, /deleteBingoPrompt:/);
  assert.match(main, /ipcMain\.handle\('bingo-suggestions:review'/);
  assert.match(main, /ipcMain\.handle\('bingo-prompts:create'/);
  assert.match(main, /ipcMain\.handle\('bingo-prompts:update'/);
  assert.match(main, /ipcMain\.handle\('bingo-prompts:delete'/);
  assert.match(renderer, /window\.hoedown\.reviewBingoSuggestion\(\{ id: suggestionId, decision \}\)/);
  assert.match(renderer, /window\.hoedown\.updateBingoPrompt\(/);
  assert.match(renderer, /window\.hoedown\.deleteBingoPrompt\(/);
  assert.match(renderer, /prompt\.text\.toLocaleLowerCase\(\)\.includes\(query\)/);
  assert.match(renderer, /document\.getElementById\('bingo-prompt-search'\)\.addEventListener\('input', filterBingoPrompts\)/);
  assert.match(renderer, /document\.getElementById\('bingo-prompt-select-visible'\)\.addEventListener\('change'/);
  assert.match(renderer, /window\.hoedown\.updateBingoPrompt\(\{[\s\S]*?active[\s\S]*?\}\)/);
  assert.match(renderer, /window\.hoedown\.deleteBingoPrompt\(target\.id\)/);
  assert.match(renderer, /data-bingo-prompt-bulk-action/);
  assert.match(html, /<section class="badge-catalog" aria-labelledby="badge-catalog-heading">/);
  assert.match(html, /id="badge-catalog-heading">Choose a badge<\/h3>/);
  assert.match(html, /id="badge-selector" class="badge-selector" role="group"/);
  assert.match(renderer, /button\.dataset\.badgeSelect = badge\.id/);
  assert.match(renderer, /const badge = badgeRecords\.find\(\(item\) => item\.id === selectedBadgeId\)/);
  assert.match(renderer, /const currentMember = memberRecords\.find\(\(member\) => member\.discordId === holder\.discordId\)/);
  assert.match(renderer, /if \(badgesLoaded\) renderBadges\(\)/);
  assert.match(renderer, /editForm\.append\(nameLabel, descriptionLabel, emojiLabel, editActions\)/);
  assert.match(styles, /\.badge-edit-form \.badge-form-actions \{ grid-column: 3; \}/);
  assert.match(styles, /\.badge-edit-form \.badge-form-actions \{ grid-column: 1; \}/);
  assert.match(renderer, /deleteButton\.className = 'danger badge-delete-button'/);
  assert.match(styles, /\.badge-card-actions \.badge-delete-button \{ background: #a63f3b; \}/);
  assert.match(renderer, /document\.getElementById\('badge-catalog-count'\)\.textContent =\s*`\$\{badgeRecords\.length\}/);
  assert.ok(html.includes('id="badge-create-emoji"'));
  assert.match(renderer, /emojiInput\.name = 'emoji'/);
  assert.match(renderer, /badge\.emoji \? `\$\{badge\.emoji\} ` : ''/);
  assert.match(main, /ipcMain\.handle\('badges:create'[\s\S]*?emoji: input\.emoji\.trim\(\)/);
  assert.match(main, /ipcMain\.handle\('badges:update'[\s\S]*?emoji: input\.emoji\.trim\(\)/);
  assert.match(html, /id="badge-create-image" type="file"[^>]+accept=/);
  assert.match(renderer, /createBadgeWithArtwork\(\{ name, emoji, description \}, imageFile\)/);
  assert.match(renderer, /window\.hoedown\.uploadBadgeImage\(result\.badge\.id/);
  assert.match(preload, /uploadBadgeImage:\s*\(badgeId, image\)\s*=>/);
  assert.match(main, /ipcMain\.handle\('badges:upload-image', async \(event, badgeId, imageInput\)/);
  for (const id of [
    'badge-status-dialog',
    'badge-delete-dialog',
    'badge-delete-message',
    'confirm-badge-delete',
    'cancel-badge-delete'
  ]) {
    assert.ok(html.includes(`id="${id}"`));
  }
  assert.match(renderer, /badgeRecords = badgeRecords\.map\(\(badge\) =>\s*badge\.id === result\.badge\.id \? result\.badge : badge/);
  assert.match(renderer, /window\.hoedown\.deleteBadge\(target\.id\)/);
  assert.match(preload, /deleteBadge:\s*\(badgeId\)\s*=>\s*ipcRenderer\.invoke\('badges:delete', badgeId\)/);
  assert.match(main, /ipcMain\.handle\('badges:delete'/);
  for (const id of [
    'member-app-password-reset-dialog',
    'member-app-password-reset-message',
    'member-app-password-reset-status',
    'member-app-temporary-password',
    'confirm-member-app-password-reset',
    'copy-member-app-temporary-password'
  ]) {
    assert.ok(html.includes(`id="${id}"`));
  }
  const generalInfoStart = renderer.indexOf('const generalInfo = [');
  const generalInfoEnd = renderer.indexOf('details.append(', generalInfoStart);
  const resetAction = renderer.indexOf("createMemberAction('Reset password'");
  const memberActionsStart = renderer.indexOf("actions.className = 'member-actions'");
  assert.ok(generalInfoStart >= 0);
  assert.ok(resetAction > generalInfoStart && resetAction < generalInfoEnd);
  assert.ok(memberActionsStart > resetAction);
  assert.doesNotMatch(renderer.slice(memberActionsStart), /member-password-reset-button/);
  assert.match(renderer, /window\.hoedown\.resetMemberAppPassword/);
  assert.match(renderer, /window\.hoedown\.copyMemberAppPassword/);
  assert.match(renderer, /member-facing reply in their support ticket/);
  assert.match(renderer, /do not send it as staff chat/);
  assert.match(preload, /resetMemberAppPassword:/);
  assert.match(main, /members:reset-member-app-password/);
  const settingsAncestors = findElementAncestors(html, 'settings-view');
  assert.ok(settingsAncestors.includes('signed-in'));
  assert.match(html, /id="save-theme-colors"[\s\S]*?<\/div>\s*<\/div>\s*<\/section>\s*<section class="settings-section" aria-labelledby="notification-settings-title"/);
  assert.ok(html.indexOf('id="member-search"') < html.indexOf('id="invite-button"'));
  assert.ok(html.indexOf('id="invite-button"') < html.indexOf('id="refresh-members"'));
  assert.match(renderer, /row\.dataset\.search = \[\s*username,\s*nickname,\s*discordId,\s*region,\s*steamId,\s*streamLink\s*\]\.join\(' '\)\.toLowerCase\(\)/);
  for (const id of [
    'bingo-history-dialog',
    'bingo-history-title',
    'bingo-history-status',
    'bingo-history-cards',
    'close-bingo-history'
  ]) {
    assert.ok(html.includes(`id="${id}"`));
  }
  assert.match(styles, /\.ticket-dialog\.bingo-history-dialog\s*\{\s*width: min\(940px, calc\(100vw - 32px\)\);/);
  assert.match(html, /<option value="games-won-asc">Games Won Low to High<\/option>/);
  assert.match(html, /<option value="games-won-desc">Games Won High to Low<\/option>/);
  assert.match(renderer, /sortOrder\.startsWith\('games-won-'\)/);
  assert.match(html, /<input id="alert-me-requester"[^>]+list="alert-me-requester-options"/);
  assert.match(html, /<datalist id="alert-me-requester-options"><\/datalist>/);
  assert.match(html, /<select id="alert-me-role" required>[\s\S]*<option value="alert-me" selected>Alert Me!<\/option>[\s\S]*<option value="fill-in">Fill In<\/option>/);
  assert.match(renderer, /createMemberInviteDetail\('Invited by'/);
  assert.match(renderer, /document\.createElement\('details'\)/);
  assert.match(renderer, /button\[data-member-link\]/);
  assert.match(renderer, /createMemberProfileGroup\('General Info', generalInfo, Boolean\(edit\)\)/);
  assert.match(renderer, /createMemberProfileGroup\('Invite Info'/);
  assert.match(renderer, /createMemberProfileGroup\('Game Info'/);
  assert.match(renderer, /createMemberDetail\('tictactoeRecord', 'Tic-Tac-Toe Record \(W-L-T\)'/);
  assert.match(renderer, /createMemberDetail\('bingoWins', 'Bingo Wins'/);
  assert.match(renderer, /gameRecords: previousMember\?\.gameRecords/);
  assert.match(renderer, /getMemberBingoCardHistory/);
  assert.match(renderer, /createMemberBingoHistoryDetail\(member\)/);
  assert.match(renderer, /member-bingo-history-list/);
  assert.match(renderer, /openMemberBingoCard\(member, card\)/);
  assert.doesNotMatch(renderer, /member-bingo-history-button/);
  assert.match(renderer, /Marked · \$\{formatBingoHistoryDate\(card\.markedAt\[index\]\)\}/);
  assert.match(renderer, /'Joined Discord'/);
  assert.ok(html.includes('id="notification-sound"'));
  assert.ok(html.includes('id="round-unoptin-member"'));
  assert.ok(html.includes('id="round-unoptin-options"'));
  assert.ok(html.includes('id="round-unoptin-submit"'));
  assert.ok(html.includes('id="round-unoptin-status"'));
  assert.ok(html.includes('id="round-unoptin-confirmation"'));
  assert.ok(html.includes('id="round-unoptin-confirmation-message"'));
  assert.ok(html.includes('id="confirm-round-unoptin"'));
  assert.ok(html.includes('id="cancel-round-unoptin"'));
  assert.ok(html.indexOf('id="round-unoptin-submit"') < html.indexOf('id="grab-round-reactions"'));
  assert.ok(html.includes('id="ticket-create-member"'));
  assert.ok(html.includes('id="ticket-create-options"'));
  assert.ok(html.includes('id="ticket-create-submit"'));
  assert.ok(html.includes('id="ticket-create-confirmation"'));
  assert.ok(html.includes('id="ticket-create-confirmation-message"'));
  assert.ok(html.includes('id="confirm-ticket-create"'));
  assert.ok(html.includes('id="cancel-ticket-create"'));
  assert.ok(html.includes('id="clear-ticket-bot-messages"'));
  assert.ok(html.includes('id="ticket-clear-confirmation"'));
  assert.ok(html.includes('id="confirm-ticket-clear"'));
  assert.ok(html.includes('id="cancel-ticket-clear"'));
  assert.doesNotMatch(html, /class="notification-event-list"/);
  assert.equal((html.match(/class="notification-toggle-row"/g) || []).length, 4);
  assert.equal((html.match(/class="notification-event-toggle"/g) || []).length, 4);
  assert.equal((html.match(/class="notification-repeat-toggle"/g) || []).length, 4);
  assert.equal((html.match(/data-repeat-options="[^"]+" hidden/g) || []).length, 4);
  assert.equal((html.match(/data-repeat-count-controls="[^"]+" hidden/g) || []).length, 4);
  assert.match(renderer, /options\.hidden = repeat\.enabled !== true/);
  assert.match(styles, /\.notification-repeat-grid\s*\{[^}]*align-items:\s*start;/);
  assert.match(html, /class="notification-toggle-row">\s*<label class="notification-event-toggle">Play sound<input type="checkbox" data-notification-event="alarm"[\s\S]*?<\/label>\s*<label class="notification-repeat-toggle">Repeat sound<input type="checkbox" data-repeat-event="alarm"/);
  assert.ok(html.includes('data-notification-event="newTicket"'));
  assert.ok(html.includes('data-notification-event="customerReply"'));
  assert.ok(html.includes('data-notification-event="staffReply"'));
  assert.ok(html.includes('Member replies'));
  assert.ok(html.includes('Staff replies'));
  assert.ok(html.includes('id="staff-reply-repeat-title">Staff replies'));
  assert.ok(html.includes('id="notification-alarm-date"'));
  assert.ok(html.includes('id="notification-alarm-time"'));
  assert.ok(html.includes('id="save-notification-settings"'));
  assert.ok(html.includes('data-repeat-setting="enabled"'));
  assert.ok(html.includes('value="fixed_count"'));
  assert.ok(html.includes('value="until_dismissed"'));
  assert.ok(html.includes('id="notification-repeat-dialog"'));
  assert.ok(html.includes('id="dismiss-notification-repeat"'));
  assert.ok(html.includes('id="snooze-notification-repeat"'));
  assert.ok(html.includes('Snooze 5 minutes'));
  assert.match(renderer, /data-dismiss-snoozed-event/);
  assert.match(renderer, /Snoozed — \$\{eventLabel\} · resumes \$\{resumesAt\}/);
  assert.ok(html.indexOf('src="notification-repeat.js"') < html.indexOf('src="renderer.js"'));
  assert.match(renderer, /window\.hoedown\.onNotificationAlarm\(handleNotificationAlarm\)/);
  assert.match(renderer, /window\.hoedown\.onTicketCreated\(\(\) => playNotificationEvent\('newTicket'\)\)/);
  assert.match(renderer, /window\.hoedown\.onTicketMemberReply\(\(\) => playNotificationEvent\('customerReply'\)\)/);
  assert.match(renderer, /window\.hoedown\.onTicketStaffReply\(\(\) => playNotificationEvent\('staffReply'\)\)/);
  assert.match(renderer, /window\.hoedown\.unoptInRoundMember\(target\.discordId\)/);
  assert.match(renderer, /if \(!await confirmRoundUnoptIn\(targetName\)\) return/);
  assert.match(renderer, /window\.hoedown\.createSupportTicket\(target\.discordId\)/);
  assert.match(renderer, /if \(!await confirmTicketCreate\(targetName\)\) return/);
  assert.match(renderer, /window\.hoedown\.clearTicketBotMessages\(/);
  assert.match(renderer, /if \(!ticket \|\| ticketActionInProgress \|\| !await confirmTicketClearBotMessages\(\)\) return/);
  assert.doesNotMatch(renderer, /\bactiveNotificationAudio\b/);
});
