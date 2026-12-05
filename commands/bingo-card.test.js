const assert = require('node:assert/strict');
const test = require('node:test');
const command = require('./bingo-card');

function createInteraction(suggestion) {
  const responses = [];
  return {
    responses,
    user: { id: '123456789012345678', username: 'test-member' },
    guildId: '234567890123456789',
    options: {
      getString(name, required) {
        assert.equal(name, 'suggestion');
        assert.equal(required, true);
        return suggestion;
      }
    },
    async deferReply(options) {
      responses.push({ type: 'defer', options });
    },
    async editReply(content) {
      responses.push({ type: 'edit', content });
    },
    async reply(options) {
      responses.push({ type: 'reply', options });
    }
  };
}

test('exposes an unrestricted command with one required suggestion input', () => {
  const data = command.data.toJSON();
  assert.equal(data.name, 'bingo-card');
  assert.equal(
    data.description,
    'Submit a suggestion for a Custom Bingo card (Do one suggestion at a time).'
  );
  assert.equal(data.options.length, 1);
  assert.equal(data.options[0].name, 'suggestion');
  assert.equal(data.options[0].required, true);
  assert.equal(data.default_member_permissions, undefined);
});

test('saves a trimmed Bingo suggestion and acknowledges it privately', async () => {
  const interaction = createInteraction('  Someone brings snacks  ');
  let inserted;
  let collectionName;

  await command.executeBingoCardCommand(interaction, {
    async connectGamesDatabase() {
      return {
        collection(name) {
          collectionName = name;
          return {
            async insertOne(document) {
              inserted = document;
            }
          };
        }
      };
    }
  });

  assert.equal(collectionName, 'BingoCardSuggestions');
  assert.equal(inserted.suggestion, 'Someone brings snacks');
  assert.deepEqual(inserted.submittedBy, {
    discordId: '123456789012345678',
    username: 'test-member'
  });
  assert.equal(inserted.guildId, '234567890123456789');
  assert.ok(inserted.submittedAt instanceof Date);
  assert.equal(interaction.responses[0].type, 'defer');
  assert.equal(interaction.responses[0].options.flags, 64);
  assert.equal(
    interaction.responses.at(-1).content,
    'Thanks! Your Bingo card suggestion has been submitted.'
  );
});

test('rejects whitespace-only suggestions without writing to MongoDB', async () => {
  const interaction = createInteraction('   ');
  let databaseAccessed = false;

  await command.executeBingoCardCommand(interaction, {
    async connectGamesDatabase() {
      databaseAccessed = true;
      throw new Error('The database should not be accessed.');
    }
  });

  assert.equal(databaseAccessed, false);
  assert.equal(interaction.responses.length, 1);
  assert.equal(interaction.responses[0].type, 'reply');
  assert.equal(interaction.responses[0].options.flags, 64);
});

test('reports MongoDB write failures without claiming the suggestion was saved', async () => {
  const interaction = createInteraction('A fun Bingo prompt');
  const originalError = console.error;
  console.error = () => {};
  try {
    await command.executeBingoCardCommand(interaction, {
      async connectGamesDatabase() {
        return {
          collection() {
            return {
              async insertOne() {
                throw new Error('database unavailable');
              }
            };
          }
        };
      }
    });
  } finally {
    console.error = originalError;
  }

  assert.equal(
    interaction.responses.at(-1).content,
    'Could not save your suggestion right now. Please try again later.'
  );
});
