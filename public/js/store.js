import { clamp, uid } from './utils.js';

const PROFILE_KEY = 'gambit.profile.v1';
const GAMES_KEY = 'gambit.games.v1';
const PUZZLE_KEY = 'gambit.puzzles.v1';
const MAX_SAVED_GAMES = 30;

const BOT_TIERS = [
  {
    id: 'ralsei',
    max: 749,
    name: 'Ralsei',
    title: 'The gentle guide',
    variant: 1,
    image: '/bots/ralsei.png',
    bio: 'A soft-spoken sparring partner who keeps the board tidy and gives you room to learn. He will still punish a loose piece.',
  },
  {
    id: 'lancer',
    max: 1099,
    name: 'Lancer',
    title: 'The mischievous prince',
    variant: 2,
    image: '/bots/lancer.png',
    bio: 'A playful prince with a taste for dramatic charges. Expect quick sorties, cheeky forks and the occasional overextension.',
  },
  {
    id: 'susie',
    max: 1449,
    name: 'Susie',
    title: 'The relentless brawler',
    variant: 3,
    image: '/bots/susie.png',
    bio: 'A blunt, aggressive brawler. Susie comes forward early, trades pieces and makes you earn every quiet move.',
  },
  {
    id: 'flowery',
    max: 1799,
    name: 'Flowery',
    title: 'The flower with a plan',
    variant: 4,
    image: '/bots/flowery.png',
    bio: 'A theatrical flower duelist who sets little traps, loves a grand sacrifice and never passes up a chance to perform.',
  },
  {
    id: 'roaring-knight',
    max: 2199,
    name: 'The Roaring Knight',
    title: 'The dark blade',
    variant: 5,
    image: '/bots/roaring-knight.png',
    avatarBg: 'linear-gradient(135deg,#2f3c45,#13181e)',
    bio: 'A silent, sharp shadow. The Knight gives very little away and turns one loose move into a lost position.',
  },
  {
    id: 'kaizo-knight',
    max: 3000,
    name: 'Kaizo Knight',
    title: 'The impossible duel',
    variant: 6,
    image: '/bots/kaizo-knight.png',
    avatarBg: 'linear-gradient(135deg,#4b2235,#1c1119)',
    bio: 'The Knight at its most relentless. Full-strength Stockfish, deep calculation and no free chances. Bring a plan and nerves.',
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
    shareBrilliant: true,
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

const LEGACY_BOT_NAMES = new Set(['Pip', 'Nova', 'Milo', 'Sable', 'Kestrel', 'Atlas', 'Hatted Ralsei']);

export function getGames() {
  const games = read(GAMES_KEY, () => []);
  let changed = false;
  const migrated = games.map((game) => {
    if (game?.imported || !game?.bot || !LEGACY_BOT_NAMES.has(game.bot.name)) return game;
    const tier = botForVariant(game.bot.variant);
    changed = true;
    return {
      ...game,
      bot: {
        ...game.bot,
        id: tier.id,
        name: tier.name,
        title: tier.title,
        variant: tier.variant,
        image: tier.image,
        avatarBg: tier.avatarBg,
        bio: tier.bio,
      },
    };
  });
  if (changed) write(GAMES_KEY, migrated);
  return migrated;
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

export function botForId(id) {
  return BOT_TIERS.find((tier) => tier.id === id) || null;
}

export function botForVariant(variant) {
  return BOT_TIERS[clamp(Number(variant) || 1, 1, BOT_TIERS.length) - 1] || BOT_TIERS[0];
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