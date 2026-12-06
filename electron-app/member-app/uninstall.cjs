const { spawn } = require('node:child_process');
const path = require('node:path');

const UNINSTALLER_NAME = 'Uninstall Hoedown Showdown Member App.exe';

function launchUninstaller(executablePath, quit, spawnProcess = spawn) {
  if (typeof executablePath !== 'string' || !path.isAbsolute(executablePath)) {
    throw new TypeError('The installed Member App executable path is invalid.');
  }
  if (typeof quit !== 'function') throw new TypeError('A quit callback is required.');

  return new Promise((resolve, reject) => {
    const uninstallerPath = path.join(path.dirname(executablePath), UNINSTALLER_NAME);
    const child = spawnProcess(uninstallerPath, ['--delete-app-data'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      quit();
      resolve();
    });
  });
}

module.exports = { launchUninstaller };
