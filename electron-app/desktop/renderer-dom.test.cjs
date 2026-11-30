const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');

test('renderer DOM references and member invite relationship UI are wired', async () => {
  const [renderer, html] = await Promise.all([
    fs.readFile(path.join(__dirname, 'renderer.js'), 'utf8'),
    fs.readFile(path.join(__dirname, 'index.html'), 'utf8')
  ]);
  const pageIds = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]));
  const rendererIds = new Set(
    [...renderer.matchAll(/document\.getElementById\(['"]([^'"]+)['"]\)/g)]
      .map((match) => match[1])
  );
  const missingIds = [...rendererIds].filter((id) => !pageIds.has(id));

  assert.deepEqual(missingIds, []);
  assert.ok(html.indexOf('id="member-search"') < html.indexOf('id="invite-button"'));
  assert.ok(html.indexOf('id="invite-button"') < html.indexOf('id="refresh-members"'));
  assert.match(html, /<input id="alert-me-requester"[^>]+list="alert-me-requester-options"/);
  assert.match(html, /<datalist id="alert-me-requester-options"><\/datalist>/);
  assert.match(html, /<select id="alert-me-role" required>[\s\S]*<option value="alert-me" selected>Alert Me!<\/option>[\s\S]*<option value="fill-in">Fill In<\/option>/);
  assert.match(renderer, /createMemberInviteDetail\('Invited by'/);
  assert.match(renderer, /document\.createElement\('details'\)/);
  assert.match(renderer, /button\[data-member-link\]/);
  assert.match(renderer, /'Joined Discord'/);
  assert.ok(html.includes('id="notification-sound"'));
  assert.ok(html.includes('data-notification-event="newTicket"'));
  assert.ok(html.includes('data-notification-event="customerReply"'));
  assert.ok(html.includes('id="notification-alarm-date"'));
  assert.ok(html.includes('id="notification-alarm-time"'));
  assert.ok(html.includes('id="save-notification-settings"'));
  assert.ok(html.includes('data-repeat-setting="enabled"'));
  assert.ok(html.includes('value="fixed_count"'));
  assert.ok(html.includes('value="until_dismissed"'));
  assert.ok(html.includes('id="stop-notification-repeat"'));
  assert.ok(html.indexOf('src="notification-repeat.js"') < html.indexOf('src="renderer.js"'));
  assert.match(renderer, /window\.hoedown\.onNotificationAlarm\(handleNotificationAlarm\)/);
  assert.match(renderer, /window\.hoedown\.onTicketCreated\(\(\) => playNotificationEvent\('newTicket'\)\)/);
  assert.match(renderer, /window\.hoedown\.onTicketCustomerReply\(\(\) => playNotificationEvent\('customerReply'\)\)/);
});
