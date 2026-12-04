import { Chess } from '../vendor/chess.js';
import { detectSacrifice } from './tactics.js';
import { classifyMove } from './classify.js';

const ENGINE_NAME = 'Stockfish 19 Lite';
const WORKER_URL = new URL('../vendor/stockfish/stockfish-19-lite-single.js', import.meta.url);

let worker = null;
let readyPromise = null;
let commandQueue = Promise.resolve();
const listeners = new Set();

function parseInfo(line, lines) {
  const tokens = line.split(/\s+/);
  const at = (name) => tokens.indexOf(name);
  const depthIndex = at('depth');
  if (depthIndex < 0) return;
  const depth = Number(tokens[depthIndex + 1]);
  if (!Number.isFinite(depth)) return;
  const multipvIndex = at('multipv');
  const multipv = multipvIndex >= 0 ? Number(tokens[multipvIndex + 1]) || 1 : 1;
  const scoreIndex = at('score');
  let score = null;
  if (scoreIndex >= 0) {
    const type = tokens[scoreIndex + 1];
    const value = Number(tokens[scoreIndex + 2]);
    if ((type === 'cp' || type === 'mate') && Number.isFinite(value)) score = { type, value };
  }
  const pvIndex = at('pv');
  const pv = pvIndex >= 0 ? tokens.slice(pvIndex + 1) : [];
  if (!pv.length) return;
  const previous = lines.get(multipv);
  if (!previous || depth >= previous.depth) lines.set(multipv, { multipv, depth, score, pv });
}

function handleLine(line) {
  for (const listener of [...listeners]) listener(line);
}

function ensureWorker() {
  if (readyPromise) return readyPromise;
  readyPromise = new Promise((resolve, reject) => {
    try {
      worker = new Worker(WORKER_URL);
    } catch (err) {
      reject(new Error(`Could not load the browser engine: ${err.message}`));
      return;
    }
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('The browser engine took too long to start.'));
    }, 30_000);
    const onReady = (line) => {
      if (line !== 'uciok' || settled) return;
      settled = true;
      clearTimeout(timeout);
      worker.onmessage = (event) => handleLine(String(event.data));
      resolve();
    };
    worker.onmessage = (event) => onReady(String(event.data));
    worker.onerror = (event) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(new Error(event.message || 'The browser engine could not start.'));
    };
    worker.postMessage('uci');
  });
  return readyPromise;
}

function enqueue(task) {
  const run = commandQueue.then(task, task);
  commandQueue = run.catch(() => {});
  return run;
}

function waitForBestMove(setup) {
  return new Promise((resolve, reject) => {
    const lines = new Map();
    let bestMove = null;
    let finished = false;
    const timeout = setTimeout(() => {
      if (finished) return;
      finished = true;
      listeners.delete(onLine);
      reject(new Error('The browser engine timed out.'));
    }, 120_000);
    const onLine = (line) => {
      if (line.startsWith('info ')) {
        parseInfo(line, lines);
        return;
      }
      if (!line.startsWith('bestmove ')) return;
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      listeners.delete(onLine);
      bestMove = line.split(/\s+/)[1] || null;
      resolve({
        bestMove: bestMove === '(none)' ? null : bestMove,
        depth: Math.max(0, ...[...lines.values()].map((entry) => entry.depth)),
        lines: [...lines.values()].sort((a, b) => a.multipv - b.multipv),
      });
    };
    listeners.add(onLine);
    try {
      setup();
    } catch (err) {
      clearTimeout(timeout);
      listeners.delete(onLine);
      reject(err);
    }
  });
}

export async function analyzePosition(fen, { depth = 12, multipv = 3 } = {}) {
  await ensureWorker();
  return enqueue(() =>
    waitForBestMove(() => {
      worker.postMessage('setoption name Skill Level value 20');
      worker.postMessage('setoption name UCI_LimitStrength value false');
      worker.postMessage(`setoption name MultiPV value ${Math.max(1, Math.min(5, multipv))}`);
      worker.postMessage(`position fen ${fen}`);
      worker.postMessage(`go depth ${Math.max(4, Math.min(18, depth))}`);
    }).then((result) => ({
      fen,
      bestMove: result.bestMove,
      depth: result.depth,
      multipv,
      lines: result.lines,
    })),
  );
}

function strengthForElo(rawElo) {
  const elo = Math.max(400, Math.min(2900, Number(rawElo) || 900));
  let skill;
  let depth;
  if (elo < 600) { skill = 0; depth = 2; }
  else if (elo < 800) { skill = 1; depth = 3; }
  else if (elo < 1000) { skill = 2; depth = 3; }
  else if (elo < 1200) { skill = 3; depth = 4; }
  else if (elo < 1400) { skill = 5; depth = 5; }
  else if (elo < 1600) { skill = 7; depth = 6; }
  else if (elo < 1800) { skill = 9; depth = 7; }
  else if (elo < 2000) { skill = 11; depth = 8; }
  else if (elo < 2200) { skill = 13; depth = 9; }
  else if (elo < 2400) { skill = 15; depth = 10; }
  else if (elo < 2600) { skill = 17; depth = 11; }
  else { skill = 19; depth = 12; }
  return { elo, skill, depth };
}

export async function getBotMove(fen, elo) {
  await ensureWorker();
  const strength = strengthForElo(elo);
  return enqueue(async () => {
    const result = await waitForBestMove(() => {
      worker.postMessage(`setoption name Skill Level value ${strength.skill}`);
      worker.postMessage('setoption name UCI_LimitStrength value false');
      worker.postMessage('setoption name MultiPV value 1');
      worker.postMessage(`position fen ${fen}`);
      worker.postMessage(`go depth ${strength.depth}`);
    });
    const chess = new Chess(fen);
    const uci = result.bestMove;
    if (!uci) throw new Error('The browser engine did not return a move.');
    const played = chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci[4] || undefined,
    });
    if (!played) throw new Error('The browser engine returned an illegal move.');
    return {
      elo: strength.elo,
      skill: strength.skill,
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
  });
}

function chanceMovePayload(fen, move) {
  return {
    uci: move.from + move.to + (move.promotion || ''),
    san: move.san,
    from: move.from,
    to: move.to,
    promotion: move.promotion || null,
    color: move.color,
    captured: move.captured || null,
    flags: move.flags,
  };
}

export async function getBrilliantChance(fen, elo, playerRating) {
  const chess = new Chess(fen);
  if (chess.isGameOver()) return { setup: false };
  const playerColor = chess.turn() === 'w' ? 'b' : 'w';
  const deadline = Date.now() + 12_000;
  const seen = new Set();
  let verifications = 0;

  async function verify(botMove, afterBot, playerUci) {
    if (Date.now() > deadline) return null;
    const afterPlayer = new Chess(afterBot.fen());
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
    const [preAnalysis, postAnalysis] = await Promise.all([
      analyzePosition(afterBot.fen(), { depth: 10, multipv: 3 }),
      analyzePosition(afterPlayer.fen(), { depth: 10, multipv: 3 }),
    ]);
    let classification = null;
    try {
      classification = classifyMove({
        fenBefore: afterBot.fen(),
        fenAfter: afterPlayer.fen(),
        uci: playerUci,
        color: playerColor,
        ply: (Number(fen.split(' ')[5]) || 1) * 2 - 1 + (fen.split(' ')[1] === 'w' ? 0 : 1),
        preAnalysis,
        postAnalysis,
        moveSan: playerMove.san,
        playerRating,
      });
    } catch {
      classification = null;
    }
    return classification?.label === 'brilliant' ? { setup: true, static: true, move: chanceMovePayload(fen, botMove) } : null;
  }

  async function consider(botMove, afterBot, playerUci) {
    if (seen.has(botMove.from + botMove.to + (botMove.promotion || ''))) return null;
    seen.add(botMove.from + botMove.to + (botMove.promotion || ''));
    if (verifications >= 4 || Date.now() > deadline) return null;
    if (!detectSacrifice(afterBot.fen(), playerUci).isSacrifice) return null;
    verifications += 1;
    return verify(botMove, afterBot, playerUci);
  }

  // First inspect the engine's principal variations: the bot's natural move
  // may already invite a sound sacrifice from the player.
  const broad = await analyzePosition(fen, { depth: 8, multipv: 8 });
  for (const line of broad.lines || []) {
    if (!line.pv || line.pv.length < 2) continue;
    const botUci = line.pv[0];
    const playerUci = line.pv[1];
    if (!botUci || !playerUci) continue;
    const afterBot = new Chess(fen);
    let botMove;
    try {
      botMove = afterBot.move({ from: botUci.slice(0, 2), to: botUci.slice(2, 4), promotion: botUci[4] || undefined });
    } catch {
      continue;
    }
    if (!botMove || afterBot.isGameOver() || afterBot.moves().length <= 1) continue;
    const verified = await consider(botMove, afterBot, playerUci);
    if (verified) return { ...verified, elo };
    if (Date.now() > deadline) return { setup: false, static: true };
  }

  // Otherwise look for a plausible bot move that deliberately creates the
  // sacrifice. Only forcing player replies (captures and checks) are scanned,
  // so this stays quick in the browser engine.
  const candidates = [];
  for (const botMove of chess.moves({ verbose: true })) {
    if (Date.now() > deadline) break;
    const afterBot = new Chess(fen);
    let played;
    try {
      played = afterBot.move({ from: botMove.from, to: botMove.to, promotion: botMove.promotion || undefined });
    } catch {
      continue;
    }
    if (!played || afterBot.isGameOver()) continue;
    const replies = afterBot.moves({ verbose: true });
    if (replies.length <= 1) continue;
    const sacrifices = [];
    for (const reply of replies) {
      if (!reply.captured && !reply.san.includes('+') && !reply.san.includes('#')) continue;
      if (detectSacrifice(afterBot.fen(), reply.from + reply.to + (reply.promotion || '')).isSacrifice) {
        sacrifices.push(reply.from + reply.to + (reply.promotion || ''));
      }
    }
    if (sacrifices.length) candidates.push({ botMove: played, afterBot, sacrifices });
  }

  candidates.sort((a, b) => b.sacrifices.length - a.sacrifices.length);
  for (const candidate of candidates.slice(0, 8)) {
    if (Date.now() > deadline) break;
    const shallow = await analyzePosition(candidate.afterBot.fen(), { depth: 8, multipv: 3 });
    const topReplies = new Set((shallow.lines || []).map((line) => line.pv?.[0]).filter(Boolean));
    const playerUci = candidate.sacrifices.find((uci) => topReplies.has(uci));
    if (!playerUci) continue;
    const verified = await consider(candidate.botMove, candidate.afterBot, playerUci);
    if (verified) return { ...verified, elo };
    if (Date.now() > deadline) break;
  }

  return { setup: false, static: true, elo };
}

export async function getEngineStatus() {
  return {
    ok: true,
    engine: {
      ready: true,
      name: ENGINE_NAME,
      threads: 1,
      hash: 16,
      binary: 'browser-wasm',
    },
  };
}
