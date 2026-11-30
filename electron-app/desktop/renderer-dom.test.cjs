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
  assert.ok(html.indexOf('id="member-search"') < html.indexOf('id="alert-me-invite-button"'));
  assert.ok(html.indexOf('id="alert-me-invite-button"') < html.indexOf('id="refresh-members"'));
  assert.match(html, /<input id="alert-me-requester"[^>]+list="alert-me-requester-options"/);
  assert.match(html, /<datalist id="alert-me-requester-options"><\/datalist>/);
  assert.match(html, /<select id="alert-me-role" required>[\s\S]*<option value="alert-me" selected>Alert Me!<\/option>[\s\S]*<option value="fill-in">Fill In<\/option>/);
  assert.match(renderer, /createMemberInviteDetail\('Invited by'/);
  assert.match(renderer, /document\.createElement\('details'\)/);
  assert.match(renderer, /button\[data-member-link\]/);
  assert.match(renderer, /'Joined Discord'/);
});
