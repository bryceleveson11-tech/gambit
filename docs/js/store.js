import { clamp, uid } from './utils.js';

const PROFILE_KEY = 'gambit.profile.v1';
const GAMES_KEY = 'gambit.games.v1';
const PUZZLE_KEY = 'gambit.puzzles.v1';
const MAX_SAVED_GAMES = 30;

const BOT_TIERS = [
  {
    max: 749,
    name: 'Pip',
    title: 'The friendly pawn',
    variant: 1,
    bio: 'Learning the ropes with you. Pip knows the rules and loves a good pawn push, but will leave pieces hanging now and then.',
  },
  {
    max: 1099,
    name: 'Nova',
    title: 'The tactical spark',
    variant: 2,
    bio: 'A lively club player who enjoys open positions, quick development and the occasional fork.',
  },
  {
    max: 1449,
    name: 'Milo',
    title: 'The steady club player',
    variant: 3,
    bio: 'Patient and solid. Milo will not hand you the game, but gives you time to build a real plan.',
  },
  {
    max: 1799,
    name: 'Sable',
    title: 'The positional fox',
    variant: 4,
    bio: 'Sable applies quiet pressure, improves every piece and punishes loose pawns. Accuracy matters here.',
  },
  {
    max: 2199,
    name: 'Kestrel',
    title: 'The sharp competitor',
    variant: 5,
    bio: 'A dangerous tactician with very few free chances. One loose move is usually enough for Kestrel.',
  },
  {
    max: 3000,
    name: 'Atlas',
    title: 'The full-strength engine',
    variant: 6,
    bio: 'The complete Stockfish experience. Bring your best calculation and your best nerves.',
  },
];

export const TIME_CONTROLS = [
  { id: 'casual', label: 'Casual', sub: 'No clock', seconds: 0, increment: 0 },
  { id: '10', label: '10 min', sub: 'Rapid', seconds: 600, increment: 0 },
  { id: '5', label: '5 min', sub: 'Blitz', seconds: 300, increment: 0 },
  { id: '3+2', label: '3 | 2', sub: 'Blitz', seconds: 180, increment: 2 },
];

export const PUZZLE_MODES = {
  regular: {
    id: 'regular',
    title: 'Tactics',
    label: 'Regular puzzles',
    icon: 'target',
    accent: 'green',
    description: 'Find the strongest move. Every wrong attempt gets explained by the engine.',
  },
  mate: {
    id: 'mate',
    title: 'Mate 1–3',
    label: 'Checkmate in 1–3',
    icon: 'crown',
    accent: 'gold',
    description: 'Calculate a forced mate in one, two or three moves.',
  },
  brilliant: {
    id: 'brilliant',
    title: 'Brilliant',
    label: 'Brilliant moves',
    icon: 'sparkle',
    accent: 'teal',
    description: 'Find the sacrifices that make an engine sit up: sound, best, and a little bit wild.',
  },
};

const defaultProfile = () => ({
  version: 1,
  name: 'Guest player',
  rating: 800,
  calibrated: false,
  createdAt: Date.now(),
  gamesPlayed: 0,
  wins: 0,
  losses: 0,
  draws: 0,
  ratingHistory: [{ rating: 800, ts: Date.now() }],
  bestAccuracy: null,
  puzzleStreak: 0,
  bestPuzzleStreak: 0,
  lastPuzzleDay: null,
  settings: {
    sound: true,
    showEval: true,
    coach: true,
  },
});

const defaultPuzzles = () => ({
  solved: { regular: [], mate: [], brilliant: [] },
  stats: {
    regular: { attempts: 0, solved: 0, failed: 0 },
    mate: { attempts: 0, solved: 0, failed: 0 },
    brilliant: { attempts: 0, solved: 0, failed: 0 },
  },
  current: { regular: 0, mate: 0, brilliant: 0 },
  totalSolved: 0,
  totalAttempts: 0,
  lastPlayedMode: 'regular',
});

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback();
    return JSON.parse(raw);
  } catch {
    return fallback();
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (err) {
    console.warn('Could not save local progress:', err);
    return false;
  }
}

function mergeProfile(profile) {
  const base = defaultProfile();
  return {
    ...base,
    ...profile,
    settings: { ...base.settings, ...(profile.settings || {}) },
    ratingHistory: Array.isArray(profile.ratingHistory) && profile.ratingHistory.length
      ? profile.ratingHistory.slice(-40)
      : base.ratingHistory,
  };
}

function mergePuzzles(value) {
  const base = defaultPuzzles();
  return {
    ...base,
    ...value,
    solved: {
      regular: value?.solved?.regular || [],
      mate: value?.solved?.mate || [],
      brilliant: value?.solved?.brilliant || [],
    },
    stats: {
      regular: { ...base.stats.regular, ...(value?.stats?.regular || {}) },
      mate: { ...base.stats.mate, ...(value?.stats?.mate || {}) },
      brilliant: { ...base.stats.brilliant, ...(value?.stats?.brilliant || {}) },
    },
    current: { ...base.current, ...(value?.current || {}) },
  };
}

let profile = mergeProfile(read(PROFILE_KEY, defaultProfile));
let puzzles = mergePuzzles(read(PUZZLE_KEY, defaultPuzzles));

export function getProfile() {
  return profile;
}

export function saveProfile(next = profile) {
  profile = mergeProfile(next);
  write(PROFILE_KEY, profile);
  return profile;
}

export function updateProfile(updater) {
  const next = typeof updater === 'function' ? updater({ ...profile }) : { ...profile, ...updater };
  return saveProfile(next);
}

export function getPuzzleProgress() {
  return puzzles;
}

export function savePuzzleProgress(next = puzzles) {
  puzzles = mergePuzzles(next);
  write(PUZZLE_KEY, puzzles);
  return puzzles;
}

export function updatePuzzleProgress(updater) {
  const next = typeof updater === 'function' ? updater({ ...puzzles }) : { ...puzzles, ...updater };
  return savePuzzleProgress(next);
}

export function setCurrentPuzzle(mode, index) {
  return updatePuzzleProgress((state) => {
    state.current[mode] = Math.max(0, index);
    state.lastPlayedMode = mode;
    return state;
  });
}

export function recordPuzzleAttempt(mode) {
  return updatePuzzleProgress((state) => {
    state.stats[mode].attempts += 1;
    state.totalAttempts += 1;
    return state;
  });
}

function dayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function daysBetweenKeys(a, b) {
  if (!a || !b) return Infinity;
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  const first = Date.UTC(ay, am - 1, ad);
  const second = Date.UTC(by, bm - 1, bd);
  return Math.round((second - first) / 86_400_000);
}

export function recordPuzzleSolved(mode, puzzleId, { attempts = 1, gaveUp = false } = {}) {
  let streakUpdate = null;
  updatePuzzleProgress((state) => {
    if (!state.solved[mode].includes(puzzleId) && !gaveUp) {
      state.solved[mode].push(puzzleId);
      state.stats[mode].solved += 1;
      state.totalSolved += 1;
    }
    if (gaveUp) state.stats[mode].failed += 1;
    return state;
  });

  if (!gaveUp) {
    const today = dayKey();
    streakUpdate = updateProfile((next) => {
      if (next.lastPuzzleDay !== today) {
        const gap = daysBetweenKeys(next.lastPuzzleDay, today);
        next.puzzleStreak = gap === 1 ? next.puzzleStreak + 1 : 1;
        next.bestPuzzleStreak = Math.max(next.bestPuzzleStreak, next.puzzleStreak);
        next.lastPuzzleDay = today;
      }
      return next;
    });
  }
  return { profile: streakUpdate || profile, attempts };
}

export function getGames() {
  return read(GAMES_KEY, () => []);
}

export function saveGame(game) {
  const games = getGames().filter((item) => item.id !== game.id);
  games.unshift({ ...game, id: game.id || uid('game') });
  write(GAMES_KEY, games.slice(0, MAX_SAVED_GAMES));
  return games[0];
}

export function getLastGame() {
  return getGames()[0] || null;
}

export function getGame(id) {
  return getGames().find((game) => game.id === id) || null;
}

export function deleteGame(id) {
  write(GAMES_KEY, getGames().filter((game) => game.id !== id));
}

export function clearAllProgress() {
  localStorage.removeItem(PROFILE_KEY);
  localStorage.removeItem(GAMES_KEY);
  localStorage.removeItem(PUZZLE_KEY);
  profile = defaultProfile();
  puzzles = defaultPuzzles();
}

export function expectedScore(playerRating, opponentRating) {
  return 1 / (1 + 10 ** ((opponentRating - playerRating) / 400));
}

export function estimatePerformance({ opponentRating, accuracy = 65, result = 'draw' }) {
  const score = result === 'win' ? 1 : result === 'loss' ? 0 : 0.5;
  const adjustment = (score - 0.5) * 180 + (accuracy - 62) * 16;
  return Math.round(clamp(opponentRating + adjustment, 300, 3000));
}

export function calculateRatingChange({ rating, opponentRating, result, accuracy = 65 }) {
  const score = result === 'win' ? 1 : result === 'loss' ? 0 : 0.5;
  const expected = expectedScore(rating, opponentRating);
  const base = 24 * (score - expected);
  const accuracyBonus = clamp((accuracy - 65) * 0.35, -10, 10);
  const raw = base + accuracyBonus;
  let delta = Math.round(clamp(raw, -42, 42));
  // A win should never feel punitive, and a loss should still teach something.
  if (score === 1 && delta < 2) delta = 2;
  if (score === 0 && delta > -2) delta = -2;
  return { delta, expected, performance: estimatePerformance({ opponentRating, accuracy, result }) };
}

export function applyGameResult({ result, botRating, accuracy, opponentName, playerColor }) {
  const ratingBefore = profile.rating;
  const { delta, performance } = calculateRatingChange({
    rating: ratingBefore,
    opponentRating: botRating,
    result,
    accuracy,
  });
  const ratingAfter = Math.round(clamp(ratingBefore + delta, 300, 3000));
  const now = Date.now();

  const updated = updateProfile((next) => {
    next.rating = ratingAfter;
    next.gamesPlayed += 1;
    next.wins += result === 'win' ? 1 : 0;
    next.losses += result === 'loss' ? 1 : 0;
    next.draws += result === 'draw' ? 1 : 0;
    next.bestAccuracy = next.bestAccuracy == null ? accuracy : Math.max(next.bestAccuracy, accuracy);
    next.ratingHistory = [...next.ratingHistory, { rating: ratingAfter, ts: now }].slice(-40);
    return next;
  });

  return {
    ratingBefore,
    ratingAfter,
    delta,
    performance,
    profile: updated,
    opponentName,
    playerColor,
  };
}

export function botForRating(rating) {
  const normalized = clamp(Number(rating) || 800, 300, 3000);
  return BOT_TIERS.find((tier) => normalized <= tier.max) || BOT_TIERS[BOT_TIERS.length - 1];
}

export function allBotTiers() {
  return BOT_TIERS;
}

export function recentForm(games = getGames(), limit = 6) {
  return games
    .slice(0, limit)
    .map((game) => ({
      result: game.resultForPlayer,
      accuracy: game.review?.playerAccuracy ?? null,
      delta: game.review?.ratingDelta ?? 0,
      ts: game.finishedAt || game.createdAt,
    }))
    .reverse();
}

export function accuracyAverage(games = getGames(), limit = 10) {
  const values = games
    .slice(0, limit)
    .map((game) => game.review?.playerAccuracy)
    .filter((value) => Number.isFinite(value));
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function formatPlayerName(name) {
  return String(name || 'Guest player').trim() || 'Guest player';
}