const assert = require('node:assert/strict');
const test = require('node:test');
const {
  createTicTacToeLobbyCode,
  evaluateTicTacToeBoard,
  prepareTicTacToeLobbyLeave,
  prepareTicTacToeLobbyReset,
  prepareTicTacToeLobbyRoleSwap,
  serializeTicTacToeLobby
} = require('../tictactoe-game.cjs');

test('Tic-Tac-Toe detects wins, draws, and games still in progress', () => {
  assert.deepEqual(evaluateTicTacToeBoard(['X', 'X', 'X', 'O', 'O', null, null, null, null]), {
    status: 'finished',
    winner: 'X',
    winningLine: [0, 1, 2]
  });
  assert.deepEqual(evaluateTicTacToeBoard(['X', 'O', 'X', 'X', 'O', 'O', 'O', 'X', 'X']), {
    status: 'finished',
    winner: null,
    winningLine: []
  });
  assert.equal(evaluateTicTacToeBoard(['X', 'O', null, null, null, null, null, null, null]).status, 'playing');
});

test('lobby codes use six unambiguous characters', () => {
  const code = createTicTacToeLobbyCode((maximum) => maximum - 1);
  assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(code.length, 6);
});

test('finished games reset to a clean board and active games cannot be reset', () => {
  const lobby = {
    board: ['X', 'X', 'X', 'O', 'O', null, null, null, null],
    currentTurn: null,
    status: 'finished',
    winner: 'X',
    winningLine: [0, 1, 2]
  };
  assert.deepEqual(prepareTicTacToeLobbyReset(lobby), {
    board: Array(9).fill(null),
    currentTurn: 'X',
    status: 'playing',
    winner: null,
    winningLine: []
  });
  assert.equal(prepareTicTacToeLobbyReset({ ...lobby, status: 'playing' }), null);
});

test('swapping player and spectator roles resets the board and preserves the player mark', () => {
  const lobby = {
    board: ['X', 'O', null, null, null, null, null, null, null],
    currentTurn: 'X',
    status: 'playing',
    winner: null,
    winningLine: [],
    participants: [
      { accountId: 'player-x', role: 'player', mark: 'X' },
      { accountId: 'player-o', role: 'player', mark: 'O' },
      { accountId: 'spectator', role: 'spectator', mark: null }
    ]
  };
  const swapped = prepareTicTacToeLobbyRoleSwap(lobby, 'player-x', null);
  assert.equal(swapped.status, 'playing');
  assert.equal(swapped.currentTurn, 'X');
  assert.deepEqual(swapped.board, Array(9).fill(null));
  assert.deepEqual(swapped.participants.map(({ accountId, role, mark }) =>
    ({ accountId, role, mark })), [
    { accountId: 'player-x', role: 'spectator', mark: null },
    { accountId: 'player-o', role: 'player', mark: 'O' },
    { accountId: 'spectator', role: 'player', mark: 'X' }
  ]);
  assert.equal(prepareTicTacToeLobbyRoleSwap(lobby, 'outsider', 'X'), null);
  assert.equal(prepareTicTacToeLobbyRoleSwap(lobby, 'spectator', null), null);
});

test('leaving removes an empty lobby and resets or fills an abandoned player seat', () => {
  const accountId = 'player-x';
  const onlyPlayer = {
    hostAccountId: accountId,
    participants: [{ accountId, role: 'player', mark: 'X' }]
  };
  assert.deepEqual(prepareTicTacToeLobbyLeave(onlyPlayer, accountId), { empty: true });

  const lobby = {
    hostAccountId: accountId,
    board: ['X', null, null, null, null, null, null, null, null],
    currentTurn: 'O',
    status: 'playing',
    winner: null,
    winningLine: [],
    participants: [
      { accountId, username: 'Player X', role: 'player', mark: 'X' },
      { accountId: 'player-o', username: 'Player O', role: 'player', mark: 'O' },
      { accountId: 'spectator', username: 'Spectator', role: 'spectator', mark: null }
    ]
  };
  const result = prepareTicTacToeLobbyLeave(lobby, accountId);
  assert.equal(result.hostAccountId, 'player-o');
  assert.equal(result.status, 'playing');
  assert.deepEqual(result.board, Array(9).fill(null));
  assert.equal(result.participants.find((participant) => participant.accountId === 'spectator').mark, 'X');
});

test('lobby serialization exposes roles without account IDs', () => {
  const lobby = {
    code: 'ABC234',
    status: 'waiting',
    board: Array(9).fill(null),
    currentTurn: 'X',
    winner: null,
    winningLine: [],
    version: 1,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    expiresAt: new Date('2026-01-02T00:00:00.000Z'),
    hostAccountId: 'player-x',
    participants: [{ accountId: 'player-x', username: 'Player X', role: 'player', mark: 'X' }]
  };
  const response = serializeTicTacToeLobby(lobby, 'player-x');
  assert.equal(response.participants[0].isYou, true);
  assert.equal(Object.hasOwn(response.participants[0], 'accountId'), false);
});
