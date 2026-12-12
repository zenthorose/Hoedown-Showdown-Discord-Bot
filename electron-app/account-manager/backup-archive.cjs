const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');
const { open } = require('node:fs/promises');
const { Transform } = require('node:stream');

const ARCHIVE_MAGIC = Buffer.from('HDSDBK01', 'ascii');
const ARCHIVE_IV_BYTES = 12;
const ARCHIVE_TAG_BYTES = 16;
const ARCHIVE_HEADER_BYTES = ARCHIVE_MAGIC.length + ARCHIVE_IV_BYTES;
const ARCHIVE_CONTENT_OVERHEAD = ARCHIVE_HEADER_BYTES + ARCHIVE_TAG_BYTES;

function generateRecoveryKey() {
  return randomBytes(32).toString('base64url');
}

function isValidRecoveryKey(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) return false;
  const key = Buffer.from(value, 'base64url');
  return key.length === 32 && key.toString('base64url') === value;
}

function recoveryKeyBuffer(value) {
  if (!isValidRecoveryKey(value)) {
    throw new TypeError('Enter the 43-character recovery key for this database export.');
  }
  return Buffer.from(value, 'base64url');
}

function createArchiveEncryptionTransform(recoveryKey) {
  const key = recoveryKeyBuffer(recoveryKey);
  const iv = randomBytes(ARCHIVE_IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(ARCHIVE_MAGIC);
  let headerWritten = false;

  return new Transform({
    transform(chunk, encoding, callback) {
      try {
        if (!headerWritten) {
          this.push(ARCHIVE_MAGIC);
          this.push(iv);
          headerWritten = true;
        }
        const encrypted = cipher.update(chunk);
        if (encrypted.length) this.push(encrypted);
        callback();
      } catch (error) {
        callback(error);
      }
    },
    flush(callback) {
      try {
        if (!headerWritten) {
          this.push(ARCHIVE_MAGIC);
          this.push(iv);
        }
        const final = cipher.final();
        if (final.length) this.push(final);
        this.push(cipher.getAuthTag());
        callback();
      } catch (error) {
        callback(error);
      }
    },
    destroy(error, callback) {
      key.fill(0);
      callback(error);
    }
  });
}

function createArchiveDecryptionTransform(recoveryKey) {
  const key = recoveryKeyBuffer(recoveryKey);
  let header = Buffer.alloc(0);
  let trailing = Buffer.alloc(0);
  let decipher = null;

  return new Transform({
    transform(chunk, encoding, callback) {
      try {
        let ciphertext = chunk;
        if (!decipher) {
          header = Buffer.concat([header, chunk]);
          if (header.length < ARCHIVE_HEADER_BYTES) {
            callback();
            return;
          }
          if (!header.subarray(0, ARCHIVE_MAGIC.length).equals(ARCHIVE_MAGIC)) {
            throw new Error('The selected file is not an encrypted Hoedown database export.');
          }
          const iv = header.subarray(ARCHIVE_MAGIC.length, ARCHIVE_HEADER_BYTES);
          decipher = createDecipheriv('aes-256-gcm', key, iv);
          decipher.setAAD(ARCHIVE_MAGIC);
          ciphertext = header.subarray(ARCHIVE_HEADER_BYTES);
          header = Buffer.alloc(0);
        }

        const combined = Buffer.concat([trailing, ciphertext]);
        if (combined.length > ARCHIVE_TAG_BYTES) {
          const ciphertextLength = combined.length - ARCHIVE_TAG_BYTES;
          const plaintext = decipher.update(combined.subarray(0, ciphertextLength));
          if (plaintext.length) this.push(plaintext);
          trailing = Buffer.from(combined.subarray(ciphertextLength));
        } else {
          trailing = combined;
        }
        callback();
      } catch (error) {
        callback(error);
      }
    },
    flush(callback) {
      try {
        if (!decipher || header.length || trailing.length !== ARCHIVE_TAG_BYTES) {
          throw new Error('The encrypted database export is incomplete or invalid.');
        }
        decipher.setAuthTag(trailing);
        const final = decipher.final();
        if (final.length) this.push(final);
        callback();
      } catch (error) {
        callback(error);
      }
    },
    destroy(error, callback) {
      key.fill(0);
      callback(error);
    }
  });
}

async function detectDatabaseArchiveFormat(filePath) {
  const file = await open(filePath, 'r');
  try {
    const header = Buffer.alloc(ARCHIVE_MAGIC.length);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    if (bytesRead >= ARCHIVE_MAGIC.length &&
        header.subarray(0, ARCHIVE_MAGIC.length).equals(ARCHIVE_MAGIC)) {
      return 'encrypted';
    }
    if (bytesRead >= 2 && header[0] === 0x1f && header[1] === 0x8b) return 'legacy';
    throw new Error('Choose an encrypted Hoedown export or a legacy gzip database export.');
  } finally {
    await file.close();
  }
}

module.exports = {
  ARCHIVE_CONTENT_OVERHEAD,
  createArchiveDecryptionTransform,
  createArchiveEncryptionTransform,
  detectDatabaseArchiveFormat,
  generateRecoveryKey,
  isValidRecoveryKey
};
