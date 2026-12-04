import { Chess } from '../vendor/chess.js';
import {
  $,
  $$,
  esc,
  clamp,
  parseScore,
  scoreForWhite,
  formatRating,
  relativeDate,
  formatDate,
  icon,
  hydrateIcons,
} from './utils.js';
import { analyzePosition } from './engine-client.js';
import { classifyMove, compactClassification } from './classify.js';
import { buildReview } from './review.js';
import { getProfile, saveGame } from './store.js';
import { openOverlay, toast, setButtonLoading } from './ui.js';

const MIN_DEPTH = 8;
const MAX_DEPTH = 16;

function currentMonthValue() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function parseMonthValue(value) {
  const [year, month] = String(value || '').split('-').map(Number);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return null;
  return { year, month };
}

function normalizeName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function ratingValue(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function inferPlayerColor(headers, playerName) {
  const target = normalizeName(playerName);
  if (!target) return null;
  const white = normalizeName(headers.White);
  const black = normalizeName(headers.Black);
  const matches = (name) => name && (name === target || (target.length >= 4 && (name.startsWith(target) || target.startsWith(name))));
  const whiteMatches = matches(white);
  const blackMatches = matches(black);
  if (whiteMatches && !blackMatches) return 'w';
  if (blackMatches && !whiteMatches) return 'b';
  return null;
}

function parsePgn(pgn) {
  const text = String(pgn || '').replace(/^\uFEFF/, '').trim();
  if (!text) throw new Error('Paste a PGN or choose a PGN file first.');
  if (text.length > 1_500_000) throw new Error('That PGN is too large.');
  const chess = new Chess();
  try {
    chess.loadPgn(text);
  } catch (err) {
    throw new Error(`That PGN could not be read: ${err.message}`);
  }
  const headers = chess.getHeaders();
  const history = chess.history({ verbose: true });
  if (!history.length) throw new Error('The PGN contains no moves.');
  const startFen = history[0].before;
  const moves = history.map((move, index) => {
    const before = move.before;
    return {
      ply: index,
      moveNumber: Number(before.split(' ')[5]) || Math.floor(index / 2) + 1,
      color: move.color,
      san: move.san,
      uci: `${move.from}${move.to}${move.promotion || ''}`,
      from: move.from,
      to: move.to,
      promotion: move.promotion || null,
      captured: move.captured || null,
      flags: move.flags,
      fenBefore: move.before,
      fenAfter: move.after,
      classification: null,
    };
  });
  return { text, headers, moves, startFen, finalFen: chess.fen() };
}

function pgnTimestamp(value) {
  const match = /^(\d{4})\.(\d{1,2})\.(\d{1,2})/.exec(String(value || ''));
  if (!match) return Date.now();
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
}

function formatTimeControl(headers, timeClass) {
  const raw = String(headers.TimeControl || '').trim();
  if (raw.includes('/')) return 'Correspondence';
  if (raw.includes('+')) {
    const [baseRaw, incrementRaw] = raw.split('+');
    const base = Number(baseRaw);
    const increment = Number(incrementRaw);
    if (Number.isFinite(base) && base > 0) {
      const minutes = Math.max(1, Math.round(base / 60));
      return `${minutes} min${Number.isFinite(increment) && increment ? ` + ${increment}s` : ''}`;
    }
  }
  if (timeClass) return String(timeClass).replace(/\b\w/g, (letter) => letter.toUpperCase());
  return 'Imported';
}

function resultForColor(headers, finalFen, color) {
  let result = String(headers.Result || '*');
  if (!['1-0', '0-1', '1/2-1/2'].includes(result)) {
    try {
      const final = new Chess(finalFen);
      if (final.isCheckmate()) {
        const winner = final.turn() === 'w' ? 'b' : 'w';
        result = winner === 'w' ? '1-0' : '0-1';
      } else {
        result = '1/2-1/2';
      }
    } catch {
      result = '1/2-1/2';
    }
  }
  if (result === '1-0') return color === 'w' ? 'win' : 'loss';
  if (result === '0-1') return color === 'w' ? 'loss' : 'win';
  return 'draw';
}

function terminationFor(headers, finalFen) {
  const declared = String(headers.Termination || '').trim();
  if (declared && declared.toLowerCase() !== 'normal') return declared;
  try {
    const final = new Chess(finalFen);
    if (final.isCheckmate()) return 'Checkmate';
    if (final.isStalemate()) return 'Stalemate';
    if (final.isInsufficientMaterial()) return 'Insufficient material';
    if (final.isThreefoldRepetition()) return 'Threefold repetition';
    if (final.isDraw()) return 'Draw';
  } catch {
    /* fall through */
  }
  return 'Game complete';
}

function createImportedGame(parsed, playerColor, meta = {}) {
  if (playerColor !== 'w' && playerColor !== 'b') throw new Error('Choose which side you played.');
  const { headers, moves, startFen, finalFen } = parsed;
  const whiteName = headers.White || 'White';
  const blackName = headers.Black || 'Black';
  const whiteRating = ratingValue(headers.WhiteElo);
  const blackRating = ratingValue(headers.BlackElo);
  const playerIsWhite = playerColor === 'w';
  const playerName = playerIsWhite ? whiteName : blackName;
  const opponentName = playerIsWhite ? blackName : whiteName;
  const playerRating = playerIsWhite ? whiteRating : blackRating;
  const opponentRating = playerIsWhite ? blackRating : whiteRating;
  const result = resultForColor(headers, finalFen, playerColor);
  const termination = terminationFor(headers, finalFen);
  const source = meta.source === 'chesscom' ? 'chesscom' : 'pgn';
  const finishedAt = pgnTimestamp(headers.UTCDate || headers.Date);
  const timeControl = {
    id: 'imported',
    label: formatTimeControl(headers, meta.timeClass),
    sub: source === 'chesscom' ? 'Chess.com' : 'PGN',
    seconds: 0,
    increment: 0,
  };
  return {
    id: `import_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    imported: true,
    source,
    sourceUrl: meta.sourceUrl || null,
    createdAt: Date.now(),
    finishedAt,
    over: true,
    playerColor,
    orientation: playerColor,
    startFen,
    startEvalCp: 15,
    player: {
      name: playerName,
      rating: playerRating,
    },
    bot: {
      name: opponentName,
      rating: opponentRating || getProfile().rating,
      title: source === 'chesscom' ? 'Chess.com game' : 'Imported PGN',
      variant: 0,
      bio: '',
    },
    adaptive: false,
    timeControl,
    moves,
    result,
    resultForPlayer: result,
    termination,
    review: null,
    ratingChange: null,
  };
}

async function safeAnalysis(fen, depth) {
  try {
    return await analyzePosition(fen, { depth, multipv: 5 });
  } catch (err) {
    console.warn('Imported game position analysis failed:', err);
    return null;
  }
}

function progressTemplate(game, depth) {
  return `<div class="import-progress-dialog">
    <div class="import-progress-orb">${icon('robot', 28)}</div>
    <span class="eyebrow">Local Stockfish review</span>
    <h2>Reviewing ${esc(game.player.name)} vs ${esc(game.bot.name)}</h2>
    <p>Every move is being graded on your Mac. There is no daily review limit.</p>
    <div class="import-progress-track"><span id="importProgressFill"></span></div>
    <div class="import-progress-meta">
      <span id="importProgressMove">Preparing the opening position…</span>
      <strong id="importProgressPercent">0%</strong>
    </div>
    <div class="import-progress-detail">Depth ${depth} · Stockfish 17 · ${game.moves.length + 1} positions</div>
    <button class="btn btn-ghost btn-sm import-cancel-analysis" id="importCancelAnalysis" type="button">Cancel analysis</button>
  </div>`;
}

async function analyzeImportedGame(game, depth, onProgress, isCancelled) {
  const safeDepth = clamp(Number(depth) || 14, MIN_DEPTH, MAX_DEPTH);
  const totalSteps = game.moves.length + 1;
  let done = 0;

  const firstAnalysis = await safeAnalysis(game.startFen, safeDepth);
  if (isCancelled()) return null;
  if (firstAnalysis?.lines?.[0]?.score) {
    const startTurn = game.startFen.split(' ')[1] || 'w';
    const whiteScore = scoreForWhite(firstAnalysis.lines[0].score, startTurn);
    game.startEvalCp = clamp(parseScore(whiteScore), -900, 900);
  }
  done += 1;
  onProgress(done, totalSteps, 'Opening position reviewed');

  let preAnalysis = firstAnalysis;
  let classified = 0;
  for (let index = 0; index < game.moves.length; index += 1) {
    if (isCancelled()) return null;
    const move = game.moves[index];
    if (!preAnalysis) preAnalysis = await safeAnalysis(move.fenBefore, safeDepth);
    if (isCancelled()) return null;

    const afterChess = new Chess(move.fenAfter);
    let postAnalysis = null;
    if (!afterChess.isGameOver()) {
      postAnalysis = await safeAnalysis(move.fenAfter, safeDepth);
    }
    if (isCancelled()) return null;

    if (preAnalysis) {
      try {
        const classification = classifyMove({
          fenBefore: move.fenBefore,
          fenAfter: move.fenAfter,
          uci: move.uci,
          color: move.color,
          ply: move.ply,
          preAnalysis,
          postAnalysis,
          moveSan: move.san,
          playerRating: move.color === game.playerColor ? game.player?.rating ?? getProfile().rating : game.bot?.rating ?? getProfile().rating,
        });
        move.classification = compactClassification(classification);
        if (move.classification) classified += 1;
      } catch (err) {
        console.warn('Imported move classification failed:', err);
      }
    }
    preAnalysis = postAnalysis;
    done += 1;
    onProgress(done, totalSteps, `${move.moveNumber}${move.color === 'w' ? '.' : '...'} ${move.san} reviewed`);
  }

  game.review = buildReview(game);
  return { game, classified };
}

async function runImportedReview(game, depth, onComplete) {
  let cancelled = false;
  const handle = openOverlay(progressTemplate(game, depth), {
    className: 'modal-import-progress',
    dismissible: false,
  });
  if (!handle) return;
  let finished = false;

  const update = (done, total, label) => {
    const fill = handle.overlay.querySelector('#importProgressFill');
    const percent = handle.overlay.querySelector('#importProgressPercent');
    const text = handle.overlay.querySelector('#importProgressMove');
    const ratio = total ? clamp(done / total, 0, 1) : 0;
    if (fill) fill.style.width = `${(ratio * 100).toFixed(1)}%`;
    if (percent) percent.textContent = `${Math.round(ratio * 100)}%`;
    if (text) text.textContent = label;
  };
  handle.overlay.querySelector('#importCancelAnalysis')?.addEventListener('click', () => {
    cancelled = true;
    handle.close();
  });

  try {
    const result = await analyzeImportedGame(game, depth, update, () => cancelled);
    if (cancelled || !result) return;
    if (!result.classified) throw new Error('Stockfish could not classify this game.');
    const saved = saveGame(game);
    finished = true;
    handle.close();
    toast('Game review ready', 'Local Stockfish review complete — no daily limit.', 'success', 4200);
    onComplete?.(saved);
  } catch (err) {
    console.warn('Imported review failed:', err);
    toast('Review failed', err.message || 'Something went wrong during analysis.', 'error', 6000);
    if (!cancelled) handle.close();
  } finally {
    if (!finished) finished = true;
  }
}

function gameListHTML(games, username) {
  if (!games.length) {
    return `<div class="import-games-empty">No games found for that month. Try a previous month.</div>`;
  }
  const lowerUsername = username.toLowerCase();
  return games
    .slice(0, 30)
    .map((game, index) => {
      const white = game.white?.username || 'White';
      const black = game.black?.username || 'Black';
      const playerSide = white.toLowerCase() === lowerUsername ? 'w' : black.toLowerCase() === lowerUsername ? 'b' : null;
      const date = game.endTime ? formatDate(game.endTime * 1000) : '';
      return `<button class="import-archive-game" data-archive-index="${index}" type="button">
        <span class="import-archive-result">${esc(game.result || '–')}</span>
        <span class="import-archive-main">
          <strong>${esc(white)} <span>(${formatRating(game.white?.rating)})</span> <em>vs</em> ${esc(black)} <span>(${formatRating(game.black?.rating)})</span></strong>
          <small>${esc(game.timeClass || 'Chess.com')}${game.rated ? ' · Rated' : ' · Casual'} · ${esc(date)}</small>
        </span>
        <span class="import-archive-side">${playerSide ? `Review as ${playerSide === 'w' ? 'White' : 'Black'}` : 'Review'} ${icon('chevronRight', 14)}</span>
      </button>`;
    })
    .join('');
}

export function openImportGameModal({ profile = getProfile(), onComplete } = {}) {
  let starting = false;
  const monthDefault = currentMonthValue();
  const activeProfile = profile || getProfile();
  const handle = openOverlay(
    `<div class="import-dialog">
      <div class="import-heading">
        <span class="eyebrow">Unlimited local analysis</span>
        <h2 id="importTitle">Review any game.</h2>
        <p>Upload a Chess.com PGN or pull a game from your public Chess.com archive. Stockfish grades every move on your Mac — no daily review limit, no waiting for a reset.</p>
        <span class="import-local-badge">${icon('bolt', 14)} Local Stockfish · unlimited</span>
      </div>

      <div class="import-tabs" role="tablist" aria-label="Game source">
        <button class="import-tab is-active" data-import-tab="pgn" type="button" role="tab" aria-selected="true">Upload PGN</button>
        <button class="import-tab" data-import-tab="chesscom" type="button" role="tab" aria-selected="false">Chess.com archive</button>
      </div>

      <div class="import-options-row">
        <label class="import-depth-label" for="importDepth">
          <span>Review depth</span>
          <select id="importDepth">
            <option value="10">Quick · 10</option>
            <option value="12">Balanced · 12</option>
            <option value="14" selected>Deep · 14</option>
            <option value="16">Maximum · 16</option>
          </select>
        </label>
        <span class="import-options-note">Deeper analysis takes longer. All reviews are local and unlimited.</span>
      </div>

      <div class="import-panel" data-import-panel="pgn">
        <label class="import-dropzone" id="importDropzone" for="importPgnFile">
          ${icon('download', 22)}
          <span><strong>Upload a Chess.com PGN</strong><small>Click to choose a file, or drop it here</small></span>
        </label>
        <input id="importPgnFile" class="visually-hidden" type="file" accept=".pgn,application/x-chess-pgn,text/plain" />
        <span class="import-file-name" id="importFileName"></span>
        <div class="field">
          <label for="importPgn">Or paste the PGN game</label>
          <textarea id="importPgn" rows="7" spellcheck="false" placeholder="[Event &quot;Chess.com game&quot;]&#10;..."></textarea>
        </div>
        <div class="import-pgn-row">
          <div class="field">
            <label for="importPgnSide">Which side did you play?</label>
            <select id="importPgnSide">
              <option value="auto" selected>Auto — match my name</option>
              <option value="w">White</option>
              <option value="b">Black</option>
            </select>
          </div>
          <button class="btn btn-primary" id="importPgnStart" type="button">${icon('chart', 16)} Review this game</button>
        </div>
        <div class="import-error" id="importPgnError" hidden></div>
      </div>

      <div class="import-panel" data-import-panel="chesscom" hidden>
        <div class="import-archive-form">
          <div class="field">
            <label for="importUsername">Chess.com username</label>
            <input id="importUsername" type="text" maxlength="50" spellcheck="false" autocomplete="username" placeholder="e.g. bryce" />
          </div>
          <div class="field">
            <label for="importMonth">Month</label>
            <input id="importMonth" type="month" value="${monthDefault}" />
          </div>
          <button class="btn btn-secondary" id="loadChesscomGames" type="button">Find games</button>
        </div>
        <p class="import-archive-hint">Only public games from the selected month are shown — the 30 most recent are listed. Your Chess.com password is never requested.</p>
        <div class="import-error" id="importArchiveError" hidden></div>
        <div class="import-games" id="importArchiveGames">
          <div class="import-games-empty">Enter your username and month to load your games.</div>
        </div>
      </div>

      <p class="import-footnote">${icon('info', 13)} Reviews are generated locally. Chess.com accounts, daily review limits and premium status are not involved.</p>
    </div>`,
    { className: 'modal-import-game', labelledBy: 'importTitle' },
  );
  if (!handle) return;
  const overlay = handle.overlay;
  hydrateIcons(overlay);
  if (window.GAMBIT_STATIC) {
    overlay.querySelector('[data-import-tab="chesscom"]')?.remove();
    overlay.querySelector('[data-import-panel="chesscom"]')?.remove();
    const depth = overlay.querySelector('#importDepth');
    if (depth) depth.value = '10';
    const footnote = overlay.querySelector('.import-footnote');
    if (footnote) footnote.innerHTML = `${icon('info', 13)} Chess.com archive lookup is available in the Mac app. Upload a PGN here, or choose Quick depth 10 for the browser engine.`;
  }
  const pgnInput = overlay.querySelector('#importPgn');
  const pgnError = overlay.querySelector('#importPgnError');
  const archiveError = overlay.querySelector('#importArchiveError');
  const archiveGames = overlay.querySelector('#importArchiveGames');
  const loadButton = overlay.querySelector('#loadChesscomGames');
  let archive = [];

  function showError(element, message) {
    if (!element) return;
    element.textContent = message;
    element.hidden = !message;
  }

  function setTab(tab) {
    for (const button of overlay.querySelectorAll('[data-import-tab]')) {
      const active = button.dataset.importTab === tab;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    for (const panel of overlay.querySelectorAll('[data-import-panel]')) {
      panel.hidden = panel.dataset.importPanel !== tab;
    }
  }

  for (const button of overlay.querySelectorAll('[data-import-tab]')) {
    button.addEventListener('click', () => setTab(button.dataset.importTab));
  }

  async function readPgnFile(file) {
    if (!file) return;
    if (file.size > 1_500_000) {
      showError(pgnError, 'That file is larger than 1.5 MB.');
      return;
    }
    try {
      const text = await file.text();
      pgnInput.value = text;
      overlay.querySelector('#importFileName').textContent = file.name;
      showError(pgnError, '');
    } catch {
      showError(pgnError, 'Could not read that file.');
    }
  }

  overlay.querySelector('#importPgnFile').addEventListener('change', (event) => {
    readPgnFile(event.target.files?.[0]);
  });
  const dropzone = overlay.querySelector('#importDropzone');
  dropzone.addEventListener('dragover', (event) => {
    event.preventDefault();
    dropzone.classList.add('is-dragging');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragging'));
  dropzone.addEventListener('drop', (event) => {
    event.preventDefault();
    dropzone.classList.remove('is-dragging');
    readPgnFile(event.dataTransfer?.files?.[0]);
  });

  async function parseAndStart(pgn, side, meta) {
    if (starting) return;
    try {
      const parsed = parsePgn(pgn);
      let playerColor = side;
      if (playerColor === 'auto') {
        playerColor = inferPlayerColor(parsed.headers, activeProfile.name);
        if (!playerColor) {
          throw new Error(`Could not match “${activeProfile.name}” to ${parsed.headers.White || 'White'} or ${parsed.headers.Black || 'Black'}. Choose your side above.`);
        }
      }
      const game = createImportedGame(parsed, playerColor, meta);
      const depth = clamp(Number(overlay.querySelector('#importDepth').value) || 14, MIN_DEPTH, MAX_DEPTH);
      starting = true;
      showError(pgnError, '');
      showError(archiveError, '');
      handle.close();
      await runImportedReview(game, depth, onComplete);
    } catch (err) {
      starting = false;
      if (overlay.isConnected) showError(meta.source === 'chesscom' ? archiveError : pgnError, err.message);
    }
  }

  overlay.querySelector('#importPgnStart').addEventListener('click', () => {
    const pgn = pgnInput.value;
    const side = overlay.querySelector('#importPgnSide').value;
    parseAndStart(pgn, side, { source: 'pgn' });
  });

  loadButton?.addEventListener('click', async () => {
    const username = overlay.querySelector('#importUsername').value.trim();
    const monthValue = overlay.querySelector('#importMonth').value;
    const parsedMonth = parseMonthValue(monthValue);
    if (!/^[a-zA-Z0-9_-]{1,50}$/.test(username)) {
      showError(archiveError, 'Enter a valid Chess.com username.');
      return;
    }
    if (!parsedMonth) {
      showError(archiveError, 'Choose a month.');
      return;
    }
    showError(archiveError, '');
    archiveGames.innerHTML = `<div class="import-games-loading"><span class="spinner"></span> Loading the public archive…</div>`;
    setButtonLoading(loadButton, true, 'Loading…');
    try {
      const response = await fetch(
        `/api/chesscom/games?username=${encodeURIComponent(username)}&year=${parsedMonth.year}&month=${parsedMonth.month}`,
        { signal: AbortSignal.timeout(30_000) },
      );
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        /* handled below */
      }
      if (!response.ok) throw new Error(payload?.error || 'Could not load that archive.');
      archive = payload.games || [];
      archiveGames.innerHTML = gameListHTML(archive, username);
      const rows = archiveGames.querySelectorAll('[data-archive-index]');
      for (const row of rows) {
        row.addEventListener('click', () => {
          const game = archive[Number(row.dataset.archiveIndex)];
          if (!game) return;
          const lowerUsername = username.toLowerCase();
          const color = game.white?.username?.toLowerCase() === lowerUsername ? 'w' : game.black?.username?.toLowerCase() === lowerUsername ? 'b' : 'w';
          parseAndStart(game.pgn, color, {
            source: 'chesscom',
            sourceUrl: game.url || (game.id ? `https://www.chess.com/game/live/${game.id}` : null),
            timeClass: game.timeClass || null,
          });
        });
      }
    } catch (err) {
      showError(archiveError, err.message || 'Could not load the archive.');
      archiveGames.innerHTML = `<div class="import-games-empty">No games loaded.</div>`;
    } finally {
      setButtonLoading(loadButton, false);
    }
  });

  pgnInput.addEventListener('input', () => {
    showError(pgnError, '');
    overlay.querySelector('#importFileName').textContent = '';
  });
  overlay.querySelector('#importUsername')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') loadButton?.click();
  });
  return handle;
}
export async function reanalyzeSavedGame(game, { depth = 16, onComplete } = {}) {
  if (!game?.moves?.length) throw new Error('There are no moves to re-analyze.');
  await runImportedReview(game, clamp(Number(depth) || 16, MIN_DEPTH, MAX_DEPTH), onComplete);
}
