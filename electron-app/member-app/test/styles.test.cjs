const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const styles = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');

test('hidden forms stay hidden despite the form display rule', () => {
  assert.match(styles, /\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/);
});

test('default Member App theme matches the Team App palette', () => {
  for (const [variable, color] of Object.entries({
    background: '#101413',
    surface: '#171d19',
    accent: '#a8863b',
    'accent-text': '#f0d58f',
    text: '#f2f5ef',
    muted: '#a5aea6',
    border: '#536044'
  })) {
    assert.match(styles, new RegExp(`--theme-${variable}:\\s*${color};`));
  }
});
