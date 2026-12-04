import { Chess } from '../../vendor/chess.js';
import {
  $,
  $$,
  esc,
  clamp,
  formatRating,
  formatSeconds,
  formatCp,
  parseScore,
  scoreForWhite,
  qualityBadge,
  hydrateIcons,
  icon,
  uciToSan,
  PIECE_NAMES,
  qualityClass,
} from '../utils.js';
import {
  getProfile,
  TIME_CONTROLS,
  botForRating,
  applyGameResult,
  saveGame,
  getGames,
} from '../store.js';
import { analyzePosition, getBotMove, getBrilliantChance } from '../engine-client.js';
import { shareBrilliantMove } from '../community.js';
import { ChessBoard } from '../board.js';
import { classifyMove, compactClassification } from '../classify.js';
import { buildReview } from '../review.js';
import {
  botAvatar,
  userAvatar,
  toast,
  openOverlay,
  confirmDialog,
  difficultyLabel,
  resultLabel,
  resultTone,
  showQualityKey,
} from '../ui.js';
import { playSound } from '../sound.js';
import { captureBoardPhoto, addPhoto, squareIndex } from '../photos.js';

const DEFAULT_SETUP = {
  adaptive: true,
  manualElo: 900,
  color: 'random',
  timeControlId: '10',
  mode: 'standard',
};

function opposite(color) {
  return color === 'w' ? 'b' : 'w';
}

function newBrilliantChance() {
  return {
    setups: 0,
    found: 0,
    missed: 0,
    pending: false,
    pendingPly: null,
  };
}

function colorName(color) {
  return color === 'w' ? 'White' : 'Black';
}

function colorWord(color) {
  return color === 'w' ? 'white' : 'black';
}

function clockLabel(seconds) {
  return seconds == null ? '∞' : formatSeconds(seconds);
}

const CAPTURE_POINTS = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const CAPTURE_ORDER = 'pnbrq';

function capturedPiecesHTML(moves, capturingColor, materialLead) {
  const pieces = moves
    .filter((move) => move.color === capturingColor && move.captured)
    .map((move) => move.captured);
  pieces.sort((a, b) => CAPTURE_POINTS[a] - CAPTURE_POINTS[b] || CAPTURE_ORDER.indexOf(a) - CAPTURE_ORDER.indexOf(b));
  const count = pieces.length;
  if (!count) return '';
  const visible = pieces.slice(0, 10);
  return `
    <span class="captured-pieces" aria-label="${count === 1 ? 'One captured piece' : `${count} captured pieces`}">
      ${visible
        .map(
          (piece, index) =>
            `<img src="/pieces/neo/${opposite(capturingColor)}${piece}.png" alt="" style="z-index:${index + 1}" />`,
        )
        .join('')}
      ${count > visible.length ? `<span class="captured-more">+${count - visible.length}</span>` : ''}
    </span>
    ${materialLead > 0 ? `<span class="material-lead">+${materialLead}</span>` : ''}
  `;
}

function materialLead(moves, color) {
  const captured = moves.filter((move) => move.color === color && move.captured);
  return captured.reduce((sum, move) => sum + (CAPTURE_POINTS[move.captured] || 0), 0);
}

export async function mountPlay(root, ctx) {
  let destroyed = false;
  let game = null;
  let chess = null;
  let board = null;
  let busy = false;
  let orientation = 'w';
  let setup = {
    ...DEFAULT_SETUP,
    manualElo: getProfile().rating,
    color: 'random',
    timeControlId: '10',
  };
  let analyses = new Map();
  let clockTimer = null;
  let lastClockTick = performance.now();
  let clockStarted = false;
  let hint = null;
  let adaptiveAdjustments = 0;
  let engineToastShown = false;
  let resultClock = null;
  let resultShownForGame = null;
  let gameToken = 0;
  let startingGame = false;

  const timeouts = new Set();
  const later = (fn, ms) => {
    const timer = setTimeout(() => {
      timeouts.delete(timer);
      if (!destroyed) fn();
    }, ms);
    timeouts.add(timer);
    return timer;
  };
  const clearLater = () => {
    for (const timer of timeouts) clearTimeout(timer);
    timeouts.clear();
  };

  function currentAnalysisKey(fen, depth = 12, multipv = 3) {
    return `${fen}|${depth}|${multipv}`;
  }

  async function ensureAnalysis(fen, { depth = 12, multipv = 3 } = {}) {
    const key = currentAnalysisKey(fen, depth, multipv);
    if (analyses.has(key)) return analyses.get(key);
    const promise = analyzePosition(fen, { depth, multipv })
      .catch((err) => {
        if (!engineToastShown) {
          engineToastShown = true;
          toast('Engine hiccup', 'Stockfish could not analyse that position. Trying again usually fixes it.', 'error', 6000);
        }
        throw err;
      })
      .finally(() => {
        // Keep successful results cached, but do not cache failed promises.
        if (analyses.get(key) === promise) {
          promise
            .then(() => {})
            .catch(() => analyses.delete(key));
        }
      });
    analyses.set(key, promise);
    return promise;
  }

  async function safeAnalysis(fen, options) {
    try {
      return await ensureAnalysis(fen, options);
    } catch {
      return null;
    }
  }

  function setGuardForActiveGame() {
    ctx.setGuard(async () => {
      if (!game || game.over) return true;
      return confirmDialog({
        title: 'Leave this game?',
        body: 'The clock is still running. If you leave now, the game will not be saved.',
        confirmText: 'Leave game',
        cancelText: 'Stay',
        danger: true,
      });
    });
  }

  function cleanup() {
    destroyed = true;
    gameToken += 1;
    clearLater();
    if (clockTimer) clearInterval(clockTimer);
    if (resultClock) clearTimeout(resultClock);
    clockTimer = null;
    board?.destroy?.();
    board = null;
    ctx.setGuard(null);
  }

  function profileMarkup() {
    const profile = getProfile();
    return userAvatar(profile.name, { size: 'md' });
  }

  function renderSetup() {
    const profile = getProfile();
    const effectiveRating = setup.adaptive ? profile.rating : setup.manualElo;
    const bot = botForRating(effectiveRating);
    const selectedTime = TIME_CONTROLS.find((time) => time.id === setup.timeControlId) || TIME_CONTROLS[1];

    root.innerHTML = `
      <div class="play-view play-setup-view">
        <div class="play-intro">
          <div>
            <span class="eyebrow">Calibrated sparring</span>
            <h2>Meet the bot at your level.</h2>
            <p>It starts near your rating, notices how you are playing, and tilts the challenge to keep you in the learning zone.</p>
          </div>
          <button class="text-link" data-play-action="settings" type="button">${icon('settings', 16)} Tune your level</button>
        </div>
        <div class="setup-layout">
          <section class="card setup-card">
            <div class="setup-bot-banner">
              <div class="setup-bot-avatar" id="setupBotAvatar">${botAvatar(bot, { size: 'xl', status: true })}</div>
              <div class="setup-bot-copy">
                <span class="eyebrow">Your opponent</span>
                <h3><span id="setupBotName">${esc(bot.name)}</span> <span class="bot-title" id="setupBotTitle">${esc(bot.title)}</span></h3>
                <p id="setupBotBio">${esc(bot.bio)}</p>
                <div class="setup-bot-meta">
                  <span class="rating-bubble" id="setupBotRating">${formatRating(effectiveRating)}</span>
                  <span id="setupBotAdaptive">${setup.adaptive ? 'Adaptive to your game' : 'Fixed strength'}</span>
                </div>
              </div>
            </div>

            <div class="setup-block setup-mode-block">
              <div class="label-row">
                <span class="field-label">Game mode</span>
              </div>
              <div class="mode-choices">
                <button class="choice-tile mode-tile ${setup.mode === 'brilliant' ? '' : 'is-selected'}" data-mode="standard" type="button">
                  <span class="mode-icon">${icon('swords', 18)}</span>
                  <span class="mode-copy"><strong>Standard</strong><small>The bot plays its normal game.</small></span>
                </button>
                <button class="choice-tile mode-tile ${setup.mode === 'brilliant' ? 'is-selected' : ''}" data-mode="brilliant" type="button">
                  <span class="mode-icon"><img src="/icons/quality/brilliant.svg" alt="" /></span>
                  <span class="mode-copy"><strong>Brilliant chance</strong><small>The bot actively creates hidden chances.</small></span>
                </button>
              </div>
              <p class="field-help mode-help" id="modeHelp">${setup.mode === 'brilliant' ? 'Starts like a normal game. The bot actively tries to create sound brilliant sacrifices for you and gives no warning when it does. Spot the chance and convert. Unrated practice.' : 'The bot plays a normal game. Choose Brilliant chance to have it actively create hidden opportunities.'}</p>
            </div>

            <div class="setup-block">
              <div class="label-row">
                <span class="field-label">Opponent strength</span>
                <span class="segmented">
                  <button class="${setup.adaptive ? 'is-active' : ''}" data-strength="adaptive" type="button">Adaptive</button>
                  <button class="${!setup.adaptive ? 'is-active' : ''}" data-strength="manual" type="button">Choose</button>
                </span>
              </div>
              <p class="field-help" id="strengthHelp">${setup.adaptive ? `${esc(bot.name)} begins at your rating (${formatRating(profile.rating)}) and recalibrates as the game unfolds.` : 'Pick a specific opponent rating. The coach feedback stays on either way.'}</p>
              <div class="range-block ${setup.adaptive ? 'is-hidden' : ''}" id="manualRangeBlock">
                <input id="manualElo" type="range" min="400" max="2400" step="50" value="${clamp(setup.manualElo, 400, 2400)}" />
                <div class="range-scale"><span>400</span><span id="manualEloValue">${formatRating(setup.manualElo)}</span><span>2400</span></div>
              </div>
            </div>

            <div class="setup-split">
              <div class="setup-block">
                <span class="field-label">Play as</span>
                <div class="choice-row color-choices">
                  ${[
                    { id: 'w', label: 'White', piece: 'wK' },
                    { id: 'random', label: 'Random', piece: null },
                    { id: 'b', label: 'Black', piece: 'bK' },
                  ]
                    .map(
                      (choice) => `<button class="choice-tile color-tile ${setup.color === choice.id ? 'is-selected' : ''}" data-color="${choice.id}" type="button">
                        <span class="choice-piece ${choice.id === 'random' ? 'choice-random' : ''}">
                          ${
                            choice.piece
                              ? `<img src="/pieces/neo/${choice.piece.toLowerCase()}.png" alt="" />`
                              : `<img src="/pieces/neo/wk.png" alt="" /><img src="/pieces/neo/bk.png" alt="" />`
                          }
                        </span>
                        <span>${choice.label}</span>
                      </button>`,
                    )
                    .join('')}
                </div>
              </div>
              <div class="setup-block">
                <span class="field-label">Time control</span>
                <div class="choice-row time-choices">
                  ${TIME_CONTROLS.map(
                    (time) => `<button class="choice-tile time-tile ${setup.timeControlId === time.id ? 'is-selected' : ''}" data-time="${time.id}" type="button">
                      <span class="time-label">${time.label}</span>
                      <span class="time-sub">${time.sub}</span>
                    </button>`,
                  ).join('')}
                </div>
              </div>
            </div>

            <div class="setup-start">
              <div class="setup-start-copy">
                <span class="coach-available"><span class="live-dot"></span> Live coach on</span>
                <p>Every move gets a quality verdict, an explanation, and a best-move line. Your game ends with a full review.</p>
              </div>
              <button class="btn btn-primary btn-lg" id="startGameBtn" type="button">
                <span data-icon="swords" data-icon-size="18"></span>
                Start game
                <span class="key-hint">${selectedTime.id === 'casual' ? '∞' : selectedTime.label}</span>
              </button>
            </div>
          </section>

          <aside class="setup-aside">
            <section class="card adaptive-explainer">
              <span class="eyebrow">How adaptive works</span>
              <h3>Calm, not coddled.</h3>
              <ol class="adapt-steps">
                <li><span>01</span><div><strong>Start close</strong><p>Your first opponent sits near your current rating.</p></div></li>
                <li><span>02</span><div><strong>Read the game</strong><p>Move quality and accuracy tell the bot whether to push or ease off.</p></div></li>
                <li><span>03</span><div><strong>Recalibrate</strong><p>After review, your rating and the next bot move together.</p></div></li>
              </ol>
              <div class="adaptive-mini-card">
                ${botAvatar(botForRating(profile.rating), { size: 'sm' })}
                <div><strong>${esc(botForRating(profile.rating).name)} is ready</strong><span>Adaptive range ${Math.max(400, profile.rating - 150)}–${Math.min(2800, profile.rating + 150)}</span></div>
              </div>
            </section>
            <section class="card setup-improve-card">
              <span class="eyebrow">Built to teach</span>
              <h3>You leave with more than a result.</h3>
              <div class="setup-feature"><span class="feature-icon" data-icon="star" data-icon-size="18"></span><div><strong>Move verdicts</strong><span>Best, brilliant, miss, blunder — in plain language.</span></div></div>
              <div class="setup-feature"><span class="feature-icon" data-icon="chart" data-icon-size="18"></span><div><strong>Full review</strong><span>Accuracy, turning points, and what to train next.</span></div></div>
              <div class="setup-feature"><span class="feature-icon" data-icon="target" data-icon-size="18"></span><div><strong>Hints when stuck</strong><span>Reveal the engine's idea instead of guessing.</span></div></div>
            </section>
            <section class="setup-quote">
              <span class="quote-mark">“</span>
              <p>The bot should feel like a good training partner: never too easy, never trying to humiliate you.</p>
              <span class="quote-byline">Gambit coaching principle</span>
            </section>
          </aside>
        </div>
      </div>
    `;
    hydrateIcons(root);

    const refreshBotPreview = () => {
      const ratingValue = setup.adaptive ? getProfile().rating : Number($('#manualElo', root)?.value || setup.manualElo);
      setup.manualElo = ratingValue;
      const previewBot = botForRating(ratingValue);
      $('#setupBotAvatar', root).innerHTML = botAvatar(previewBot, { size: 'xl', status: true });
      $('#setupBotName', root).textContent = previewBot.name;
      $('#setupBotTitle', root).textContent = previewBot.title;
      $('#setupBotBio', root).textContent = previewBot.bio;
      $('#setupBotRating', root).textContent = formatRating(ratingValue);
      $('#setupBotAdaptive', root).textContent = setup.adaptive ? 'Adaptive to your game' : 'Fixed strength';
      $('#strengthHelp', root).textContent = setup.adaptive
        ? `${previewBot.name} begins at your rating (${formatRating(getProfile().rating)}) and recalibrates as the game unfolds.`
        : 'Pick a specific opponent rating. The coach feedback stays on either way.';
      const manualValue = $('#manualEloValue', root);
      if (manualValue) manualValue.textContent = formatRating(ratingValue);
    };

    for (const button of $$('[data-strength]', root)) {
      button.addEventListener('click', () => {
        setup.adaptive = button.dataset.strength === 'adaptive';
        for (const sibling of $$('[data-strength]', root)) sibling.classList.toggle('is-active', sibling === button);
        $('#manualRangeBlock', root).classList.toggle('is-hidden', setup.adaptive);
        refreshBotPreview();
      });
    }
    $('#manualElo', root)?.addEventListener('input', (event) => {
      setup.manualElo = Number(event.target.value);
      refreshBotPreview();
    });
    for (const button of $$('[data-mode]', root)) {
      button.addEventListener('click', () => {
        setup.mode = button.dataset.mode === 'brilliant' ? 'brilliant' : 'standard';
        for (const sibling of $$('[data-mode]', root)) sibling.classList.toggle('is-selected', sibling === button);
        const help = $('#modeHelp', root);
        if (help) {
          help.textContent =
            setup.mode === 'brilliant'
              ? 'Starts like a normal game. The bot actively tries to create sound brilliant sacrifices for you and gives no warning when it does. Spot the chance and convert. Unrated practice.'
              : 'The bot plays a normal game. Choose Brilliant chance to have it actively create hidden opportunities.';
        }

      });
    }
    for (const button of $$('[data-color]', root)) {
      button.addEventListener('click', () => {
        setup.color = button.dataset.color;
        for (const sibling of $$('[data-color]', root)) sibling.classList.toggle('is-selected', sibling === button);
      });
    }
    for (const button of $$('[data-time]', root)) {
      button.addEventListener('click', () => {
        setup.timeControlId = button.dataset.time;
        for (const sibling of $$('[data-time]', root)) sibling.classList.toggle('is-selected', sibling === button);
        const startHint = $('#startGameBtn .key-hint', root);
        if (startHint) {
          const selected = TIME_CONTROLS.find((time) => time.id === setup.timeControlId);
          startHint.textContent = selected?.id === 'casual' ? '∞' : selected?.label || '';
        }
      });
    }
    $('[data-play-action="settings"]', root).addEventListener('click', () => ctx.openSettings());
    $('#startGameBtn', root).addEventListener('click', () => {
      playSound('click', getProfile().settings.sound);
      startGame().catch((err) => console.error('Could not start the game:', err));
    });

    if (ctx.params?.quick) {
      later(() => {
        if (!destroyed && !game) startGame().catch((err) => console.error('Could not start the game:', err));
      }, 80);
    }
  }

  function resolveColor(choice = setup.color) {
    if (choice === 'w' || choice === 'b') return choice;
    return Math.random() < 0.5 ? 'w' : 'b';
  }

  async function startGame(config = {}) {
    if (destroyed || startingGame) return;
    startingGame = true;
    try {
      clearLater();
      if (clockTimer) clearInterval(clockTimer);
      if (resultClock) clearTimeout(resultClock);
      board?.destroy?.();
      board = null;

      const profile = getProfile();
      const playerColor = config.playerColor || resolveColor(config.color || setup.color);
      const adaptive = config.adaptive ?? setup.adaptive;
      const botRating = config.botRating ?? (adaptive ? profile.rating : setup.manualElo);
      const timeControlId = config.timeControlId || setup.timeControlId;
      const mode = config.mode === 'brilliant' || (!config.mode && setup.mode === 'brilliant') ? 'brilliant' : 'standard';
      const timeControl = TIME_CONTROLS.find((time) => time.id === timeControlId) || TIME_CONTROLS[1];
      const bot = botForRating(botRating);
      chess = new Chess();
      orientation = playerColor;
      analyses = new Map();
      hint = null;
      busy = false;
      clockStarted = false;
      adaptiveAdjustments = 0;
      engineToastShown = false;
      resultShownForGame = null;
      gameToken += 1;
      const token = gameToken;
      game = {
        id: `game_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        token,
        createdAt: Date.now(),
        finishedAt: null,
        over: false,
        playerColor,
        orientation,
        startFen: chess.fen(),
        startEvalCp: 20,
        player: {
          name: profile.name,
          rating: profile.rating,
        },
        bot: {
          ...bot,
          rating: botRating,
          initialRating: botRating,
          name: bot.name,
          title: bot.title,
          variant: bot.variant,
          bio: bot.bio,
        },
        adaptive: Boolean(adaptive),
        mode,
        training: mode === 'brilliant',
        brilliantChance: mode === 'brilliant' ? newBrilliantChance() : null,
        timeControl: { ...timeControl },
        moves: [],
        result: null,
        resultForPlayer: null,
        termination: null,
        review: null,
        ratingChange: null,
        lastEvalCp: 20,
        hintCount: 0,
      };
      setup = {
        ...setup,
        adaptive: Boolean(adaptive),
        manualElo: adaptive ? setup.manualElo : botRating,
        timeControlId,
        color: playerColor,
        mode,
      };

      ctx.setGuard(async () => {
        if (!game || game.over) return true;
        return confirmDialog({
          title: 'Leave this game?',
          body: 'The clock is still running. If you leave now, the game will not be saved.',
          confirmText: 'Leave game',
          cancelText: 'Stay',
          danger: true,
        });
      });

      renderGame();
      playSound('click', getProfile().settings.sound);
      if (mode === 'brilliant') {
        addSystemCoach(
          'Brilliant chance',
          'This is a normal game. The bot will quietly try to create sound brilliant sacrifices for you. Nothing is announced — find the chance and convert.',
          'quality',
        );
      }
      if (playerColor === 'b') {
        setGameStatus(`${bot.name} has the first move. Setting the board…`, 'neutral');
      } else {
        setGameStatus('Your move. Taking a little time is a good habit.', 'neutral');
      }

      const initialAnalysis = safeAnalysis(game.startFen).then((analysis) => {
        if (!analysis || game?.token !== token || game.over) return;
        const score = scoreForWhite(analysis.lines?.[0]?.score, game.startFen.split(' ')[1]);
        const cp = score ? parseScore(score) : 20;
        game.startEvalCp = clamp(cp, -900, 900);
        if (!game.moves.length) {
          game.lastEvalCp = game.startEvalCp;
          updateEvalBar(game.startEvalCp);
        }
      });
      void initialAnalysis;

      if (playerColor === 'b') {
        busy = true;
        updateTurnUI();
        later(() => botTurn(), 450);
      } else {
        updateTurnUI();
      }
    } catch (err) {
      console.error('Could not start the game:', err);
      toast('Could not start the game', err.message || 'Try again in a moment.', 'error', 6000);
    } finally {
      startingGame = false;
    }
  }

  function renderGame() {
    const profile = getProfile();
    const player = game.player;
    const bot = game.bot;
    const playerColorLabel = colorName(game.playerColor);
    const timeInfo = game.timeControl;
    const baseClock = timeInfo.seconds > 0 ? timeInfo.seconds : null;
    const botClock = clockLabel(baseClock);
    const playerClock = clockLabel(baseClock);
    const showEval = profile.settings.showEval && (game.mode !== 'brilliant' || game.over);
    const capturesPlayer = capturedPiecesHTML(game.moves, game.playerColor, materialLead(game.moves, game.playerColor) - materialLead(game.moves, opposite(game.playerColor)));
    const capturesBot = capturedPiecesHTML(game.moves, opposite(game.playerColor), materialLead(game.moves, opposite(game.playerColor)) - materialLead(game.moves, game.playerColor));

    root.innerHTML = `
      <div class="play-view game-view">
        <div class="game-layout">
          <section class="game-board-column">
            <div class="player-bar opponent" id="opponentBar">
              ${botAvatar(bot, { size: 'md', status: true })}
              <div class="player-bar-copy">
                <div class="player-name-row">
                  <strong>${esc(bot.name)}</strong>
                  <span class="adaptive-mini">${game.adaptive ? 'ADAPTIVE' : 'BOT'}</span>
                  <span class="player-rating">(${formatRating(bot.rating)})</span>
                  <span class="captured-wrap" id="capturesBot">${capturesBot}</span>
                </div>
                <div class="player-subline">
                  <span class="player-title">${esc(bot.title)}</span>
                </div>
              </div>
              <div class="clock ${game.timeControl.seconds ? '' : 'clock-casual'}" id="botClock">${botClock}</div>
            </div>

            <div class="board-frame" id="boardFrame">
              <div id="gameBoard" class="game-board"></div>
            </div>

            <div class="player-bar player" id="playerBar">
              ${userAvatar(profile.name, { size: 'md' })}
              <div class="player-bar-copy">
                <div class="player-name-row">
                  <strong>You</strong>
                  <span class="you-chip">${playerColorLabel}</span>
                  <span class="player-rating">(${formatRating(profile.rating)})</span>
                  <span class="captured-wrap" id="capturesPlayer">${capturesPlayer}</span>
                </div>
                <div class="player-subline">
                  <span class="player-title">${profile.gamesPlayed ? `${profile.gamesPlayed} games played` : 'First game'}</span>
                </div>
              </div>
              <div class="clock ${game.timeControl.seconds ? '' : 'clock-casual'}" id="playerClock">${playerClock}</div>
            </div>

            <div class="board-toolbar">
              <div class="board-toolbar-left">
                <button class="tool-button" id="flipBoard" type="button" title="Flip board">${icon('flip', 17)} <span>Flip</span></button>
                <button class="tool-button" id="hintButton" type="button" title="Show a hint">${icon('hint', 17)} <span>Hint</span></button>
              </div>
              <div class="board-toolbar-right">
                <span class="live-coach-pill"><span class="live-dot"></span> Live coach</span>
                <button class="tool-button danger-tool" id="resignButton" type="button" title="Resign">${icon('flag', 16)} <span>Resign</span></button>
              </div>
            </div>
          </section>

          <aside class="game-side">
            <section class="card game-head-card">
              <div class="game-heading">
                <div>
                  <span class="eyebrow">${game.mode === 'brilliant' ? 'Brilliant chance' : 'Bot game'} · ${esc(game.timeControl.label)}</span>
                  <h2>${esc(player.name)} <span class="muted-vs">vs</span> ${esc(bot.name)}</h2>
                </div>
                <span class="turn-pill" id="turnPill">Your move</span>
              </div>
              <div class="eval-strip ${showEval ? '' : 'is-hidden'}" id="evalStrip">
                <div class="eval-topline"><span>Engine evaluation</span><strong id="evalLabel">+0.2</strong></div>
                <div class="eval-track"><span class="eval-white-fill" id="evalFill" style="width:51.9%"></span><span class="eval-midmark"></span></div>
              </div>
              <div class="game-status" id="gameStatus">
                <span class="status-dot"></span>
                <span id="gameStatusText">Your move.</span>
              </div>
              <div class="game-over-actions" id="gameOverActions"></div>
            </section>

            <section class="card moves-card">
              <div class="card-heading-row moves-heading">
                <div><span class="eyebrow">Moves</span><h3>Move by move</h3></div>
                <div class="moves-heading-right">
                  <span class="move-count" id="moveCount">0 moves</span>
                  <button class="quality-key-button" id="qualityKeyButton" type="button" title="See every move icon">${icon('info', 14)}</button>
                </div>
              </div>
              <div class="legend-row">
                <span>${qualityBadge('best', { size: 'xs' })} Best</span>
                <span>${qualityBadge('inaccuracy', { size: 'xs' })} Inaccuracy</span>
                <span>${qualityBadge('blunder', { size: 'xs' })} Blunder</span>
              </div>
              <div class="game-move-list" id="moveList">
                <div class="moves-empty">Your moves and verdicts will appear here.</div>
              </div>
            </section>

            <section class="card coach-card">
              <div class="card-heading-row">
                <div class="coach-title"><span class="coach-orb">${icon('coach', 17)}</span><div><span class="eyebrow">Coach</span><h3>What just happened</h3></div></div>
                <span class="coach-thinking" id="coachThinking" hidden><span class="spinner spinner-xs"></span> Watching</span>
              </div>
              <div class="coach-feed" id="coachFeed">
                <div class="coach-welcome">
                  <span class="coach-welcome-mark">${icon('spark', 18)}</span>
                  <p><strong>Play your move.</strong> I’ll grade it against Stockfish, explain the idea, and show you the stronger alternative when there is one.</p>
                </div>
              </div>
            </section>
          </aside>
        </div>
      </div>
    `;
    hydrateIcons(root);

    board = new ChessBoard($('#gameBoard', root), {
      fen: chess.fen(),
      orientation,
      interactive: !game.over && chess.turn() === game.playerColor,
      playerColor: game.playerColor,
      lastMove: game.startLastMove || null,
      arrows: [],
      onMove: (move) => {
        handlePlayerMove(move).catch((err) => console.error(err));
      },
    });
    $('#flipBoard', root).addEventListener('click', () => {
      orientation = opposite(orientation);
      board.setOptions({ orientation });
      updateTurnUI();
    });
    $('#hintButton', root).addEventListener('click', showHint);
    $('#resignButton', root).addEventListener('click', resignGame);
    $('#qualityKeyButton', root)?.addEventListener('click', showQualityKey);
    updateCapturedAndClocks();
    renderMoveList();
    startClockLoop();
    updateTurnUI();
    updateEvalBar(game.lastEvalCp || 0);
  }

  function resignGame() {
    if (!game || game.over) return;
    confirmDialog({
      title: 'Resign this game?',
      body: 'The game will end immediately and your result will still be saved with a game review.',
      confirmText: 'Resign',
      cancelText: 'Keep playing',
      danger: true,
    }).then((confirmed) => {
      if (confirmed && game && !game.over) setGameStatus('You resigned.', 'bad').then(() => finishGame('loss', 'Resignation'));
    });
  }

  function playMoveSound(move) {
    const enabled = getProfile().settings.sound;
    if (!enabled) return;
    const isCastle = move.flags?.includes('k') || move.flags?.includes('q');
    const isCheck = chess.isCheck();
    if (isCastle) playSound('castle', true);
    else if (move.captured) playSound('capture', true);
    else if (move.promotion) playSound('promote', true);
    else playSound(move.color === game.playerColor ? 'move' : 'moveOpponent', true);
    if (move.captured && move.promotion) later(() => playSound('promote', true), 45);
    if (isCheck && !chess.isCheckmate()) later(() => playSound('check', true), 75);
  }

  function makeMoveRecord(move, beforeFen) {
    const moveNumber = Number(beforeFen.split(' ')[5]) || 1;
    return {
      ply: game.moves.length,
      moveNumber,
      color: move.color,
      san: move.san,
      uci: `${move.from}${move.to}${move.promotion || ''}`,
      from: move.from,
      to: move.to,
      promotion: move.promotion || null,
      captured: move.captured || null,
      flags: move.flags,
      fenBefore: beforeFen,
      fenAfter: chess.fen(),
      classification: null,
    };
  }

  function addClockIncrement(color) {
    if (!game.timeControl.increment) return;
    if (color === game.playerColor) game.clock.player += game.timeControl.increment;
    else game.clock.bot += game.timeControl.increment;
  }

  function initializeClockIfNeeded(color) {
    if (!game || game.timeControl.seconds <= 0) return;
    if (!game.clock) {
      game.clock = {
        player: game.timeControl.seconds,
        bot: game.timeControl.seconds,
      };
    }
    if (!clockStarted) {
      clockStarted = true;
      lastClockTick = performance.now();
    }
    addClockIncrement(color);
    updateClockDisplay();
  }

  function startClockLoop() {
    if (clockTimer) clearInterval(clockTimer);
    if (game.timeControl.seconds <= 0) return;
    lastClockTick = performance.now();
    clockTimer = setInterval(() => {
      if (destroyed || !game || game.over || !clockStarted || !game.clock) {
        lastClockTick = performance.now();
        return;
      }
      const now = performance.now();
      const elapsed = Math.min(1, (now - lastClockTick) / 1000);
      lastClockTick = now;
      const turnColor = chess.turn();
      if (busy) {
        // While the local engine is reviewing or replying for the bot, only
        // the bot's clock should run. Never charge the human for analysis time.
        if (turnColor !== game.playerColor) {
          game.clock.bot = Math.max(0, game.clock.bot - elapsed);
        }
      } else if (turnColor === game.playerColor) {
        game.clock.player = Math.max(0, game.clock.player - elapsed);
      } else {
        game.clock.bot = Math.max(0, game.clock.bot - elapsed);
      }
      updateClockDisplay();
      if (game.clock.player <= 0 || game.clock.bot <= 0) {
        const playerTimedOut = game.clock.player <= 0;
        if (clockTimer) clearInterval(clockTimer);
        clockTimer = null;
        setGameStatus(playerTimedOut ? 'Your flag fell.' : `${game.bot.name} ran out of time.`, playerTimedOut ? 'bad' : 'good').then(() => {
          finishGame(playerTimedOut ? 'loss' : 'win', 'Time out');
        });
      }
    }, 200);
  }

  function updateClockDisplay() {
    if (!game) return;
    if (game.timeControl.seconds <= 0) {
      const botEl = $('#botClock', root);
      const playerEl = $('#playerClock', root);
      if (botEl) botEl.textContent = '∞';
      if (playerEl) playerEl.textContent = '∞';
      return;
    }
    if (!game.clock) return;
    const botEl = $('#botClock', root);
    const playerEl = $('#playerClock', root);
    if (botEl) {
      botEl.textContent = clockLabel(clamp(game.clock.bot, 0, 9999));
      botEl.classList.toggle('is-low', game.clock.bot <= 30);
    }
    if (playerEl) {
      playerEl.textContent = clockLabel(clamp(game.clock.player, 0, 9999));
      playerEl.classList.toggle('is-low', game.clock.player <= 30);
    }
    const playerTurn = !game.over && chess.turn() === game.playerColor && !busy;
    $('#playerClock', root)?.classList.toggle('is-active', playerTurn);
    $('#botClock', root)?.classList.toggle('is-active', !game.over && !playerTurn);
  }

  function updateCapturedAndClocks() {
    if (!game) return;
    const capturesPlayerEl = $('#capturesPlayer', root);
    const capturesBotEl = $('#capturesBot', root);
    if (capturesPlayerEl) {
      capturesPlayerEl.innerHTML = capturedPiecesHTML(
        game.moves,
        game.playerColor,
        Math.max(0, materialLead(game.moves, game.playerColor) - materialLead(game.moves, opposite(game.playerColor))),
      );
    }
    if (capturesBotEl) {
      capturesBotEl.innerHTML = capturedPiecesHTML(
        game.moves,
        opposite(game.playerColor),
        Math.max(0, materialLead(game.moves, opposite(game.playerColor)) - materialLead(game.moves, game.playerColor)),
      );
    }
    updateClockDisplay();
  }

  function setGameStatus(text, tone = 'neutral') {
    const el = $('#gameStatus', root);
    const textEl = $('#gameStatusText', root);
    if (!el || !textEl) return Promise.resolve();
    textEl.textContent = text;
    el.className = `game-status ${tone}`;
    return Promise.resolve();
  }

  function setThinking(label) {
    const coachThinking = $('#coachThinking', root);
    if (coachThinking) {
      coachThinking.hidden = !label;
      if (label) coachThinking.innerHTML = `<span class="spinner spinner-xs"></span> ${esc(label)}`;
    }
    $('#boardFrame', root)?.classList.toggle('is-waiting', Boolean(label));
  }

  function currentBoardMarkers() {
    const markers = [];
    const hold = game?.brilliantHold;
    if (hold && hold.expiresAt > Date.now()) markers.push({ square: hold.to, label: 'brilliant' });
    const lastMove = game?.moves?.[game.moves.length - 1];
    if (lastMove?.classification?.label) {
      const hiddenBotMove = game.mode === 'brilliant' && !game.over && lastMove.color !== game.playerColor;
      if (!hiddenBotMove && !markers.some((marker) => marker.square === lastMove.to)) {
        markers.push({ square: lastMove.to, label: lastMove.classification.label });
      }
    }
    return markers;
  }

  function updateTurnUI() {
    if (!game || !board) return;
    const playerTurn = !game.over && !busy && chess.turn() === game.playerColor;
    board.setOptions({
      fen: chess.fen(),
      orientation,
      interactive: playerTurn,
      playerColor: game.playerColor,
      lastMove: (() => {
        const hold = game.brilliantHold;
        if (hold && hold.expiresAt > Date.now()) return { from: hold.from, to: hold.to };
        return game.moves.length
          ? { from: game.moves[game.moves.length - 1].from, to: game.moves[game.moves.length - 1].to }
          : null;
      })(),
      arrows: hint ? [hint] : [],
      markers: currentBoardMarkers(),
    });
    $('#playerBar', root)?.classList.toggle('is-active', playerTurn);
    $('#opponentBar', root)?.classList.toggle('is-active', !game.over && !playerTurn);
    $('#opponentBar', root)?.classList.toggle('is-thinking', busy && !game.over);
    $('#hintButton', root)?.toggleAttribute('disabled', !playerTurn);
    const turnPill = $('#turnPill', root);
    if (turnPill) {
      turnPill.textContent = game.over ? 'Game over' : busy ? 'Thinking…' : playerTurn ? 'Your move' : `${game.bot.name}’s move`;
      turnPill.className = `turn-pill ${game.over ? 'is-over' : playerTurn ? 'is-yours' : 'is-bot'}`;
    }
    updateClockDisplay();
  }

  function renderMoveList() {
    if (!game) return;
    const list = $('#moveList', root);
    const count = $('#moveCount', root);
    if (!list) return;
    if (!game.moves.length) {
      list.innerHTML = '<div class="moves-empty">Your moves and verdicts will appear here.</div>';
      if (count) count.textContent = '0 moves';
      return;
    }
    const groups = new Map();
    for (const move of game.moves) {
      if (!groups.has(move.moveNumber)) groups.set(move.moveNumber, {});
      const group = groups.get(move.moveNumber);
      group[move.color] = move;
    }
    const rows = [...groups.entries()].map(([number, group]) => {
      const cells = ['w', 'b']
        .map((color) => {
          const move = group[color];
          if (!move) return `<span class="move-cell move-placeholder"></span>`;
          const hiddenBotMove = game.mode === 'brilliant' && !game.over && color !== game.playerColor;
          const label = hiddenBotMove ? null : move.classification?.label;
          return `<span class="move-cell ${label ? `move-${label}` : 'move-pending'}">
            <span class="move-san">${esc(move.san)}</span>
            ${
              hiddenBotMove
                ? ''
                : label
                  ? qualityBadge(label, { size: 'xs' })
                  : game.over
                    ? '<span class="quality quality-pending quality-xs">–</span>'
                    : '<span class="quality quality-pending quality-xs"><span class="mini-spinner"></span></span>'
            }
          </span>`;
        })
        .join('');
      return `<div class="move-row ${number === game.moves[game.moves.length - 1]?.moveNumber ? 'is-current' : ''}"><span class="move-number">${number}.</span>${cells}</div>`;
    });
    list.innerHTML = rows.join('');
    if (count) count.textContent = `${game.moves.length} ${game.moves.length === 1 ? 'move' : 'moves'}`;
    list.scrollTop = list.scrollHeight;
  }

  function addCoachEntry(move, actor) {
    const feed = $('#coachFeed', root);
    if (!feed || !move.classification) return;
    const profile = getProfile();
    if (!profile.settings.coach) return;
    const c = move.classification;
    const isPlayer = actor === 'player';
    const entry = document.createElement('article');
    entry.className = `coach-entry ${isPlayer ? 'coach-entry-player' : 'coach-entry-bot'} quality-tone-${c.tone}`;
    entry.innerHTML = `
      <div class="coach-entry-top">
        <span class="coach-entry-avatar">${isPlayer ? userAvatar(profile.name, { size: 'xs' }) : botAvatar(game.bot, { size: 'xs' })}</span>
        <div class="coach-entry-heading">
          <strong>${isPlayer ? 'You' : esc(game.bot.name)} played ${esc(move.san)}</strong>
          <span>${esc(c.labelName)}</span>
        </div>
        ${qualityBadge(c.label, { size: 'sm' })}
      </div>
      <p>${esc(c.explanation)}</p>
      ${c.bestLineSan && !['best', 'excellent', 'good', 'book'].includes(c.label) ? `<div class="coach-line"><span>Engine line</span><strong>${esc(c.bestLineSan)}</strong></div>` : ''}
      ${isPlayer && c.tip ? `<div class="coach-tip">${icon('hint', 13)} ${esc(c.tip)}</div>` : ''}
    `;
    feed.prepend(entry);
    const entries = feed.querySelectorAll('.coach-entry');
    for (let i = 8; i < entries.length; i += 1) entries[i].remove();
  }

  function addSystemCoach(title, body, tone = 'info') {
    const feed = $('#coachFeed', root);
    if (!feed) return;
    const entry = document.createElement('article');
    entry.className = `coach-entry coach-entry-system tone-${tone}`;
    entry.innerHTML = `<div class="coach-entry-top"><span class="coach-entry-avatar system-avatar">${icon('coach', 15)}</span><div class="coach-entry-heading"><strong>${esc(title)}</strong></div></div><p>${esc(body)}</p>`;
    feed.prepend(entry);
  }

  function boardCheckSquare() {
    if (!chess || !chess.isCheck()) return -1;
    const turn = chess.turn();
    for (const row of chess.board()) {
      for (const piece of row) {
        if (piece && piece.type === 'k' && piece.color === turn) return squareIndex(piece.square);
      }
    }
    return -1;
  }

  async function saveBrilliantPhoto(moveRecord) {
    try {
      const dataUrl = await captureBoardPhoto({
        fen: moveRecord.fenAfter,
        orientation: game?.playerColor || 'w',
        lastMove: {
          from: squareIndex(moveRecord.from),
          to: squareIndex(moveRecord.to),
        },
        marker: {
          square: squareIndex(moveRecord.to),
          label: 'brilliant',
        },
      });
      addPhoto({
        dataUrl,
        label: `Brilliant · ${moveRecord.san}`,
        kind: 'brilliant',
        gameId: game?.id || null,
      });
    } catch (err) {
      console.warn('Could not save brilliant photo:', err);
    }
  }

  async function takeBoardPhoto() {
    if (!game || !chess) {
      toast('No board to photograph', 'Open a game or board first.', 'info', 2600);
      return;
    }
    try {
      const hold = game.brilliantHold && game.brilliantHold.expiresAt > Date.now() ? game.brilliantHold : null;
      const lastMove = hold || (game.moves.length ? game.moves[game.moves.length - 1] : null);
      const marker = currentBoardMarkers()[0] || null;
      const dataUrl = await captureBoardPhoto({
        fen: chess.fen(),
        orientation,
        lastMove: lastMove ? { from: squareIndex(lastMove.from), to: squareIndex(lastMove.to) } : null,
        marker: marker ? { square: squareIndex(marker.square), label: marker.label } : null,
        checkSquare: boardCheckSquare(),
      });
      const saved = addPhoto({
        dataUrl,
        label: `Board photo · ${game.player.name} vs ${game.bot.name}`,
        kind: 'manual',
        gameId: game.id,
      });
      if (saved) toast('Photo saved', 'Open Photos in the sidebar to view it.', 'success', 3200);
    } catch (err) {
      console.warn('Could not take board photo:', err);
      toast('Could not save photo', 'Try again in a moment.', 'error', 3500);
    }
  }

  function attachClassification(moveRecord, preAnalysis, postAnalysis, actor) {
    if (!preAnalysis) return null;
    let result = null;
    try {
      result = classifyMove({
        fenBefore: moveRecord.fenBefore,
        fenAfter: moveRecord.fenAfter,
        uci: moveRecord.uci,
        color: moveRecord.color,
        ply: moveRecord.ply,
        preAnalysis,
        postAnalysis,
        moveSan: moveRecord.san,
        playerRating: actor === 'player' ? game.player?.rating ?? getProfile().rating : game.bot?.rating ?? getProfile().rating,
      });
      if (result) moveRecord.classification = compactClassification(result);
    } catch (err) {
      console.warn('Classification failed:', err);
    }
    if (result) {
      if (actor === 'player' && result.label === 'brilliant') {
        later(() => playSound('brilliant', getProfile().settings.sound), 160);
        const holdId = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        game.brilliantHold = {
          id: holdId,
          from: moveRecord.from,
          to: moveRecord.to,
          expiresAt: Date.now() + 10000,
        };
        later(() => {
          if (game?.brilliantHold?.id === holdId) {
            game.brilliantHold = null;
            updateTurnUI();
          }
        }, 10200);
        saveBrilliantPhoto(moveRecord);
        shareBrilliantMove(game, moveRecord).catch(() => {});
      }
      const chance = game.brilliantChance;
      if (actor === 'player' && game.mode === 'brilliant' && chance?.pending && moveRecord.ply === chance.pendingPly) {
        chance.pending = false;
        chance.pendingPly = null;
        if (result.label === 'brilliant') {
          chance.found += 1;
          const line = result.playedLineSan || result.bestLineSan || '';
          later(() => {
            addSystemCoach(
              'Brilliant chance found',
              `That was one of the hidden chances. ${line ? `The engine continuation is ${line}.` : 'The sacrifice is sound — now convert the win.'}`,
              'quality',
            );
            toast('Brilliant chance found', 'You found the hidden sacrifice. Now take the win.', 'quality', 6500);
          }, 220);
        } else {
          chance.missed += 1;
        }
      }
      if (!(game.mode === 'brilliant' && !game.over && actor === 'bot')) {
        addCoachEntry(moveRecord, actor);
      }
      renderMoveList();
      game.lastEvalCp = result.evalWhiteAfterCp ?? game.lastEvalCp;
      updateEvalBar(game.lastEvalCp);
      updateTurnUI();
    }
    return result;
  }

  async function handlePlayerMove({ from, to, promotion }) {
    if (!game || game.over || busy || chess.turn() !== game.playerColor) return;
    const legal = chess
      .moves({ square: from, verbose: true })
      .find((move) => move.to === to && (!move.promotion || move.promotion === promotion));
    if (!legal) return;
    busy = true;
    hint = null;
    const token = game.token;
    const beforeFen = chess.fen();
    const prePromise = safeAnalysis(beforeFen);
    const move = chess.move({ from, to, promotion: promotion || undefined });
    if (!move) {
      busy = false;
      return;
    }
    initializeClockIfNeeded(move.color);
    const record = makeMoveRecord(move, beforeFen);
    game.moves.push(record);
    playMoveSound(move);
    setGameStatus('Reviewing your move…', 'neutral');
    setThinking('Reviewing');
    renderMoveList();
    updateCapturedAndClocks();
    updateTurnUI();
    const terminal = chess.isGameOver();
    const afterFen = chess.fen();
    const postPromise = terminal ? Promise.resolve(null) : safeAnalysis(afterFen);
    const [preAnalysis, postAnalysis] = await Promise.all([prePromise, postPromise]);
    if (destroyed || !game || game.token !== token || game.over) return;
    attachClassification(record, preAnalysis, postAnalysis, 'player');
    renderMoveList();
    updateCapturedAndClocks();
    setThinking(null);
    if (chess.isGameOver()) {
      finishGame();
      return;
    }
    adaptiveAdjustments = maybeAdaptiveAdjust();
    await botTurn(token);
  }

  function maybeAdaptiveAdjust() {
    if (!game || !game.adaptive || game.over) return adaptiveAdjustments;
    const playerMoves = game.moves.filter((move) => move.color === game.playerColor && move.classification);
    if (playerMoves.length < 6) return adaptiveAdjustments;
    if (playerMoves.length % 6 !== 0 || adaptiveAdjustments >= 2) return adaptiveAdjustments;
    const recent = playerMoves.slice(-6);
    const avgLoss = recent.reduce((sum, move) => sum + (move.classification?.cpLoss || 0), 0) / recent.length;
    const userRating = getProfile().rating;
    let change = 0;
    if (avgLoss <= 42) change = 70;
    else if (avgLoss >= 135) change = -70;
    if (!change) return adaptiveAdjustments;
    const floor = Math.max(400, userRating - 200);
    const ceiling = Math.min(2850, userRating + 200);
    const next = clamp(game.bot.rating + change, floor, ceiling);
    if (Math.abs(next - game.bot.rating) < 25) return adaptiveAdjustments;
    const old = game.bot.rating;
    game.bot.rating = Math.round(next);
    adaptiveAdjustments += 1;
    const ratingEl = $('.player-rating', $('#opponentBar', root));
    if (ratingEl) ratingEl.textContent = `(${formatRating(game.bot.rating)})`;
    const direction = change > 0 ? 'up' : 'down';
    addSystemCoach(
      'Adaptive calibration',
      `${esc(game.bot.name)} has tuned ${direction} from ${old} to ${game.bot.rating}. Your recent move quality is ${avgLoss <= 42 ? 'strong' : 'under pressure'}, so the challenge is moving with you.`,
      'info',
    );
    toast('Adaptive level adjusted', `${game.bot.name} is now playing near ${formatRating(game.bot.rating)}.`, 'info', 3600);
    return adaptiveAdjustments;
  }

  async function botTurn(token = game?.token) {
    if (!game || game.over || destroyed) return;
    if (chess.turn() === game.playerColor) {
      busy = false;
      updateTurnUI();
      return;
    }
    busy = true;
    hint = null;
    updateTurnUI();
    setThinking('Thinking');
    setGameStatus(`${game.bot.name} is thinking…`, 'neutral');
    const beforeFen = chess.fen();
    const prePromise = safeAnalysis(beforeFen);
    let payload = null;

    // Brilliant-chance mode: every bot turn is a chance to find a sound
    // sacrifice invitation. The search stays hidden from the player.
    if (game.mode === 'brilliant' && game.moves.length >= 6) {
      try {
        const chance = await getBrilliantChance(
          beforeFen,
          Math.round(game.bot.rating),
          game.player?.rating || getProfile().rating,
        );
        if (chance?.setup && chance.move?.uci) {
          payload = chance;
          if (game.brilliantChance) game.brilliantChance.setups += 1;
        }
      } catch {
        /* fall back to a normal bot move */
      }
    }

    let attempts = 0;
    while (!payload && attempts < 3) {
      attempts += 1;
      try {
        payload = await getBotMove(beforeFen, Math.round(game.bot.rating));
      } catch (err) {
        if (attempts >= 3) {
          if (destroyed || !game || game.over) return;
          setThinking(null);
          setGameStatus('Stockfish could not answer. Your game is still here — try again.', 'bad');
          $('#gameStatus', root).innerHTML = `<span class="status-dot is-bad"></span><span id="gameStatusText">The engine missed a move.</span><button class="inline-retry" id="retryBot" type="button">Try again</button>`;
          $('#retryBot', root)?.addEventListener('click', () => {
            busy = false;
            updateTurnUI();
            botTurn(token);
          });
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 450 * attempts));
        if (destroyed || !game || game.token !== token || game.over) return;
      }
    }
    if (destroyed || !game || game.token !== token || game.over) return;
    const uci = payload?.move?.uci;
    if (!uci) {
      setThinking(null);
      setGameStatus('The engine returned no move. Try a new game.', 'bad');
      return;
    }
    const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined });
    if (!move) {
      setThinking(null);
      setGameStatus('The engine returned an illegal move. Try a new game.', 'bad');
      return;
    }
    initializeClockIfNeeded(move.color);
    const record = makeMoveRecord(move, beforeFen);
    game.moves.push(record);
    if (payload?.setup && game.brilliantChance) {
      game.brilliantChance.pending = true;
      game.brilliantChance.pendingPly = game.moves.length;
    }
    playMoveSound(move);
    renderMoveList();
    updateCapturedAndClocks();
    updateTurnUI();
    const terminal = chess.isGameOver();
    const afterFen = chess.fen();
    setGameStatus('Reading the position…', 'neutral');
    const [preAnalysis, postAnalysis] = await Promise.all([
      prePromise,
      terminal ? Promise.resolve(null) : safeAnalysis(afterFen),
    ]);
    if (destroyed || !game || game.token !== token || game.over) return;
    attachClassification(record, preAnalysis, postAnalysis, 'bot');
    renderMoveList();
    updateCapturedAndClocks();
    setThinking(null);
    if (chess.isGameOver()) {
      finishGame();
      return;
    }
    busy = false;
    updateTurnUI();
    setGameStatus('Your move. Take your time.', 'neutral');
    // Make sure the next position is warming up while the player thinks.
    safeAnalysis(afterFen).catch(() => {});
  }

  async function showHint() {
    if (!game || game.over || busy || chess.turn() !== game.playerColor) return;
    const fen = chess.fen();
    const analysis = await safeAnalysis(fen);
    if (!analysis || destroyed || !game || game.over || chess.turn() !== game.playerColor) return;
    const uci = analysis.bestMove || analysis.lines?.[0]?.pv?.[0];
    if (!uci) return;
    const bestSan = uciToSan(fen, uci);
    hint = { from: uci.slice(0, 2), to: uci.slice(2, 4), color: 'gold' };
    game.hintCount = (game.hintCount || 0) + 1;
    board.setOptions({ arrows: [hint] });
    addSystemCoach('Hint', `A strong candidate is ${bestSan}. The gold arrow shows the move. Try to see why before you play it.`, 'info');
    setGameStatus('Hint shown — the gold arrow is a strong candidate.', 'neutral');
    later(() => {
      if (!game || game.over) return;
      hint = null;
      updateTurnUI();
    }, 7000);
  }

  function detectResult() {
    if (chess.isCheckmate()) {
      const winner = chess.turn() === 'w' ? 'b' : 'w';
      return {
        result: winner === game.playerColor ? 'win' : 'loss',
        termination: 'Checkmate',
      };
    }
    if (chess.isStalemate()) return { result: 'draw', termination: 'Stalemate' };
    if (chess.isInsufficientMaterial()) return { result: 'draw', termination: 'Insufficient material' };
    if (chess.isThreefoldRepetition()) return { result: 'draw', termination: 'Threefold repetition' };
    if (chess.isDraw()) return { result: 'draw', termination: 'Draw' };
    return null;
  }

  async function finishGame(forcedResult = null, forcedTermination = null) {
    if (!game || game.over) return;
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = null;
    clearLater();
    const detected = detectResult();
    game.over = true;
    game.result = forcedResult || detected?.result || 'draw';
    game.resultForPlayer = game.result;
    game.termination = forcedTermination || detected?.termination || 'Game over';
    game.finishedAt = Date.now();
    ctx.setGuard(null);
    setThinking(null);
    const playerWon = game.result === 'win';
    const draw = game.result === 'draw';
    if (!destroyed) {
      playSound(playerWon ? 'win' : draw ? 'draw' : 'loss', getProfile().settings.sound);
      board?.setInteractive(false);
      updateTurnUI();
      setGameStatus(`${resultLabel(game.result)} · ${game.termination}`, playerWon ? 'good' : draw ? 'neutral' : 'bad');
      const feed = $('#coachFeed', root);
      if (feed) {
        const finalEntry = document.createElement('article');
        finalEntry.className = `coach-final ${playerWon ? 'final-win' : draw ? 'final-draw' : 'final-loss'}`;
        finalEntry.innerHTML = `<span class="final-icon">${playerWon ? icon('trophy', 22) : draw ? icon('target', 22) : icon('coach', 22)}</span><div><strong>${playerWon ? 'Game won' : draw ? 'Game drawn' : 'Game complete'}</strong><span>${esc(game.termination)}. Your full review is ready.</span></div></div>`;
        feed.prepend(finalEntry);
      }
      const chance = game.brilliantChance;
      if (game.mode === 'brilliant' && chance) {
        addSystemCoach(
          'Hidden chances',
          chance.found || chance.missed
            ? `You found ${chance.found} brilliant chance${chance.found === 1 ? '' : 's'} and missed ${chance.missed}. The bot’s setup moves are now visible in the move list and review.`
            : 'No hidden chance was converted this game. The bot’s moves are now visible in the move list and review.',
          'quality',
        );
      }
    }
    // Brilliant-chance games are unrated practice games, so they never change
    // the player's rating. Normal bot games keep the existing rating behaviour.
    const provisional = buildReview(game);
    if (game.training) {
      game.ratingChange = null;
      game.player.rating = getProfile().rating;
    } else {
      const accuracyForRating = provisional.playerAccuracy == null ? 45 : provisional.playerAccuracy;
      game.ratingChange = applyGameResult({
        result: game.result,
        botRating: Math.round(game.bot.rating),
        accuracy: accuracyForRating,
        opponentName: game.bot.name,
        playerColor: game.playerColor,
      });
      game.player.rating = game.ratingChange.ratingBefore;
    }
    game.review = buildReview(game);
    saveGame(game);
    ctx.refreshChrome();
    renderMoveList();
    updateCapturedAndClocks();
    const actions = $('#gameOverActions', root);
    if (actions) {
      actions.innerHTML = `
        <button class="btn btn-primary btn-sm" id="postReview" type="button">${icon('chart', 15)} Review game</button>
        <button class="btn btn-ghost btn-sm" id="postRematch" type="button">${icon('refresh', 15)} Rematch</button>
      `;
      $('#postReview', root)?.addEventListener('click', () => goToReview());
      $('#postRematch', root)?.addEventListener('click', rematch);
    }
    resultClock = setTimeout(() => {
      if (!destroyed && game?.over) showResultModal();
    }, 650);
  }

  function resultHeadline(result) {
    if (result === 'win') return 'You won.';
    if (result === 'loss') return 'Good game.';
    return 'All square.';
  }

  function resultSubline() {
    if (game.result === 'win') return `You beat ${game.bot.name} by ${game.termination.toLowerCase()}.`;
    if (game.result === 'loss') return `${game.bot.name} got this one by ${game.termination.toLowerCase()}.`;
    return `The game ended by ${game.termination.toLowerCase()}.`;
  }

  function showResultModal() {
    if (!game || resultShownForGame === game.id) return;
    resultShownForGame = game.id;
    const review = game.review;
    const rating = game.ratingChange;
    const counts = review?.qualityCounts?.player || {};
    const topTakeaway = review?.takeaways?.[0];
    const handle = openOverlay(
      `<div class="result-modal result-${resultTone(game.result)}">
        <div class="result-art">
          <span class="result-ring ring-a"></span>
          <span class="result-ring ring-b"></span>
          <span class="result-badge">${game.result === 'win' ? icon('trophy', 30) : game.result === 'loss' ? icon('coach', 30) : icon('target', 30)}</span>
        </div>
        <span class="eyebrow">${esc(game.timeControl.label)} · vs ${esc(game.bot.name)}</span>
        <h2>${resultHeadline(game.result)}</h2>
        <p class="result-subline">${esc(resultSubline())}</p>
        <div class="result-metrics">
          <div><span>Accuracy</span><strong>${review?.playerAccuracy == null ? '—' : `${review.playerAccuracy.toFixed(1)}%`}</strong><small>${review?.playerGrade || '—'}</small></div>
          ${
            game.training
              ? `<div><span>Rating</span><strong>—</strong><small>unrated practice</small></div>`
              : `<div><span>Rating</span><strong class="${(rating?.delta || 0) >= 0 ? 'positive' : 'negative'}">${rating ? `${formatRating(rating.ratingBefore)} ${rating.delta >= 0 ? '+' : ''}${rating.delta}` : '—'}</strong><small>now ${rating ? formatRating(rating.ratingAfter) : formatRating(getProfile().rating)}</small></div>`
          }
          <div><span>Performance</span><strong>${review?.performanceRating || '—'}</strong><small>estimated</small></div>
        </div>
        ${topTakeaway ? `<div class="result-note"><span class="note-label">${icon('spark', 14)} Coach's takeaway</span><p>${esc(topTakeaway.body)}</p></div>` : ''}
        <div class="result-quality-row">
          <span>${qualityBadge('best', { size: 'xs' })} ${counts.best || 0} best</span>
          <span>${qualityBadge('brilliant', { size: 'xs' })} ${counts.brilliant || 0} brilliant</span>
          <span>${qualityBadge('blunder', { size: 'xs' })} ${counts.blunder || 0} blunder${counts.blunder === 1 ? '' : 's'}</span>
        </div>
        <div class="modal-actions result-actions">
          <button class="btn btn-ghost" data-result="home" type="button">Home</button>
          <button class="btn btn-secondary" data-result="rematch" type="button">${icon('refresh', 16)} Rematch</button>
          <button class="btn btn-primary" data-result="review" type="button">${icon('chart', 16)} Review game</button>
        </div>
      </div>`,
      { className: 'modal-result', dismissible: true },
    );
    if (!handle) return;
    handle.overlay.querySelector('[data-result="home"]').addEventListener('click', () => {
      handle.close();
      ctx.navigate('home');
    });
    handle.overlay.querySelector('[data-result="rematch"]').addEventListener('click', () => {
      handle.close();
      rematch();
    });
    handle.overlay.querySelector('[data-result="review"]').addEventListener('click', () => {
      handle.close();
      goToReview();
    });
  }

  function goToReview() {
    if (!game?.over) return;
    ctx.setGuard(null);
    ctx.navigate('review', { gameId: game.id });
  }

  function rematch() {
    if (!game) return;
    const config = {
      playerColor: game.playerColor,
      adaptive: game.adaptive,
      botRating: game.adaptive ? getProfile().rating : game.bot.initialRating,
      timeControlId: game.timeControl.id,
      mode: game.mode,
    };
    ctx.setGuard(null);
    startGame(config).catch((err) => console.error('Could not start the rematch:', err));
  }

  function updateEvalBar(cp) {
    const score = clamp(Number(cp) || 0, -1200, 1200);
    const win = clamp(100 / (1 + Math.exp(-0.00368208 * score)), 4, 96);
    const fill = $('#evalFill', root);
    const label = $('#evalLabel', root);
    if (fill) fill.style.width = `${win}%`;
    if (label) label.textContent = formatCp(score);
    const showEval = getProfile().settings.showEval && (game?.mode !== 'brilliant' || game?.over);
    if (showEval) $('#evalStrip', root)?.classList.remove('is-hidden');
    else $('#evalStrip', root)?.classList.add('is-hidden');
  }

  function cleanupBeforeLeave() {
    ctx.setGuard(null);
  }

  const takePhotoShortcut = () => {
    takeBoardPhoto();
  };
  document.addEventListener('gambit:take-photo', takePhotoShortcut);

  renderSetup();

  const originalCleanup = cleanup;
  const viewCleanup = () => {
    document.removeEventListener('gambit:take-photo', takePhotoShortcut);
    cleanupBeforeLeave();
    originalCleanup();
  };

  return viewCleanup;
}