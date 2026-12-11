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

test('renderer DOM references and member message, invite, and password reset UI are wired', async () => {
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
  assert.match(renderer, /const avoided = document\.createElement\('details'\)/);
  assert.match(renderer, /const avoidedLabel = document\.createElement\('summary'\)/);
  assert.match(renderer, /avoided\.open = expandedAvoiderIds\.has\(group\.avoiderDiscordId\)/);
  assert.match(renderer, /avoided\.addEventListener\('toggle'/);
  assert.match(renderer, /expandedAvoiderIds\.clear\(\)/);
  assert.match(styles, /\.avoid-targets-summary \{[\s\S]*?color: var\(--theme-accent-text\);[\s\S]*?cursor: pointer;/);
  assert.ok(html.indexOf('data-tab="tickets"') < html.indexOf('data-tab="badges"'));
  assert.ok(html.indexOf('data-tab="badges"') < html.indexOf('data-tab="bingo-cards"'));
  for (const id of [
    'bingo-cards-view',
    'bingo-management-tabs',
    'bingo-suggestions-panel',
    'bingo-prompts-panel',
    'bingo-suggestions-list',
    'bingo-denials-list',
    'bingo-delays-list',
    'bingo-prompt-form',
    'bingo-prompt-search',
    'bingo-prompt-page-size',
    'bingo-prompt-previous-page',
    'bingo-prompt-next-page',
    'bingo-prompt-page-status',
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
  assert.match(html, /id="bingo-suggestions-tab"[^>]+role="tab"[^>]+aria-selected="true"[^>]+aria-controls="bingo-suggestions-panel"[\s\S]*?>Card Suggestions<\/button>/);
  assert.match(html, /id="bingo-prompts-tab"[^>]+role="tab"[^>]+aria-selected="false"[^>]+aria-controls="bingo-prompts-panel"[\s\S]*?>Bingo Cards<\/button>/);
  assert.match(html, /id="bingo-prompts-heading">Bingo Cards<\/h3>/);
  assert.doesNotMatch(html, /<h3 id="bingo-prompts-heading">Prompt pool<\/h3>/);
  for (const id of ['bingo-suggestions-list', 'bingo-prompts-list']) {
    const ancestors = findElementAncestors(html, id);
    assert.ok(ancestors.includes(id === 'bingo-suggestions-list' ? 'bingo-suggestions-panel' : 'bingo-prompts-panel'));
  }
  for (const pageSize of [10, 25, 50, 100]) {
    assert.match(html, new RegExp(`<option value="${pageSize}"`));
  }
  assert.match(html, /Select visible on this page/);
  assert.match(renderer, /function filterBingoPrompts\(resetPage = false\)/);
  assert.match(renderer, /const totalPages = Math\.max\(1, Math\.ceil\(matchingPrompts\.length \/ pageSize\)\)/);
  assert.match(renderer, /document\.getElementById\('bingo-prompt-page-status'\)\.textContent/);
  assert.match(renderer, /bingoManagementTabs\.addEventListener\('keydown'/);
  assert.match(renderer, /document\.getElementById\('bingo-prompt-search'\)\.addEventListener\('input', \(\) => filterBingoPrompts\(true\)\)/);
  assert.match(renderer, /document\.getElementById\('bingo-prompt-page-size'\)\.addEventListener\('change', \(\) => filterBingoPrompts\(true\)\)/);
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
  assert.match(renderer, /document\.getElementById\('bingo-prompt-select-visible'\)\.addEventListener\('change'/);
  assert.match(renderer, /window\.hoedown\.updateBingoPrompt\(\{[\s\S]*?active[\s\S]*?\}\)/);
  assert.match(renderer, /window\.hoedown\.deleteBingoPrompt\(target\.id\)/);
  assert.match(renderer, /data-bingo-prompt-bulk-action/);
  assert.match(html, /id="badge-management-tabs" class="badge-management-tabs" role="tablist"/);
  assert.match(html, /id="badge-create-tab"[^>]+role="tab"[^>]+aria-selected="true"[^>]+aria-controls="badge-create-panel"/);
  assert.match(html, /id="badge-edit-tab"[^>]+role="tab"[^>]+aria-selected="false"[^>]+aria-controls="badge-edit-panel"/);
  assert.ok(findElementAncestors(html, 'badge-create-form').includes('badge-create-panel'));
  assert.ok(findElementAncestors(html, 'badges-list').includes('badge-edit-panel'));
  const badgeStateAncestors = findElementAncestors(html, 'badges-state');
  assert.ok(!badgeStateAncestors.includes('badge-create-panel'));
  assert.ok(!badgeStateAncestors.includes('badge-edit-panel'));
  assert.match(renderer, /badgeManagementTabs\.addEventListener\('click'/);
  assert.match(renderer, /badgeManagementTabs\.addEventListener\('keydown'/);
  assert.match(renderer, /event\.key === 'ArrowRight'/);
  assert.match(renderer, /event\.key === 'ArrowLeft'/);
  assert.match(renderer, /event\.key === 'Home'/);
  assert.match(renderer, /event\.key === 'End'/);
  assert.match(styles, /\.badge-management-tab\[aria-selected="true"\]/);
  assert.match(html, /<section class="badge-catalog" aria-labelledby="badge-catalog-heading">/);
  assert.match(html, /id="badge-catalog-heading">Choose a badge<\/h3>/);
  assert.match(html, /id="badge-selector" class="badge-selector" role="group"/);
  assert.match(renderer, /button\.dataset\.badgeSelect = badge\.id/);
  assert.match(renderer, /const badge = badgeRecords\.find\(\(item\) => item\.id === selectedBadgeId\)/);
  assert.match(renderer, /const currentMember = memberRecords\.find\(\(member\) => member\.discordId === holder\.discordId\)/);
  assert.match(renderer, /if \(badgesLoaded\) renderBadges\(\)/);
  assert.match(renderer, /window\.hoedown\.onBadgesResync\(resyncBadges\)/);
  assert.match(renderer, /window\.hoedown\.onBingoCardsResync\(resyncBingoCards\)/);
  assert.match(main, /eventName === 'badges-resync'/);
  assert.match(main, /eventName === 'bingo-cards-resync'/);
  assert.match(renderer, /editForm\.append\(nameLabel, descriptionLabel, emojiLabel, editActions\)/);
  assert.match(styles, /\.badge-create-form textarea,\s*\.badge-edit-form input,\s*\.badge-edit-form textarea \{[\s\S]*?font: inherit;/);
  assert.match(styles, /\.badge-edit-form \.badge-form-actions \{ grid-column: 3; \}/);
  assert.match(styles, /\.badge-edit-form \.badge-form-actions \{ grid-column: 1; \}/);
  assert.match(renderer, /deleteButton\.className = 'danger badge-delete-button'/);
  assert.match(styles, /\.badge-card-actions \.badge-delete-button \{ background: #a63f3b; \}/);
  assert.match(renderer, /document\.getElementById\('badge-catalog-count'\)\.textContent =\s*`\$\{badgeRecords\.length\}/);
  assert.ok(html.includes('id="badge-create-emoji"'));
  assert.ok(html.includes('id="badge-emojipedia-link"'));
  assert.match(html, /class="badge-emoji-label"[\s\S]*?Badge emoji[\s\S]*?Browse Emojipedia for an emoji/);
  assert.match(html, /href="https:\/\/emojipedia\.org\/" target="_blank" rel="noopener noreferrer">Browse Emojipedia for an emoji<\/a>/);
  assert.match(renderer, /badge-emojipedia-link'\)\.addEventListener\('click'[\s\S]*?event\.preventDefault\(\)[\s\S]*?window\.hoedown\.openExternalUrl/);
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
  assert.ok(html.indexOf('id="message-button"') < html.indexOf('id="invite-button"'));
  assert.match(html, /id="message-button"[\s\S]*?<\/button>\s*<button id="invite-button"/);
  assert.ok(html.indexOf('id="invite-button"') < html.indexOf('id="refresh-members"'));
  assert.ok(html.includes('id="message-compose-dialog"'));
  assert.ok(html.includes('id="message-channel"'));
  assert.ok(html.includes('id="message-add-channel"'));
  assert.ok(html.includes('id="message-delete-channel"'));
  assert.ok(html.includes('id="message-add-channel-dialog"'));
  assert.ok(html.includes('id="message-channel-name"'));
  assert.match(html, /id="message-channel-name"[^>]*readonly/);
  assert.ok(html.includes('id="message-channel-id"'));
  assert.ok(html.includes('id="message-add-channel-save"'));
  assert.ok(html.includes('id="message-action"'));
  assert.match(html, /option value="send" selected>Send a new message<\/option>/);
  assert.match(html, /option value="edit">Edit a message<\/option>/);
  assert.ok(html.includes('id="message-id-dialog"'));
  assert.ok(html.includes('id="message-id-input"'));
  assert.ok(html.includes('id="message-id-apply"'));
  assert.ok(html.includes('id="message-id-cancel"'));
  assert.ok(html.includes('id="message-role-options"'));
  assert.ok(html.includes('id="message-images"'));
  assert.ok(html.includes('id="message-text-file"'));
  assert.doesNotMatch(html, /id="message-confirmation"/);
  assert.doesNotMatch(renderer, /message-confirmation|confirmation: 'SEND'/);
  assert.match(renderer, /window\.hoedown\.sendBotMessage/);
  assert.match(renderer, /window\.hoedown\.addMessageChannel/);
  assert.match(renderer, /window\.hoedown\.deleteMessageChannel/);
  assert.match(renderer, /window\.hoedown\.getMessageChannelName/);
  assert.match(renderer, /message-channel-id'\)\.addEventListener\('input'[\s\S]*?setTimeout\([\s\S]*?lookupMessageChannelName/);
  assert.match(renderer, /message-channel-id'\)\.addEventListener\('blur'[\s\S]*?lookupMessageChannelName/);
  assert.match(preload, /sendBotMessage:/);
  assert.match(preload, /addMessageChannel:/);
  assert.match(preload, /deleteMessageChannel:/);
  assert.match(preload, /getMessageChannelName:/);
  assert.match(main, /messages:send/);
  assert.match(main, /messages:add-channel/);
  assert.match(main, /messages:delete-channel/);
  assert.match(main, /messages:channel-name/);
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
  assert.ok(html.includes('id="open-round-unoptin"'));
  assert.ok(html.includes('id="round-unoptin-dialog"'));
  assert.ok(html.includes('id="round-unoptin-member"'));
  assert.ok(html.includes('id="round-unoptin-options"'));
  assert.ok(html.includes('id="round-unoptin-submit"'));
  assert.ok(html.includes('id="close-round-unoptin"'));
  assert.ok(findElementAncestors(html, 'round-unoptin-member').includes('round-unoptin-dialog'));
  assert.ok(findElementAncestors(html, 'round-unoptin-submit').includes('round-unoptin-dialog'));
  assert.ok(html.includes('id="round-unoptin-status"'));
  assert.ok(html.includes('id="round-unoptin-confirmation"'));
  assert.ok(html.includes('id="round-unoptin-confirmation-message"'));
  assert.ok(html.includes('id="confirm-round-unoptin"'));
  assert.ok(html.includes('id="cancel-round-unoptin"'));
  assert.ok(html.indexOf('id="open-round-unoptin"') < html.indexOf('id="grab-round-reactions"'));
  assert.match(renderer, /document\.getElementById\('open-round-unoptin'\)\.addEventListener\('click'/);
  assert.match(renderer, /document\.getElementById\('round-unoptin-dialog'\)\.showModal\(\)/);
  for (const id of [
    'open-temp-vc',
    'temp-vc-dialog',
    'temp-vc-channel',
    'temp-vc-member-options',
    'temp-vc-member-1',
    'temp-vc-member-2',
    'temp-vc-member-3',
    'temp-vc-dialog-status',
    'submit-temp-vc',
    'close-temp-vc',
    'temp-vc-status'
  ]) {
    assert.ok(html.includes(`id="${id}"`));
  }
  assert.equal((html.match(/data-temp-vc-member/g) || []).length, 3);
  assert.ok(findElementAncestors(html, 'temp-vc-channel').includes('temp-vc-dialog'));
  assert.ok(findElementAncestors(html, 'temp-vc-member-1').includes('temp-vc-dialog'));
  assert.match(preload, /getTempVcChannels:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('rounds:temp-vc-channels'\)/);
  assert.match(preload, /grantTempVcAccess:\s*\(channelKey, userDiscordIds\)\s*=>\s*ipcRenderer\.invoke\('rounds:temp-vc', channelKey, userDiscordIds\)/);
  assert.match(main, /ipcMain\.handle\('rounds:temp-vc-channels'/);
  assert.match(main, /ipcMain\.handle\('rounds:temp-vc'/);
  assert.match(renderer, /window\.hoedown\.getTempVcChannels\(\)/);
  assert.match(renderer, /window\.hoedown\.grantTempVcAccess\(channelKey, selection\.ids\)/);
  for (const id of [
    'open-hoedown-reset',
    'hoedown-reset-status',
    'hoedown-reset-dialog',
    'hoedown-reset-impact',
    'hoedown-reset-impact-state',
    'hoedown-reset-password',
    'hoedown-reset-dialog-status',
    'confirm-hoedown-reset',
    'cancel-hoedown-reset'
  ]) {
    assert.ok(html.includes(`id="${id}"`));
  }
  assert.ok(html.indexOf('id="open-temp-vc"') < html.indexOf('id="open-hoedown-reset"'));
  assert.match(html, /id="open-hoedown-reset" class="danger"/);
  assert.doesNotMatch(html, /id="open-hoedown-reset"[^>]*disabled/);
  assert.match(html, /id="hoedown-reset-password" type="password" autocomplete="current-password"/);
  assert.ok(findElementAncestors(html, 'hoedown-reset-password').includes('hoedown-reset-dialog'));
  assert.match(preload, /getHoedownResetImpact:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('rounds:hoedown-reset-impact'\)/);
  assert.match(preload, /performHoedownReset:\s*\(input\)\s*=>\s*ipcRenderer\.invoke\('rounds:hoedown-reset', input\)/);
  assert.match(main, /ipcMain\.handle\('rounds:hoedown-reset-impact'/);
  assert.match(main, /ipcMain\.handle\('rounds:hoedown-reset'/);
  assert.match(renderer, /window\.hoedown\.getHoedownResetImpact\(\)/);
  assert.match(renderer, /window\.hoedown\.performHoedownReset\(\{\s*password,\s*impactId: hoedownResetImpactId/);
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
  assert.match(renderer, /if \(!await confirmRoundUnoptIn\(targetName\)\) \{[\s\S]*round-unoptin-dialog'\)\.showModal\(\)/);
  assert.match(renderer, /window\.hoedown\.createSupportTicket\(target\.discordId\)/);
  assert.match(renderer, /if \(!await confirmTicketCreate\(targetName\)\) return/);
  assert.match(renderer, /window\.hoedown\.clearTicketBotMessages\(/);
  assert.match(renderer, /if \(!ticket \|\| ticketActionInProgress \|\| !await confirmTicketClearBotMessages\(\)\) return/);
  assert.doesNotMatch(renderer, /\bactiveNotificationAudio\b/);
});
