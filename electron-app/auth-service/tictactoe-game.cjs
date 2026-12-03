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
      avatarUrl: typeof participant.avatarUrl === 'string' &&
        /^https:\/\/cdn\.discordapp\.com\//.test(participant.avatarUrl)
        ? participant.avatarUrl
        : '',
      role: participant.role,
      mark: participant.mark || null,
      isYou: String(participant.accountId) === memberId,
      isHost: String(lobby.hostAccountId) === String(participant.accountId)
    }))
  };
}

function prepareTicTacToeLobbyReset(lobby) {
  if (lobby.status !== 'finished') return null;
  return {
    board: Array(9).fill(null),
    currentTurn: 'X',
    status: 'playing',
    winner: null,
    winningLine: []
  };
}

function prepareTicTacToeLobbyRoleChange(lobby, accountId, role) {
  if (role !== 'X' && role !== 'O' && role !== 'spectator') return null;
  const memberId = String(accountId);
  const participant = lobby.participants.find((entry) => String(entry.accountId) === memberId);
  if (!participant) return null;

  const isSameRole = role === 'spectator'
    ? participant.role === 'spectator'
    : participant.role === 'player' && participant.mark === role;
  if (isSameRole) return null;
  if (role === 'spectator' &&
      lobby.participants.filter((entry) => entry.role === 'spectator').length >= 3) return null;
  if (role !== 'spectator' && lobby.participants.some((entry) =>
    String(entry.accountId) !== memberId && entry.role === 'player' && entry.mark === role)) return null;

  const participants = lobby.participants.map((entry) => ({ ...entry }));
  const updatedParticipant = participants.find((entry) => String(entry.accountId) === memberId);
  updatedParticipant.role = role === 'spectator' ? 'spectator' : 'player';
  updatedParticipant.mark = role === 'spectator' ? null : role;

  const playerCount = participants.filter((entry) => entry.role === 'player').length;
  return {
    participants,
    board: Array(9).fill(null),
    currentTurn: playerCount === 2 ? 'X' : null,
    status: playerCount === 2 ? 'playing' : 'waiting',
    winner: null,
    winningLine: []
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
    const playerCount = participants.filter((participant) => participant.role === 'player').length;
    Object.assign(update, {
      board: Array(9).fill(null),
      currentTurn: playerCount === 2 ? 'X' : null,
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
  prepareTicTacToeLobbyRoleChange,
  prepareTicTacToeLobbyReset,
  serializeTicTacToeLobby
};
