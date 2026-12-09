const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const styles = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');

test('hidden forms stay hidden despite the form display rule', () => {
  assert.match(styles, /\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/);
});

test('Tic-Tac-Toe board has fixed square tracks with larger cells', () => {
  assert.match(styles, /\.tictactoe-board\s*\{[^}]*grid-template-rows:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)[^}]*width:\s*min\(100%,\s*420px\)/s);
  assert.match(styles, /\.tictactoe-cell\s*\{[^}]*min-height:\s*0[^}]*height:\s*100%[^}]*font-size:\s*clamp\(52px,\s*10vw,\s*82px\)/s);
  assert.match(styles, /\.role-select-button\s*\{[^}]*width:\s*100%/s);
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

test('feature tabs and Past Teams results fit the existing Member App theme', () => {
  assert.match(styles, /\.feature-tab\.active\s*\{[^}]*border-bottom-color:\s*var\(--theme-accent-text\)/s);
  assert.match(styles, /\.feature-tab-panel\[hidden\]\s*\{\s*display:\s*none\s*;\s*\}/);
  assert.match(styles, /\.past-team-card\s*\{[^}]*border:\s*1px solid var\(--theme-border\)/s);
});
