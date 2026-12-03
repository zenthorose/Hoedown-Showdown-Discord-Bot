const assert = require('node:assert/strict');
const test = require('node:test');
const {
  createTicTacToeLobbyCode,
  evaluateTicTacToeBoard,
  prepareTicTacToeLobbyLeave,
  prepareTicTacToeLobbyRoleChange,
  prepareTicTacToeLobbyReset,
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

test('participants can claim open roles and changing roles resets the game', () => {
  const lobby = {
    board: ['X', 'O', null, null, null, null, null, null, null],
    currentTurn: 'X',
    status: 'waiting',
    winner: null,
    winningLine: [],
    participants: [
      { accountId: 'spectator-one', role: 'spectator', mark: null },
      { accountId: 'spectator-two', role: 'spectator', mark: null },
      { accountId: 'spectator-three', role: 'spectator', mark: null }
    ]
  };
  const x = prepareTicTacToeLobbyRoleChange(lobby, 'spectator-one', 'X');
  assert.equal(x.status, 'waiting');
  assert.equal(x.participants[0].role, 'player');
  assert.equal(x.participants[0].mark, 'X');
  assert.equal(x.currentTurn, null);
  assert.deepEqual(x.board, Array(9).fill(null));

  const twoPlayers = prepareTicTacToeLobbyRoleChange({
    ...lobby,
    participants: x.participants
  }, 'spectator-two', 'O');
  assert.equal(twoPlayers.status, 'playing');
  assert.equal(twoPlayers.currentTurn, 'X');
  assert.equal(twoPlayers.participants[1].mark, 'O');
  assert.equal(prepareTicTacToeLobbyRoleChange(twoPlayers, 'spectator-three', 'X'), null);

  const leavePlayerSpot = prepareTicTacToeLobbyRoleChange(twoPlayers, 'spectator-one', 'spectator');
  assert.equal(leavePlayerSpot.status, 'waiting');
  assert.equal(leavePlayerSpot.currentTurn, null);
  assert.equal(leavePlayerSpot.participants[0].mark, null);
  assert.equal(leavePlayerSpot.participants[2].role, 'spectator');

  assert.equal(prepareTicTacToeLobbyRoleChange(lobby, 'spectator-one', 'spectator'), null);
  assert.equal(prepareTicTacToeLobbyRoleChange(lobby, 'outsider', 'X'), null);
  assert.equal(prepareTicTacToeLobbyRoleChange(lobby, 'spectator-one', 'invalid'), null);
});

test('leaving removes an empty lobby and does not promote spectators to player roles', () => {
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
  assert.equal(result.status, 'waiting');
  assert.equal(result.currentTurn, null);
  assert.deepEqual(result.board, Array(9).fill(null));
  assert.equal(result.participants.find((participant) => participant.accountId === 'spectator').role, 'spectator');
  assert.equal(result.participants.find((participant) => participant.accountId === 'spectator').mark, null);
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
    participants: [{
      accountId: 'player-x',
      username: 'Player X',
      avatarUrl: 'https://cdn.discordapp.com/avatars/123456789012345678/avatar.png',
      role: 'player',
      mark: 'X'
    }]
  };
  const response = serializeTicTacToeLobby(lobby, 'player-x');
  assert.equal(response.participants[0].isYou, true);
  assert.equal(response.participants[0].avatarUrl, lobby.participants[0].avatarUrl);
  assert.equal(Object.hasOwn(response.participants[0], 'accountId'), false);
});
