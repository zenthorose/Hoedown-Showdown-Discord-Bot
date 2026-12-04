'use strict';

const BINGO_PROMPT_COUNT = 24;
const BINGO_FREE_INDEX = 12;

const bingoLines = [
  ...Array.from({ length: 5 }, (_, row) =>
    Array.from({ length: 5 }, (_, column) => row * 5 + column)),
  ...Array.from({ length: 5 }, (_, column) =>
    Array.from({ length: 5 }, (_, row) => row * 5 + column)),
  Array.from({ length: 5 }, (_, index) => index * 6),
  Array.from({ length: 5 }, (_, index) => (index + 1) * 4)
];

function createBingoCard(prompts, randomInt = (max) => Math.floor(Math.random() * max)) {
  if (!Array.isArray(prompts) || prompts.length !== BINGO_PROMPT_COUNT ||
      prompts.some((prompt) => typeof prompt !== 'string' || !prompt.trim())) {
    throw new TypeError(`A Bingo card requires ${BINGO_PROMPT_COUNT} non-empty prompts.`);
  }
  const shuffled = [...prompts];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = randomInt(index + 1);
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  const cells = [];
  let promptIndex = 0;
  for (let index = 0; index < 25; index += 1) {
    cells.push(index === BINGO_FREE_INDEX ? 'FREE' : shuffled[promptIndex++]);
  }
  const marks = Array(25).fill(false);
  marks[BINGO_FREE_INDEX] = true;
  return { cells, marks };
}

function findBingoLine(marks) {
  if (!Array.isArray(marks) || marks.length !== 25 ||
      marks.some((mark) => typeof mark !== 'boolean')) {
    throw new TypeError('Bingo marks must contain 25 boolean values.');
  }
  return bingoLines.find((line) => line.every((cell) => marks[cell])) || null;
}

module.exports = {
  BINGO_FREE_INDEX,
  BINGO_PROMPT_COUNT,
  createBingoCard,
  findBingoLine
};
