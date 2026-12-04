import { Chess } from '../vendor/chess.js';

export const SEE_VALUE = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 10000 };

function flipTurn(fen) {
  const parts = fen.split(' ');
  parts[1] = parts[1] === 'w' ? 'b' : 'w';
  parts[3] = '-';
  return parts.join(' ');
}

function sortCaptures(a, b) {
  return (
    SEE_VALUE[a.piece] - SEE_VALUE[b.piece] ||
    SEE_VALUE[b.captured] - SEE_VALUE[a.captured]
  );
}

/**
 * Static exchange evaluation on one square. Returns the best net material
 * gain for the side to move by starting (or declining) a capture sequence.
 */
function seeOnSquare(game, target) {
  const captures = game
    .moves({ verbose: true })
    .filter((move) => move.to === target && move.captured);
  if (!captures.length) return 0;
  captures.sort(sortCaptures);

  let best = 0;
  for (const capture of captures) {
    game.move(capture);
    const recapture = seeOnSquare(game, target);
    game.undo();
    const gain = SEE_VALUE[capture.captured] - recapture;
    if (gain > best) best = gain;
  }
  return best;
}

function bestCaptureGain(game) {
  let bestGain = 0;
  let bestMove = null;
  for (const capture of game.moves({ verbose: true })) {
    if (!capture.captured) continue;
    game.move(capture);
    const recapture = seeOnSquare(game, capture.to);
    game.undo();
    const gain = SEE_VALUE[capture.captured] - recapture;
    if (gain > bestGain) {
      bestGain = gain;
      bestMove = capture;
    }
  }
  return { gain: bestGain, move: bestMove };
}

/**
 * Looks for the static pattern chess players mean by "a sacrifice": the move
 * voluntarily leaves at least a pawn more material available to the opponent
 * than was already available before the move.
 */
export function detectSacrifice(fenBefore, uci) {
  const game = new Chess(fenBefore);
  let played;
  try {
    played = game.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci[4] || undefined,
    });
  } catch {
    return { isSacrifice: false, offered: 0 };
  }
  if (!played || played.san.startsWith('O-O')) return { isSacrifice: false, offered: 0 };
  if (game.isGameOver()) return { isSacrifice: false, offered: 0 };

  const fenAfter = game.fen();
  let beforeGain = 0;
  try {
    const before = new Chess(flipTurn(fenBefore));
    beforeGain = bestCaptureGain(before).gain;
  } catch {
    beforeGain = 0;
  }

  let after = null;
  try {
    after = bestCaptureGain(new Chess(fenAfter));
  } catch {
    return { isSacrifice: false, offered: 0 };
  }

  const capturedValue = played.captured ? SEE_VALUE[played.captured] : 0;
  const offered = after.gain - beforeGain - capturedValue;
  if (offered < 100) return { isSacrifice: false, offered: Math.max(0, offered) };

  return {
    isSacrifice: true,
    offered,
    fenAfter,
    bait: after.move
      ? {
          san: after.move.san,
          from: after.move.from,
          to: after.move.to,
          piece: after.move.captured,
        }
      : null,
  };
}

export function materialBalance(fen) {
  const board = new Chess(fen).board();
  let balance = 0;
  for (const row of board) {
    for (const piece of row) {
      if (!piece) continue;
      const value = SEE_VALUE[piece.type] || 0;
      balance += piece.color === 'w' ? value : -value;
    }
  }
  return balance;
}

export function isPromotionMove(fenBefore, uci) {
  return Boolean(uci[4]) && /[qrbn]/.test(uci[4]);
}

export function moveTags(fenBefore, uci) {
  const game = new Chess(fenBefore);
  let move;
  try {
    move = game.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci[4] || undefined,
    });
  } catch {
    return [];
  }
  if (!move) return [];
  const tags = [];
  if (move.captured) tags.push('capture');
  if (game.isCheck()) tags.push('check');
  if (game.isCheckmate()) tags.push('checkmate');
  if (move.promotion) tags.push('promotion');
  if (move.san.startsWith('O-O')) tags.push('castle');
  if (game.isStalemate()) tags.push('stalemate');
  return tags;
}