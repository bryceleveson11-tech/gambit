import { Chess } from '../../vendor/chess.js';
import {
  $,
  $$,
  esc,
  clamp,
  sleep,
  uciToSan,
  pvToSan,
  qualityBadge,
  hydrateIcons,
  icon,
  formatRating,
} from '../utils.js';
import {
  getProfile,
  getPuzzleProgress,
  setCurrentPuzzle,
  recordPuzzleAttempt,
  recordPuzzleSolved,
  PUZZLE_MODES,
} from '../store.js';
import { analyzePosition } from '../engine-client.js';
import { ChessBoard } from '../board.js';
import { classifyMove } from '../classify.js';
import { loadPuzzles, puzzlesForMode, fetchLivePuzzle } from '../puzzle-data.js';
import { openOverlay, confirmDialog, toast, userAvatar, resultLabel } from '../ui.js';
import { playSound } from '../sound.js';
import { captureBoardPhoto, addPhoto, squareIndex } from '../photos.js';

function colorName(color) {
  return color === 'w' ? 'White' : 'Black';
}

function objectiveFor(puzzle) {
  if (!puzzle) return 'Find the best move.';
  if (puzzle.mode === 'mate') return `Force mate in ${puzzle.mateIn || 1}.`;
  if (puzzle.mode === 'brilliant') return 'Find the brilliant sacrifice.';
  return `Find the best move for ${colorName(puzzle.fen.split(' ')[1] || 'w')}.`;
}

function promptFor(puzzle) {
  if (!puzzle) return '';
  if (puzzle.mode === 'mate') {
    return `Every move must be a check, a mate, or a forced threat. You have ${puzzle.mateIn || 1} move${puzzle.mateIn === 1 ? '' : 's'} to finish the king.`;
  }
  if (puzzle.mode === 'brilliant') {
    return 'This one asks for the move chess.com might call Brilliant: a sound material sacrifice right at the top of Stockfish’s list.';
  }
  return 'Calculate the strongest continuation. The engine will explain the cost of every alternative after you commit to it.';
}

function solutionSanLine(puzzle) {
  if (!puzzle) return '';
  const chess = new Chess(puzzle.fen);
  const parts = [];
  for (const uci of puzzle.solution) {
    try {
      const move = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci[4] || undefined,
      });
      if (!move) break;
      parts.push(move.san);
    } catch {
      break;
    }
  }
  return parts.join(' ');
}

function userMoveUcis(puzzle) {
  return (puzzle?.solution || []).filter((_, index) => index % 2 === 0);
}

function modeNumber(puzzle) {
  return puzzle?.mode === 'mate' ? puzzle.mateIn : null;
}

function modeIcon(mode) {
  if (mode === 'mate') return 'crown';
  if (mode === 'brilliant') return 'sparkle';
  return 'target';
}

function formatAttemptLoss(loss) {
  if (!loss) return '';
  return `${(loss / 100).toFixed(1)} pawn${loss >= 200 ? 's' : ''}`;
}

export async function mountPuzzles(root, ctx) {
  let destroyed = false;
  let board = null;
  let session = 0;
  let allPuzzles = [];
  let mode = ['regular', 'mate', 'brilliant'].includes(ctx.params?.mode)
    ? ctx.params.mode
    : getPuzzleProgress().lastPlayedMode || 'regular';
  let list = [];
  let currentIndex = 0;
  let puzzle = null;
  let puzzleChess = null;
  let solutionPly = 0;
  let attempts = [];
  let busy = false;
  let solved = false;
  let completionRecorded = false;
  let attemptRecorded = false;
  let hintClicks = 0;
  let hintArrow = null;
  let qualityMarks = [];
  let lastMove = null;
  let orientation = 'w';
  let analyses = new Map();
  let timers = new Set();
  let pendingInitialPuzzleId = ctx.params?.puzzleId || null;
  let feedbackState = 'idle';
  let gaveUp = false;
  let fetchingLive = false;

  const later = (fn, ms) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!destroyed) fn();
    }, ms);
    timers.add(timer);
    return timer;
  };
  const clearTimers = () => {
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
  };

  function cleanup() {
    destroyed = true;
    session += 1;
    fetchingLive = false;
    clearTimers();
    document.removeEventListener('gambit:take-photo', takePuzzlePhoto);
    board?.destroy?.();
    board = null;
    document.body.classList.remove('puzzle-is-loading');
  }

  async function savePuzzleBrilliantPhoto(move) {
    try {
      const dataUrl = await captureBoardPhoto({
        fen: puzzleChess.fen(),
        orientation,
        lastMove: { from: squareIndex(move.from), to: squareIndex(move.to) },
        marker: { square: squareIndex(move.to), label: 'brilliant' },
      });
      addPhoto({
        dataUrl,
        label: `Puzzle brilliant · ${puzzle.title || 'Tactics'}`,
        kind: 'brilliant',
        gameId: puzzle.id || null,
      });
    } catch (err) {
      console.warn('Could not save puzzle brilliant photo:', err);
    }
  }

  async function takePuzzlePhoto() {
    if (!puzzle || !puzzleChess) {
      toast('No puzzle board to photograph', 'Open a puzzle first.', 'info', 2600);
      return;
    }
    try {
      let checkSquare = -1;
      if (puzzleChess.isCheck()) {
        const turn = puzzleChess.turn();
        for (const row of puzzleChess.board()) {
          for (const piece of row) {
            if (piece && piece.type === 'k' && piece.color === turn) checkSquare = squareIndex(piece.square);
          }
        }
      }
      const marker = qualityMarks?.[0] || null;
      const dataUrl = await captureBoardPhoto({
        fen: puzzleChess.fen(),
        orientation,
        lastMove: lastMove ? { from: squareIndex(lastMove.from), to: squareIndex(lastMove.to) } : null,
        marker: marker ? { square: squareIndex(marker.square), label: marker.label } : null,
        checkSquare,
      });
      const saved = addPhoto({
        dataUrl,
        label: `Puzzle · ${puzzle.title || 'Tactics'}`,
        kind: 'manual',
      });
      if (saved) toast('Photo saved', 'Open Photos in the sidebar to view it.', 'success', 3200);
    } catch (err) {
      console.warn('Could not save puzzle photo:', err);
      toast('Could not save photo', 'Try again in a moment.', 'error', 3500);
    }
  }

  function analysisKey(fen, depth = 12, multipv = 3) {
    return `${fen}|${depth}|${multipv}`;
  }

  async function ensureAnalysis(fen, { depth = 12, multipv = 3 } = {}) {
    const key = analysisKey(fen, depth, multipv);
    if (analyses.has(key)) return analyses.get(key);
    const promise = analyzePosition(fen, { depth, multipv })
      .catch((err) => {
        analyses.delete(key);
        console.warn('Puzzle analysis failed:', err);
        return null;
      });
    analyses.set(key, promise);
    return promise;
  }

  function progressSnapshot() {
    return getPuzzleProgress();
  }

  function solvedIds() {
    return progressSnapshot().solved[mode] || [];
  }

  function chooseIndexForMode(targetMode) {
    const pool = puzzlesForMode(allPuzzles, targetMode);
    if (!pool.length) return 0;
    const state = progressSnapshot();
    if (pendingInitialPuzzleId) {
      const explicit = pool.findIndex((item) => item.id === pendingInitialPuzzleId);
      pendingInitialPuzzleId = null;
      if (explicit >= 0) return explicit;
    }
    let index = clamp(Number(state.current?.[targetMode] || 0), 0, pool.length - 1);
    const solved = new Set(state.solved[targetMode] || []);
    if (solved.has(pool[index].id) && solved.size < pool.length) {
      for (let offset = 1; offset <= pool.length; offset += 1) {
        const candidate = (index + offset) % pool.length;
        if (!solved.has(pool[candidate].id)) {
          index = candidate;
          break;
        }
      }
    }
    return index;
  }

  function modeCardsHTML() {
    const state = progressSnapshot();
    return Object.values(PUZZLE_MODES)
      .map((item) => {
        const solved = (state.solved[item.id] || []).length;
        const active = item.id === mode;
        const modeIconMarkup = item.id === 'brilliant'
          ? '<img src="/icons/quality/brilliant.svg" alt="" />'
          : icon(modeIcon(item.id), 22);
        return `<button class="mode-card mode-${item.accent} ${active ? 'is-active' : ''}" data-puzzle-mode="${item.id}" type="button">
          <span class="mode-icon">${modeIconMarkup}</span>
          <span class="mode-card-copy">
            <span class="mode-card-title">${esc(item.title)} <span class="mode-solved-count">${solved} solved</span></span>
            <span class="mode-card-desc">${esc(item.description)}</span>
            <span class="mode-unlimited"><span>∞</span> Unlimited</span>
          </span>
          <span class="mode-arrow">${icon('chevronRight', 16)}</span>
        </button>`;
      })
      .join('');
  }

  function puzzleDotsHTML() {
    return `<span class="unlimited-infinity">∞</span><span>Unlimited puzzles · fresh live positions load as you continue</span>`;
  }

  function initialFeedbackHTML() {
    const playerColor = puzzle.fen.split(' ')[1] || 'w';
    const title =
      puzzle.mode === 'mate'
        ? `You are playing ${colorName(playerColor)}. Find mate in ${puzzle.mateIn}.`
        : puzzle.mode === 'brilliant'
          ? 'The brilliant move is there. Calculate the sacrifice.'
          : `Find the strongest move for ${colorName(playerColor)}.`;
    return `<div class="puzzle-coach-message">
      <span class="puzzle-coach-icon">${icon(modeIcon(puzzle.mode), 20)}</span>
      <h3>${esc(title)}</h3>
      <p>${esc(promptFor(puzzle))}</p>
      <div class="puzzle-coach-meta">
        <span>${icon('clock', 13)} No clock</span>
        <span>${icon('hint', 13)} Hints won't hurt your streak</span>
      </div>
    </div>`;
  }

  function renderPuzzlePage() {
    if (!puzzle) return;
    board?.destroy?.();
    board = null;
    clearTimers();
    session += 1;
    const token = session;
    const profile = getProfile();
    const playerColor = puzzle.fen.split(' ')[1] || 'w';
    orientation = playerColor;
    const state = progressSnapshot();
    const solvedCount = (state.solved[mode] || []).length;
    const modeConfig = PUZZLE_MODES[mode];
    const totalSolved = state.totalSolved || 0;
    const attemptsForPuzzle = attempts.length;

    root.innerHTML = `
      <div class="puzzles-view">
        <div class="puzzles-top">
          <div>
            <span class="eyebrow">Puzzle training</span>
            <h2>One idea at a time.</h2>
            <p>Wrong moves are not penalties. They are the explanation.</p>
          </div>
          <div class="puzzle-global-stats">
            <div class="mini-stat"><span class="mini-stat-icon flame">${icon('flame', 17)}</span><strong id="globalStreak">${profile.puzzleStreak || 0}</strong><small>day streak</small></div>
            <div class="mini-stat"><span class="mini-stat-icon">${icon('check', 17)}</span><strong id="globalSolved">${totalSolved}</strong><small>solved</small></div>
            <div class="mini-stat"><span class="mini-stat-icon">${icon('target', 17)}</span><strong>∞</strong><small>unlimited puzzles</small></div>
          </div>
        </div>

        <div class="mode-cards" id="modeCards">
          ${modeCardsHTML()}
        </div>

        <div class="puzzle-workspace">
          <section class="puzzle-board-column">
            <div class="puzzle-title-row">
              <div>
                <span class="eyebrow">${esc(modeConfig.label)} · ${esc(puzzle.theme)}</span>
                <h2>${esc(puzzle.title)}</h2>
              </div>
              <span class="rating-tag puzzle-rating-tag">${puzzle.rating} <small>rating</small></span>
            </div>
            <div class="puzzle-player-row">
              ${userAvatar(profile.name, { size: 'sm' })}
              <div class="puzzle-player-copy">
                <strong>You play ${colorName(playerColor)}</strong>
                <span>${puzzle.mode === 'mate' ? `Mating pattern · ${puzzle.mateIn} move${puzzle.mateIn === 1 ? '' : 's'}` : esc(puzzle.theme)}</span>
              </div>
              <span class="turn-chip" id="puzzleTurnChip">Your move</span>
            </div>
            <div class="board-frame puzzle-board-frame" id="puzzleBoardFrame">
              <div id="puzzleBoard" class="game-board"></div>
            </div>
            <div class="puzzle-toolbar">
              <div class="puzzle-toolbar-left">
                <button class="tool-button" id="puzzleHintBtn" type="button">${icon('hint', 17)} <span>Hint</span></button>
                <button class="tool-button" id="puzzleResetBtn" type="button">${icon('refresh', 16)} <span>Reset</span></button>
              </div>
              <button class="tool-button show-solution-btn" id="puzzleSkipBtn" type="button">${icon('eye', 15)} <span>Show solution</span></button>
            </div>
          </section>

          <aside class="puzzle-side">
            <section class="card puzzle-prompt-card">
              <div class="puzzle-nav-row">
                <button class="round-nav" id="prevPuzzle" type="button" aria-label="Previous puzzle">${icon('arrowLeft', 17)}</button>
                <div class="puzzle-index-copy"><span>Puzzle <strong>#${currentIndex + 1}</strong></span><span class="puzzle-index-rating">${puzzle.rating} rated · ${puzzle.unlimited ? 'live' : 'starter'}</span></div>
                <button class="round-nav" id="nextPuzzle" type="button" aria-label="Next puzzle">${icon('arrowRight', 17)}</button>
              </div>
              <div class="puzzle-objective">
                <span class="objective-mark">${icon(modeIcon(puzzle.mode), 20)}</span>
                <div><span class="eyebrow">Objective</span><h3>${esc(objectiveFor(puzzle))}</h3></div>
              </div>
              <div class="puzzle-tags">
                ${puzzle.tags.slice(0, 3).map((tag) => `<span>${esc(tag)}</span>`).join('')}
                ${puzzle.mode === 'brilliant' ? `<span class="tag-brilliant">!! Brilliant</span>` : ''}
              </div>
              <div class="puzzle-set-progress">
                <div class="progress-label"><span>Unlimited practice</span><span id="setProgressLabel">${solvedCount} solved</span></div>
                <div class="unlimited-progress-line"><span class="unlimited-infinity">∞</span><span>Fresh live puzzles load automatically</span></div>
              </div>
            </section>

            <section class="card puzzle-coach-card">
              <div class="puzzle-coach-head">
                <div class="coach-title"><span class="coach-orb">${icon('coach', 16)}</span><div><span class="eyebrow">Coach</span><h3>Work it out</h3></div></div>
                <span class="attempt-badge" id="attemptBadge">${attempts.length ? `${attempts.length} wrong attempt${attempts.length === 1 ? '' : 's'}` : 'No attempts yet'}</span>
              </div>
              <div id="puzzleFeedback">${initialFeedbackHTML()}</div>
            </section>

            <section class="card puzzle-history-card" id="puzzleHistoryCard" ${attempts.length ? '' : 'hidden'}>
              <div class="puzzle-history-head"><span>Previous attempts</span><span>${attempts.length}</span></div>
              <div class="puzzle-attempt-history" id="puzzleAttemptHistory"></div>
            </section>

            <div class="puzzle-dots" id="puzzleDots" role="note" aria-label="Unlimited puzzles">
              ${puzzleDotsHTML()}
            </div>
          </aside>
        </div>
        <p class="puzzle-source-note">Starter puzzles are adapted from the Lichess open puzzle database. New live puzzles are fetched from Lichess as you continue. “Brilliant” is a local, chess.com-inspired heuristic — not an official chess.com classification.</p>
        <div class="puzzle-fetch-overlay" id="puzzleFetchOverlay" hidden>
          <div class="puzzle-fetch-card">
            <span class="loading-orb"></span>
            <strong>Building a fresh puzzle…</strong>
            <span>Fetching a position and checking it with Stockfish.</span>
          </div>
        </div>
      </div>
    `;
    hydrateIcons(root);
    const activeModeCard = $('.mode-card.is-active', root);
    const modeStrip = $('#modeCards', root);
    if (activeModeCard && modeStrip) {
      requestAnimationFrame(() => {
        modeStrip.scrollLeft = activeModeCard.offsetLeft - modeStrip.clientWidth / 2 + activeModeCard.clientWidth / 2;
      });
    }
    board = new ChessBoard($('#puzzleBoard', root), {
      fen: puzzleChess.fen(),
      orientation,
      interactive: !busy && !solved,
      playerColor,
      lastMove,
      arrows: hintArrow ? [hintArrow] : [],
      markers: qualityMarks,
      onMove: (move) => {
        handleMove(move).catch((err) => console.error(err));
      },
    });
    updateAttemptHistory();
    bindPuzzleEvents();
    ensureAnalysis(puzzleChess.fen()).catch(() => {});
    // These are deliberate after the first render so the board can be seen
    // even while Stockfish is still warming up.
    if (busy) setBusyUI(true);
    if (solved) updateTurnChip('Solved');
  }

  function bindPuzzleEvents() {
    for (const button of $$('[data-puzzle-mode]', root)) {
      button.addEventListener('click', () => loadMode(button.dataset.puzzleMode));
    }
    $('#prevPuzzle', root)?.addEventListener('click', () => navigatePuzzle(-1));
    $('#nextPuzzle', root)?.addEventListener('click', () => navigatePuzzle(1));
    $('#puzzleHintBtn', root)?.addEventListener('click', giveHint);
    $('#puzzleResetBtn', root)?.addEventListener('click', resetPuzzle);
    $('#puzzleSkipBtn', root)?.addEventListener('click', revealSolution);
  }

  function loadMode(nextMode) {
    if (!nextMode || nextMode === mode) return;
    clearTimers();
    board?.destroy?.();
    board = null;
    session += 1;
    mode = nextMode;
    list = puzzlesForMode(allPuzzles, mode);
    currentIndex = chooseIndexForMode(mode);
    loadPuzzle(currentIndex);
  }

  function setLiveLoading(value) {
    const overlay = $('#puzzleFetchOverlay', root);
    if (overlay) overlay.hidden = !value;
    for (const selector of ['#prevPuzzle', '#nextPuzzle']) {
      const button = $(selector, root);
      if (button) button.toggleAttribute('disabled', Boolean(value));
    }
    document.body.classList.toggle('puzzle-is-loading', Boolean(value));
  }

  async function fetchAndLoadLivePuzzle() {
    if (fetchingLive || destroyed) return;
    fetchingLive = true;
    setLiveLoading(true);
    const requestedMode = mode;
    try {
      const livePuzzle = await fetchLivePuzzle(requestedMode, getProfile().rating);
      if (destroyed || requestedMode !== mode) return;
      const existingIndex = list.findIndex((entry) => entry.id === livePuzzle.id);
      if (existingIndex >= 0) {
        loadPuzzle(existingIndex);
        return;
      }
      list.push(livePuzzle);
      loadPuzzle(list.length - 1);
    } catch (err) {
      if (destroyed) return;
      console.warn('Live puzzle fetch failed:', err);
      toast('Live puzzle unavailable', 'Continuing with another puzzle from the local library.', 'error', 5000);
      let nextIndex = list.length > 1 ? (currentIndex + 1) % list.length : currentIndex;
      if (nextIndex === currentIndex && list.length > 1) nextIndex = (nextIndex + 1) % list.length;
      loadPuzzle(nextIndex);
    } finally {
      fetchingLive = false;
      if (!destroyed) setLiveLoading(false);
      document.body.classList.remove('puzzle-is-loading');
    }
  }

  async function navigatePuzzle(delta) {
    if (!list.length || fetchingLive) return;
    if (delta > 0 && currentIndex >= list.length - 1) {
      await fetchAndLoadLivePuzzle();
      return;
    }
    const next = (currentIndex + delta + list.length) % list.length;
    loadPuzzle(next);
  }

  function loadPuzzle(index) {
    if (!list.length) return;
    clearTimers();
    board?.destroy?.();
    board = null;
    session += 1;
    currentIndex = (index + list.length) % list.length;
    puzzle = list[currentIndex];
    setCurrentPuzzle(mode, currentIndex);
    puzzleChess = new Chess(puzzle.fen);
    solutionPly = 0;
    attempts = [];
    busy = false;
    solved = false;
    completionRecorded = false;
    attemptRecorded = false;
    hintClicks = 0;
    hintArrow = null;
    qualityMarks = [];
    gaveUp = false;
    orientation = puzzle.fen.split(' ')[1] || 'w';
    lastMove = puzzle.lastMove
      ? { from: puzzle.lastMove.slice(0, 2), to: puzzle.lastMove.slice(2, 4) }
      : null;
    feedbackState = 'idle';
    renderPuzzlePage();
  }

  function currentExpectedUci() {
    return puzzle?.solution?.[solutionPly] || null;
  }

  function currentExpectedSan() {
    const uci = currentExpectedUci();
    return uci ? uciToSan(puzzleChess.fen(), uci) : '';
  }

  function updateBoard({ fen = puzzleChess.fen(), interactive = !busy && !solved, arrows = hintArrow ? [hintArrow] : [], markers = qualityMarks } = {}) {
    if (!board) return;
    board.setOptions({
      fen,
      orientation,
      interactive,
      playerColor: orientation,
      lastMove,
      arrows,
      markers,
    });
  }

  function setBusyUI(value) {
    busy = Boolean(value);
    const hint = $('#puzzleHintBtn', root);
    const reset = $('#puzzleResetBtn', root);
    const skip = $('#puzzleSkipBtn', root);
    if (hint) hint.toggleAttribute('disabled', busy || solved);
    if (reset) reset.toggleAttribute('disabled', busy);
    if (skip) skip.toggleAttribute('disabled', busy || solved);
    updateTurnChip(solved ? 'Solved' : busy ? 'Thinking…' : 'Your move');
    if (board) updateBoard({ interactive: !busy && !solved });
  }

  function updateTurnChip(text, tone = '') {
    const chip = $('#puzzleTurnChip', root);
    if (!chip) return;
    chip.textContent = text;
    chip.className = `turn-chip ${tone}`;
  }

  function setFeedback(html, state = 'info') {
    feedbackState = state;
    const el = $('#puzzleFeedback', root);
    if (el) el.innerHTML = html;
    hydrateIcons(el || root);
  }

  function setAttemptBadge() {
    const badge = $('#attemptBadge', root);
    if (badge) {
      badge.textContent = attempts.length ? `${attempts.length} wrong attempt${attempts.length === 1 ? '' : 's'}` : 'No attempts yet';
    }
    const card = $('#puzzleHistoryCard', root);
    if (card) card.hidden = !attempts.length;
    updateAttemptHistory();
  }

  function updateAttemptHistory() {
    const history = $('#puzzleAttemptHistory', root);
    if (!history) return;
    if (!attempts.length) {
      history.innerHTML = '';
      return;
    }
    history.innerHTML = attempts
      .map(
        (attempt, index) => `<div class="history-attempt">
          <span class="history-quality">${qualityBadge(attempt.label, { size: 'xs' })}</span>
          <div><strong>${esc(attempt.san)} <span>${attempt.loss ? `−${formatAttemptLoss(attempt.loss)}` : 'not the idea'}</span></strong><p>${esc(attempt.shortExplanation)}</p></div>
        </div>`,
      )
      .join('');
  }

  function updateProgressUI() {
    const state = progressSnapshot();
    const solvedCount = (state.solved[mode] || []).length;
    const profile = getProfile();
    const globalSolved = $('#globalSolved', root);
    if (globalSolved) globalSolved.textContent = state.totalSolved || 0;
    const globalStreak = $('#globalStreak', root);
    if (globalStreak) globalStreak.textContent = profile.puzzleStreak || 0;
    const card = $(`[data-puzzle-mode="${mode}"]`, root);
    if (card) {
      const count = $('.mode-solved-count', card);
      if (count) count.textContent = `${solvedCount} solved`;
    }
    const setLabel = $('#setProgressLabel', root);
    if (setLabel) setLabel.textContent = `${solvedCount} solved`;
  }

  async function handleMove({ from, to, promotion }) {
    if (!puzzle || busy || solved) return;
    const expectedUci = currentExpectedUci();
    if (!expectedUci) return;
    const playedUci = `${from}${to}${promotion || ''}`;
    if (!attemptRecorded) {
      attemptRecorded = true;
      recordPuzzleAttempt(mode);
    }
    if (playedUci === expectedUci) {
      await acceptMove({ from, to, promotion });
      return;
    }
    await rejectMove({ from, to, promotion, uci: playedUci });
  }

  function playPuzzleMoveSound(move) {
    if (!puzzle) return;
    const enabled = getProfile().settings.sound;
    const playerColor = puzzle.fen.split(' ')[1] || 'w';
    if (move.captured) playSound('capture', enabled);
    else if (move.san.startsWith('O-O')) playSound('castle', enabled);
    else if (move.promotion) playSound('promote', enabled);
    else playSound(move.color === playerColor ? 'move' : 'moveOpponent', enabled);
    if (move.captured && move.promotion) later(() => playSound('promote', enabled), 45);
    if (puzzleChess.isCheck() && !puzzleChess.isGameOver()) later(() => playSound('check', enabled), 75);
  }

  async function acceptMove({ from, to, promotion }, options = {}) {
    if (!puzzle || solved) return;
    const token = session;
    setBusyUI(true);
    hintArrow = null;
    const beforeFen = puzzleChess.fen();
    const san = uciToSan(beforeFen, `${from}${to}${promotion || ''}`);
    let move;
    try {
      move = puzzleChess.move({ from, to, promotion: promotion || undefined });
    } catch {
      setBusyUI(false);
      return;
    }
    if (!move) {
      setBusyUI(false);
      return;
    }
    solutionPly += 1;
    lastMove = { from, to };
    qualityMarks = [{ square: to, label: puzzle.mode === 'brilliant' ? 'brilliant' : 'best' }];
    if (board) {
      updateBoard({ interactive: false, markers: qualityMarks });
      board.flash([from, to], 'good');
      board.pulse();
    }
    playPuzzleMoveSound(move);
    if (puzzle.mode === 'brilliant' && solutionPly === 1) savePuzzleBrilliantPhoto(move);
    updateTurnChip('Correct');
    setFeedback(
      `<div class="puzzle-coach-message success-message">
        <span class="puzzle-coach-icon success">${icon('check', 20)}</span>
        <h3>${esc(san)} is right.</h3>
        <p>${puzzle.solution.length > solutionPly ? 'The reply is forced. Keep the calculation going.' : 'The line is complete. Let’s unpack the idea.'}</p>
      </div>`,
      'success',
    );

    if (puzzle.autoFinish) {
      await autoPlayRemaining(token);
      if (!destroyed && session === token) await completePuzzle();
      return;
    }

    if (solutionPly >= puzzle.solution.length) {
      await completePuzzle();
      return;
    }

    // Play the forced opponent response.
    const replyUci = puzzle.solution[solutionPly];
    await sleep(900);
    if (destroyed || session !== token || !puzzle) return;
    const reply = puzzleChess.move({
      from: replyUci.slice(0, 2),
      to: replyUci.slice(2, 4),
      promotion: replyUci[4] || undefined,
    });
    if (!reply) return;
    solutionPly += 1;
    lastMove = { from: reply.from, to: reply.to };
    qualityMarks = [{ square: reply.to, label: 'forced' }];
    updateBoard({ interactive: false, markers: qualityMarks });
    playPuzzleMoveSound(reply);
    if (puzzleChess.isGameOver()) {
      await sleep(300);
      if (destroyed || session !== token) return;
      await completePuzzle();
      return;
    }
    if (solutionPly >= puzzle.solution.length) {
      await completePuzzle();
      return;
    }
    setBusyUI(false);
    updateTurnChip('Your move');
    setFeedback(
      `<div class="puzzle-coach-message success-message">
        <span class="puzzle-coach-icon success">${icon('check', 20)}</span>
        <h3>${esc(reply.san)} is forced.</h3>
        <p>Now find the next move. ${puzzle.mode === 'mate' ? 'The mate is still on.' : 'Keep the idea going.'}</p>
      </div>`,
      'success',
    );
    updateBoard({ interactive: true });
  }

  async function autoPlayRemaining(token) {
    // Brilliant mode: after the key sacrifice, replay the forced finish so
    // the user can see why the material did not matter.
    setFeedback(
      `<div class="puzzle-coach-message brilliant-message">
        <span class="puzzle-coach-icon brilliant image-icon"><img src="/icons/quality/brilliant.svg" alt="" /></span>
        <h3>Brilliant. Now watch the point.</h3>
        <p>The engine says this sacrifice is sound. The rest of the line is forced — watch every escape close.</p>
      </div>`,
      'brilliant',
    );
    playSound('brilliant', getProfile().settings.sound);
    while (solutionPly < puzzle.solution.length) {
      await sleep(850);
      if (destroyed || session !== token) return;
      const uci = puzzle.solution[solutionPly];
      const move = puzzleChess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci[4] || undefined,
      });
      if (!move) break;
      solutionPly += 1;
      lastMove = { from: move.from, to: move.to };
      qualityMarks = [{ square: move.to, label: move.color === (puzzle.fen.split(' ')[1] || 'w') ? 'best' : 'forced' }];
      updateBoard({ interactive: false, markers: qualityMarks });
      playPuzzleMoveSound(move);
    }
    if (puzzleChess.isCheckmate()) later(() => playSound('win', getProfile().settings.sound), 200);
  }

  async function rejectMove({ from, to, promotion, uci }) {
    if (!puzzle) return;
    const token = session;
    const beforeFen = puzzleChess.fen();
    const playerColor = beforeFen.split(' ')[1];
    const playedSan = uciToSan(beforeFen, uci);
    const temp = new Chess(beforeFen);
    let playedMove;
    try {
      playedMove = temp.move({ from, to, promotion: promotion || undefined });
    } catch {
      return;
    }
    if (!playedMove) return;
    const afterFen = temp.fen();

    // A different checkmate is still a mate. Accept it rather than arguing
    // with a correct answer.
    if (temp.isCheckmate()) {
      puzzleChess = temp;
      solutionPly = puzzle.solution.length;
      lastMove = { from, to };
      qualityMarks = [{ square: to, label: 'best' }];
      solved = true;
      if (board) {
        updateBoard({ fen: afterFen, interactive: false, markers: qualityMarks });
        board.flash([from, to], 'good');
        board.pulse();
      }
      playSound('win', getProfile().settings.sound);
      await completePuzzle({ alternateMate: true, alternateSan: playedSan });
      return;
    }

    setBusyUI(true);
    hintArrow = null;
    lastMove = { from, to };
    qualityMarks = [];
    if (board) {
      updateBoard({ fen: afterFen, interactive: false, markers: [] });
      board.flash([from, to], 'bad');
    }
    playSound('wrong', getProfile().settings.sound);
    updateTurnChip('Not quite');
    setFeedback(
      `<div class="puzzle-coach-message thinking-message">
        <span class="puzzle-coach-icon thinking"><span class="spinner"></span></span>
        <h3>${esc(playedSan)} is not the move.</h3>
        <p>Checking with Stockfish why it falls short…</p>
      </div>`,
      'think',
    );

    const [preAnalysis, postAnalysis] = await Promise.all([
      ensureAnalysis(beforeFen),
      ensureAnalysis(afterFen, { depth: 12, multipv: 1 }),
    ]);
    if (destroyed || session !== token || !puzzle) return;

    let classification = null;
    if (preAnalysis) {
      try {
        classification = classifyMove({
          fenBefore: beforeFen,
          fenAfter: afterFen,
          uci,
          color: playerColor,
          ply: 0,
          preAnalysis,
          postAnalysis,
          moveSan: playedSan,
          playerRating: getProfile().rating,
        });
      } catch (err) {
        console.warn('Could not classify puzzle attempt:', err);
      }
    }

    const loss = classification?.cpLoss || 0;
    const lossText = formatAttemptLoss(loss);
    const refutation = classification?.refutationSan || '';
    const expectedSan = currentExpectedSan();
    const opponent = playerColor === 'w' ? 'Black' : 'White';
    let shortExplanation;
    if (classification?.isBest && loss < 40) {
      shortExplanation = 'A strong move in the position, but this puzzle is looking for a different forcing idea.';
    } else if (loss > 0) {
      shortExplanation = `${opponent}'s best reply is ${refutation || 'a punishing resource'}${lossText ? `, and you give up about ${lossText}` : ''}. It does not keep the same threat.`;
    } else {
      shortExplanation = `It allows ${opponent} to stay in the game. The winning idea is more forcing.`;
    }
    const longExplanation = `${playedSan}? ${
      lossText ? `Stockfish counts about ${lossText} of lost evaluation. ` : ''
    }${refutation ? `The key reply is ${refutation}. ` : ''}${puzzle.idea}`;

    qualityMarks = [{ square: to, label: classification?.label || 'mistake' }];
    if (board) updateBoard({ fen: afterFen, interactive: false, markers: qualityMarks });
    attempts.push({
      san: playedSan,
      uci,
      label: classification?.label || 'mistake',
      loss,
      refutation,
      bestSan: expectedSan,
      expectedSan,
      shortExplanation,
      longExplanation,
      classification,
      fen: afterFen,
      timestamp: Date.now(),
    });
    setAttemptBadge();
    setFeedback(
      `<div class="puzzle-coach-message wrong-message">
        <span class="puzzle-coach-icon wrong">${icon('x', 18)}</span>
        <h3>${esc(playedSan)} isn't the one.</h3>
        <p>${esc(shortExplanation)}</p>
        ${refutation ? `<div class="puzzle-refutation"><span>Engine refutation</span><strong>${esc(refutation)}</strong></div>` : ''}
        <button class="btn btn-secondary btn-sm" id="retryPuzzle" type="button">${icon('refresh', 15)} Undo and try again</button>
      </div>`,
      'wrong',
    );
    const retry = $('#retryPuzzle', root);
    if (retry) retry.addEventListener('click', undoWrongAttempt);
    updateTurnChip('Try again');
  }

  function undoWrongAttempt() {
    if (!puzzle || solved) return;
    hintArrow = null;
    qualityMarks = [];
    lastMove = puzzle.solution && solutionPly > 0
      ? { from: puzzle.solution[solutionPly - 1].slice(0, 2), to: puzzle.solution[solutionPly - 1].slice(2, 4) }
      : puzzle.lastMove
        ? { from: puzzle.lastMove.slice(0, 2), to: puzzle.lastMove.slice(2, 4) }
        : null;
    setBusyUI(false);
    updateBoard({ fen: puzzleChess.fen(), interactive: true });
    updateTurnChip('Your move');
    setFeedback(initialFeedbackHTML(), 'idle');
    const retryButton = $('#retryPuzzle', root);
    if (retryButton) retryButton.remove();
    setAttemptBadge();
  }

  async function giveHint() {
    if (!puzzle || busy || solved) return;
    hintClicks += 1;
    const expectedSan = currentExpectedSan();
    const expectedUci = currentExpectedUci();
    if (hintClicks === 1) {
      setFeedback(
        `<div class="puzzle-coach-message hint-message">
          <span class="puzzle-coach-icon hint">${icon('hint', 20)}</span>
          <h3>A nudge, not the answer.</h3>
          <p>${esc(puzzle.hint)}</p>
          <div class="hint-level">Hint 1 of 2 · ask again to see the arrow.</div>
        </div>`,
        'hint',
      );
      return;
    }
    if (expectedUci) {
      hintArrow = {
        from: expectedUci.slice(0, 2),
        to: expectedUci.slice(2, 4),
        color: 'gold',
      };
      updateBoard({ interactive: true, arrows: [hintArrow] });
      if (board) board.flash([expectedUci.slice(0, 2), expectedUci.slice(2, 4)], 'good');
    }
    setFeedback(
      `<div class="puzzle-coach-message hint-message">
        <span class="puzzle-coach-icon hint">${icon('hint', 20)}</span>
        <h3>Hint 2: the gold arrow.</h3>
        <p>The strongest move is <strong>${esc(expectedSan)}</strong>. Play it when you are ready — then read why.</p>
        <div class="hint-level">The arrow stays on the board until you move.</div>
      </div>`,
      'hint',
    );
  }

  function resetPuzzle() {
    if (!puzzle || busy) return;
    session += 1;
    puzzleChess = new Chess(puzzle.fen);
    solutionPly = 0;
    hintArrow = null;
    qualityMarks = [];
    hintClicks = 0;
    solved = false;
    lastMove = puzzle.lastMove
      ? { from: puzzle.lastMove.slice(0, 2), to: puzzle.lastMove.slice(2, 4) }
      : null;
    setBusyUI(false);
    updateBoard({ interactive: true });
    setFeedback(initialFeedbackHTML(), 'idle');
    updateTurnChip('Your move');
    toast('Puzzle reset', 'The attempt history stays — it will show up in your final report.', 'info', 2500);
  }

  async function revealSolution() {
    if (!puzzle || busy || solved) return;
    const confirmed = await confirmDialog({
      title: 'Reveal the solution?',
      body: 'The puzzle will not count as solved, but you will see the full line and every explanation. Your previous attempts stay in the report.',
      confirmText: 'Show solution',
      cancelText: 'Keep trying',
      danger: false,
    });
    if (!confirmed || !puzzle) return;
    gaveUp = true;
    if (!attemptRecorded) {
      attemptRecorded = true;
      recordPuzzleAttempt(mode);
    }
    solutionPly = 0;
    session += 1;
    const token = session;
    puzzleChess = new Chess(puzzle.fen);
    setBusyUI(true);
    setFeedback(
      `<div class="puzzle-coach-message thinking-message">
        <span class="puzzle-coach-icon thinking"><span class="spinner"></span></span>
        <h3>Playing the solution…</h3>
        <p>Watch the board. The line explains itself better than words can.</p>
      </div>`,
      'think',
    );
    while (solutionPly < puzzle.solution.length) {
      await sleep(800);
      if (destroyed || session !== token) return;
      const uci = puzzle.solution[solutionPly];
      const move = puzzleChess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci[4] || undefined,
      });
      if (!move) break;
      solutionPly += 1;
      lastMove = { from: move.from, to: move.to };
      qualityMarks = [{ square: move.to, label: move.color === (puzzle.fen.split(' ')[1] || 'w') ? 'best' : 'forced' }];
      updateBoard({ interactive: false, markers: qualityMarks });
      playPuzzleMoveSound(move);
    }
    solved = true;
    updateTurnChip('Solution revealed');
    setBusyUI(false);
    await completePuzzle({ gaveUp: true });
  }

  async function completePuzzle({ alternateMate = false, alternateSan = '', gaveUp = false } = {}) {
    if (!puzzle || completionRecorded) return;
    completionRecorded = true;
    solved = true;
    busy = false;
    if (board) {
      updateBoard({ interactive: false });
    }
    setBusyUI(false);
    updateTurnChip(gaveUp ? 'Solution revealed' : alternateMate ? 'Mate found' : 'Solved', gaveUp ? 'is-closed' : 'is-solved');
    const profileBefore = getProfile();
    const streakBefore = profileBefore.puzzleStreak || 0;
    if (!gaveUp) {
      recordPuzzleSolved(mode, puzzle.id, { attempts: attempts.length + 1, gaveUp: false });
      playSound('correct', true);
      if (puzzle.mode === 'brilliant') playSound('brilliant', true);
    } else {
      recordPuzzleSolved(mode, puzzle.id, { attempts: attempts.length + 1, gaveUp: true });
    }
    const profileAfter = getProfile();
    const streakAfter = profileAfter.puzzleStreak || 0;
    ctx.refreshChrome();
    updateProgressUI();
    setFeedback(
      `<div class="puzzle-coach-message solved-message ${puzzle.mode === 'brilliant' ? 'is-brilliant' : ''}">
        <span class="puzzle-coach-icon ${puzzle.mode === 'brilliant' ? 'brilliant image-icon' : 'success'}">${puzzle.mode === 'brilliant' ? '<img src="/icons/quality/brilliant.svg" alt="" />' : icon('check', 20)}</span>
        <h3>${gaveUp ? 'Here is the idea.' : puzzle.mode === 'brilliant' ? 'That was brilliant.' : 'Puzzle complete.'}</h3>
        <p>${esc(puzzle.idea)}</p>
        <button class="btn btn-primary btn-sm" id="nextPuzzleInline" type="button">Next puzzle ${icon('arrowRight', 15)}</button>
      </div>`,
      gaveUp ? 'hint' : 'success',
    );
    $('#nextPuzzleInline', root)?.addEventListener('click', () => goNext());
    later(() => {
      if (!destroyed) {
        showCompletionModal({
          alternateMate,
          alternateSan,
          gaveUp,
          streakBefore,
          streakAfter,
        });
      }
    }, 500);
  }

  function attemptRowsHTML() {
    const wrong = attempts
      .map(
        (attempt, index) => `<div class="review-attempt is-wrong">
          <span class="review-attempt-index">${qualityBadge(attempt.label, { size: 'sm' })}</span>
          <div class="review-attempt-copy">
            <div class="review-attempt-title"><strong>${esc(attempt.san)}</strong><span>${attempt.loss ? `−${formatAttemptLoss(attempt.loss)}` : 'not forcing'}</span></div>
            <p>${esc(attempt.longExplanation)}</p>
            ${attempt.refutation ? `<div class="review-attempt-line"><span>Best reply</span><strong>${esc(attempt.refutation)}</strong></div>` : ''}
          </div>
        </div>`,
      )
      .join('');
    const firstMoveSan = puzzle?.solution?.[0] ? uciToSan(puzzle.fen, puzzle.solution[0]) : solutionSanLine(puzzle);
    return `${wrong}
      <div class="review-attempt is-right">
        <span class="review-attempt-index">${qualityBadge(puzzle.mode === 'brilliant' ? 'brilliant' : 'best', { size: 'sm' })}</span>
        <div class="review-attempt-copy">
          <div class="review-attempt-title"><strong>${esc(firstMoveSan)}</strong><span>the move</span></div>
          <p>${esc(puzzle.idea)}</p>
          <div class="review-attempt-line"><span>Forced line</span><strong>${esc(solutionSanLine(puzzle))}</strong></div>
        </div>
      </div>`;
  }

  function showCompletionModal({ alternateMate, alternateSan, gaveUp, streakBefore, streakAfter }) {
    if (destroyed || !puzzle) return;
    const completed = !gaveUp;
    const modeConfig = PUZZLE_MODES[mode];
    const scoreLine = solutionSanLine(puzzle);
    const attemptCount = attempts.length + (gaveUp && attempts.length === 0 ? 0 : 1);
    const attemptsLabel = gaveUp
      ? attempts.length
        ? `${attempts.length} wrong attempt${attempts.length === 1 ? '' : 's'}`
        : ''
      : `${attemptCount} attempt${attemptCount === 1 ? '' : 's'}`;
    const badge = gaveUp
      ? icon('eye', 26)
      : `<img src="/icons/quality/${puzzle.mode === 'brilliant' ? 'brilliant' : 'best'}.svg" alt="" />`;
    const badgeClass = gaveUp ? '' : 'has-quality-icon';
    const headline = gaveUp
      ? 'Here’s how it works.'
      : alternateMate
        ? 'You found a different mate.'
        : puzzle.mode === 'brilliant'
          ? 'Brilliant found.'
          : attempts.length === 0
            ? 'First try. Clean.'
            : 'There it is.';
    const streakLine = completed && streakAfter > streakBefore
      ? `<span class="streak-gain">${icon('flame', 14)} ${streakAfter} day streak</span>`
      : completed
        ? `<span class="streak-gain soft">${icon('flame', 14)} Puzzle solved</span>`
        : `<span class="streak-gain soft">${icon('eye', 14)} Solution revealed</span>`;
    const handle = openOverlay(
      `<div class="puzzle-complete ${gaveUp ? 'is-gaveup' : ''} ${puzzle.mode === 'brilliant' ? 'is-brilliant' : ''}">
        <div class="complete-art">
          <span class="complete-ring ring-one"></span>
          <span class="complete-ring ring-two"></span>
          <span class="complete-badge ${badgeClass}">${badge}</span>
        </div>
        <span class="eyebrow">${esc(modeConfig.title)} · Puzzle #${currentIndex + 1} · Unlimited</span>
        <h2>${headline}</h2>
        <div class="complete-meta">
          ${streakLine}
          <span class="complete-rating">${puzzle.rating} rated</span>
          <span class="complete-attempts">${attemptsLabel}</span>
        </div>
        <p class="complete-summary">${esc(puzzle.idea)}</p>
        ${alternateMate ? `<div class="alternate-note">Alternate mate accepted: <strong>${esc(alternateSan)}</strong> also finishes the king.</div>` : ''}
        <div class="complete-solution">
          <span>Solution</span>
          <strong>${esc(scoreLine)}</strong>
        </div>
        <div class="attempt-review">
          <div class="attempt-review-head">
            <h3>${gaveUp ? 'The solution, explained' : attempts.length ? 'Why your earlier attempts fell short' : 'Why this move works'}</h3>
            <span>${gaveUp ? 'Solution revealed' : attempts.length ? `${attempts.length} wrong attempt${attempts.length === 1 ? '' : 's'} explained` : 'Clean first try'}</span>
          </div>
          <div class="attempt-review-list">
            ${attemptRowsHTML()}
          </div>
        </div>
        <div class="complete-lesson">
          <span class="lesson-icon">${icon('book', 18)}</span>
          <div><span>Pattern to remember</span><p>${esc(puzzle.lesson)}</p></div>
        </div>
        <div class="modal-actions">
          <button class="btn btn-ghost" data-complete-action="stay" type="button">Stay on this puzzle</button>
          <button class="btn btn-primary" data-complete-action="next" type="button">Next puzzle ${icon('arrowRight', 16)}</button>
        </div>
      </div>`,
      { className: `modal-puzzle-complete ${puzzle.mode === 'brilliant' ? 'modal-brilliant-complete' : ''}` },
    );
    handle.overlay.querySelector('[data-complete-action="stay"]').addEventListener('click', () => handle.close());
    handle.overlay.querySelector('[data-complete-action="next"]').addEventListener('click', () => {
      handle.close();
      later(() => goNext(), 80);
    });
  }

  function goNext() {
    if (!list.length || fetchingLive) return;
    if (currentIndex < list.length - 1) {
      loadPuzzle(currentIndex + 1);
      return;
    }
    fetchAndLoadLivePuzzle().catch((err) => console.error(err));
  }

  document.addEventListener('gambit:take-photo', takePuzzlePhoto);

  // Boot the view.
  root.innerHTML = `<div class="puzzles-view puzzle-loading"><div class="loading-orb"></div><span>Loading the puzzle library…</span></div>`;
  try {
    allPuzzles = await loadPuzzles();
  } catch (err) {
    root.innerHTML = `<div class="empty-state card"><span class="empty-state-mark">!</span><h2>Puzzle library unavailable</h2><p>${esc(err.message)}</p><button class="btn btn-primary" id="retryPuzzles" type="button">Try again</button></div>`;
    $('#retryPuzzles', root)?.addEventListener('click', () => mountPuzzles(root, ctx));
    return () => {};
  }
  list = puzzlesForMode(allPuzzles, mode);
  currentIndex = chooseIndexForMode(mode);
  loadPuzzle(currentIndex);

  return cleanup;
}