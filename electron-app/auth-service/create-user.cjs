const readline = require('node:readline/promises');
const { stdin, stdout } = require('node:process');
const { MongoClient } = require('mongodb');
const bcrypt = require('bcryptjs');
const { getTeamAccountsCollection } = require('./team-account-collection.cjs');

async function readHiddenInput(input, output, prompt) {
  if (!input.isTTY || typeof input.setRawMode !== 'function') {
    throw new Error('Run account creation in an interactive terminal to enter the password securely.');
  }
  output.write(prompt);
  return new Promise((resolve, reject) => {
    let value = '';
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      input.removeListener('data', onData);
      input.setRawMode(false);
      input.pause();
      output.write('\n');
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk) => {
      for (const character of chunk.toString('utf8')) {
        if (character === '\u0003') {
          finish(new Error('Password entry cancelled.'));
          return;
        }
        if (character === '\r' || character === '\n') {
          finish();
          return;
        }
        if (character === '\u0008' || character === '\u007f') {
          value = Array.from(value).slice(0, -1).join('');
        } else if (character >= ' ' && character <= '~') {
          value += character;
        }
      }
    };
    input.setRawMode(true);
    input.resume();
    input.on('data', onData);
  });
}

async function promptForTemporaryPassword(input = stdin, output = stdout) {
  const password = await readHiddenInput(input, output, 'Temporary password (hidden): ');
  if (password.length < 12 || Buffer.byteLength(password, 'utf8') > 72) {
    throw new Error('Use a temporary password of at least 12 characters and no more than 72 bytes.');
  }
  const confirmation = await readHiddenInput(input, output, 'Confirm temporary password: ');
  if (password !== confirmation) throw new Error('The temporary passwords do not match.');
  return password;
}

async function main() {
  const { MONGO_URI, MONGODB_ADMIN } = process.env;
  if (!MONGO_URI || !MONGODB_ADMIN) throw new Error('Set MONGO_URI and MONGODB_ADMIN.');
  const rl = readline.createInterface({ input: stdin, output: stdout });
  let username;
  try {
    username = (process.argv[2] || await rl.question('Username: ')).trim().toLowerCase();
  } finally {
    rl.close();
  }
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(username)) throw new Error('Username is invalid.');
  const password = await promptForTemporaryPassword();
  const client = new MongoClient(MONGO_URI);
  try {
    await client.connect();
    const teamAccounts = await getTeamAccountsCollection(client.db(MONGODB_ADMIN));
    await teamAccounts.insertOne({
      username,
      passwordHash: await bcrypt.hash(password, 12),
      active: true,
      tokenVersion: 0,
      mustChangePassword: true,
      createdAt: new Date()
    });
    console.log(`Created ${username}. The user must change the temporary password at first sign-in.`);
  } finally {
    await client.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Account creation failed:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { main, promptForTemporaryPassword, readHiddenInput };
