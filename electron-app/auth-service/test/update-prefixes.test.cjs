const assert = require('node:assert/strict');
const test = require('node:test');
const { UPDATE_PREFIXES, updateObjectPrefix } = require('../update-prefixes.cjs');

test('uses app names for Cloudflare update object prefixes', () => {
  assert.deepEqual(UPDATE_PREFIXES, {
    desktop: 'Hoedown Showdown Team App',
    'account-manager': 'Hoedown Showdown Admin App',
    'member-app': 'Hoedown Showdown Member App'
  });
  assert.equal(updateObjectPrefix('desktop', 'beta'), 'Hoedown Showdown Team App/beta/');
  assert.equal(updateObjectPrefix('account-manager', 'stable'), 'Hoedown Showdown Admin App/stable/');
  assert.equal(updateObjectPrefix('member-app', 'beta'), 'Hoedown Showdown Member App/beta/');
});

test('rejects unknown Cloudflare update prefix inputs', () => {
  assert.throws(() => updateObjectPrefix('other', 'beta'), /desktop, account-manager, or member-app/);
  assert.throws(() => updateObjectPrefix('desktop', 'preview'), /beta or stable/);
});
