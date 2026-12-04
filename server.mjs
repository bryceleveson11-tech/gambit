#!/usr/bin/env node
/**
 * Gambit — a local chess training app.
 *
 * The server is intentionally boring: it serves the static app, owns one
 * Stockfish process, and exposes two small endpoints (analysis and bot move).
 * Keeping the engine on the server gives the browser a full-strength
 * Stockfish 17 without shipping a 50 MB WASM bundle.
 */
import http from 'node:http';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Chess } from './public/vendor/chess.js';
import { detectSacrifice } from './public/js/tactics.js';
import { classifyMove } from './public/js/classify.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const CACHE_DIR = path.join(__dirname, 'cache');
const CACHE_FILE = path.join(CACHE_DIR, 'evals.json');
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 4174);
const ENGINE_THREADS = Math.max(1, Number(process.env.ENGINE_THREADS || 4));
const ENGINE_HASH = Math.max(32, Number(process.env.ENGINE_HASH || 192));
const JOB_TIMEOUT_MS = Number(process.env.ENGINE_TIMEOUT_MS || 90000);
const MAX_CACHE_ENTRIES = 25000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.mp3': 'audio/mpeg',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

/* -------------------------------------------------------------------------- */
/* Engine                                                                     */
/* -------------------------------------------------------------------------- */

function findEngine() {
  if (process.env.STOCKFISH_PATH) {
    return spawnSync('test', ['-x', process.env.STOCKFISH_PATH]).status === 0
      ? process.env.STOCKFISH_PATH
      : null;
  }

  const bundled = path.join(__dirname, 'bin', 'stockfish', 'stockfish-macos-m1-apple-silicon');
  const candidates = [
    bundled,
    path.join(__dirname, 'bin', 'stockfish', 'stockfish-macos-x86-64-avx2'),
    path.join(__dirname, 'bin', 'stockfish', 'stockfish-ubuntu-x86-64-avx2'),
    path.join(__dirname, 'bin', 'stockfish', 'stockfish.exe'),
    // Handy for this workspace: re-use the engine from the sibling project.
    path.resolve(__dirname, '..', 'brilliant-radar', 'bin', 'stockfish', 'stockfish-macos-m1-apple-silicon'),
    '/opt/homebrew/bin/stockfish',
    '/usr/local/bin/stockfish',
  ];

  for (const candidate of candidates) {
    if (spawnSync('test', ['-x', candidate]).status === 0) return candidate;
  }

  const which = spawnSync('which', ['stockfish'], { encoding: 'utf8' });
  return which.status === 0 && which.stdout.trim() ? which.stdout.trim() : null;
}

function strengthForElo(rawElo) {
  const elo = Math.max(400, Math.min(2900, Number(rawElo) || 900));
  let skill;
  let depth;
  if (elo < 600) {
    skill = 0;
    depth = 2;
  } else if (elo < 800) {
    skill = 1;
    depth = 3;
  } else if (elo < 1000) {
    skill = 2;
    depth = 3;
  } else if (elo < 1200) {
    skill = 3;
    depth = 4;
  } else if (elo < 1400) {
    skill = 5;
    depth = 5;
  } else if (elo < 1600) {
    skill = 7;
    depth = 6;
  } else if (elo < 1800) {
    skill = 9;
    depth = 7;
  } else if (elo < 2000) {
    skill = 11;
    depth = 8;
  } else if (elo < 2200) {
    skill = 13;
    depth = 9;
  } else if (elo < 2400) {
    skill = 15;
    depth = 10;
  } else if (elo < 2600) {
    skill = 17;
    depth = 11;
  } else if (elo < 2800) {
    skill = 19;
    depth = 12;
  } else {
    skill = 20;
    depth = 14;
  }
  return { elo, skill, depth };
}

class Stockfish {
  constructor(binary) {
    this.binary = binary;
    this.proc = null;
    this.buffer = '';
    this.ready = false;
    this.name = 'Stockfish';
    this.startPromise = null;
    this.current = null;
    this.queue = [];
    this.pumping = false;
    this.initListeners = new Set();
    this.lastError = null;
  }

  get status() {
    return {
      binary: this.binary,
      ready: this.ready,
      name: this.name,
      error: this.lastError,
      busy: Boolean(this.current),
      queued: this.queue.length,
      threads: ENGINE_THREADS,
    };
  }

  async ensureStarted() {
    if (this.ready && this.proc) return;
    if (this.startPromise) return this.startPromise;
    this.startPromise = this.#start().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  async #start() {
    if (!this.binary) {
      this.lastError = 'Stockfish binary not found. Put a Stockfish binary in bin/stockfish or set STOCKFISH_PATH.';
      throw new Error(this.lastError);
    }

    this.ready = false;
    this.lastError = null;
    this.buffer = '';
    const proc = spawn(this.binary, [], { stdio: ['pipe', 'pipe', 'pipe'], cwd: __dirname });
    this.proc = proc;

    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => this.#onData(chunk));
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk) => {
      const text = chunk.trim();
      if (text) console.error('[stockfish]', text);
    });
    proc.on('error', (err) => {
      this.lastError = err.message;
      this.#failCurrent(err);
    });
    proc.on('exit', (code, signal) => {
      if (this.proc !== proc) return;
      this.ready = false;
      this.proc = null;
      const err = new Error(`Stockfish exited unexpectedly (${signal || code}).`);
      this.lastError = err.message;
      this.#failCurrent(err);
      if (this.current) return;
      this.#pump();
    });

    this.#send('uci');
    await this.#waitFor((line) => line === 'uciok', 10000, 'UCI handshake timed out.');
    this.#send(`setoption name Threads value ${ENGINE_THREADS}`);
    this.#send(`setoption name Hash value ${ENGINE_HASH}`);
    this.#send('setoption name UCI_ShowWDL value false');
    this.#send('isready');
    await this.#waitFor((line) => line === 'readyok', 20000, 'Stockfish did not become ready.');
    this.ready = true;
    console.log(`[engine] ${this.name} ready (${ENGINE_THREADS} threads, ${ENGINE_HASH} MB hash)`);
  }

  #send(command) {
    if (!this.proc) throw new Error('Stockfish is not running.');
    this.proc.stdin.write(`${command}\n`);
  }

  #onData(chunk) {
    this.buffer += chunk;
    let newline;
    while ((newline = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (line) this.#onLine(line);
    }
  }

  #onLine(line) {
    if (line.startsWith('id name ')) {
      this.name = line.slice(8).trim();
    }
    for (const listener of this.initListeners) listener(line);
    if (line === 'uciok' || line === 'readyok') return;
    if (line.startsWith('info ') && this.current) {
      const parsed = this.#parseInfo(line);
      if (!parsed) return;
      if (parsed.score) {
        const previous = this.current.lines.get(parsed.multipv);
        if (!previous || parsed.depth >= previous.depth) {
          this.current.lines.set(parsed.multipv, parsed);
        }
      }
      if (parsed.depth > this.current.depth) this.current.depth = parsed.depth;
      return;
    }
    if (line.startsWith('bestmove') && this.current) {
      const current = this.current;
      this.current = null;
      clearTimeout(current.timer);
      const bestMove = line.split(/\s+/)[1] || null;
      const lines = [...current.lines.values()]
        .sort((a, b) => a.multipv - b.multipv)
        .map(({ multipv, depth, score, pv }) => ({ multipv, depth, score, pv }));
      current.resolve({
        bestMove,
        depth: current.depth,
        lines,
        elo: current.elo || null,
        skill: current.skill ?? null,
      });
      this.#pump();
    }
  }

  #parseInfo(line) {
    const tokens = line.split(/\s+/);
    const at = (name) => tokens.indexOf(name);
    const depthIndex = at('depth');
    if (depthIndex < 0) return null;
    const depth = Number(tokens[depthIndex + 1]);
    if (!Number.isFinite(depth)) return null;

    let multipv = 1;
    const multipvIndex = at('multipv');
    if (multipvIndex >= 0) multipv = Number(tokens[multipvIndex + 1]) || 1;

    const scoreIndex = at('score');
    let score = null;
    if (scoreIndex >= 0) {
      const type = tokens[scoreIndex + 1];
      const value = Number(tokens[scoreIndex + 2]);
      if ((type === 'cp' || type === 'mate') && Number.isFinite(value)) score = { type, value };
    }

    const pvIndex = at('pv');
    const pv = pvIndex >= 0 ? tokens.slice(pvIndex + 1) : null;
    return { depth, multipv, score, pv };
  }

  #waitFor(predicate, timeoutMs, message) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.initListeners.delete(listener);
        this.lastError = message;
        reject(new Error(message));
      }, timeoutMs);
      const listener = (line) => {
        if (!predicate(line)) return;
        clearTimeout(timer);
        this.initListeners.delete(listener);
        resolve(line);
      };
      this.initListeners.add(listener);
    });
  }

  analyze(fen, depth = 12, multipv = 3) {
    return this.#enqueue({ type: 'analysis', fen, depth, multipv });
  }

  move(fen, elo) {
    const strength = strengthForElo(elo);
    return this.#enqueue({ type: 'move', fen, ...strength });
  }

  #enqueue(job) {
    return new Promise((resolve, reject) => {
      this.queue.push({ ...job, resolve, reject });
      this.#pump();
    });
  }

  async #pump() {
    if (this.current || this.pumping || !this.queue.length) return;
    this.pumping = true;
    try {
      await this.ensureStarted();
    } catch (err) {
      this.pumping = false;
      const job = this.queue.shift();
      if (job) job.reject(err);
      return;
    }
    this.pumping = false;
    if (this.current) return;
    const job = this.queue.shift();
    if (!job) return;

    const timer = setTimeout(() => {
      if (this.current?.job !== job) return;
      this.current = null;
      this.lastError = 'Stockfish analysis timed out.';
      job.reject(new Error('Stockfish analysis timed out.'));
      this.#kill();
      this.#pump();
    }, JOB_TIMEOUT_MS);

    this.current = {
      job,
      lines: new Map(),
      depth: 0,
      resolve: job.resolve,
      reject: job.reject,
      timer,
      elo: job.elo,
      skill: job.skill,
    };

    try {
      this.#send('setoption name MultiPV value ' + (job.type === 'analysis' ? job.multipv : 1));
      this.#send('setoption name Skill Level value ' + (job.skill ?? 20));
      this.#send('setoption name UCI_LimitStrength value false');
      this.#send(`position fen ${job.fen}`);
      this.#send(`go depth ${job.depth}`);
    } catch (err) {
      clearTimeout(timer);
      this.current = null;
      job.reject(err);
      this.#kill();
      this.#pump();
    }
  }

  #failCurrent(err) {
    if (!this.current) return;
    const current = this.current;
    this.current = null;
    clearTimeout(current.timer);
    current.reject(err);
  }

  #kill() {
    if (!this.proc) return;
    const proc = this.proc;
    this.proc = null;
    this.ready = false;
    try {
      proc.kill('SIGKILL');
    } catch {
      /* empty */
    }
  }

  async stop() {
    this.#kill();
  }
}

/* -------------------------------------------------------------------------- */
/* Cache                                                                      */
/* -------------------------------------------------------------------------- */

const evalCache = new Map();
let cacheTimer = null;

async function loadCache() {
  try {
    const parsed = JSON.parse(await readFile(CACHE_FILE, 'utf8'));
    if (Array.isArray(parsed)) {
      for (const [key, value] of parsed) evalCache.set(key, value);
    }
    console.log(`[cache] loaded ${evalCache.size} evaluations`);
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('[cache]', err.message);
  }
}

function cacheSet(key, value) {
  evalCache.set(key, value);
  if (evalCache.size > MAX_CACHE_ENTRIES) {
    for (const oldKey of evalCache.keys()) {
      evalCache.delete(oldKey);
      if (evalCache.size <= MAX_CACHE_ENTRIES) break;
    }
  }
  clearTimeout(cacheTimer);
  cacheTimer = setTimeout(() => saveCache(), 1200);
  cacheTimer.unref?.();
}

async function saveCache() {
  clearTimeout(cacheTimer);
  cacheTimer = null;
  try {
    await mkdir(CACHE_DIR, { recursive: true });
    const tmp = `${CACHE_FILE}.tmp`;
    await writeFile(tmp, JSON.stringify([...evalCache.entries()]));
    await rename(tmp, CACHE_FILE);
  } catch (err) {
    console.error('[cache] save failed:', err.message);
  }
}

/* -------------------------------------------------------------------------- */
/* HTTP helpers                                                               */
/* -------------------------------------------------------------------------- */

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

async function readJson(req, limit = 128 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw httpError(413, 'Request body is too large.');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw httpError(400, 'Invalid JSON.');
  }
}

function validFen(fen) {
  if (typeof fen !== 'string' || fen.length > 120) return false;
  try {
    const chess = new Chess(fen);
    return Boolean(chess.fen());
  } catch {
    return false;
  }
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/* -------------------------------------------------------------------------- */
/* API                                                                        */
/* -------------------------------------------------------------------------- */

async function analyzePosition(body) {
  const fen = String(body.fen || '').trim();
  const depth = clamp(Number(body.depth) || 12, 6, 20);
  const multipv = clamp(Number(body.multipv) || 3, 1, 5);
  if (!validFen(fen)) throw httpError(400, 'That position is not a legal FEN.');
  if (!engineBinary) throw httpError(503, 'Stockfish is not installed.');

  const key = `v1|${depth}|${multipv}|${fen}`;
  const cached = evalCache.get(key);
  if (cached) return { ...cached, cached: true };

  const result = await engine.analyze(fen, depth, multipv);
  if (!result.lines.length) throw httpError(502, 'Stockfish returned no analysis.');
  const payload = {
    fen,
    depth: result.depth,
    multipv,
    bestMove: result.bestMove,
    lines: result.lines,
  };
  cacheSet(key, payload);
  return { ...payload, cached: false };
}

async function botMove(body) {
  const fen = String(body.fen || '').trim();
  const elo = clamp(Number(body.elo) || 900, 400, 2900);
  if (!validFen(fen)) throw httpError(400, 'That position is not a legal FEN.');
  if (!engineBinary) throw httpError(503, 'Stockfish is not installed.');

  const chess = new Chess(fen);
  if (chess.isGameOver()) throw httpError(400, 'The game is already over.');
  const thoughtMs = clamp(320 + ((elo - 400) / 2500) * 800, 320, 1200);
  const started = Date.now();
  const result = await engine.move(fen, elo);
  const uci = result.bestMove;
  if (!uci || uci === '(none)') throw httpError(502, 'Stockfish did not return a move.');

  const played = chess.move({
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    promotion: uci[4] || undefined,
  });
  if (!played) throw httpError(502, 'Stockfish returned an illegal move.');

  // Keep a little human rhythm rather than snapping back in 30 ms.
  const wait = Math.max(0, thoughtMs - (Date.now() - started));
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait));

  return {
    elo,
    skill: result.skill,
    depth: result.depth,
    move: {
      uci: played.from + played.to + (played.promotion || ''),
      san: played.san,
      from: played.from,
      to: played.to,
      promotion: played.promotion || null,
      color: played.color,
      captured: played.captured || null,
      flags: played.flags,
    },
  };
}




/* -------------------------------------------------------------------------- */
/* Active brilliant-chance bot                                                */
/* -------------------------------------------------------------------------- */

function uciOfMove(move) {
  return move.from + move.to + (move.promotion || '');
}

function movePayload(chess, move) {
  return {
    uci: uciOfMove(move),
    san: move.san,
    from: move.from,
    to: move.to,
    promotion: move.promotion || null,
    color: move.color,
    captured: move.captured || null,
    flags: move.flags,
  };
}

async function verifyBrilliantCandidate({ botMove, fen, afterBotFen, playerUci, playerRating, playerColor }) {
  const afterPlayer = new Chess(afterBotFen);
  let playerMove;
  try {
    playerMove = afterPlayer.move({
      from: playerUci.slice(0, 2),
      to: playerUci.slice(2, 4),
      promotion: playerUci[4] || undefined,
    });
  } catch {
    return null;
  }
  if (!playerMove || afterPlayer.isGameOver()) return null;

  let preAnalysis;
  let postAnalysis;
  try {
    preAnalysis = await engine.analyze(afterBotFen, 12, 3);
    postAnalysis = await engine.analyze(afterPlayer.fen(), 12, 3);
  } catch {
    return null;
  }

  let classification = null;
  try {
    classification = classifyMove({
      fenBefore: afterBotFen,
      fenAfter: afterPlayer.fen(),
      uci: playerUci,
      color: playerColor,
      ply:
        (Number(fen.split(' ')[5]) || 1) * 2 -
        1 +
        (fen.split(' ')[1] === 'w' ? 0 : 1),
      preAnalysis,
      postAnalysis,
      moveSan: playerMove.san,
      playerRating,
    });
  } catch {
    classification = null;
  }
  if (classification?.label !== 'brilliant') return null;
  return {
    setup: true,
    move: movePayload(new Chess(fen), botMove),
  };
}

async function botBrilliantChance(body) {
  const fen = String(body.fen || '').trim();
  const elo = clamp(Number(body.elo) || 900, 400, 2900);
  const playerRating = clamp(Number(body.playerRating) || 1200, 100, 3000);
  if (!validFen(fen)) throw httpError(400, 'That position is not a legal FEN.');
  if (!engineBinary) throw httpError(503, 'Stockfish is not installed.');

  const chess = new Chess(fen);
  if (chess.isGameOver()) throw httpError(400, 'The game is already over.');
  const playerColor = chess.turn() === 'w' ? 'b' : 'w';
  const deadline = Date.now() + 12000;
  const seen = new Set();
  let verifications = 0;

  async function consider(botMove, afterBot, playerUci) {
    const botKey = uciOfMove(botMove);
    if (seen.has(botKey)) return null;
    seen.add(botKey);
    if (verifications >= 4 || Date.now() > deadline) return null;
    if (!detectSacrifice(afterBot.fen(), playerUci).isSacrifice) return null;
    verifications += 1;
    return verifyBrilliantCandidate({
      botMove,
      fen,
      afterBotFen: afterBot.fen(),
      playerUci,
      playerRating,
      playerColor,
    });
  }

  // First inspect the engine's principal variations. This finds chances where
  // the bot's move is natural and the player's best reply is already a
  // sacrifice.
  const broad = await engine.analyze(fen, 12, 8);
  for (const line of broad.lines || []) {
    if (!line.pv || line.pv.length < 2) continue;
    const botUci = line.pv[0];
    const playerUci = line.pv[1];
    if (!botUci || !playerUci) continue;
    const afterBot = new Chess(fen);
    let botMove;
    try {
      botMove = afterBot.move({
        from: botUci.slice(0, 2),
        to: botUci.slice(2, 4),
        promotion: botUci[4] || undefined,
      });
    } catch {
      continue;
    }
    if (!botMove || afterBot.isGameOver()) continue;
    if (afterBot.moves().length <= 1) continue;
    const verified = await consider(botMove, afterBot, playerUci);
    if (verified) return verified;
    if (Date.now() > deadline) return { setup: false, elo, depth: broad.depth };
  }

  // If the engine's top lines are quiet, look for a plausible move that
  // deliberately creates the sacrifice. We only consider forcing player
  // replies (captures/checks) so the scan stays fast.
  const legal = chess.moves({ verbose: true });
  const candidates = [];
  for (const botMove of legal) {
    if (Date.now() > deadline) break;
    const afterBot = new Chess(fen);
    let played;
    try {
      played = afterBot.move({
        from: botMove.from,
        to: botMove.to,
        promotion: botMove.promotion || undefined,
      });
    } catch {
      continue;
    }
    if (!played || afterBot.isGameOver()) continue;
    const replies = afterBot.moves({ verbose: true });
    if (replies.length <= 1) continue;
    const sacrifices = [];
    for (const reply of replies) {
      if (!reply.captured && !reply.san.includes('+') && !reply.san.includes('#')) continue;
      if (detectSacrifice(afterBot.fen(), uciOfMove(reply)).isSacrifice) {
        sacrifices.push(uciOfMove(reply));
      }
    }
    if (!sacrifices.length) continue;
    candidates.push({ botMove: played, afterBot, sacrifices });
  }

  // Prefer the most forcing invitations and analyze their resulting positions
  // shallowly before spending deep verification time.
  candidates.sort((a, b) => b.sacrifices.length - a.sacrifices.length);
  for (const candidate of candidates.slice(0, 8)) {
    if (Date.now() > deadline) break;
    let shallow;
    try {
      shallow = await engine.analyze(candidate.afterBot.fen(), 8, 3);
    } catch {
      continue;
    }
    const topReplies = new Set((shallow.lines || []).map((line) => line.pv?.[0]).filter(Boolean));
    const playerUci = candidate.sacrifices.find((uci) => topReplies.has(uci));
    if (!playerUci) continue;
    const verified = await consider(candidate.botMove, candidate.afterBot, playerUci);
    if (verified) return verified;
    if (Date.now() > deadline) break;
  }

  return { setup: false, elo, depth: broad.depth };
}


/* -------------------------------------------------------------------------- */
/* Endless puzzles from the Lichess puzzle feed                                */
/* -------------------------------------------------------------------------- */

const PUZZLE_UA = 'Gambit local chess trainer (personal use)';
const recentExternalPuzzles = { regular: [], mate: [], brilliant: [] };

const THEME_LABELS = {
  fork: 'Fork',
  pin: 'Pin',
  skewer: 'Skewer',
  sacrifice: 'Sacrifice',
  discoveredAttack: 'Discovered attack',
  deflection: 'Deflection',
  attraction: 'Attraction',
  hangingPiece: 'Hanging piece',
  promotion: 'Promotion',
  endgame: 'Endgame',
  middlegame: 'Middlegame',
  opening: 'Opening',
  kingsideAttack: 'Kingside attack',
  queensideAttack: 'Queenside attack',
  exposedKing: 'Exposed king',
  trappedPiece: 'Trapped piece',
  quietMove: 'Quiet move',
  backRankMate: 'Back-rank mate',
  smotheredMate: 'Smothered mate',
  promotionWithCheck: 'Promotion with check',
  enPassant: 'En passant',
  doubleCheck: 'Double check',
  discoveredCheck: 'Discovered check',
  checkmate: 'Checkmate',
};

const THEME_PRIORITY = [
  'sacrifice',
  'mateIn1',
  'mateIn2',
  'mateIn3',
  'fork',
  'pin',
  'skewer',
  'discoveredAttack',
  'deflection',
  'attraction',
  'hangingPiece',
  'promotion',
  'endgame',
  'middlegame',
  'opening',
  'kingsideAttack',
];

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
  sacrifice: 'Material can be given up if every reply is forced. Look for a check or a capture.',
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

function lichessDifficultyFor(rating) {
  if (rating < 850) return 'easiest';
  if (rating < 1150) return 'easier';
  if (rating < 1500) return 'normal';
  if (rating < 1850) return 'harder';
  return 'hardest';
}

function humanizeTheme(theme) {
  if (THEME_LABELS[theme]) return THEME_LABELS[theme];
  if (theme.startsWith('mateIn')) return `Mate in ${theme.slice(6)}`;
  return theme;
}

function themeFor(puzzle, mode) {
  if (mode === 'brilliant') return 'sacrifice';
  if (mode === 'mate') return puzzle.themes.find((theme) => theme.startsWith('mateIn')) || 'mateIn2';
  return THEME_PRIORITY.find((theme) => puzzle.themes.includes(theme)) || puzzle.themes[0] || 'middlegame';
}

function uciSolutionToSan(fen, solution) {
  const chess = new Chess(fen);
  const line = [];
  for (const uci of solution) {
    try {
      const move = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci[4] || undefined,
      });
      if (!move) break;
      line.push(move.san);
    } catch {
      break;
    }
  }
  return line;
}

async function fetchLichessPuzzle(mode, rating) {
  const params = new URLSearchParams();
  params.set('difficulty', lichessDifficultyFor(rating));
  if (mode === 'mate') params.set('angle', 'mate');
  if (mode === 'brilliant') params.set('angle', 'sacrifice');

  let response;
  try {
    response = await fetch(`https://lichess.org/api/puzzle/next?${params}`, {
      headers: {
        'User-Agent': PUZZLE_UA,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(12000),
    });
  } catch (err) {
    throw new Error(`Live puzzle feed unavailable: ${err.message}`);
  }
  if (!response.ok) throw new Error(`Lichess puzzle feed returned HTTP ${response.status}.`);
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error('Lichess returned an unreadable puzzle.');
  }
  if (!payload?.puzzle?.fen || !Array.isArray(payload.puzzle.solution) || !payload.puzzle.solution.length) {
    throw new Error('Lichess returned an incomplete puzzle.');
  }
  return payload;
}

function recentExternalHas(mode, id) {
  return recentExternalPuzzles[mode].includes(id);
}

function rememberExternal(mode, id) {
  const list = recentExternalPuzzles[mode];
  list.push(id);
  if (list.length > 120) list.splice(0, list.length - 120);
}

async function validateBrilliantPuzzle(puzzle) {
  const firstMove = puzzle.solution[0];
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(firstMove)) return false;
  let sacrifice;
  try {
    sacrifice = detectSacrifice(puzzle.fen, firstMove);
  } catch {
    return false;
  }
  if (!sacrifice.isSacrifice) return false;

  let preAnalysis;
  let postAnalysis;
  try {
    preAnalysis = await engine.analyze(puzzle.fen, 12, 3);
    postAnalysis = await engine.analyze(sacrifice.fenAfter, 10, 1);
  } catch {
    return false;
  }

  const bestLine = preAnalysis.lines?.[0];
  const playedLine = preAnalysis.lines?.find((line) => line.pv?.[0] === firstMove);
  if (!bestLine || !playedLine || playedLine.multipv > 2) return false;

  const post = postAnalysis.lines?.[0]?.score;
  if (!post) return false;
  const moverScore = { type: post.type, value: -post.value };
  if (moverScore.type === 'mate') return moverScore.value > 0;
  if (post.type === 'mate' && post.value > 0) return false;
  return moverScore.value >= -80;
}

function dynamicPuzzleFromPayload(payload, mode, rating) {
  const puzzle = payload.puzzle;
  const theme = themeFor(puzzle, mode);
  const line = uciSolutionToSan(puzzle.fen, puzzle.solution);
  const sanLine = line.join(' ');
  const firstSan = line[0] || puzzle.solution[0];
  const mateTheme = puzzle.themes.find((tag) => tag.startsWith('mateIn'));
  const mateIn = mode === 'mate' && mateTheme ? Number(mateTheme.slice(6)) : null;
  const themeLabel = typeof theme === 'string' && theme.startsWith('mateIn')
    ? `Mate in ${theme.slice(6)}`
    : humanizeTheme(theme);
  const title = mode === 'brilliant'
    ? 'Live brilliant sacrifice'
    : mateIn
      ? `Live mate in ${mateIn}`
      : THEME_TITLES[theme] || 'Live tactic';
  const hint = mode === 'brilliant'
    ? 'At least one piece can be sacrificed. Look for the forcing continuation.'
    : mode === 'mate'
      ? 'Every move must be a check or a direct mating threat.'
      : THEME_HINTS[theme] || 'Start with checks, captures and threats.';
  const idea = mode === 'brilliant'
    ? `${firstSan} is the brilliant sacrifice. The engine-validated line runs ${sanLine}. Material comes back — or the attack simply becomes too strong.`
    : mode === 'mate'
      ? `${firstSan} starts a forced mate in ${mateIn}. The line runs ${sanLine}; every escape is covered.`
      : `${firstSan} is the key move. The engine line runs ${sanLine}. The ${themeLabel.toLowerCase()} keeps the initiative moving.`;
  const lesson = mode === 'brilliant'
    ? 'A sacrifice is only sound when the follow-up is forcing. Count checks before counting material.'
    : mode === 'mate'
      ? 'Mating patterns are built from controlled escape squares, not just checks.'
      : THEME_LESSONS[theme] || 'Calculate the most forcing continuation first.';
  const tags = [...new Set(puzzle.themes.map(humanizeTheme))].slice(0, 4);

  // For the brilliant-chance game mode, reconstruct the position one move
  // before the puzzle so the bot can visibly play the historical setup move.
  let setupFen = null;
  let setupMove = puzzle.lastMove || null;
  if (mode === 'brilliant' && payload.game?.pgn && Number.isInteger(Number(puzzle.initialPly))) {
    try {
      const source = new Chess();
      source.loadPgn(payload.game.pgn);
      const history = source.history({ verbose: true });
      const last = history[Number(puzzle.initialPly)];
      if (last) {
        const test = new Chess(last.before);
        const played = test.move({
          from: last.from,
          to: last.to,
          promotion: last.promotion || undefined,
        });
        if (played) {
          setupFen = last.before;
          setupMove = last.from + last.to + (last.promotion || '');
        }
      }
    } catch {
      setupFen = null;
      setupMove = puzzle.lastMove || null;
    }
  }

  return {
    id: `live-${mode}-${puzzle.id}`,
    mode,
    rating: puzzle.rating || rating,
    title,
    theme: themeLabel,
    hint,
    idea,
    lesson,
    fen: puzzle.fen,
    setupFen,
    setupMove,
    chanceFen: puzzle.fen,
    firstMoveSan: firstSan,
    solutionSan: sanLine,
    lastMove: puzzle.lastMove || null,
    solution: puzzle.solution,
    mateIn,
    autoFinish: mode === 'brilliant',
    tags,
    unlimited: true,
    source: {
      name: 'Lichess puzzle database',
      id: puzzle.id,
      url: `https://lichess.org/training/${puzzle.id}`,
    },
  };
}

async function nextLivePuzzle(mode, rating) {
  if (!['regular', 'mate', 'brilliant'].includes(mode)) {
    throw httpError(400, 'Unknown puzzle mode.');
  }
  const attempts = mode === 'brilliant' ? 5 : mode === 'mate' ? 6 : 5;
  let lastReason = 'No suitable puzzle was found.';

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    let payload;
    try {
      payload = await fetchLichessPuzzle(mode, rating);
    } catch (err) {
      lastReason = err.message;
      break;
    }
    const puzzle = payload.puzzle;
    if (recentExternalHas(mode, puzzle.id)) continue;
    if (mode === 'mate') {
      const matches = puzzle.themes.some((tag) => ['mateIn1', 'mateIn2', 'mateIn3'].includes(tag));
      if (!matches) continue;
    }
    if (mode === 'regular' && puzzle.themes.some((tag) => tag.startsWith('mateIn'))) {
      continue;
    }
    if (puzzle.themes.includes('veryLong')) continue;
    if (mode === 'brilliant' && puzzle.solution.length > 7) continue;
    if (mode === 'regular' && puzzle.solution.length > 11) continue;
    if (mode === 'brilliant' && !(await validateBrilliantPuzzle(puzzle))) {
      lastReason = 'The sacrifice feed did not yield a stockfish-approved position.';
      continue;
    }
    try {
      new Chess(puzzle.fen);
    } catch {
      continue;
    }
    rememberExternal(mode, puzzle.id);
    return dynamicPuzzleFromPayload(payload, mode, rating);
  }

  throw httpError(503, `Live puzzles are taking a break. ${lastReason}`);
}


/* -------------------------------------------------------------------------- */
/* Chess.com public archive import                                            */
/* -------------------------------------------------------------------------- */

const chesscomArchiveCache = new Map();
const CHESSCOM_CACHE_TTL = 10 * 60 * 1000;

function pgnHeader(pgn, name) {
  const match = String(pgn).match(new RegExp(`\\[${name}\\s+"([^"]*)"\\]`));
  return match ? match[1] : null;
}

function normalizeChesscomGame(game) {
  const pgn = game.pgn || '';
  const white = {
    username: game.white?.username || pgnHeader(pgn, 'White') || 'White',
    rating: Number(game.white?.rating ?? pgnHeader(pgn, 'WhiteElo')) || null,
    result: game.white?.result || null,
  };
  const black = {
    username: game.black?.username || pgnHeader(pgn, 'Black') || 'Black',
    rating: Number(game.black?.rating ?? pgnHeader(pgn, 'BlackElo')) || null,
    result: game.black?.result || null,
  };
  let result = pgnHeader(pgn, 'Result') || '*';
  if (result === '*') {
    if (white.result === 'win') result = '1-0';
    else if (black.result === 'win') result = '0-1';
    else if (white.result === 'agreed' || black.result === 'agreed' || white.result === 'repetition') result = '1/2-1/2';
  }
  return {
    id: game.uuid || game.url || `${white.username}-${black.username}-${game.end_time}`,
    url: game.url || null,
    pgn,
    timeClass: game.time_class || null,
    timeControl: game.time_control || null,
    rated: Boolean(game.rated),
    endTime: game.end_time || null,
    rules: game.rules || 'chess',
    white,
    black,
    result,
    termination: pgnHeader(pgn, 'Termination'),
    eco: pgnHeader(pgn, 'ECO'),
  };
}

async function fetchChesscomArchive(username, year, month) {
  const key = `${username.toLowerCase()}|${year}|${month}`;
  const cached = chesscomArchiveCache.get(key);
  if (cached && Date.now() - cached.at < CHESSCOM_CACHE_TTL) return cached.games;
  const url = `https://api.chess.com/pub/player/${encodeURIComponent(username.toLowerCase())}/games/${year}/${String(month).padStart(2, '0')}`;
  let response;
  try {
    response = await fetch(url, {
      headers: {
        'User-Agent': 'Gambit local chess trainer (personal use)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    throw httpError(502, `Could not reach Chess.com: ${err.message}`);
  }
  if (response.status === 404) throw httpError(404, `No Chess.com player named “${username}” was found.`);
  if (!response.ok) throw httpError(502, `Chess.com returned HTTP ${response.status}.`);
  let data;
  try {
    data = await response.json();
  } catch {
    throw httpError(502, 'Chess.com returned an unreadable archive.');
  }
  const games = (data.games || [])
    .filter((game) => game.rules === 'chess' && game.pgn)
    .map(normalizeChesscomGame)
    .sort((a, b) => (b.endTime || 0) - (a.endTime || 0));
  chesscomArchiveCache.set(key, { at: Date.now(), games });
  return games;
}

async function handleApi(req, res, url) {
  if (url.pathname === '/api/status' && req.method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      engine: { ...engine.status },
      uptime: Math.round(process.uptime()),
    });
    return;
  }

  if (url.pathname === '/api/chesscom/games' && req.method === 'GET') {
    const username = String(url.searchParams.get('username') || '').trim();
    const year = Number(url.searchParams.get('year'));
    const month = Number(url.searchParams.get('month'));
    if (!/^[a-zA-Z0-9_-]{1,50}$/.test(username)) throw httpError(400, 'Enter a valid Chess.com username.');
    if (!Number.isInteger(year) || year < 2007 || year > 2100) throw httpError(400, 'Choose a valid month.');
    if (!Number.isInteger(month) || month < 1 || month > 12) throw httpError(400, 'Choose a valid month.');
    const games = await fetchChesscomArchive(username, year, month);
    sendJson(res, 200, {
      username,
      year,
      month,
      count: games.length,
      games: games.slice(0, 60),
    });
    return;
  }

  if (url.pathname === '/api/puzzle/next' && req.method === 'GET') {
    const mode = String(url.searchParams.get('mode') || 'regular').toLowerCase();
    const rating = clamp(Number(url.searchParams.get('rating')) || 1000, 400, 3000);
    sendJson(res, 200, await nextLivePuzzle(mode, rating));
    return;
  }

  if (url.pathname === '/api/analyze' && req.method === 'POST') {
    const body = await readJson(req);
    sendJson(res, 200, await analyzePosition(body));
    return;
  }

  if (url.pathname === '/api/bot-move' && req.method === 'POST') {
    const body = await readJson(req);
    sendJson(res, 200, await botMove(body));
    return;
  }

  if (url.pathname === '/api/brilliant-chance' && req.method === 'POST') {
    const body = await readJson(req);
    sendJson(res, 200, await botBrilliantChance(body));
    return;
  }

  if (url.pathname === '/api/health' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, engineReady: engine.ready });
    return;
  }

  throw httpError(404, 'Unknown API endpoint.');
}

/* -------------------------------------------------------------------------- */
/* Static files                                                               */
/* -------------------------------------------------------------------------- */

async function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw httpError(405, 'Method not allowed.');
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    throw httpError(400, 'Bad path.');
  }
  if (pathname === '/') pathname = '/index.html';

  const filePath = path.normalize(path.join(PUBLIC_DIR, pathname));
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) throw httpError(403, 'Forbidden.');

  let info;
  try {
    info = await stat(filePath);
  } catch {
    throw httpError(404, 'Not found.');
  }
  if (!info.isFile()) throw httpError(404, 'Not found.');

  const ext = path.extname(filePath).toLowerCase();
  const cacheControl = ext === '.svg' ? 'public, max-age=86400' : 'no-cache';
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(filePath).pipe(res);
}

/* -------------------------------------------------------------------------- */
/* Boot                                                                       */
/* -------------------------------------------------------------------------- */

const engineBinary = findEngine();
const engine = new Stockfish(engineBinary);

if (engineBinary) {
  engine.ensureStarted().catch((err) => console.error('[engine]', err.message));
} else {
  console.error('[engine] Stockfish not found. Set STOCKFISH_PATH.');
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else await serveStatic(req, res, url);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error('[http]', err);
    if (!res.headersSent) sendJson(res, status, { error: err.message || 'Something went wrong.' });
    else res.end();
  } finally {
    if (process.env.DEBUG_HTTP) {
      console.log(`${req.method} ${req.url} ${res.statusCode} ${Date.now() - started}ms`);
    }
  }
});

await mkdir(CACHE_DIR, { recursive: true });
await loadCache();

server.listen(PORT, HOST, () => {
  console.log(`\n  Gambit is ready → http://${HOST}:${PORT}\n`);
});

async function shutdown() {
  console.log('\n[server] shutting down...');
  await saveCache();
  await engine.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);