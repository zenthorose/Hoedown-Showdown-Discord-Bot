const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const path = require('node:path');
const test = require('node:test');
const { launchUninstaller } = require('../uninstall.cjs');

test('launches the installed uninstaller with local-data removal and quits the app', async () => {
  const executablePath = path.join('C:\\Users\\member\\AppData\\Local\\Programs\\Hoedown Showdown Member App',
    'Hoedown Showdown Member App.exe');
  const child = new EventEmitter();
  let spawnArguments;
  let quitCount = 0;
  child.unref = () => {};

  const started = launchUninstaller(executablePath, () => { quitCount += 1; }, (...args) => {
    spawnArguments = args;
    return child;
  });

  assert.deepEqual(spawnArguments, [
    path.join(path.dirname(executablePath), 'Uninstall Hoedown Showdown Member App.exe'),
    ['--delete-app-data'],
    { detached: true, stdio: 'ignore', windowsHide: true }
  ]);
  assert.equal(quitCount, 0);
  child.emit('spawn');
  await started;
  assert.equal(quitCount, 1);
});

test('does not quit the app when the uninstaller fails to start', async () => {
  const child = new EventEmitter();
  child.unref = () => {};
  let quitCount = 0;

  const started = launchUninstaller(
    path.join('C:\\Program Files\\Hoedown Showdown Member App', 'Hoedown Showdown Member App.exe'),
    () => { quitCount += 1; },
    () => child
  );
  const error = new Error('Access denied.');
  child.emit('error', error);

  await assert.rejects(started, error);
  assert.equal(quitCount, 0);
});
