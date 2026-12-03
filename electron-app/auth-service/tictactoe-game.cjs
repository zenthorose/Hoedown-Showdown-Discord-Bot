const LOBBY_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const WINNING_LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6]
];

function createTicTacToeLobbyCode(randomInt) {
  return Array.from({ length: 6 }, () =>
    LOBBY_CODE_ALPHABET[randomInt(LOBBY_CODE_ALPHABET.length)]).join('');
}

function evaluateTicTacToeBoard(board) {
  for (const line of WINNING_LINES) {
    const mark = board[line[0]];
    if (mark && mark === board[line[1]] && mark === board[line[2]]) {
      return { status: 'finished', winner: mark, winningLine: line };
    }
  }
  if (board.every(Boolean)) {
    return { status: 'finished', winner: null, winningLine: [] };
  }
  return { status: 'playing', winner: null, winningLine: [] };
}

function serializeTicTacToeLobby(lobby, accountId) {
  const memberId = String(accountId);
  return {
    code: lobby.code,
    status: lobby.status,
    board: lobby.board,
    currentTurn: lobby.status === 'playing' ? lobby.currentTurn : null,
    winner: lobby.winner || null,
    winningLine: Array.isArray(lobby.winningLine) ? lobby.winningLine : [],
    version: lobby.version,
    createdAt: new Date(lobby.createdAt).toISOString(),
    updatedAt: new Date(lobby.updatedAt).toISOString(),
    expiresAt: new Date(lobby.expiresAt).toISOString(),
    participants: lobby.participants.map((participant) => ({
      username: participant.username,
      role: participant.role,
      mark: participant.mark || null,
      isYou: String(participant.accountId) === memberId,
      isHost: String(lobby.hostAccountId) === String(participant.accountId)
    }))
  };
}

function prepareTicTacToeLobbyLeave(lobby, accountId) {
  const memberId = String(accountId);
  const departing = lobby.participants.find((participant) =>
    String(participant.accountId) === memberId);
  if (!departing) return null;

  const participants = lobby.participants.filter((participant) =>
    String(participant.accountId) !== memberId);
  if (!participants.length) return { empty: true };

  const update = {
    participants,
    hostAccountId: String(lobby.hostAccountId) === memberId
      ? participants[0].accountId
      : lobby.hostAccountId
  };

  if (departing.role === 'player') {
    const currentPlayers = participants.filter((participant) => participant.role === 'player');
    const spectator = participants.find((participant) => participant.role === 'spectator');
    if (currentPlayers.length < 2 && spectator) {
      const currentMarks = new Set(currentPlayers.map((participant) => participant.mark));
      spectator.role = 'player';
      spectator.mark = ['X', 'O'].find((mark) => !currentMarks.has(mark));
    }
    const playerCount = participants.filter((participant) => participant.role === 'player').length;
    Object.assign(update, {
      board: Array(9).fill(null),
      currentTurn: 'X',
      status: playerCount === 2 ? 'playing' : 'waiting',
      winner: null,
      winningLine: []
    });
  }

  return update;
}

module.exports = {
  createTicTacToeLobbyCode,
  evaluateTicTacToeBoard,
  prepareTicTacToeLobbyLeave,
  serializeTicTacToeLobby
};
