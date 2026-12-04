import { Chess } from '../vendor/chess.js';
import {
  QUALITY,
  parseScore,
  scoreForWhite,
  winPercent,
  uciToSan,
  pvToSan,
  formatEval,
  flipScore,
  clamp,
} from './utils.js';
import { detectSacrifice } from './tactics.js';

function scoreFromMover(rawScore) {
  // A Stockfish score is always from the side-to-move's point of view. After
  // the mover's move the side to move is the opponent, so flip it back.
  return rawScore ? flipScore(rawScore) : null;
}

function safeCp(score, fallback = 0) {
  if (!score) return fallback;
  return clamp(parseScore(score), -2400, 2400);
}

function whiteCp(score, turn) {
  if (!score) return 0;
  const normalized = scoreForWhite(score, turn);
  return clamp(parseScore(normalized), -2400, 2400);
}

function lineText(parts, limit = 5) {
  return parts.slice(0, limit).join(' ');
}

function evalForMoverText(cp) {
  const clamped = clamp(cp, -2000, 2000) / 100;
  return `${clamped >= 0 ? '+' : ''}${clamped.toFixed(1)}`;
}

function pawnWord(cpLoss) {
  const pawns = Math.max(0, cpLoss) / 100;
  if (pawns < 0.15) return 'almost nothing';
  if (pawns < 1) return `${pawns.toFixed(1)} pawns`;
  return `${pawns.toFixed(1)} pawns`;
}

function qualityPayload(label) {
  const q = QUALITY[label] || QUALITY.good;
  return { label, labelName: q.name, symbol: q.symbol, tone: q.tone };
}

/**
 * Compare a played move with the engine's analysis of the position before and
 * after it. This is deliberately explainable: every label can point back to the
 * engine line and the evaluation swing that caused it.
 */
export function classifyMove({
  fenBefore,
  fenAfter,
  uci,
  color,
  ply = 0,
  preAnalysis,
  postAnalysis,
  moveSan = '',
  playerRating = null,
}) {
  if (!fenBefore || !fenAfter || !uci) return null;
  const before = new Chess(fenBefore);
  const after = new Chess(fenAfter);
  const turnBefore = fenBefore.split(' ')[1] || color || 'w';
  const turnAfter = fenAfter.split(' ')[1] || (turnBefore === 'w' ? 'b' : 'w');
  const moverColor = color || turnBefore;
  const san = moveSan || uciToSan(fenBefore, uci);
  const legalMoveCount = before.moves().length;
  const forced = legalMoveCount <= 1;

  const terminal = after.isGameOver();
  const isCheckmate = after.isCheckmate();
  const isDraw = terminal && !isCheckmate;

  const preLine = preAnalysis?.lines?.[0];
  if (!preLine) {
    return {
      ...qualityPayload('unrated'),
      uci,
      san,
      color: moverColor,
      ply,
      cpLoss: 0,
      winLoss: 0,
      isBest: false,
      rank: null,
      forced,
      terminal,
      isCheckmate,
      isDraw,
      unrated: true,
      explanation: 'This position could not be analysed yet.',
      bestSan: '',
      bestLineSan: '',
      refutation: '',
      refutationSan: '',
      evalWhiteBeforeCp: 0,
      evalWhiteAfterCp: 0,
      evalMoverAfterCp: 0,
      evalMoverAfterText: '—',
      bestUci: null,
    };
  }

  const preScore = preLine.score;
  const preCpMover = safeCp(preScore);
  const bestUci = preAnalysis.bestMove || preLine.pv?.[0] || null;
  const bestSan = bestUci ? uciToSan(fenBefore, bestUci) : san;
  const bestLine = pvToSan(fenBefore, preLine.pv || [], 7);
  const bestLineSan = lineText(bestLine, 6);
  const secondScore = preAnalysis.lines?.[1]?.score;
  const secondCpMover = secondScore ? safeCp(secondScore) : null;
  const onlyMoveGap = secondCpMover == null ? null : Math.max(0, preCpMover - secondCpMover);
  const rank =
    preAnalysis.lines?.find((line) => line.pv?.[0] === uci)?.multipv ??
    (bestUci && uci === bestUci ? 1 : null);
  const isBest = Boolean(bestUci && uci === bestUci) || rank === 1;

  const preMateForMover = preScore?.type === 'mate' && preScore.value > 0;
  const preMateAgainstMover = preScore?.type === 'mate' && preScore.value < 0;

  let postScoreMover = null;
  let postScoreWhite = null;
  let postLine = [];
  let refutationLine = [];
  let postCpMover;
  let postCpWhite;
  let cpLoss;
  let getsMated = false;
  let mateIn = null;

  if (isCheckmate) {
    // Checkmate delivered by the mover. There is no legal reply to analyse.
    postCpMover = 3200;
    postCpWhite = moverColor === 'w' ? 3200 : -3200;
    postScoreMover = { type: 'mate', value: 1 };
    postScoreWhite = { type: 'mate', value: moverColor === 'w' ? 1 : -1 };
    cpLoss = 0;
  } else if (isDraw) {
    postCpMover = 0;
    postCpWhite = 0;
    postScoreMover = { type: 'cp', value: 0 };
    postScoreWhite = { type: 'cp', value: 0 };
    cpLoss = Math.max(0, preCpMover);
  } else {
    const postLineRaw = postAnalysis?.lines?.[0];
    if (!postLineRaw) {
      return {
        ...qualityPayload('unrated'),
        uci,
        san,
        color: moverColor,
        ply,
        cpLoss: 0,
        winLoss: 0,
        isBest,
        rank,
        forced,
        terminal,
        isCheckmate,
        isDraw,
        unrated: true,
        explanation: 'Waiting for the engine to finish this position.',
        bestSan,
        bestLineSan,
        bestUci,
        refutation: '',
        refutationSan: '',
        evalWhiteBeforeCp: whiteCp(preScore, turnBefore),
        evalWhiteAfterCp: whiteCp(preScore, turnBefore),
        evalMoverAfterCp: preCpMover,
        evalMoverAfterText: evalForMoverText(preCpMover),
      };
    }
    const rawPost = postLineRaw.score;
    postScoreMover = scoreFromMover(rawPost);
    postScoreWhite = scoreForWhite(rawPost, turnAfter);
    postCpMover = safeCp(postScoreMover);
    postCpWhite = whiteCp(rawPost, turnAfter);
    cpLoss = Math.max(0, preCpMover - postCpMover);
    postLine = pvToSan(fenAfter, postLineRaw.pv || [], 6);
    refutationLine = pvToSan(fenAfter, postLineRaw.pv || [], 6);
  }

  if (preMateForMover && !isCheckmate && !(postScoreMover?.type === 'mate' && postScoreMover.value > 0)) {
    cpLoss = Math.max(cpLoss, 1000);
  }

  getsMated = !isCheckmate && postScoreMover?.type === 'mate' && postScoreMover.value < 0;
  mateIn = postScoreMover?.type === 'mate' && postScoreMover.value < 0 ? Math.abs(postScoreMover.value) : null;
  const matesForMover = !isCheckmate && postScoreMover?.type === 'mate' && postScoreMover.value > 0;
  const mateForMoverText = matesForMover ? `+M${Math.abs(postScoreMover.value)}` : null;

  const winBefore = preMateForMover ? 100 : preMateAgainstMover ? 0 : winPercent(preCpMover);
  const winAfter = isCheckmate
    ? 100
    : postScoreMover?.type === 'mate' && postScoreMover.value > 0
      ? 100
      : postScoreMover?.type === 'mate' && postScoreMover.value < 0
        ? 0
        : winPercent(postCpMover);
  const winLoss = Math.max(0, winBefore - winAfter);

  const sacrifice = detectSacrifice(fenBefore, uci);
  const postMateForMover = isCheckmate || (postScoreMover?.type === 'mate' && postScoreMover.value > 0);
  const preWasWinning = preMateForMover || preCpMover >= 180;
  const playedStillWinning = postMateForMover || postCpMover >= 180;

  // Chess.com's public definition allows a Brilliant move to be "nearly
  // best", and it is deliberately more generous for newer players. Match
  // that shape without copying their proprietary expected-points model.
  const rating = Number(playerRating) || 0;
  const newerPlayer = rating > 0 && rating < 1200;
  const brilliantCpLimit = newerPlayer ? 45 : rating < 1800 ? 30 : 25;
  const brilliantPostFloor = newerPlayer ? -90 : -60;
  const brilliantRankLimit = newerPlayer ? 3 : 2;
  const brilliantNearBest =
    isBest ||
    (rank != null && rank <= brilliantRankLimit && cpLoss <= brilliantCpLimit);
  const soundSacrifice =
    sacrifice.isSacrifice &&
    sacrifice.offered >= 100 &&
    (preMateForMover || preCpMover < 700) &&
    postCpMover >= brilliantPostFloor &&
    !preMateAgainstMover;

  let label;
  if (isCheckmate) {
    label = 'best';
  } else if (isDraw) {
    label = preCpMover <= -100 ? 'best' : preCpMover >= 180 ? 'blunder' : 'good';
  } else if (forced) {
    label = 'forced';
  } else if (brilliantNearBest && soundSacrifice) {
    label = 'brilliant';
  } else if (isBest && cpLoss <= 25) {
    if ((onlyMoveGap != null && onlyMoveGap >= 120) || (preCpMover < -100 && postCpMover > -80)) label = 'great';
    else label = 'best';
  } else if (preMateForMover && !postMateForMover) {
    label = 'miss';
  } else if (preWasWinning && cpLoss >= 150 && !playedStillWinning) {
    label = 'miss';
  } else if (cpLoss <= 22) {
    label = 'excellent';
  } else if (cpLoss <= 60) {
    label = 'good';
  } else if (cpLoss <= 130) {
    label = 'inaccuracy';
  } else if (cpLoss <= 280) {
    label = 'mistake';
  } else {
    label = 'blunder';
  }

  const quality = qualityPayload(label);
  const evalMoverAfterCp = isCheckmate ? 3200 : postCpMover;
  const explanation = explainClassification({
    ...quality,
    san,
    bestSan,
    bestLineSan,
    refutationLine,
    cpLoss,
    winLoss,
    preCpMover,
    postCpMover,
    preMateForMover,
    postMateForMover,
    isBest,
    forced,
    isCheckmate,
    isDraw,
    getsMated,
    mateIn,
    sacrifice,
    evalMoverAfterText: isCheckmate ? '#' : mateForMoverText || (getsMated ? `-M${mateIn || ''}` : evalForMoverText(evalMoverAfterCp)),
    ply,
  });

  return {
    ...quality,
    uci,
    san,
    color: moverColor,
    ply,
    cpLoss,
    winLoss,
    isBest,
    rank,
    forced,
    terminal,
    isCheckmate,
    isDraw,
    getsMated,
    mateIn,
    sacrifice: sacrifice.isSacrifice,
    offered: sacrifice.offered || 0,
    bait: sacrifice.bait || null,
    bestUci,
    bestSan,
    bestLineSan,
    playedLineSan: lineText(postLine, 5),
    refutation: lineText(refutationLine, 5),
    refutationSan: refutationLine[0] || '',
    evalBefore: scoreForWhite(preScore, turnBefore),
    evalAfter: isCheckmate ? postScoreWhite : postScoreWhite,
    evalWhiteBeforeCp: whiteCp(preScore, turnBefore),
    evalWhiteAfterCp: isCheckmate ? (moverColor === 'w' ? 3200 : -3200) : postCpWhite,
    evalMoverBeforeCp: preCpMover,
    evalMoverAfterCp,
    evalMoverAfterText: isCheckmate ? '#' : mateForMoverText || (getsMated ? `-M${mateIn || ''}` : evalForMoverText(evalMoverAfterCp)),
    explanation,
    tip: buildTip({ ...quality, cpLoss, sacrifice, isBest, refutationLine, getsMated, forced }),
  };
}

function explainClassification(record) {
  const {
    label,
    san,
    bestSan,
    bestLineSan,
    refutationLine,
    cpLoss,
    winLoss,
    preCpMover,
    postCpMover,
    preMateForMover,
    postMateForMover,
    forced,
    isCheckmate,
    isDraw,
    getsMated,
    mateIn,
    sacrifice,
    evalMoverAfterText,
  } = record;

  if (isCheckmate) {
    return `Checkmate. ${san} finishes the game — the cleanest possible answer.`;
  }
  if (isDraw) {
    return `${san} ends the game in a draw. The position is balanced and there is nothing left to convert.`;
  }
  if (forced) {
    return `Only move. ${san} was forced, so the engine does not grade it as a choice.`;
  }
  if (preMateForMover && !postMateForMover) {
    return `Missed mate. ${bestSan} kept a forced mate, while ${san} lets the king escape. The winning line was ${bestLineSan || bestSan}.`;
  }
  const bestLine = bestLineSan ? ` Stockfish’s line: ${bestLineSan}.` : '';
  const punishment = refutationLine.length ? ` After your move, the best reply is ${refutationLine[0]}${refutationLine[1] ? `, continuing ${lineText(refutationLine.slice(1), 4)}` : ''}.` : '';
  const matePunishment = getsMated
    ? `. This walks into a forced mate${mateIn ? ` in ${mateIn}` : ''}. ${bestSan} was the move that held the position.${bestLine}`
    : '';

  if (label === 'brilliant') {
    return `Brilliant! ${san} gives up material and the sacrifice still works.${bestLine} The engine keeps the position at ${evalMoverAfterText}.`;
  }
  if (label === 'great') {
    return `Great find. ${san} is the engine’s top move and it was the only convincing path. The position is ${evalMoverAfterText}.${bestLine}`;
  }
  if (label === 'best') {
    return `Best move. Stockfish’s first choice is ${bestSan}, and ${san} keeps the evaluation at ${evalMoverAfterText}.${bestLine}`;
  }
  if (label === 'excellent') {
    return `Excellent. The move gives up ${pawnWord(cpLoss)} of evaluation. ${bestSan} was Stockfish’s very top choice.${bestLine}`;
  }
  if (label === 'good') {
    return `Good move. ${cpLoss < 10 ? 'It is practically as strong as the engine’s pick' : `It costs about ${pawnWord(cpLoss)}`}. ${bestSan} was slightly more precise.${bestLine}`;
  }
  if (label === 'inaccuracy') {
    return `Inaccuracy. ${san} gives up ${pawnWord(cpLoss)} of evaluation. ${bestSan} was the cleaner continuation.${punishment}${bestLine}`;
  }
  if (label === 'mistake') {
    return `Mistake. This costs about ${pawnWord(cpLoss)}. The move was ${bestSan}${bestLine ? `, with the line ${bestLineSan}` : ''}.${punishment}`;
  }
  if (label === 'miss') {
    return `Missed opportunity. ${bestSan} was the move that kept the advantage; ${san} lets it slip.${bestLine}${punishment}`;
  }
  if (label === 'blunder') {
    if (getsMated) return `Blunder. ${san}${matePunishment}`;
    return `Blunder. ${san} drops roughly ${pawnWord(cpLoss)} of evaluation. ${bestSan} was the move that held the position.${bestLine}${punishment}`;
  }
  if (label === 'book') {
    return `Book move. ${san} is a known opening idea.`;
  }
  return `${san} ${winLoss > 15 ? 'changes the evaluation significantly.' : 'is a reasonable choice.'}`;
}

function buildTip({ label, cpLoss, sacrifice, isBest, refutationLine, getsMated, forced }) {
  if (forced) return 'There was only one legal move. No decision to grade here — the interesting moment comes next.';
  if (getsMated) return 'Before a quiet move, scan every check. A forced mate removes all counterplay.';
  if (label === 'brilliant') return 'Look for forcing lines: checks and captures make a sacrifice calculable.';
  if (label === 'great') return 'When one move stands out, slow down and calculate it to the end.';
  if (label === 'best') return 'Keep asking what your opponent’s most forcing reply is.';
  if (label === 'miss') return 'Before choosing a quiet move, scan every check and capture for a mate or tactic.';
  if (label === 'blunder' || (cpLoss >= 280 && !isBest)) {
    return 'When a piece can be captured, check the recapture before you commit.';
  }
  if (sacrifice?.isSacrifice) return 'A sacrifice only works if the follow-up is forced — count the checks.';
  if (refutationLine?.length) return 'Ask what your opponent’s best reply would be before moving.';
  return 'Compare two candidate moves before you touch a piece. That pause is where improvement happens.';
}

/** Build a compact record suitable for persisted games and review. */
export function compactClassification(result) {
  if (!result) return null;
  return {
    label: result.label,
    labelName: result.labelName,
    symbol: result.symbol,
    tone: result.tone,
    cpLoss: result.cpLoss,
    winLoss: result.winLoss,
    isBest: result.isBest,
    rank: result.rank,
    forced: result.forced,
    isCheckmate: result.isCheckmate,
    isDraw: result.isDraw,
    getsMated: result.getsMated,
    mateIn: result.mateIn,
    sacrifice: result.sacrifice,
    offered: result.offered,
    bestUci: result.bestUci,
    bestSan: result.bestSan,
    bestLineSan: result.bestLineSan,
    refutation: result.refutation,
    refutationSan: result.refutationSan,
    evalWhiteBeforeCp: result.evalWhiteBeforeCp,
    evalWhiteAfterCp: result.evalWhiteAfterCp,
    evalMoverAfterCp: result.evalMoverAfterCp,
    evalMoverAfterText: result.evalMoverAfterText,
    explanation: result.explanation,
    tip: result.tip,
    evalBefore: result.evalBefore,
    evalAfter: result.evalAfter,
  };
}