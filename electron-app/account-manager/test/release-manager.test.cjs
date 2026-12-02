const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  getPublishTarget,
  inspectWorkspace,
  resolveOutputPaths,
  setChannel,
  suggestNextVersion,
  updateVersions,
  validateVersion
} = require('../release-manager.cjs');

async function writeJson(root, relativePath, value) {
  const file = path.join(root, relativePath);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

async function createWorkspace(root) {
  await writeJson(root, 'package.json', {
    name: 'hoedown-showdown-desktop',
    version: '0.1.0-beta.1'
  });
  await writeJson(root, 'package-lock.json', {
    name: 'hoedown-showdown-desktop',
    version: '0.1.0-beta.1',
    lockfileVersion: 3,
    packages: { '': { name: 'hoedown-showdown-desktop', version: '0.1.0-beta.1' } }
  });
  await writeJson(root, 'account-manager/package.json', {
    name: 'hoedown-showdown-account-manager',
    version: '0.1.0-beta.1'
  });
  await writeJson(root, 'account-manager/package-lock.json', {
    name: 'hoedown-showdown-account-manager',
    version: '0.1.0-beta.1',
    lockfileVersion: 3,
    packages: { '': { name: 'hoedown-showdown-account-manager', version: '0.1.0-beta.1' } }
  });
  await writeJson(root, 'member-app/package.json', {
    name: 'hoedown-showdown-member-app',
    version: '0.1.0-beta.1'
  });
  await writeJson(root, 'member-app/package-lock.json', {
    name: 'hoedown-showdown-member-app',
    version: '0.1.0-beta.1',
    lockfileVersion: 3,
    packages: { '': { name: 'hoedown-showdown-member-app', version: '0.1.0-beta.1' } }
  });
  await writeJson(root, 'account-manager/update-config.json', { updateChannel: 'beta' });
  await writeJson(root, 'member-app/update-config.json', {
    apiBaseUrl: 'https://auth.example.onrender.com',
    updateChannel: 'beta'
  });
  await writeJson(root, 'desktop/auth-config.json', {
    apiBaseUrl: '',
    updateChannel: 'beta'
  });
  return root;
}

async function workspace() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hoedown-release-'));
  return createWorkspace(root);
}

test('validates release versions and suggests channel-appropriate increments', () => {
  assert.equal(validateVersion('0.1.1-beta.1'), '0.1.1-beta.1');
  assert.throws(() => validateVersion('../package.json'), /semantic version/);
  assert.equal(suggestNextVersion('beta', '0.1.1-beta.2'), '0.1.1-beta.3');
  assert.equal(suggestNextVersion('stable', '0.1.1-beta.2'), '0.1.2');
});

test('checks project identity and sets the selected channel and Render URL', async (t) => {
  const root = await workspace();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  assert.equal((await inspectWorkspace(root)).channel, 'beta');
  await setChannel(root, 'stable', 'https://auth.example.onrender.com');
  const config = JSON.parse(await fs.readFile(path.join(root, 'desktop/auth-config.json'), 'utf8'));
  const managerConfig = JSON.parse(await fs.readFile(path.join(root, 'account-manager/update-config.json'), 'utf8'));
  const memberConfig = JSON.parse(await fs.readFile(path.join(root, 'member-app/update-config.json'), 'utf8'));
  assert.equal(config.updateChannel, 'stable');
  assert.equal(config.apiBaseUrl, 'https://auth.example.onrender.com');
  assert.equal(managerConfig.updateChannel, 'stable');
  assert.equal(memberConfig.updateChannel, 'stable');
  assert.equal(memberConfig.apiBaseUrl, 'https://auth.example.onrender.com');
  await assert.rejects(setChannel(root, 'beta', 'http://example.test'), /HTTPS/);
});

test('accepts a repository root containing the electron-app source folder', async (t) => {
  const repositoryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'hoedown-release-repo-'));
  t.after(() => fs.rm(repositoryRoot, { recursive: true, force: true }));
  const appRoot = await createWorkspace(path.join(repositoryRoot, 'electron-app'));
  assert.equal((await inspectWorkspace(repositoryRoot)).rootDirectory, appRoot);
});

test('resolves shared app output folders outside the source checkout', async (t) => {
  const root = await workspace();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const selectedOutput = path.join(os.tmpdir(), 'Hoedown release output');
  assert.deepEqual(resolveOutputPaths(root, selectedOutput, '0.1.0-beta.1', '0.2.0-beta.1'), {
    rootDirectory: path.resolve(selectedOutput),
    desktopDirectory: path.join(path.resolve(selectedOutput), 'Hoedown Showdown Team App (0.1.0-beta.1)'),
    managerDirectory: path.join(path.resolve(selectedOutput), 'account-manager'),
    memberDirectory: path.join(path.resolve(selectedOutput), 'Hoedown Showdown Member App (0.2.0-beta.1)')
  });
  assert.notEqual(
    resolveOutputPaths(root, selectedOutput, '0.1.0-beta.2').desktopDirectory,
    resolveOutputPaths(root, selectedOutput, '0.1.0-beta.1').desktopDirectory
  );
  assert.throws(
    () => resolveOutputPaths(root, path.join(root, 'dist'), '0.1.0-beta.1'),
    /outside the app source folder/
  );
});

test('maps each publish task to its app-specific confirmation details', () => {
  const workspace = {
    desktopVersion: '0.1.1-beta.2',
    managerVersion: '0.1.2-beta.1',
    memberVersion: '0.2.0-beta.1'
  };

  assert.deepEqual(getPublishTarget('publish', workspace), {
    name: 'Hoedown Showdown Team App',
    shortName: 'Team App',
    version: '0.1.1-beta.2'
  });
  assert.deepEqual(getPublishTarget('publish-account-manager', workspace), {
    name: 'Hoedown Showdown Admin App',
    shortName: 'Admin App',
    version: '0.1.2-beta.1'
  });
  assert.deepEqual(getPublishTarget('publish-member-app', workspace), {
    name: 'Hoedown Showdown Member App',
    shortName: 'Member App',
    version: '0.2.0-beta.1'
  });
  assert.throws(() => getPublishTarget('desktop-installer', workspace), /supported publish task/);
});

test('updates only selected package and lock versions', async (t) => {
  const root = await workspace();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const result = await updateVersions(root, {
    desktopVersion: '0.1.1-beta.1',
    managerVersion: '0.1.1-beta.1',
    memberVersion: '0.2.0-beta.2'
  }, { desktop: true, accountManager: false, memberApp: true });
  assert.deepEqual(result, {
    desktopVersion: '0.1.1-beta.1',
    managerVersion: null,
    memberVersion: '0.2.0-beta.2'
  });
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(await fs.readFile(path.join(root, 'package-lock.json'), 'utf8'));
  const memberPkg = JSON.parse(await fs.readFile(path.join(root, 'member-app/package.json'), 'utf8'));
  const memberLock = JSON.parse(await fs.readFile(path.join(root, 'member-app/package-lock.json'), 'utf8'));
  assert.equal(pkg.version, '0.1.1-beta.1');
  assert.equal(lock.packages[''].version, '0.1.1-beta.1');
  assert.equal(memberPkg.version, '0.2.0-beta.2');
  assert.equal(memberLock.packages[''].version, '0.2.0-beta.2');
});
