import { Chess } from '../vendor/chess.js';

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
export const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (char) => {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return map[char];
  });
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const uid = (prefix = 'id') =>
  `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
export const initials = (name) =>
  String(name || 'G')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('') || 'G';

/* -------------------------------------------------------------------------- */
/* Icons                                                                      */
/* -------------------------------------------------------------------------- */

const ICON_PATHS = {
  home: '<path d="M3.5 10.8 12 3.8l8.5 7"/><path d="M5.4 9.7v9.1c0 .8.6 1.4 1.4 1.4h3.1v-5.4h4.2v5.4h3.1c.8 0 1.4-.6 1.4-1.4V9.7"/>',
  swords:
    '<path d="m14.5 4.5 5-1-1 5-7.8 7.8-3-3 7.8-7.8Z"/><path d="m4.5 14.5-1 5 5-1 7.8-7.8-3-3-7.8 7.8Z"/><path d="m6.5 17.5 2-2"/><path d="m15.5 6.5 2 2"/>',
  puzzle:
    '<path d="M9 4.2c0-1.2 1-2.2 2.2-2.2h1.6C14 2 15 3 15 4.2V6h2.8c.7 0 1.2.5 1.2 1.2v2.6h1.2a1.9 1.9 0 1 1 0 3.8H19V17c0 .6-.5 1-1 1h-2.8v1.8c0 1.2-1 2.2-2.2 2.2h-1.6c-1.2 0-2.2-1-2.2-2.2V18H6c-.6 0-1-.4-1-1v-2.6H3.8a1.9 1.9 0 1 1 0-3.8H5V7.2c0-.7.5-1.2 1.2-1.2H9V4.2Z"/>',
  chart:
    '<path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M22 20V6"/><path d="M2 20h21"/>',
  spark:
    '<path d="m12 2 1.4 5.2L18 9.5l-4.6 2.3L12 17l-1.4-5.2L6 9.5l4.6-2.3L12 2Z"/><path d="m19 16 .7 2.3L22 19.5l-2.3.7L19 22l-.7-2.8-2.3-.7 2.3-.7L19 16Z"/><path d="m5 3 .6 1.8 1.9.7-1.9.6L5 8l-.6-1.9-1.9-.6 1.9-.7L5 3Z"/>',
  bolt: '<path d="m13 2-8 12h6l-1 8 9-13h-6l0-7Z"/>',
  settings:
    '<circle cx="12" cy="12" r="3.1"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1.03 1.55V21h-4v-.08A1.7 1.7 0 0 0 8.96 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1.03H3v-4h.08A1.7 1.7 0 0 0 4.6 8.94a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 8.96 4.6 1.7 1.7 0 0 0 10 3.05V3h4v.08a1.7 1.7 0 0 0 1.03 1.55 1.7 1.7 0 0 0 1.88-.34l.06-.06 2.83 2.83-.06.06a1.7 1.7 0 0 0-.34 1.88A1.7 1.7 0 0 0 20.92 10H21v4h-.08A1.7 1.7 0 0 0 19.4 15Z"/>',
  volume:
    '<path d="M5 9.5v5h3.5L14 19V5L8.5 9.5H5Z"/><path d="M17 8.5a5 5 0 0 1 0 7"/><path d="M19.5 5.8a8.4 8.4 0 0 1 0 12.4"/>',
  mute:
    '<path d="M5 9.5v5h3.5L14 19V5L8.5 9.5H5Z"/><path d="m17 9 5 6"/><path d="m22 9-5 6"/>',
  flame:
    '<path d="M12.4 2.5c.5 3.2-1.7 4.4-2.6 6.6-.7 1.7-.4 3.1.9 4.1-.1-1.5.8-2.7 2-3.6-.1 2.7 2.4 3.6 2.4 6.3 0 2-1.4 3.8-3.3 4.4 4.7-.2 7-3.4 7-7.1 0-4.5-3-7.2-6.4-10.7Z"/><path d="M10.4 20.3c-2.3-.5-3.9-2.3-3.9-4.8 0-2.1 1.1-3.4 2.2-4.6.6.9.7 1.8.5 2.7 1.3-.7 2.1-1.8 2.3-3.3 1.3 1.5 2 3.4 2 5.5 0 2.1-1.3 3.9-3.1 4.5Z"/>',
  menu: '<path d="M4 7h16"/><path d="M4 12h16"/><path d="M4 17h16"/>',
  close: '<path d="m6 6 12 12"/><path d="m18 6-12 12"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>',
  arrowLeft: '<path d="m15 18-6-6 6-6"/>',
  arrowRight: '<path d="m9 18 6-6-6-6"/>',
  arrowUpRight: '<path d="M7 17 17 7"/><path d="M8 7h9v9"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  star: '<path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z"/>',
  flip: '<path d="M4.5 9A7.6 7.6 0 0 1 19 6.6L21 9"/><path d="M19.5 15A7.6 7.6 0 0 1 5 17.4L3 15"/><path d="M21 4v5h-5"/><path d="M3 20v-5h5"/>',
  hint:
    '<path d="M9 18h6"/><path d="M10 21h4"/><path d="M8.2 14.2a7 7 0 1 1 7.6 0c-.7.5-1.1 1.2-1.3 2.3h-5c-.2-1.1-.6-1.8-1.3-2.3Z"/><path d="M12 6.5v4.2"/><circle cx="12" cy="13.3" r=".6" fill="currentColor" stroke="none"/>',
  flag:
    '<path d="M5 21V4"/><path d="M5 4.7c4-2.5 6 2.5 10 0v8c-4 2.5-6-2.5-10 0"/>',
  refresh:
    '<path d="M20 7v5h-5"/><path d="M4.5 17A8 8 0 0 0 19 14.2"/><path d="M4 17v-5h5"/><path d="M19.5 7A8 8 0 0 0 5 9.8"/>',
  check: '<path d="m5 12.4 4.2 4.2L19 6.8"/>',
  x: '<path d="m6 6 12 12"/><path d="m18 6-12 12"/>',
  book:
    '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v16H6.5A2.5 2.5 0 0 0 4 21.5v-16Z"/><path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H13v16h4.5a2.5 2.5 0 0 1 2.5 2.5v-16Z"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/>',
  trophy:
    '<path d="M7 4h10v5a5 5 0 0 1-10 0V4Z"/><path d="M7 6H3v2a4 4 0 0 0 4 4"/><path d="M17 6h4v2a4 4 0 0 1-4 4"/><path d="M12 14v4"/><path d="M8 21h8"/><path d="M9 18h6v3H9z"/>',
  robot:
    '<rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 3v4"/><circle cx="9" cy="13" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="13" r="1" fill="currentColor" stroke="none"/><path d="M9 16.5h6"/><path d="M2 12v3"/><path d="M22 12v3"/>',
  coach:
    '<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4.8 4v-4H6.5A2.5 2.5 0 0 1 4 13.5v-7Z"/><path d="M8 9h8"/><path d="M8 12h5"/>',
  crown:
    '<path d="m3 7 4.3 4L12 4l4.7 7L21 7l-2 11H5L3 7Z"/><path d="M5 18h14"/>',
  play: '<path d="m8 5 11 7-11 7V5Z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M8 5v14"/><path d="M16 5v14"/>',
  skipPrev: '<path d="M18 5v14L7 12l11-7Z"/><path d="M5 5v14"/>',
  skipNext: '<path d="M6 5v14l11-7L6 5Z"/><path d="M19 5v14"/>',
  user:
    '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><circle cx="12" cy="7.8" r=".8" fill="currentColor" stroke="none"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v10H4V8Z"/><circle cx="12" cy="13" r="3.2"/>',
  palette:
    '<path d="M12 3a9 9 0 0 0 0 18h1.2a1.8 1.8 0 0 0 1.2-3.1 1.8 1.8 0 0 1 1.2-3.1H18A3 3 0 0 0 21 11.8 9 9 0 0 0 12 3Z"/><circle cx="7.5" cy="10" r="1" fill="currentColor" stroke="none"/><circle cx="10" cy="6.8" r="1" fill="currentColor" stroke="none"/><circle cx="14" cy="6.8" r="1" fill="currentColor" stroke="none"/><circle cx="16.7" cy="10" r="1" fill="currentColor" stroke="none"/>',
  eye: '<path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.7"/>',
  trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="m6 7 1 14h10l1-14"/><path d="M10 11v6"/><path d="M14 11v6"/>',
  download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 20h16"/>',
  sparkle: '<path d="m12 2 2.1 7.9L22 12l-7.9 2.1L12 22l-2.1-7.9L2 12l7.9-2.1L12 2Z"/>',
};

export function icon(name, size = 20, className = '') {
  const path = ICON_PATHS[name] || ICON_PATHS.info;
  return `<svg class="icon ${className}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}

export function hydrateIcons(root = document) {
  for (const el of $$('[data-icon]', root)) {
    const name = el.dataset.icon;
    if (!name) continue;
    el.innerHTML = icon(name, Number(el.dataset.iconSize) || 20);
  }
}

/* -------------------------------------------------------------------------- */
/* Chess helpers                                                              */
/* -------------------------------------------------------------------------- */

export const PIECE_VALUE = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
export const PIECE_NAMES = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

export function toUci(move) {
  return `${move.from}${move.to}${move.promotion || ''}`;
}

export function uciToSan(fen, uci) {
  if (!uci) return '';
  const chess = new Chess(fen);
  try {
    const move = chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci[4] || undefined,
    });
    return move?.san || uci;
  } catch {
    return uci;
  }
}

export function pvToSan(fen, pv = [], limit = 8) {
  const chess = new Chess(fen);
  const result = [];
  for (const uci of pv.slice(0, limit)) {
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) break;
    try {
      const move = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci[4] || undefined,
      });
      if (!move) break;
      result.push(move.san);
    } catch {
      break;
    }
  }
  return result;
}

export function moveNumberLabel(fen, color) {
  const parts = fen.split(' ');
  const number = Number(parts[5] || 1);
  return `${number}${color === 'w' ? '.' : '...'}`;
}

export function parseScore(score) {
  if (!score) return null;
  if (score.type === 'mate') {
    if (score.value === 0) return -100000;
    return score.value > 0 ? 100000 - Math.abs(score.value) * 1000 : -100000 + Math.abs(score.value) * 1000;
  }
  return Number(score.value) || 0;
}

export function scoreForWhite(score, turn) {
  if (!score) return null;
  const value = turn === 'b' ? -score.value : score.value;
  return { type: score.type, value };
}

export function flipScore(score) {
  return score ? { type: score.type, value: -score.value } : null;
}

export function formatEval(score, perspective = 'white') {
  if (!score) return '—';
  const value = perspective === 'black' ? -score.value : score.value;
  if (score.type === 'mate') {
    if (value === 0) return '#';
    return `${value > 0 ? '' : '-'}M${Math.abs(value)}`;
  }
  const pawns = value / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

export function formatCp(cp) {
  const pawns = clamp(cp, -2000, 2000) / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

export function winPercent(cp) {
  return clamp(100 / (1 + Math.exp(-0.00368208 * clamp(cp, -1200, 1200))), 0, 100);
}

export function winLossForScores(beforeCp, afterCp) {
  return Math.max(0, winPercent(beforeCp) - winPercent(afterCp));
}

export function accuracyFromWinLosses(losses = []) {
  if (!losses.length) return null;
  const avg = losses.reduce((sum, value) => sum + value, 0) / losses.length;
  return clamp(103.1668 * Math.exp(-0.04354 * avg) - 3.1669, 0, 100);
}

export function accuracyFromCpLosses(losses = []) {
  if (!losses.length) return null;
  const avg = losses.reduce((sum, value) => sum + value, 0) / losses.length;
  // Convert an average centipawn loss to a win-probability-style loss, then
  // use the familiar Lichess accuracy curve. This keeps 0 CPL near 100%.
  const avgWin = Math.max(0.4, Math.min(20, Math.sqrt(avg) * 0.43));
  return clamp(103.1668 * Math.exp(-0.04354 * avgWin) - 3.1669, 0, 100);
}

export function formatSeconds(seconds) {
  const safe = Math.max(0, Math.ceil(Number(seconds) || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatRating(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return Math.round(num).toLocaleString();
}

export function formatDate(ts, options = {}) {
  if (!ts) return '';
  const date = new Date(ts);
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
    ...options,
  });
}

export function relativeDate(ts) {
  if (!ts) return 'Never';
  const diff = Date.now() - ts;
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return 'Just now';
  if (diff < hour) return `${Math.floor(diff / minute)} min ago`;
  if (diff < day) return `${Math.floor(diff / hour)} hr ago`;
  if (diff < 7 * day) return `${Math.floor(diff / day)} days ago`;
  return formatDate(ts);
}

export function plural(count, one, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`;
}

/* -------------------------------------------------------------------------- */
/* Move quality                                                               */
/* -------------------------------------------------------------------------- */

export const QUALITY = {
  brilliant: {
    name: 'Brilliant',
    symbol: '!!',
    tone: 'teal',
    description: 'A sound sacrifice that keeps the advantage.',
  },
  great: {
    name: 'Great',
    symbol: '!',
    tone: 'blue',
    description: 'A difficult or only move that keeps the win.',
  },
  best: {
    name: 'Best',
    symbol: '★',
    tone: 'green',
    description: 'The engine’s first choice.',
  },
  excellent: {
    name: 'Excellent',
    symbol: '✓',
    tone: 'green',
    description: 'Nearly as good as the best move.',
  },
  good: {
    name: 'Good',
    symbol: '✓',
    tone: 'sage',
    description: 'A sound move with a small cost.',
  },
  book: {
    name: 'Book',
    symbol: '▣',
    tone: 'sand',
    description: 'A known opening move.',
  },
  forced: {
    name: 'Forced',
    symbol: '→',
    tone: 'sage',
    description: 'The only legal move in the position.',
  },
  unrated: {
    name: 'Unrated',
    symbol: '–',
    tone: 'muted',
    description: 'The engine could not grade this move.',
  },
  inaccuracy: {
    name: 'Inaccuracy',
    symbol: '?!',
    tone: 'yellow',
    description: 'A small step in the wrong direction.',
  },
  mistake: {
    name: 'Mistake',
    symbol: '?',
    tone: 'orange',
    description: 'A meaningful chance was given away.',
  },
  miss: {
    name: 'Miss',
    symbol: '×',
    tone: 'orange',
    description: 'A winning continuation was available.',
  },
  blunder: {
    name: 'Blunder',
    symbol: '??',
    tone: 'red',
    description: 'A serious error that changes the game.',
  },
};

export const QUALITY_ORDER = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'forced', 'inaccuracy', 'mistake', 'miss', 'blunder'];

export function qualityIconSrc(label) {
  const known = QUALITY[label] ? label : 'unrated';
  return `/icons/quality/${known}.svg`;
}

export function qualityBadge(label, { size = 'md', label: showLabel = false } = {}) {
  const key = QUALITY[label] ? label : 'unrated';
  const q = QUALITY[key];
  return `<span class="quality quality-${key} quality-${size}" title="${esc(q.name)}: ${esc(q.description)}"><img class="quality-img" src="${qualityIconSrc(key)}" alt="${esc(q.name)}" draggable="false" />${showLabel ? `<span class="quality-name">${esc(q.name)}</span>` : ''}</span>`;
}

export function qualityClass(label) {
  return (QUALITY[label] || QUALITY.good).tone;
}

/* -------------------------------------------------------------------------- */
/* Misc                                                                       */
/* -------------------------------------------------------------------------- */

export function pgnFromGame({ moves, startFen, white, black, result, date = new Date() }) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  const hasCustomStart = startFen && startFen !== 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const headers = [
    `[Event "Gambit training game"]`,
    `[Site "Gambit"]`,
    `[Date "${y}.${m}.${d}"]`,
    `[White "${white}"]`,
    `[Black "${black}"]`,
    `[Result "${result}"]`,
    ...(hasCustomStart ? [`[FEN "${startFen}"]`, `[SetUp "1"]`] : []),
  ];
  const lines = [];
  let line = '';
  moves.forEach((move, index) => {
    const number = move.moveNumber || Math.floor(index / 2) + 1;
    if (move.color === 'w') {
      if (line) lines.push(line.trim());
      line = `${number}. ${move.san}`;
    } else if (!line) {
      line = `${number}... ${move.san}`;
    } else {
      line += ` ${move.san}`;
    }
  });
  if (line) lines.push(line.trim());
  lines.push(result);
  return `${headers.join('\n')}\n\n${lines.join(' ')}`;
}

export function downloadFile(filename, text, type = 'application/x-chess-pgn') {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}