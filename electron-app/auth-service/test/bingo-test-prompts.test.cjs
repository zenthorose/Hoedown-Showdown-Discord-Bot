'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  BINGO_TEST_PROMPT_COUNT,
  seedBingoTestPromptsIfMissing
} = require('../bingo-test-prompts.cjs');

class PromptCollection {
  constructor(documents = []) {
    this.documents = documents;
  }

  find(filter) {
    const values = filter.normalizedText.$in;
    return {
      toArray: async () => this.documents.filter((document) =>
        values.includes(document.normalizedText))
    };
  }

  async insertMany(documents) {
    this.documents.push(...documents);
    return { insertedCount: documents.length };
  }
}

test('seeds 100 active Bingo test prompts once when the collection is empty', async () => {
  const collection = new PromptCollection();
  const firstSeed = await seedBingoTestPromptsIfMissing(collection);
  assert.equal(firstSeed.insertedCount, BINGO_TEST_PROMPT_COUNT);
  assert.equal(collection.documents.length, BINGO_TEST_PROMPT_COUNT);
  assert.ok(collection.documents.every((prompt) => prompt.active === true));
  assert.equal(collection.documents[0].text, 'Prompt 1');
  assert.equal(collection.documents.at(-1).text, 'Prompt 100');

  const secondSeed = await seedBingoTestPromptsIfMissing(collection);
  assert.equal(secondSeed.insertedCount, 0);
  assert.equal(collection.documents.length, BINGO_TEST_PROMPT_COUNT);
});

test('adds only missing test prompts and preserves existing prompt documents', async () => {
  const existingPrompt = {
    normalizedText: 'prompt-1',
    text: 'Keep my existing prompt',
    active: false
  };
  const collection = new PromptCollection([existingPrompt]);

  const firstSeed = await seedBingoTestPromptsIfMissing(collection);
  assert.equal(firstSeed.insertedCount, BINGO_TEST_PROMPT_COUNT - 1);
  assert.equal(collection.documents.length, BINGO_TEST_PROMPT_COUNT);
  assert.equal(collection.documents[0], existingPrompt);
  assert.equal(collection.documents[0].text, 'Keep my existing prompt');
  assert.equal(collection.documents.filter((prompt) => prompt.active).length, 99);
  assert.equal(collection.documents.find((prompt) => prompt.normalizedText === 'prompt-100').text, 'Prompt 100');

  const secondSeed = await seedBingoTestPromptsIfMissing(collection);
  assert.equal(secondSeed.insertedCount, 0);
  assert.equal(collection.documents.length, BINGO_TEST_PROMPT_COUNT);
});
