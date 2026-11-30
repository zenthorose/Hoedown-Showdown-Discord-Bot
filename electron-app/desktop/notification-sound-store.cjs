const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const MAX_SOUND_BYTES = 5 * 1024 * 1024;
const DEFAULT_SOUND_ID = 'builtin:classic-chime';
const BUILT_IN_SOUND_IDS = [
  DEFAULT_SOUND_ID,
  'builtin:soft-bell',
  'builtin:double-alert'
];
const SOUND_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EXTENSIONS = new Map([
  ['.mp3', 'audio/mpeg'],
  ['.ogg', 'audio/ogg'],
  ['.wav', 'audio/wav']
]);

function isAudioFile(bytes, extension) {
  if (extension === '.wav') {
    return bytes.length >= 12 &&
      bytes.toString('ascii', 0, 4) === 'RIFF' &&
      bytes.toString('ascii', 8, 12) === 'WAVE';
  }
  if (extension === '.ogg') return bytes.length >= 4 && bytes.toString('ascii', 0, 4) === 'OggS';
  if (extension === '.mp3') {
    return bytes.length >= 3 &&
      (bytes.toString('ascii', 0, 3) === 'ID3' ||
        (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0));
  }
  return false;
}

function cleanDisplayName(value) {
  if (typeof value !== 'string' || value.length > 255 || value.includes('\0')) {
    throw new TypeError('Choose a valid audio filename.');
  }
  const basename = path.win32.basename(value);
  const displayName = basename.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!displayName || displayName.length > 100) {
    throw new TypeError('Choose a valid audio filename.');
  }
  return displayName;
}

function createNotificationSoundStore(directory) {
  const selectionPath = path.join(directory, 'selection.json');

  function getSoundPaths(id, extension) {
    if (typeof id !== 'string' || !SOUND_ID_PATTERN.test(id) || !EXTENSIONS.has(extension)) {
      throw new TypeError('The selected custom sound is invalid.');
    }
    return {
      audio: path.join(directory, `${id}${extension}`),
      metadata: path.join(directory, `${id}.json`)
    };
  }

  async function readMetadata(id) {
    if (typeof id !== 'string' || !SOUND_ID_PATTERN.test(id)) {
      throw new TypeError('The selected custom sound is invalid.');
    }
    let metadata;
    try {
      metadata = JSON.parse(await fs.readFile(path.join(directory, `${id}.json`), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      if (error instanceof SyntaxError) {
        throw new Error('The saved custom sound metadata is invalid.');
      }
      throw error;
    }
    if (!metadata || metadata.id !== id ||
        typeof metadata.name !== 'string' ||
        typeof metadata.extension !== 'string' ||
        !EXTENSIONS.has(metadata.extension)) {
      throw new Error('The saved custom sound metadata is invalid.');
    }
    return metadata;
  }

  async function list() {
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const sounds = [];
    for (const entry of entries) {
      const match = /^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.json$/i
        .exec(entry.name);
      if (!entry.isFile() || !match) continue;
      const metadata = await readMetadata(match[1]);
      if (!metadata) continue;
      sounds.push({ id: metadata.id, name: metadata.name });
    }
    return sounds.sort((left, right) => left.name.localeCompare(right.name));
  }

  async function save(name, value) {
    const displayName = cleanDisplayName(name);
    const extension = path.extname(displayName).toLowerCase();
    const mimeType = EXTENSIONS.get(extension);
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value || []);
    if (!mimeType || bytes.length === 0 || bytes.length > MAX_SOUND_BYTES ||
        !isAudioFile(bytes, extension)) {
      throw new TypeError('Upload a valid MP3, OGG, or WAV file up to 5 MB.');
    }
    const id = crypto.randomUUID();
    const paths = getSoundPaths(id, extension);
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(paths.audio, bytes, { flag: 'wx' });
    try {
      await fs.writeFile(paths.metadata, JSON.stringify({
        id,
        name: displayName,
        extension
      }), { flag: 'wx' });
    } catch (error) {
      await fs.unlink(paths.audio).catch((cleanupError) => {
        if (cleanupError.code !== 'ENOENT') throw cleanupError;
      });
      throw error;
    }
    return { id, name: displayName };
  }

  async function read(id) {
    const metadata = await readMetadata(id);
    if (!metadata) return null;
    const paths = getSoundPaths(id, metadata.extension);
    const bytes = await fs.readFile(paths.audio);
    return {
      id,
      name: metadata.name,
      mimeType: EXTENSIONS.get(metadata.extension),
      dataUrl: `data:${EXTENSIONS.get(metadata.extension)};base64,${bytes.toString('base64')}`
    };
  }

  async function getSelectedId() {
    let selection;
    try {
      selection = JSON.parse(await fs.readFile(selectionPath, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return DEFAULT_SOUND_ID;
      if (error instanceof SyntaxError) {
        throw new Error('The saved notification sound choice is invalid.');
      }
      throw error;
    }
    if (!selection || typeof selection.id !== 'string') {
      throw new Error('The saved notification sound choice is invalid.');
    }
    if (BUILT_IN_SOUND_IDS.includes(selection.id)) return selection.id;
    return await readMetadata(selection.id) ? selection.id : DEFAULT_SOUND_ID;
  }

  async function setSelectedId(id) {
    if (!BUILT_IN_SOUND_IDS.includes(id) && !await readMetadata(id)) {
      throw new TypeError('Choose an available notification sound.');
    }
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(selectionPath, JSON.stringify({ id }), 'utf8');
    return id;
  }

  async function remove(id) {
    const metadata = await readMetadata(id);
    if (!metadata) return false;
    const paths = getSoundPaths(id, metadata.extension);
    const selectedId = await getSelectedId();
    await Promise.all([
      fs.unlink(paths.audio).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      }),
      fs.unlink(paths.metadata)
    ]);
    if (selectedId === id) await setSelectedId(DEFAULT_SOUND_ID);
    return true;
  }

  return { getSelectedId, list, read, remove, save, setSelectedId };
}

module.exports = {
  BUILT_IN_SOUND_IDS,
  DEFAULT_SOUND_ID,
  MAX_SOUND_BYTES,
  createNotificationSoundStore
};
