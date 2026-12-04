const FILES = 'abcdefgh';
export const STANDARD_VALUES = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
const KNIGHT_OFFSETS = [
  [1, 2], [2, 1], [2, -1], [1, -2],
  [-1, -2], [-2, -1], [-2, 1], [-1, 2],
];
const KING_OFFSETS = [
  [1, 0], [1, 1], [0, 1], [-1, 1],
  [-1, 0], [-1, -1], [0, -1], [1, -1],
];
const ROOK_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const BISHOP_DIRS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const QUEEN_DIRS = [...ROOK_DIRS, ...BISHOP_DIRS];

export const PIECE_LETTERS = {
  p: 'Pawn', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen', k: 'King', c: 'Custom',
};

export function squareName(index) {
  if (index < 0 || index > 63) return '';
  return `${FILES[index % 8]}${Math.floor(index / 8) + 1}`;
}

export function squareIndex(name) {
  const file = FILES.indexOf(String(name || '').toLowerCase()[0]);
  const rank = Number(String(name || '')[1]) - 1;
  if (file < 0 || rank < 0 || rank > 7) return -1;
  return rank * 8 + file;
}

export function oppositeColor(color) {
  return color === 'w' ? 'b' : 'w';
}

export function createEmptyBoard() {
  return Array(64).fill(null);
}

export function createStandardBoard() {
  const board = createEmptyBoard();
  const back = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
  for (let file = 0; file < 8; file += 1) {
    board[file] = { color: 'w', type: back[file] };
    board[8 + file] = { color: 'w', type: 'p' };
    board[48 + file] = { color: 'b', type: 'p' };
    board[56 + file] = { color: 'b', type: back[file] };
  }
  return board;
}

export function clonePiece(piece) {
  return piece ? { ...piece } : null;
}

export function cloneBoard(board) {
  return board.map(clonePiece);
}

function targetIndex(from, dx, dy) {
  const file = (from % 8) + dx;
  const rank = Math.floor(from / 8) + dy;
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return -1;
  return rank * 8 + file;
}

function isStraight(dx, dy) {
  return dx === 0 || dy === 0 || Math.abs(dx) === Math.abs(dy);
}

function pathClear(board, from, dx, dy) {
  const stepX = Math.sign(dx);
  const stepY = Math.sign(dy);
  let file = (from % 8) + stepX;
  let rank = Math.floor(from / 8) + stepY;
  const targetFile = (from % 8) + dx;
  const targetRank = Math.floor(from / 8) + dy;
  while (file !== targetFile || rank !== targetRank) {
    if (file < 0 || file > 7 || rank < 0 || rank > 7) return false;
    if (board[rank * 8 + file]) return false;
    file += stepX;
    rank += stepY;
  }
  return true;
}

function customDefinition(piece, definitions) {
  return piece?.type === 'c' && piece.customId ? definitions?.[piece.customId] || null : null;
}

export class CustomGame {
  constructor(board, turn = 'w', definitions = {}) {
    this.board = cloneBoard(board);
    this.turn = turn === 'b' ? 'b' : 'w';
    this.definitions = definitions || {};
    this.history = [];
    this.lastMove = null;
  }

  pieceAt(index) {
    return this.board[index] || null;
  }

  findKings(color) {
    const kings = [];
    for (let index = 0; index < this.board.length; index += 1) {
      const piece = this.board[index];
      if (piece && piece.color === color && piece.type === 'k') kings.push(index);
    }
    return kings;
  }

  findKing(color) {
    return this.findKings(color)[0] ?? -1;
  }

  pieceCount(color) {
    return this.board.reduce((count, piece) => count + (piece && piece.color === color ? 1 : 0), 0);
  }

  isStraightTarget(dx, dy) {
    return isStraight(dx, dy);
  }

  #customTargets(index, piece) {
    const def = customDefinition(piece, this.definitions);
    if (!def) return [];
    const targets = [];
    for (const [dx, dy] of def.pattern || []) {
      if (!Number.isInteger(dx) || !Number.isInteger(dy) || (!dx && !dy)) continue;
      const target = targetIndex(index, dx, dy);
      if (target < 0) continue;
      const distance = Math.max(Math.abs(dx), Math.abs(dy));
      if (!def.canJump) {
        if (!isStraight(dx, dy) && distance > 1) continue;
        if (distance > 1 && !pathClear(this.board, index, dx, dy)) continue;
      }
      targets.push({ target, dx, dy });
    }
    return targets;
  }

  #attackSquares(index, piece) {
    if (!piece) return [];
    const squares = [];
    const add = (target) => {
      if (target >= 0) squares.push(target);
    };
    if (piece.type === 'p') {
      const dir = piece.color === 'w' ? 1 : -1;
      add(targetIndex(index, -1, dir));
      add(targetIndex(index, 1, dir));
      return squares;
    }
    if (piece.type === 'n') {
      for (const [dx, dy] of KNIGHT_OFFSETS) add(targetIndex(index, dx, dy));
      return squares;
    }
    if (piece.type === 'k') {
      for (const [dx, dy] of KING_OFFSETS) add(targetIndex(index, dx, dy));
      return squares;
    }
    if (piece.type === 'c') {
      for (const { target } of this.#customTargets(index, piece)) add(target);
      return squares;
    }
    const dirs =
      piece.type === 'q' ? QUEEN_DIRS :
      piece.type === 'r' ? ROOK_DIRS :
      piece.type === 'b' ? BISHOP_DIRS : [];
    for (const [dx, dy] of dirs) {
      let file = (index % 8) + dx;
      let rank = Math.floor(index / 8) + dy;
      while (file >= 0 && file <= 7 && rank >= 0 && rank <= 7) {
        const square = rank * 8 + file;
        squares.push(square);
        if (this.board[square]) break;
        file += dx;
        rank += dy;
      }
    }
    return squares;
  }

  isAttacked(square, byColor) {
    if (square < 0) return false;
    for (let index = 0; index < 64; index += 1) {
      const piece = this.board[index];
      if (!piece || piece.color !== byColor) continue;
      if (this.#attackSquares(index, piece).includes(square)) return true;
    }
    return false;
  }

  attackersOf(square, byColor) {
    if (square < 0) return [];
    const attackers = [];
    for (let index = 0; index < 64; index += 1) {
      const piece = this.board[index];
      if (!piece || piece.color !== byColor) continue;
      if (this.#attackSquares(index, piece).includes(square)) {
        attackers.push({ index, piece: { ...piece } });
      }
    }
    return attackers;
  }

  checkingPieces(color = this.turn) {
    const kingIndexes = this.findKings(color);
    const checking = [];
    const seen = new Set();
    for (const kingIndex of kingIndexes) {
      for (const attacker of this.attackersOf(kingIndex, oppositeColor(color))) {
        if (seen.has(attacker.index)) continue;
        seen.add(attacker.index);
        checking.push({ ...attacker, kingIndex });
      }
    }
    return { checking, kingIndexes };
  }

  inCheck(color = this.turn) {
    return this.findKings(color).some((king) => this.isAttacked(king, oppositeColor(color)));
  }

  promotionOptions() {
    const options = [{ type: 'q' }];
    for (const def of Object.values(this.definitions || {})) {
      if (!def?.canPromote || !def?.id) continue;
      options.push({ type: 'c', customId: def.id });
    }
    return options;
  }

  promotionLabel(promotion) {
    if (!promotion) return '';
    if (promotion.type === 'c') return this.definitions?.[promotion.customId]?.name || 'Custom';
    return promotion.type.toUpperCase();
  }

  #pseudoMoves(index) {
    const piece = this.board[index];
    if (!piece || piece.color !== this.turn) return [];
    const moves = [];
    const addTarget = (target, extra = {}) => {
      if (target < 0) return false;
      const targetPiece = this.board[target];
      if (targetPiece && targetPiece.color === piece.color) return false;
      if (targetPiece && targetPiece.type === 'k') return false;
      moves.push({
        from: index,
        to: target,
        piece: piece.type,
        color: piece.color,
        captured: targetPiece ? targetPiece.type : null,
        capturedPiece: targetPiece ? { ...targetPiece } : null,
        ...extra,
      });
      return true;
    };

    if (piece.type === 'p') {
      const dir = piece.color === 'w' ? 1 : -1;
      const startRank = piece.color === 'w' ? 1 : 6;
      const promoteRank = piece.color === 'w' ? 7 : 0;
      const rank = Math.floor(index / 8);
      const one = targetIndex(index, 0, dir);
      if (one >= 0 && !this.board[one]) {
        if (rank + dir === promoteRank) {
          for (const promotion of this.promotionOptions()) addTarget(one, { promotion });
        } else {
          addTarget(one);
        }
        if (rank === startRank) {
          const two = targetIndex(index, 0, dir * 2);
          if (two >= 0 && !this.board[two]) addTarget(two);
        }
      }
      for (const dx of [-1, 1]) {
        const capture = targetIndex(index, dx, dir);
        if (capture >= 0 && this.board[capture] && this.board[capture].color !== piece.color && this.board[capture].type !== 'k') {
          if (rank + dir === promoteRank) {
            for (const promotion of this.promotionOptions()) addTarget(capture, { promotion });
          } else {
            addTarget(capture);
          }
        }
      }
      return moves;
    }

    if (piece.type === 'n' || piece.type === 'k') {
      for (const [dx, dy] of piece.type === 'n' ? KNIGHT_OFFSETS : KING_OFFSETS) {
        addTarget(targetIndex(index, dx, dy));
      }
      return moves;
    }

    if (piece.type === 'c') {
      for (const { target } of this.#customTargets(index, piece)) addTarget(target);
      return moves;
    }

    const dirs =
      piece.type === 'q' ? QUEEN_DIRS :
      piece.type === 'r' ? ROOK_DIRS :
      piece.type === 'b' ? BISHOP_DIRS : [];
    for (const [dx, dy] of dirs) {
      let file = (index % 8) + dx;
      let rank = Math.floor(index / 8) + dy;
      while (file >= 0 && file <= 7 && rank >= 0 && rank <= 7) {
        const target = rank * 8 + file;
        const targetPiece = this.board[target];
        if (targetPiece) {
          if (targetPiece.color !== piece.color && targetPiece.type !== 'k') {
            addTarget(target);
          }
          break;
        }
        addTarget(target);
        file += dx;
        rank += dy;
      }
    }
    return moves;
  }

  #applyOnBoard(board, move) {
    const piece = board[move.from];
    if (!piece) return;
    board[move.from] = null;
    const next = { ...piece };
    if (move.promotion) {
      next.type = move.promotion.type;
      if (move.promotion.type === 'c') next.customId = move.promotion.customId;
      else delete next.customId;
    }
    board[move.to] = next;
  }

  legalMoves() {
    const legal = [];
    for (let index = 0; index < 64; index += 1) {
      const piece = this.board[index];
      if (!piece || piece.color !== this.turn) continue;
      for (const move of this.#pseudoMoves(index)) {
        const test = cloneBoard(this.board);
        this.#applyOnBoard(test, move);
        const kings = test
          .map((entry, index) => (entry && entry.color === this.turn && entry.type === 'k' ? index : -1))
          .filter((index) => index >= 0);
        // A kingless side is never in check, so every pseudo-legal move is
        // legal. It still loses when its final piece is captured.
        if (!kings.length) {
          legal.push(move);
          continue;
        }
        const temp = new CustomGame(test, oppositeColor(this.turn), this.definitions);
        const stillSafe = kings.every((king) => !temp.isAttacked(king, oppositeColor(this.turn)));
        if (stillSafe) legal.push(move);
      }
    }
    return legal;
  }

  movesFrom(index) {
    return this.legalMoves().filter((move) => move.from === index);
  }

  makeMove(move) {
    const legal = this.legalMoves();
    const promotionKey = (promotion) => promotion
      ? `${promotion.type}:${promotion.type === 'c' ? promotion.customId || '' : ''}`
      : '';
    const chosen = legal.find((entry) =>
      entry.from === move.from &&
      entry.to === move.to &&
      promotionKey(entry.promotion) === promotionKey(move.promotion),
    );
    if (!chosen) return null;
    const movingPiece = this.board[chosen.from];
    const label = this.pieceLabel(movingPiece);
    const capture = Boolean(chosen.captured);
    this.#applyOnBoard(this.board, chosen);
    this.lastMove = { from: chosen.from, to: chosen.to, piece: chosen.piece };
    this.turn = oppositeColor(this.turn);
    const eliminated = this.pieceCount(this.turn) === 0;
    const check = !eliminated && this.inCheck(this.turn);
    const replies = eliminated ? [] : this.legalMoves();
    const mate = !eliminated && replies.length === 0 && check;
    const stalemate = !eliminated && replies.length === 0 && !check;
    const promotionSuffix = chosen.promotion ? `=${this.promotionLabel(chosen.promotion)}` : '';
    const notation = `${label} ${squareName(chosen.from)}${capture ? 'x' : '-'}${squareName(chosen.to)}${promotionSuffix}${mate ? '#' : check ? '+' : ''}`;
    const record = {
      ...chosen,
      notation,
      check,
      mate,
      eliminated,
      stalemate,
      color: movingPiece.color,
      pieceName: movingPiece.type === 'c' ? this.definitions[movingPiece.customId]?.name || 'Custom' : PIECE_LETTERS[movingPiece.type],
      moveNumber: Math.floor(this.history.length / 2) + 1,
    };
    this.history.push(record);
    return record;
  }

  pieceLabel(piece) {
    if (!piece) return '?';
    if (piece.type === 'c') {
      const name = this.definitions[piece.customId]?.name || 'C';
      return name.slice(0, 1).toUpperCase() || 'C';
    }
    return piece.type.toUpperCase();
  }

  status() {
    const whitePieces = this.pieceCount('w');
    const blackPieces = this.pieceCount('b');
    if (!whitePieces || !blackPieces) {
      if (!whitePieces && !blackPieces) {
        return { over: true, type: 'elimination', winner: null, text: 'Both armies are gone — draw' };
      }
      const winner = whitePieces ? 'w' : 'b';
      const loser = oppositeColor(winner);
      return {
        over: true,
        type: 'elimination',
        winner,
        text: `${winner === 'w' ? 'White' : 'Black'} wins — ${loser === 'w' ? 'White' : 'Black'} has no pieces left`,
      };
    }
    const check = this.inCheck(this.turn);
    const legal = this.legalMoves();
    if (legal.length === 0) {
      if (check) {
        return {
          over: true,
          type: 'checkmate',
          winner: oppositeColor(this.turn),
          text: `Checkmate — ${oppositeColor(this.turn) === 'w' ? 'White' : 'Black'} wins`,
        };
      }
      return { over: true, type: 'stalemate', winner: null, text: 'Stalemate — draw' };
    }
    return {
      over: false,
      type: check ? 'check' : 'normal',
      text: check ? `${this.turn === 'w' ? 'White' : 'Black'} is in check` : `${this.turn === 'w' ? 'White' : 'Black'} to move`,
    };
  }

  material(color) {
    return this.board.reduce((sum, piece) => {
      if (!piece || piece.color !== color) return sum;
      if (piece.type === 'c') {
        return sum + (Number(this.definitions[piece.customId]?.value) || 300);
      }
      return sum + (STANDARD_VALUES[piece.type] || 0);
    }, 0);
  }

  clone() {
    const next = new CustomGame(this.board, this.turn, this.definitions);
    next.history = this.history.map((entry) => ({ ...entry }));
    next.lastMove = this.lastMove ? { ...this.lastMove } : null;
    return next;
  }
}

export function chooseBotMove(game) {
  const moves = game.legalMoves();
  if (!moves.length) return null;
  const sample = moves.length > 120
    ? [...moves].sort(() => Math.random() - 0.5).slice(0, 120)
    : moves;
  let best = null;
  let bestScore = -Infinity;
  for (const move of sample) {
    let score = Math.random() * 6;
    if (move.captured) {
      score += move.captured === 'c'
        ? Number(game.definitions[move.capturedPiece?.customId]?.value) || 300
        : STANDARD_VALUES[move.captured] || 0;
    }
    if (move.promotion) {
      score += move.promotion.type === 'c'
        ? Math.max(150, Number(game.definitions?.[move.promotion.customId]?.value) || 300)
        : 700;
    }
    // Nudge the bot toward the centre without turning it into a real engine.
    score += 20 - Math.abs((move.to % 8) - 3.5) * 2 - Math.abs(Math.floor(move.to / 8) - 3.5) * 2;
    if (score > bestScore) {
      bestScore = score;
      best = move;
    }
  }
  return best;
}

export function validatePosition(board, turn, definitions) {
  const whitePieces = board.filter((piece) => piece && piece.color === 'w').length;
  const blackPieces = board.filter((piece) => piece && piece.color === 'b').length;
  if (!whitePieces || !blackPieces) {
    return { ok: false, error: 'Each side needs at least one piece to start a match.' };
  }
  if (board.some((piece) => piece?.type === 'c' && !definitions?.[piece.customId])) {
    return { ok: false, error: 'This board uses a custom piece that no longer exists. Remove it or recreate the piece.' };
  }
  const game = new CustomGame(board, turn, definitions);
  const otherKings = game.findKings(oppositeColor(turn));
  if (otherKings.some((king) => game.isAttacked(king, turn))) {
    return { ok: false, error: 'The side that is not to move cannot already be in check.' };
  }
  if (game.legalMoves().length === 0) {
    if (game.inCheck(turn)) {
      const { checking, kingIndexes } = game.checkingPieces(turn);
      return {
        ok: false,
        reason: 'checkmate',
        error: 'The side to move is already checkmated. Remove the highlighted checking pieces or adjust the board.',
        checkingPieces: checking,
        kingIndexes,
      };
    }
    return { ok: false, error: 'The side to move has no legal moves.' };
  }
  return { ok: true, game };
}
