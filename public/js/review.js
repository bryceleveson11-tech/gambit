import { QUALITY_ORDER, accuracyFromWinLosses, clamp } from './utils.js';
import { estimatePerformance } from './store.js';

function average(values) {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function qualityCounts(moves) {
  const counts = Object.fromEntries(QUALITY_ORDER.map((label) => [label, 0]));
  for (const move of moves) {
    const label = move.classification?.label;
    if (label && counts[label] != null) counts[label] += 1;
  }
  return counts;
}

function phaseForPly(ply) {
  if (ply < 20) return 'opening';
  if (ply < 60) return 'middlegame';
  return 'endgame';
}

function phaseLabel(phase) {
  return phase === 'opening' ? 'opening' : phase === 'middlegame' ? 'middlegame' : 'endgame';
}

function sideAccuracy(moves) {
  const rated = moves.filter((move) => move.classification && !move.classification.unrated);
  const losses = rated.map((move) => move.classification.winLoss || 0);
  const cpLosses = rated.map((move) => move.classification.cpLoss || 0);
  const accuracy = accuracyFromWinLosses(losses);
  return {
    accuracy: accuracy == null ? null : Math.round(accuracy * 10) / 10,
    averageCpLoss: Math.round(average(cpLosses)),
    averageWinLoss: Math.round(average(losses) * 10) / 10,
    moves: rated.length,
  };
}

function accuracyGrade(accuracy) {
  if (accuracy == null) return '—';
  if (accuracy >= 92) return 'A+';
  if (accuracy >= 86) return 'A';
  if (accuracy >= 80) return 'B+';
  if (accuracy >= 74) return 'B';
  if (accuracy >= 67) return 'C';
  if (accuracy >= 58) return 'D';
  return 'E';
}

function qualityHeadline(accuracy) {
  if (accuracy == null) return 'A game worth reviewing';
  if (accuracy >= 90) return 'Clinical and accurate';
  if (accuracy >= 82) return 'Sharp and controlled';
  if (accuracy >= 73) return 'Solid with bright spots';
  if (accuracy >= 63) return 'A game full of lessons';
  return 'A good game to learn from';
}

function buildKeyMoments(moves, playerColor) {
  const moments = [];
  for (const move of moves) {
    const c = move.classification;
    if (!c) continue;
    if (move.color !== playerColor) continue;
    const isMoment =
      ['brilliant', 'great', 'miss', 'mistake', 'blunder'].includes(c.label) ||
      (c.cpLoss >= 100 && !['best', 'excellent', 'good'].includes(c.label));
    if (!isMoment) continue;
    let score = (c.cpLoss || 0) + (c.winLoss || 0) * 20 + (c.label === 'brilliant' ? 160 : 0);
    if (c.label === 'great') score += 40;
    moments.push({
      ply: move.ply,
      score,
      label: c.label,
      san: move.san,
      moveNumber: move.moveNumber,
      color: move.color,
      title: momentTitle(c.label, move),
      detail: c.explanation,
      bestSan: c.bestSan,
      cpLoss: c.cpLoss,
      getsMated: Boolean(c.getsMated),
      mateIn: c.mateIn || null,
    });
  }
  return moments.sort((a, b) => b.score - a.score).slice(0, 7);
}

function momentTitle(label, move) {
  const prefix = `${move.moveNumber}${move.color === 'w' ? '.' : '...'} ${move.san}`;
  if (label === 'brilliant') return `${prefix} — brilliant`;
  if (label === 'great') return `${prefix} — great find`;
  if (label === 'miss') return `${prefix} — missed chance`;
  if (label === 'blunder') return `${prefix} — blunder`;
  if (label === 'mistake') return `${prefix} — mistake`;
  if (label === 'inaccuracy') return `${prefix} — inaccuracy`;
  return `${prefix} — key moment`;
}

function buildTakeaways({ moves, playerColor, review, result }) {
  const playerMoves = moves.filter((move) => move.color === playerColor && move.classification);
  if (!playerMoves.length) {
    return [
      'Play a little further next time and the review will have more to work with.',
      'Every game here is a chance to practise the pause before moving.',
    ];
  }

  const counts = review.qualityCounts.player;
  const phaseCosts = { opening: 0, middlegame: 0, endgame: 0 };
  const phaseMoveCounts = { opening: 0, middlegame: 0, endgame: 0 };
  for (const move of playerMoves) {
    const phase = phaseForPly(move.ply);
    phaseCosts[phase] += move.classification.cpLoss || 0;
    phaseMoveCounts[phase] += 1;
  }
  const worstPhase = Object.entries(phaseCosts).sort((a, b) => b[1] - a[1])[0][0];
  const phaseEntries = Object.entries(phaseCosts).filter(([phase]) => phaseMoveCounts[phase] > 0);
  const strongestPhase = (phaseEntries.length ? phaseEntries : Object.entries(phaseCosts))
    .sort((a, b) => a[1] - b[1])[0][0];
  const biggestError = [...playerMoves]
    .filter((move) => ['miss', 'mistake', 'blunder'].includes(move.classification.label))
    .sort((a, b) => (b.classification.cpLoss || 0) - (a.classification.cpLoss || 0))[0];
  const accuracy = review.playerAccuracy ?? 0;
  const bestMoves = counts.brilliant + counts.great + counts.best + counts.excellent;
  const bestRate = Math.round((bestMoves / playerMoves.length) * 100);

  const takeaways = [];

  if (accuracy < 40 || counts.blunder >= 2) {
    takeaways.push({
      tone: 'warn',
      title: 'A hard lesson, but a useful one',
      body: 'The mistakes here were expensive, which means the pattern is easy to find. Study the key moment below, then take the same position into a slower game before playing the line again.',
    });
  } else if (counts.brilliant > 0) {
    takeaways.push({
      tone: 'good',
      title: 'You found a brilliant idea',
      body: `There was a sound sacrifice in this game. That kind of calculation is worth remembering — ${counts.brilliant === 1 ? 'one brilliant move' : `${counts.brilliant} brilliant moves`} is a real bright spot.`,
    });
  } else if (accuracy >= 82) {
    takeaways.push({
      tone: 'good',
      title: 'Your accuracy is ahead of your rating',
      body: `${accuracy.toFixed(1)}% accuracy and ${bestRate}% best-or-excellent moves against ${review.imported ? 'an opponent rated' : 'a'} ${review.botRating}. The next step is to repeat this level under a little more resistance.`,
    });
  } else if (counts.great + counts.best >= Math.max(3, playerMoves.length * 0.35)) {
    takeaways.push({
      tone: 'good',
      title: 'You kept finding the engine’s move',
      body: `${bestRate}% of your moves were best or excellent. Your calculation is doing the heavy lifting; now tighten up the one or two loose moves.`,
    });
  } else if (phaseMoveCounts[strongestPhase] >= 3) {
    takeaways.push({
      tone: 'good',
      title: `Your ${phaseLabel(strongestPhase)} was the calmest phase`,
      body: `You lost the least evaluation in the ${phaseLabel(strongestPhase)}. Keep that same patience when the board gets sharp.`,
    });
  } else if (bestMoves > 0) {
    takeaways.push({
      tone: 'good',
      title: 'There were clean moments to build on',
      body: `${bestMoves} of your moves were best-or-better. The goal now is to make that standard the baseline, not the exception.`,
    });
  } else {
    takeaways.push({
      tone: 'info',
      title: 'Start with the first few moves',
      body: 'This was a short game, so the lesson is concentrated: develop pieces, protect the king, and check the opponent’s forcing replies before choosing a plan.',
    });
  }

  if (biggestError) {
    const error = biggestError.classification;
    takeaways.push({
      tone: 'warn',
      title: `The costliest moment was ${biggestError.moveNumber}${biggestError.color === 'w' ? '.' : '...'} ${biggestError.san}`,
      body: `${error.labelName}: ${error.bestSan ? `${error.bestSan} was the move. ` : ''}${error.tip || 'Slow down when there is a capture available.'}`,
    });
  } else {
    takeaways.push({
      tone: 'good',
      title: 'No serious errors',
      body: `You avoided blunders and kept the position under control. When the ${review.imported ? 'opposition' : 'bot'} gets stronger, the same discipline will matter even more.`,
    });
  }

  if (phaseCosts[worstPhase] > 0) {
    takeaways.push({
      tone: 'info',
      title: `Train the ${phaseLabel(worstPhase)}`,
      body: `Most of your lost evaluation came in the ${phaseLabel(worstPhase)}. ${
        worstPhase === 'opening'
          ? 'Review your first ten moves and check that every piece has a job.'
          : worstPhase === 'endgame'
            ? 'Practise endgame precision with the Puzzle modes — small advantages decide these positions.'
            : 'Try the Tactics mode before your next game. One clean calculation often decides the middlegame.'
      }`,
    });
  } else {
    takeaways.push({
      tone: 'info',
      title: 'Next training block',
      body:
        result === 'win' && !review.imported
          ? 'Play one game at the next adaptive level, then review it immediately. The rating bump should follow.'
          : 'Spend ten minutes on Brilliant puzzles. Calculating sacrifices will make your attacking decisions sharper.',
    });
  }

  return takeaways.slice(0, 3);
}

export function buildReview(game) {
  const moves = game.moves || [];
  const playerMoves = moves.filter((move) => move.color === game.playerColor);
  const opponentMoves = moves.filter((move) => move.color !== game.playerColor);
  const player = sideAccuracy(playerMoves);
  const opponent = sideAccuracy(opponentMoves);
  const countsPlayer = qualityCounts(playerMoves);
  const countsOpponent = qualityCounts(opponentMoves);
  const accuracy = player.accuracy ?? 0;

  const review = {
    playerAccuracy: player.accuracy,
    opponentAccuracy: opponent.accuracy,
    playerAverageCpLoss: player.averageCpLoss,
    opponentAverageCpLoss: opponent.averageCpLoss,
    playerGrade: accuracyGrade(player.accuracy),
    opponentGrade: accuracyGrade(opponent.accuracy),
    headline: qualityHeadline(player.accuracy),
    qualityCounts: { player: countsPlayer, opponent: countsOpponent },
    accuracy: { player: player.accuracy, opponent: opponent.accuracy },
    bestMoveRate: playerMoves.length
      ? Math.round(((countsPlayer.brilliant + countsPlayer.great + countsPlayer.best + countsPlayer.excellent) / playerMoves.length) * 100)
      : 0,
    blunderRate: playerMoves.length
      ? Math.round(((countsPlayer.blunder + countsPlayer.miss) / playerMoves.length) * 100)
      : 0,
    botRating: game.bot?.rating ?? 800,
    imported: Boolean(game.imported),
    opponentKind: game.imported ? 'opponent' : 'bot',
    source: game.imported ? game.source : 'bot',
    playerRating: game.player?.rating ?? null,
    performanceRating: estimatePerformance({
      opponentRating: game.bot?.rating ?? 800,
      accuracy,
      result: game.result,
    }),
    result: game.result,
    opening: game.opening || inferOpening(moves),
    evalPoints: buildEvalPoints(game.startEvalCp ?? 15, moves),
    keyMoments: buildKeyMoments(moves, game.playerColor),
    moveCount: playerMoves.length,
    ratingDelta: game.ratingChange?.delta ?? null,
    ratingBefore: game.ratingChange?.ratingBefore ?? null,
    ratingAfter: game.ratingChange?.ratingAfter ?? null,
  };
  review.takeaways = buildTakeaways({ moves, playerColor: game.playerColor, review, result: game.result });
  return review;
}

export function buildEvalPoints(startEvalCp, moves) {
  const points = [{ ply: 0, cp: clamp(startEvalCp || 0, -900, 900), label: 'Start' }];
  for (const move of moves) {
    const value = move.classification?.evalWhiteAfterCp;
    if (value == null) continue;
    points.push({
      ply: move.ply + 1,
      cp: clamp(value, -900, 900),
      move,
      label: `${move.moveNumber}${move.color === 'w' ? '.' : '...'} ${move.san}`,
    });
  }
  return points;
}

function inferOpening(moves) {
  if (!moves.length) return 'Unknown opening';
  const sequence = moves.slice(0, 10).map((move) => move.san);
  const text = sequence.join(' ');
  const signatures = [
    { name: 'Italian Game', test: /e4 e5 Nf3 Nc6 Bc4/ },
    { name: 'Ruy López', test: /e4 e5 Nf3 Nc6 Bb5/ },
    { name: 'Scotch Game', test: /e4 e5 Nf3 Nc6 d4/ },
    { name: 'Sicilian Defence', test: /e4 c5/ },
    { name: 'French Defence', test: /e4 e6/ },
    { name: 'Caro-Kann Defence', test: /e4 c6/ },
    { name: 'Queen’s Gambit', test: /d4 d5 c4/ },
    { name: 'London System', test: /d4 .*Nf3 .*Bf4/ },
    { name: 'King’s Indian Defence', test: /d4 Nf6 c4 g6/ },
    { name: 'English Opening', test: /^c4/ },
    { name: 'Réti Opening', test: /^Nf3/ },
    { name: 'King’s Pawn Opening', test: /^e4/ },
    { name: 'Queen’s Pawn Opening', test: /^d4/ },
  ];
  return signatures.find((entry) => entry.test.test(text))?.name || 'Irregular opening';
}

export function qualityCountsForMoves(moves) {
  return qualityCounts(moves);
}