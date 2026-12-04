import { Chess } from '../vendor/chess.js';
import { detectSacrifice } from './tactics.js';

let cache = null;
let loadingPromise = null;

export async function loadPuzzles() {
  if (cache) return cache;
  if (loadingPromise) return loadingPromise;
  loadingPromise = fetch('/data/puzzles.json')
    .then((response) => {
      if (!response.ok) throw new Error('Could not load the puzzle library.');
      return response.json();
    })
    .then((puzzles) => {
      cache = Array.isArray(puzzles) ? puzzles : [];
      return cache;
    })
    .finally(() => {
      loadingPromise = null;
    });
  return loadingPromise;
}

export function puzzlesForMode(puzzles, mode) {
  return (puzzles || []).filter((puzzle) => puzzle.mode === mode);
}

export function getPuzzle(puzzles, id) {
  return (puzzles || []).find((puzzle) => puzzle.id === id) || null;
}

export function modeProgress(puzzles, state, mode) {
  const list = puzzlesForMode(puzzles, mode);
  const solved = state?.solved?.[mode] || [];
  return {
    total: list.length,
    solved: list.filter((puzzle) => solved.includes(puzzle.id)).length,
    percent: list.length ? Math.round((list.filter((puzzle) => solved.includes(puzzle.id)).length / list.length) * 100) : 0,
  };
}
export async function fetchLivePuzzle(mode, rating = 1000) {
  if (window.GAMBIT_STATIC) return fetchStaticLivePuzzle(mode, rating);
  const url = `/api/puzzle/next?mode=${encodeURIComponent(mode)}&rating=${encodeURIComponent(Math.round(rating))}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(45_000) });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    /* handled below */
  }
  if (!response.ok) {
    throw new Error(payload?.error || 'The live puzzle feed is unavailable.');
  }
  if (!payload?.fen || !Array.isArray(payload.solution)) {
    throw new Error('The live puzzle feed returned an incomplete puzzle.');
  }
  return payload;
}



const recentStaticPuzzles = { regular: [], mate: [], brilliant: [] };
const THEME_TITLES = {
  sacrifice: 'The sacrifice',
  fork: 'The fork',
  pin: 'The pin',
  skewer: 'The skewer',
  discoveredAttack: 'Discovered attack',
  deflection: 'Deflection',
  attraction: 'Attraction',
  hangingPiece: 'The loose piece',
  promotion: 'Promotion tactics',
  endgame: 'Endgame precision',
  middlegame: 'The tactical moment',
  kingsideAttack: 'Kingside pressure',
  exposedKing: 'The exposed king',
  trappedPiece: 'The trapped piece',
  quietMove: 'The quiet move',
  backRankMate: 'Back-rank finish',
  smotheredMate: 'Smothered mate',
};
const THEME_HINTS = {
  sacrifice: 'Material can be given up if every reply is forced. Look for a check or capture.',
  fork: 'One move can attack two important pieces at the same time.',
  pin: 'Look for a piece that cannot move without exposing something more valuable.',
  skewer: 'Lure two valuable pieces onto the same line.',
  discoveredAttack: 'Moving one piece can unleash the piece behind it.',
  deflection: 'Drag a defender away from the square it is guarding.',
  attraction: 'Force a piece onto a square where it can be forked or mated.',
  hangingPiece: 'Find the loose piece and calculate the recapture.',
  promotion: 'The passed pawn is the threat. Count the tempos.',
  endgame: 'Use the king, passed pawns and every tempo.',
  middlegame: 'Start with checks, captures and threats.',
  kingsideAttack: 'The king is the target. Look for forcing checks.',
  exposedKing: 'The king cannot run if every escape square is controlled.',
  trappedPiece: 'A trapped piece is already lost. Find the move that wins it.',
  quietMove: 'The best move may not be a check — look for a threat that cannot be met.',
  backRankMate: 'The back rank can become a cage. Look for a deflection or a rook lift.',
  smotheredMate: 'A knight and a boxed-in king are a familiar mating pattern.',
};
const THEME_LESSONS = {
  sacrifice: 'A sound sacrifice trades material for forcing moves. Calculate the follow-up, not just the first move.',
  fork: 'Before calculating, look for enemy pieces that sit a knight-jump apart.',
  pin: 'A pinned piece is a poor defender. Attack the pieces behind it.',
  skewer: 'Line up the king and a larger piece, then attack the front one.',
  discoveredAttack: 'Move a piece with tempo and let the piece behind it do the damage.',
  deflection: 'A defender cannot hold two squares at once.',
  attraction: 'Forcing moves can pull a piece onto a fatal square.',
  hangingPiece: 'Always check what is undefended before choosing a quiet move.',
  promotion: 'In pawn races, count tempos — not just pawns.',
  endgame: 'Endgames reward precision. Activate the king and calculate the pawn race.',
  middlegame: 'Checks, captures and threats are the best place to begin a calculation.',
  kingsideAttack: 'When attacking the king, every move should force a response.',
  exposedKing: 'A king in the open loses to the strongest forcing move.',
  trappedPiece: 'When a piece has no safe square, find the move that takes away its last escape.',
  quietMove: 'Look beyond checks and captures. A quiet threat can be stronger than a check.',
  backRankMate: 'A back-rank weakness can decide a game even when material is equal.',
  smotheredMate: 'Learn the smothered-mate pattern — the knight delivers the quiet finish.',
};

function staticDifficultyFor(rating) {
  if (rating < 850) return 'easiest';
  if (rating < 1150) return 'easier';
  if (rating < 1500) return 'normal';
  if (rating < 1850) return 'harder';
  return 'hardest';
}

function humanizeTheme(theme) {
  const labels = {
    sacrifice: 'Sacrifice', fork: 'Fork', pin: 'Pin', skewer: 'Skewer',
    discoveredAttack: 'Discovered attack', deflection: 'Deflection', attraction: 'Attraction',
    hangingPiece: 'Hanging piece', promotion: 'Promotion', endgame: 'Endgame',
    middlegame: 'Middlegame', kingsideAttack: 'Kingside attack', exposedKing: 'Exposed king',
    trappedPiece: 'Trapped piece', quietMove: 'Quiet move', backRankMate: 'Back-rank mate',
    smotheredMate: 'Smothered mate',
  };
  if (labels[theme]) return labels[theme];
  if (theme.startsWith('mateIn')) return `Mate in ${theme.slice(6)}`;
  return theme;
}

function staticThemeFor(puzzle, mode) {
  if (mode === 'brilliant') return 'sacrifice';
  if (mode === 'mate') return puzzle.themes.find((theme) => theme.startsWith('mateIn')) || 'mateIn2';
  const priority = ['fork', 'pin', 'skewer', 'discoveredAttack', 'sacrifice', 'deflection', 'attraction', 'hangingPiece', 'promotion', 'endgame'];
  return priority.find((theme) => puzzle.themes.includes(theme)) || puzzle.themes[0] || 'middlegame';
}

function staticSolutionSan(fen, solution) {
  const chess = new Chess(fen);
  const line = [];
  for (const uci of solution) {
    try {
      const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined });
      if (!move) break;
      line.push(move.san);
    } catch {
      break;
    }
  }
  return line;
}

async function fetchStaticLivePuzzle(mode, rating = 1000) {
  const attempts = mode === 'brilliant' ? 6 : 5;
  let lastError = 'No suitable puzzle was found.';
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const params = new URLSearchParams();
    params.set('difficulty', staticDifficultyFor(rating));
    if (mode === 'mate') params.set('angle', 'mate');
    if (mode === 'brilliant') params.set('angle', 'sacrifice');
    let payload;
    try {
      const response = await fetch(`https://lichess.org/api/puzzle/next?${params}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error(`Lichess returned HTTP ${response.status}`);
      payload = await response.json();
    } catch (err) {
      lastError = err.message;
      break;
    }
    const puzzle = payload?.puzzle;
    if (!puzzle?.fen || !Array.isArray(puzzle.solution) || !puzzle.solution.length) continue;
    if (recentStaticPuzzles[mode].includes(puzzle.id)) continue;
    if (puzzle.themes.some((tag) => tag === 'veryLong')) continue;
    if (mode === 'mate' && !puzzle.themes.some((tag) => ['mateIn1', 'mateIn2', 'mateIn3'].includes(tag))) continue;
    if (mode === 'regular' && puzzle.themes.some((tag) => tag.startsWith('mateIn'))) continue;
    if (mode === 'brilliant') {
      if (puzzle.solution.length > 7) continue;
      let sacrifice;
      try {
        sacrifice = detectSacrifice(puzzle.fen, puzzle.solution[0]);
      } catch {
        sacrifice = null;
      }
      if (!sacrifice?.isSacrifice) continue;
    }
    try {
      new Chess(puzzle.fen);
    } catch {
      continue;
    }
    const theme = staticThemeFor(puzzle, mode);
    const line = staticSolutionSan(puzzle.fen, puzzle.solution);
    if (!line.length) continue;
    const firstSan = line[0];
    const sanLine = line.join(' ');
    const mateTheme = puzzle.themes.find((tag) => tag.startsWith('mateIn'));
    const mateIn = mode === 'mate' && mateTheme ? Number(mateTheme.slice(6)) : null;
    const themeLabel = theme.startsWith('mateIn') ? `Mate in ${theme.slice(6)}` : humanizeTheme(theme);
    recentStaticPuzzles[mode].push(puzzle.id);
    if (recentStaticPuzzles[mode].length > 120) recentStaticPuzzles[mode].shift();
    return {
      id: `live-${mode}-${puzzle.id}`,
      mode,
      rating: puzzle.rating || rating,
      title: mode === 'brilliant' ? 'Live brilliant sacrifice' : mateIn ? `Live mate in ${mateIn}` : THEME_TITLES[theme] || 'Live tactic',
      theme: themeLabel,
      hint: mode === 'brilliant'
        ? 'At least one piece can be sacrificed. Look for the forcing continuation.'
        : mode === 'mate'
          ? 'Every move must be a check or a direct mating threat.'
          : THEME_HINTS[theme] || 'Start with checks, captures and threats.',
      idea: mode === 'brilliant'
        ? `${firstSan} is the brilliant sacrifice. The line runs ${sanLine}.`
        : mode === 'mate'
          ? `${firstSan} starts a forced mate in ${mateIn}. The line runs ${sanLine}.`
          : `${firstSan} is the key move. The line runs ${sanLine}.`,
      lesson: THEME_LESSONS[theme] || 'Calculate the most forcing continuation first.',
      fen: puzzle.fen,
      lastMove: puzzle.lastMove || null,
      solution: puzzle.solution,
      mateIn,
      autoFinish: mode === 'brilliant',
      tags: [...new Set(puzzle.themes.map(humanizeTheme))].slice(0, 4),
      unlimited: true,
      source: { name: 'Lichess puzzle database', id: puzzle.id, url: `https://lichess.org/training/${puzzle.id}` },
    };
  }
  throw new Error(`Live puzzles are taking a break. ${lastError}`);
}
