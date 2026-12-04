'use strict';

const BINGO_TEST_PROMPT_COUNT = 100;

function createBingoTestPrompts() {
  return Array.from({ length: BINGO_TEST_PROMPT_COUNT }, (_, index) => {
    const number = index + 1;
    return {
      normalizedText: `prompt-${number}`,
      text: `Prompt ${number}`,
      active: true
    };
  });
}

async function seedBingoTestPromptsIfMissing(collection) {
  if (!collection || typeof collection.find !== 'function' ||
      typeof collection.insertMany !== 'function') {
    throw new TypeError('A Bingo prompt collection is required to seed test prompts.');
  }

  const prompts = createBingoTestPrompts();
  const normalizedTexts = prompts.map((prompt) => prompt.normalizedText);
  const existing = await collection.find({
    normalizedText: { $in: normalizedTexts }
  }).toArray();
  const existingNormalizedTexts = new Set(existing.map((prompt) => prompt.normalizedText));
  const missing = prompts.filter((prompt) => !existingNormalizedTexts.has(prompt.normalizedText));
  if (!missing.length) return { insertedCount: 0 };

  try {
    const result = await collection.insertMany(missing, { ordered: false });
    return { insertedCount: result.insertedCount };
  } catch (error) {
    const onlyDuplicateKeyErrors = error.code === 11000 ||
      (Array.isArray(error.writeErrors) && error.writeErrors.length > 0 &&
        error.writeErrors.every((writeError) => writeError.code === 11000));
    if (!onlyDuplicateKeyErrors) throw error;

    const afterInsert = await collection.find({
      normalizedText: { $in: normalizedTexts }
    }).toArray();
    const afterInsertNormalizedTexts = new Set(
      afterInsert.map((prompt) => prompt.normalizedText)
    );
    if (prompts.every((prompt) => afterInsertNormalizedTexts.has(prompt.normalizedText))) {
      return { insertedCount: 0 };
    }
    throw error;
  }
}

module.exports = {
  BINGO_TEST_PROMPT_COUNT,
  createBingoTestPrompts,
  seedBingoTestPromptsIfMissing
};
