import { allBotTiers, getProfile } from './store.js';

// A public, no-account highlight board. Only the display name, bot and SAN of a
// brilliant move are posted; saved games, ratings and PGNs never leave the
// device.
const DEFAULT_TOPIC = 'gambit-community-7c4e2a19d5b8';
const TOPIC = (typeof window !== 'undefined' && window.GAMBIT_COMMUNITY_TOPIC) || DEFAULT_TOPIC;
const FEED_URL = `https://ntfy.sh/${TOPIC}/json?poll=1&since=24h`;
const POST_URL = `https://ntfy.sh/${TOPIC}`;
const CACHE_MS = 30_000;
const SAN_RE = /^(?:O-O(?:-O)?|[KQRBNP]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBNP])?[+#]?|[a-h][1-8](?:=[QRBNP])?[+#]?)$/;

let cache = { at: 0, items: [], error: false };

function cleanName(value) {
  return String(value || '')
    .replace(/[\u0000-\u001f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 28);
}

function cleanSan(value) {
  const san = String(value || '').trim();
  return SAN_RE.test(san) ? san : '';
}

export function botIdFor(bot) {
  if (bot?.id) return bot.id;
  const variant = Number(bot?.variant);
  return allBotTiers().find((tier) => tier.variant === variant)?.id || null;
}

function parseFeed(text) {
  const bots = new Map(allBotTiers().map((tier) => [tier.id, tier]));
  const items = [];
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    let envelope;
    try {
      envelope = JSON.parse(line);
    } catch {
      continue;
    }
    if (envelope.event !== 'message' || !envelope.message) continue;
    let event;
    try {
      event = JSON.parse(envelope.message);
    } catch {
      continue;
    }
    if (event?.app !== 'gambit' || event.version !== 1 || event.type !== 'brilliant') continue;
    const bot = bots.get(event.botId);
    const san = cleanSan(event.san);
    if (!bot || !san) continue;
    const ts = Number(envelope.time) * 1000 || Number(event.ts) || 0;
    items.push({
      id: String(envelope.id || `${event.player}-${san}-${ts}`),
      player: cleanName(event.player) || 'A Gambit player',
      botId: bot.id,
      san,
      ts,
      shared: true,
    });
  }
  items.sort((a, b) => b.ts - a.ts);
  const seen = new Set();
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  }).slice(0, 8);
}

export async function loadBrilliantFeed({ force = false } = {}) {
  if (!force && Date.now() - cache.at < CACHE_MS) return cache;
  try {
    const response = await fetch(FEED_URL, {
      cache: 'no-store',
      signal: AbortSignal.timeout(6500),
    });
    if (!response.ok) throw new Error(`Board returned ${response.status}`);
    const items = parseFeed(await response.text());
    cache = { at: Date.now(), items, error: false };
    return cache;
  } catch (err) {
    cache = { at: Date.now(), items: cache.items || [], error: true };
    return cache;
  }
}

export async function shareBrilliantMove(game, move) {
  const profile = getProfile();
  if (profile.settings.shareBrilliant === false) return false;
  const botId = botIdFor(game?.bot);
  const san = cleanSan(move?.san);
  if (!botId || !san) return false;
  const event = {
    app: 'gambit',
    version: 1,
    type: 'brilliant',
    player: cleanName(profile.name) || 'A Gambit player',
    botId,
    san,
    ts: Date.now(),
  };
  try {
    const response = await fetch(POST_URL, {
      method: 'POST',
      body: JSON.stringify(event),
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      keepalive: true,
      signal: AbortSignal.timeout(8000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export function localBrilliantMoves(games = [], profile = getProfile(), limit = 3) {
  const items = [];
  for (const game of games) {
    if (!game || game.imported) continue;
    const botId = botIdFor(game.bot);
    if (!botId) continue;
    for (const move of game.moves || []) {
      if (move.color !== game.playerColor || move.classification?.label !== 'brilliant') continue;
      const san = cleanSan(move.san);
      if (!san) continue;
      items.push({
        id: `local-${game.id}-${move.ply}`,
        player: cleanName(profile.name) || 'You',
        botId,
        san,
        ts: game.finishedAt || game.createdAt || 0,
        local: true,
      });
    }
  }
  return items.sort((a, b) => b.ts - a.ts).slice(0, limit);
}
