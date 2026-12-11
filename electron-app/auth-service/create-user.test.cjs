const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { promptForTemporaryPassword } = require('./create-user.cjs');

class FakeTerminal extends EventEmitter {
  constructor(isTTY = true) {
    super();
    this.isTTY = isTTY;
    this.rawMode = false;
    this.isPaused = true;
  }

  setRawMode(enabled) {
    this.rawMode = enabled;
  }

  resume() {
    this.isPaused = false;
  }

  pause() {
    this.isPaused = true;
  }
}

async function enterLine(input, value) {
  while (!input.rawMode) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  input.emit('data', Buffer.from(`${value}\r`));
}

test('temporary password input is hidden, confirmed, and restores terminal mode', async () => {
  const input = new FakeTerminal();
  const output = { value: '', write(text) { this.value += text; } };
  const passwordPromise = promptForTemporaryPassword(input, output);

  await enterLine(input, 'A strong temporary password');
  await enterLine(input, 'A strong temporary password');

  assert.equal(await passwordPromise, 'A strong temporary password');
  assert.equal(output.value, 'Temporary password (hidden): \nConfirm temporary password: \n');
  assert.equal(input.rawMode, false);
  assert.equal(input.isPaused, true);
});

test('temporary password input rejects short and unconfirmed passwords', async () => {
  const shortInput = new FakeTerminal();
  const shortPrompt = promptForTemporaryPassword(shortInput, { write() {} });
  await enterLine(shortInput, 'short');
  await assert.rejects(shortPrompt, /at least 12 characters/);

  const mismatchInput = new FakeTerminal();
  const mismatchPrompt = promptForTemporaryPassword(mismatchInput, { write() {} });
  await enterLine(mismatchInput, 'A strong temporary password');
  await enterLine(mismatchInput, 'A different temporary password');
  await assert.rejects(mismatchPrompt, /do not match/);
});

test('temporary password entry requires an interactive terminal', async () => {
  await assert.rejects(
    promptForTemporaryPassword(new FakeTerminal(false), { write() {} }),
    /interactive terminal/
  );
});

test('temporary password input restores terminal mode when cancelled', async () => {
  const input = new FakeTerminal();
  const passwordPromise = promptForTemporaryPassword(input, { write() {} });
  input.emit('data', Buffer.from('\u0003'));

  await assert.rejects(passwordPromise, /Password entry cancelled/);
  assert.equal(input.rawMode, false);
  assert.equal(input.isPaused, true);
});
