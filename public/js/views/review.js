import { Chess } from '../../vendor/chess.js';
import {
  $,
  $$,
  esc,
  clamp,
  formatRating,
  formatDate,
  formatCp,
  qualityBadge,
  QUALITY,
  QUALITY_ORDER,
  hydrateIcons,
  icon,
  pgnFromGame,
  downloadFile,
  relativeDate,
} from '../utils.js';
import { getGames, getGame, getProfile, botForRating } from '../store.js';
import { ChessBoard } from '../board.js';
import { buildReview } from '../review.js';
import { userAvatar, botAvatar, resultLabel, resultTone, showQualityKey, toast } from '../ui.js';
import { openImportGameModal, reanalyzeSavedGame } from '../import-game.js';
import { captureBoardPhoto, addPhoto, squareIndex } from '../photos.js';

function colorName(color) {
  return color === 'w' ? 'White' : 'Black';
}

function pgnResultFor(game) {
  if (game.result === 'draw') return '1/2-1/2';
  if (game.result === 'win') return game.playerColor === 'w' ? '1-0' : '0-1';
  if (game.result === 'loss') return game.playerColor === 'w' ? '0-1' : '1-0';
  return '*';
}

function evalForGraph(cp) {
  return clamp(cp, -900, 900);
}

function chartGeometry(points, width = 720, height = 168) {
  const padding = 14;
  const maxPly = Math.max(1, points[points.length - 1]?.ply || 1);
  const coords = points.map((point) => ({
    ...point,
    x: padding + (point.ply / maxPly) * (width - padding * 2),
    y: padding + ((900 - evalForGraph(point.cp)) / 1800) * (height - padding * 2),
  }));
  if (!coords.length) return { coords: [], path: '', area: '', width, height, maxPly };
  const path = coords.map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ');
  const area = `${path} L${coords[coords.length - 1].x.toFixed(1)},${height - padding} L${coords[0].x.toFixed(1)},${height - padding} Z`;
  return { coords, path, area, width, height, maxPly };
}

function qualityMiniList(counts) {
  return QUALITY_ORDER.filter((label) => counts[label] > 0)
    .map(
      (label) =>
        `<span class="quality-count" title="${esc(QUALITY[label].name)}">${qualityBadge(label, { size: 'xs' })}<strong>${counts[label]}</strong><span>${esc(QUALITY[label].name)}</span></span>`,
    )
    .join('');
}

export function mountReview(root, ctx) {
  const games = getGames();
  const openImporter = () => openImportGameModal({
    profile: getProfile(),
    onComplete: (importedGame) => ctx.navigate('review', { gameId: importedGame.id }),
  });

  if (!games.length) {
    root.innerHTML = `
      <div class="review-empty card">
        <div class="review-empty-art">
          <span class="empty-board">${icon('chart', 26)}</span>
          <span class="empty-mini-piece piece-a">♞</span>
          <span class="empty-mini-piece piece-b">♜</span>
        </div>
        <span class="eyebrow">Game review</span>
        <h2>Your next game becomes the lesson.</h2>
        <p>Play the adaptive bot, or import a finished Chess.com game. Every move is graded locally by Stockfish — there is no daily review limit.</p>
        <div class="empty-actions">
          <button class="btn btn-primary" id="emptyImport" type="button">${icon('download', 17)} Import game</button>
          <button class="btn btn-secondary" id="emptyPlay" type="button">${icon('swords', 17)} Play a game</button>
          <button class="btn btn-ghost" id="emptyPuzzles" type="button">${icon('puzzle', 17)} Try a puzzle</button>
        </div>
      </div>`;
    hydrateIcons(root);
    $('#emptyImport', root)?.addEventListener('click', openImporter);
    $('#emptyPlay', root)?.addEventListener('click', () => ctx.navigate('play'));
    $('#emptyPuzzles', root)?.addEventListener('click', () => ctx.navigate('puzzles'));
    return () => {};
  }

  let game = (ctx.params?.gameId && getGame(ctx.params.gameId)) || games[0];
  if (!game) game = games[0];
  if (!game.review) {
    game = { ...game, review: buildReview(game) };
  }
  let review = game.review;
  let board = null;
  let viewPly = game.moves.length;
  let playing = false;
  let playTimer = null;
  let destroyed = false;

  function gameResultLabel() {
    return game.result === 'win' ? 'Victory' : game.result === 'loss' ? 'Defeat' : 'Draw';
  }

  function playerName() {
    return game.player?.name || getProfile().name;
  }

  function currentFen() {
    if (viewPly <= 0) return game.startFen || new Chess().fen();
    return game.moves[viewPly - 1]?.fenAfter || game.moves[0]?.fenBefore || new Chess().fen();
  }

  function currentMove() {
    return viewPly > 0 ? game.moves[viewPly - 1] : null;
  }

  function currentClassification() {
    return currentMove()?.classification || null;
  }

  function boardArrowsForMove(move) {
    if (!move?.classification) return [];
    const c = move.classification;
    if (c.label === 'brilliant') {
      return [{ from: move.from, to: move.to, color: 'teal' }];
    }
    if (c.bestUci && c.bestUci !== move.uci && ['miss', 'mistake', 'blunder', 'inaccuracy'].includes(c.label)) {
      return [
        {
          from: c.bestUci.slice(0, 2),
          to: c.bestUci.slice(2, 4),
          color: 'green',
        },
      ];
    }
    return [];
  }

  function moveTitle(move) {
    if (!move) return 'Starting position';
    return `${move.moveNumber}${move.color === 'w' ? '.' : '...'} ${move.san}`;
  }

  function updatePlayerBars() {
    const userAccuracy = review.playerAccuracy == null ? '—' : `${review.playerAccuracy.toFixed(1)}%`;
    const botAccuracy = review.opponentAccuracy == null ? '—' : `${review.opponentAccuracy.toFixed(1)}%`;
    const p = $('#reviewPlayerAccuracy', root);
    const b = $('#reviewBotAccuracy', root);
    if (p) p.textContent = userAccuracy;
    if (b) b.textContent = botAccuracy;
  }

  function renderBoard() {
    if (!board) return;
    const move = currentMove();
    board.setOptions({
      fen: currentFen(),
      orientation: game.playerColor,
      interactive: false,
      playerColor: game.playerColor,
      lastMove: move ? { from: move.from, to: move.to } : null,
      arrows: boardArrowsForMove(move),
      markers: move?.classification?.label ? [{ square: move.to, label: move.classification.label }] : [],
    });
    const plyLabel = $('#plyLabel', root);
    if (plyLabel) plyLabel.textContent = viewPly === 0 ? 'Starting position' : `Move ${viewPly} of ${game.moves.length}`;
    const moveLabel = $('#currentMoveLabel', root);
    if (moveLabel) moveLabel.textContent = moveTitle(move);
    const boardTurn = $('#reviewBoardTurn', root);
    if (boardTurn) {
      boardTurn.textContent = viewPly === 0 ? 'Start' : move?.color === 'w' ? 'White move' : 'Black move';
    }
    updateMoveDetail();
    updateMoveListActive();
    renderEvalChart();
    updateNavButtons();
  }

  function updateMoveDetail() {
    const container = $('#moveDetail', root);
    if (!container) return;
    const move = currentMove();
    if (!move) {
      container.innerHTML = `
        <div class="move-detail-empty">
          <span class="detail-icon">${icon('play', 20)}</span>
          <div><strong>Press play or use the arrows.</strong><p>Follow the game from the opening, then stop at the turning points. Every move carries a verdict from the engine.</p></div>
        </div>`;
      return;
    }
    const c = move.classification;
    if (!c) {
      container.innerHTML = `<div class="move-detail-empty"><div><strong>${esc(moveTitle(move))}</strong><p>This move was not analysed.</p></div></div>`;
      return;
    }
    const evaluation = c.isCheckmate
      ? '#'
      : c.getsMated
        ? `-M${c.mateIn || ''}`
        : c.evalWhiteAfterCp != null
          ? formatCp(c.evalWhiteAfterCp)
          : '—';
    container.innerHTML = `
      <div class="move-detail-top">
        <div class="move-detail-id">
          ${qualityBadge(c.label, { size: 'md' })}
          <div><span class="eyebrow">${esc(move.color === game.playerColor ? 'Your move' : `${esc(game.bot.name)}'s move`)}</span><h3>${esc(moveTitle(move))}</h3></div>
        </div>
        <div class="move-detail-eval"><strong>${evaluation}</strong><span>eval</span></div>
      </div>
      <p class="move-detail-copy">${esc(c.explanation || '')}</p>
      <div class="move-detail-foot">
        ${c.bestLineSan ? `<div><span>Best line</span><strong>${esc(c.bestLineSan)}</strong></div>` : ''}
        ${c.cpLoss > 20 && c.cpLoss < 1400 ? `<span class="loss-chip">−${(c.cpLoss / 100).toFixed(1)}</span>` : ''}
      </div>
    `;
  }

  function buildMoveRows() {
    const groups = new Map();
    game.moves.forEach((move, index) => {
      if (!groups.has(move.moveNumber)) groups.set(move.moveNumber, []);
      groups.get(move.moveNumber).push({ move, index });
    });
    return [...groups.entries()]
      .map(
        ([number, entries]) => `<div class="review-move-row">
          <span class="review-move-number">${number}.</span>
          ${[0, 1]
            .map((offset) => {
              const entry = entries.find((item) => item.move.color === (offset === 0 ? 'w' : 'b'));
              if (!entry) return '<span class="review-move-empty"></span>';
              const c = entry.move.classification;
              return `<button class="review-move-cell ${c ? `move-label-${c.label}` : ''}" data-review-ply="${entry.index + 1}" type="button">
                <span>${esc(entry.move.san)}</span>
                ${c ? qualityBadge(c.label, { size: 'xs' }) : ''}
              </button>`;
            })
            .join('')}
        </div>`,
      )
      .join('');
  }

  function renderMoveList() {
    const container = $('#reviewMoveList', root);
    if (!container) return;
    container.innerHTML = buildMoveRows();
    updateMoveListActive();
  }

  function updateMoveListActive() {
    const container = $('#reviewMoveList', root);
    if (!container) return;
    for (const button of container.querySelectorAll('[data-review-ply]')) {
      button.classList.toggle('is-current', Number(button.dataset.reviewPly) === viewPly);
    }
    const active = container.querySelector('.is-current');
    if (active) {
      const containerRect = container.getBoundingClientRect();
      const activeRect = active.getBoundingClientRect();
      if (activeRect.bottom > containerRect.bottom) {
        container.scrollTop += activeRect.bottom - containerRect.bottom + 8;
      } else if (activeRect.top < containerRect.top) {
        container.scrollTop -= containerRect.top - activeRect.top + 8;
      }
    }
  }

  function renderEvalChart() {
    const container = $('#evalChart', root);
    if (!container) return;
    const points = review.evalPoints || [];
    const geometry = chartGeometry(points);
    const { coords, path, area, width, height, maxPly } = geometry;
    const currentX = coords.length
      ? coords.reduce((best, point) => (Math.abs(point.ply - viewPly) < Math.abs(best.ply - viewPly) ? point : best), coords[0])
      : null;
    const interesting = coords.filter((point) => {
      const label = point.move?.classification?.label;
      return ['brilliant', 'great', 'miss', 'mistake', 'blunder'].includes(label);
    });
    const dotColors = {
      brilliant: '#1fb7af',
      great: '#4e93e0',
      miss: '#e8884e',
      mistake: '#e8884e',
      blunder: '#d85c58',
    };
    container.innerHTML = `
      <div class="eval-chart-head">
        <div><span class="eyebrow">Evaluation graph</span><h3>How the game turned</h3></div>
        <div class="eval-chart-legend"><span class="legend-white"></span> White better <span class="legend-black"></span> Black better</div>
      </div>
      <svg class="eval-chart-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="Evaluation graph">
        <defs>
          <linearGradient id="evalArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#76a957" stop-opacity=".36"/>
            <stop offset="100%" stop-color="#76a957" stop-opacity=".02"/>
          </linearGradient>
        </defs>
        <rect x="0" y="0" width="${width}" height="${height}" fill="transparent"/>
        <line x1="0" y1="${height / 2}" x2="${width}" y2="${height / 2}" stroke="rgba(32,40,33,.12)" stroke-width="1" stroke-dasharray="4 5"/>
        <text x="10" y="20" class="chart-axis-text">White +</text>
        <text x="10" y="${height - 8}" class="chart-axis-text">Black +</text>
        ${path ? `<path d="${area}" fill="url(#evalArea)"/><path d="${path}" fill="none" stroke="#6f9f52" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>` : ''}
        ${interesting
          .map(
            (point) =>
              `<circle cx="${point.x}" cy="${point.y}" r="3.6" fill="${dotColors[point.move?.classification?.label] || '#6f9f52'}" stroke="#fff" stroke-width="1.5"><title>${esc(point.label || '')}</title></circle>`,
          )
          .join('')}
        ${currentX ? `<line x1="${currentX.x}" y1="6" x2="${currentX.x}" y2="${height - 6}" stroke="rgba(32,40,33,.34)" stroke-width="1.2" stroke-dasharray="3 4"/><circle cx="${currentX.x}" cy="${currentX.y}" r="4.5" fill="#202821" stroke="#fff" stroke-width="2"/>` : ''}
        ${coords
          .filter((point) => point.ply !== 0)
          .map((point) => {
            const left = Math.max(0, point.x - (width / Math.max(1, maxPly)) / 2);
            const step = width / Math.max(1, maxPly);
            return `<rect x="${left}" y="0" width="${step}" height="${height}" fill="transparent" data-eval-ply="${point.ply}" style="cursor:pointer"><title>${esc(point.label || '')}</title></rect>`;
          })
          .join('')}
      </svg>
      <div class="eval-chart-labels"><span>Opening</span><span>Middlegame</span><span>Endgame</span></div>
    `;
  }

  function updateNavButtons() {
    const prev = $('#reviewPrev', root);
    const next = $('#reviewNext', root);
    if (prev) prev.toggleAttribute('disabled', viewPly <= 0);
    if (next) next.toggleAttribute('disabled', viewPly >= game.moves.length);
    const play = $('#reviewPlay', root);
    if (play) {
      play.innerHTML = playing ? icon('pause', 16) : icon('play', 16);
      play.setAttribute('aria-label', playing ? 'Pause replay' : 'Play replay');
    }
  }

  function stopReplay() {
    playing = false;
    if (playTimer) clearInterval(playTimer);
    playTimer = null;
    updateNavButtons();
  }

  function toggleReplay() {
    if (playing) {
      stopReplay();
      return;
    }
    if (viewPly >= game.moves.length) setPly(0, false);
    playing = true;
    updateNavButtons();
    playTimer = setInterval(() => {
      if (destroyed) return stopReplay();
      if (viewPly >= game.moves.length) {
        stopReplay();
        return;
      }
      setPly(viewPly + 1, false);
    }, 900);
  }

  function setPly(nextPly, stop = true) {
    if (stop) stopReplay();
    viewPly = clamp(Number(nextPly) || 0, 0, game.moves.length);
    renderBoard();
  }

  function gameSelectHTML() {
    if (games.length <= 1) return '';
    return `<label class="review-game-select"><span>Review</span><select id="reviewGameSelect">${games
      .map(
        (entry) =>
          `<option value="${esc(entry.id)}" ${entry.id === game.id ? 'selected' : ''}>${entry.imported ? 'Imported · ' : ''}${esc(entry.bot?.name || 'Game')} · ${resultLabel(entry.result)} · ${formatDate(entry.finishedAt)}</option>`,
      )
      .join('')}</select></label>`;
  }

  function headerHTML() {
    const userColor = colorName(game.playerColor);
    const botColor = colorName(game.playerColor === 'w' ? 'b' : 'w');
    const delta = game.ratingChange?.delta;
    return `
      <div class="review-head">
        <div class="review-head-copy">
          <span class="eyebrow">${game.mode === 'brilliant' ? 'Brilliant chance' : game.imported ? `Imported ${game.source === 'chesscom' ? 'Chess.com game' : 'PGN'}` : 'Game review'} · ${esc(game.timeControl?.label || 'Casual')}</span>
          <h2>${esc(review.headline)}</h2>
          <p>${esc(review.opening)} · ${esc(relativeDate(game.finishedAt || game.createdAt))}${game.mode === 'brilliant' ? ' · unrated brilliant-chance practice' : game.imported ? ` · imported ${game.source === 'chesscom' ? 'from Chess.com' : 'PGN'}` : game.adaptive ? ' · adaptive bot' : ''}</p>
        </div>
        <div class="review-head-actions">
          ${gameSelectHTML()}
          <button class="btn btn-secondary btn-sm" id="importGameButton" type="button">${icon('download', 16)} Import game</button>
          <button class="btn btn-ghost btn-sm" id="reanalyzeGame" type="button">${icon('refresh', 16)} Re-analyze</button>
          <button class="btn btn-ghost btn-sm" id="downloadPgn" type="button">${icon('download', 16)} PGN</button>
          <button class="btn btn-ghost btn-sm" id="reviewPlayAgain" type="button">${icon('swords', 16)} Play bot</button>
        </div>
      </div>
      <div class="review-scoreboard">
        <div class="review-player-card ${game.result === 'win' ? 'is-winner' : ''}">
          ${userAvatar(playerName(), { size: 'lg' })}
          <div class="review-player-copy">
            <span class="eyebrow">${userColor} · You</span>
            <strong>${esc(playerName())}</strong>
            <span>${formatRating(game.player?.rating || review.playerRating)} · ${review.playerGrade}</span>
          </div>
          <div class="review-player-accuracy"><strong id="reviewPlayerAccuracy">${review.playerAccuracy == null ? '—' : `${review.playerAccuracy.toFixed(1)}%`}</strong><span>accuracy</span></div>
          <span class="review-result-badge ${resultTone(game.result)}">${resultLabel(game.result)}</span>
        </div>
        <div class="review-verdict-banner verdict-${resultTone(game.result)}">
          <span class="verdict-rule"></span>
          <strong>${esc(gameResultLabel())}</strong>
          <span>${esc(game.termination || 'Game complete')}</span>
          ${delta != null ? `<span class="review-rating-delta ${delta >= 0 ? 'positive' : 'negative'}">${delta >= 0 ? '+' : ''}${delta} rating</span>` : ''}
        </div>
        <div class="review-player-card ${game.result === 'loss' ? 'is-winner' : ''}">
          ${game.imported ? userAvatar(game.bot.name, { size: 'lg' }) : botAvatar(game.bot, { size: 'lg' })}
          <div class="review-player-copy">
            <span class="eyebrow">${botColor} · ${game.mode === 'brilliant' ? 'Brilliant chance' : game.imported ? 'Imported' : game.adaptive ? 'Adaptive' : 'Bot'}</span>
            <strong>${esc(game.bot.name)}</strong>
            <span>${formatRating(game.bot.rating)} · ${esc(game.bot.title)}</span>
          </div>
          <div class="review-player-accuracy"><strong id="reviewBotAccuracy">${review.opponentAccuracy == null ? '—' : `${review.opponentAccuracy.toFixed(1)}%`}</strong><span>accuracy</span></div>
          <span class="review-result-badge ${resultTone(game.result === 'win' ? 'loss' : game.result === 'loss' ? 'win' : 'draw')}">${resultLabel(game.result === 'win' ? 'loss' : game.result === 'loss' ? 'win' : 'draw')}</span>
        </div>
      </div>
    `;
  }

  function summaryHTML() {
    const counts = review.qualityCounts?.player || {};
    const botCounts = review.qualityCounts?.opponent || {};
    return `
      <div class="review-summary-head">
        <div><span class="eyebrow">Report card</span><h3>${esc(review.headline)}</h3></div>
        <span class="report-grade">${esc(review.playerGrade)}</span>
      </div>
      <div class="accuracy-block">
        <div class="accuracy-row"><span>You</span><div class="accuracy-track"><span style="width:${review.playerAccuracy || 0}%"></span></div><strong>${review.playerAccuracy == null ? '—' : `${review.playerAccuracy.toFixed(1)}%`}</strong></div>
        <div class="accuracy-row bot"><span>${esc(game.bot.name)}</span><div class="accuracy-track"><span style="width:${review.opponentAccuracy || 0}%"></span></div><strong>${review.opponentAccuracy == null ? '—' : `${review.opponentAccuracy.toFixed(1)}%`}</strong></div>
      </div>
      <div class="review-kpis">
        <div><span>Performance</span><strong>${review.performanceRating || '—'}</strong><small>estimated Elo</small></div>
        <div><span>Best moves</span><strong>${review.bestMoveRate}%</strong><small>excellent or better</small></div>
        <div><span>Avg. loss</span><strong>${Math.round(review.playerAverageCpLoss || 0)}</strong><small>centipawns</small></div>
        <div><span>Blunders</span><strong>${counts.blunder || 0}</strong><small>${review.moveCount} ${review.moveCount === 1 ? 'move' : 'moves'} played</small></div>
      </div>
      <div class="quality-breakdown">
        <div class="quality-breakdown-head"><span>Move quality</span><span>You / ${esc(game.bot.name)}</span></div>
        <div class="quality-grid">
          ${QUALITY_ORDER.map(
            (label) =>
              `<div class="quality-grid-row">${qualityBadge(label, { size: 'xs' })}<span>${esc(QUALITY[label].name)}</span><strong>${counts[label] || 0}<small> / ${botCounts[label] || 0}</small></strong></div>`,
          ).join('')}
        </div>
      </div>
    `;
  }

  function keyMomentsHTML() {
    if (!review.keyMoments?.length) {
      return `<div class="key-empty"><span>${icon('target', 20)}</span><p>No major turning points. A calm, controlled game.</p></div>`;
    }
    return review.keyMoments
      .map(
        (moment) => `<button class="key-moment-card" data-jump-ply="${moment.ply + 1}" type="button">
          <div class="key-moment-top">${qualityBadge(moment.label, { size: 'sm' })}<span>${esc(moment.moveNumber)}${moment.color === 'w' ? '.' : '...'} ${esc(moment.san)}</span><span class="key-arrow">${icon('arrowUpRight', 14)}</span></div>
          <strong>${esc(moment.title.replace(`${moment.moveNumber}${moment.color === 'w' ? '.' : '...'} ${moment.san} — `, ''))}</strong>
          <p>${esc(moment.detail || '')}</p>
          ${moment.getsMated ? `<span class="key-loss mate-loss">Mate allowed${moment.mateIn ? ` · M${moment.mateIn}` : ''}</span>` : moment.cpLoss > 30 ? `<span class="key-loss">−${(moment.cpLoss / 100).toFixed(1)} eval</span>` : ''}
        </button>`,
      )
      .join('');
  }

  function takeawaysHTML() {
    return (review.takeaways || [])
      .map(
        (item, index) => `<article class="takeaway-card takeaway-${item.tone}">
          <span class="takeaway-number">0${index + 1}</span>
          <div><h3>${esc(item.title)}</h3><p>${esc(item.body)}</p></div>
        </article>`,
      )
      .join('');
  }

  root.innerHTML = `
    <div class="review-view">
      ${headerHTML()}
      <div class="review-layout">
        <section class="review-board-column">
          <div class="review-board-head">
            <div class="review-board-title"><span class="review-board-dot"></span><div><strong>${esc(playerName())} vs ${esc(game.bot.name)}</strong><span>${esc(review.opening)}</span></div></div>
            <div class="review-board-meta"><span id="reviewBoardTurn">Start</span><span>·</span><span id="currentMoveLabel">Starting position</span></div>
          </div>
          <div class="board-frame review-board-frame">
            <div id="reviewBoard" class="game-board"></div>
          </div>
          <div class="review-nav">
            <div class="review-nav-buttons">
              <button class="review-nav-btn" id="reviewStart" type="button" aria-label="Start">${icon('skipPrev', 17)}</button>
              <button class="review-nav-btn" id="reviewPrev" type="button" aria-label="Previous move">${icon('arrowLeft', 17)}</button>
              <button class="review-nav-btn is-primary" id="reviewPlay" type="button" aria-label="Play replay">${icon('play', 17)}</button>
              <button class="review-nav-btn" id="reviewNext" type="button" aria-label="Next move">${icon('arrowRight', 17)}</button>
              <button class="review-nav-btn" id="reviewEnd" type="button" aria-label="End">${icon('skipNext', 17)}</button>
            </div>
            <span class="review-ply-label" id="plyLabel">Move ${viewPly} of ${game.moves.length}</span>
            <button class="btn btn-ghost btn-sm" id="reviewPlayAgainBottom" type="button">${game.imported ? icon('download', 15) : icon('refresh', 15)} ${game.imported ? 'Import another' : 'Rematch'}</button>
          </div>
          <section class="card move-detail" id="moveDetail"></section>
          <section class="card eval-chart-card" id="evalChart"></section>
        </section>

        <aside class="review-side">
          <section class="card review-summary-card">${summaryHTML()}</section>
          <section class="card review-moves-card">
            <div class="card-heading-row"><div><span class="eyebrow">Moves</span><h3>The whole game</h3></div><span class="move-count">${game.moves.length} moves</span></div>
            <div class="legend-row review-legend">
              <span>${qualityBadge('best', { size: 'xs' })} Best</span>
              <span>${qualityBadge('mistake', { size: 'xs' })} Mistake</span>
              <span>${qualityBadge('brilliant', { size: 'xs' })} Brilliant</span>
              <button class="quality-key-link" id="reviewQualityKey" type="button">${icon('info', 13)} All icons</button>
            </div>
            <div class="review-move-list" id="reviewMoveList"></div>
          </section>
        </aside>
      </div>

      <section class="review-lower">
        <div class="card key-moments-card">
          <div class="section-heading">
            <div><span class="eyebrow">Turning points</span><h3>The moments that decided it.</h3></div>
            <span class="muted">${review.keyMoments?.length || 0} key moments</span>
          </div>
          <div class="key-moments-grid">${keyMomentsHTML()}</div>
        </div>
        <div class="card takeaways-card">
          <div class="section-heading">
            <div><span class="eyebrow">Coach’s takeaways</span><h3>Leave with a plan.</h3></div>
            <span class="takeaway-badge">${icon('coach', 16)}</span>
          </div>
          <div class="takeaways-list">${takeawaysHTML()}</div>
        </div>
      </section>
      <p class="review-disclaimer">Analysis by local Stockfish 17. Classifications are training approximations, not chess.com’s proprietary review.</p>
    </div>`;

  hydrateIcons(root);
  board = new ChessBoard($('#reviewBoard', root), {
    fen: game.startFen || new Chess().fen(),
    orientation: game.playerColor,
    interactive: false,
    playerColor: game.playerColor,
    lastMove: null,
    arrows: [],
  });
  renderMoveList();
  renderBoard();

  $('#reviewStart', root)?.addEventListener('click', () => setPly(0));
  $('#reviewPrev', root)?.addEventListener('click', () => setPly(viewPly - 1));
  $('#reviewNext', root)?.addEventListener('click', () => setPly(viewPly + 1));
  $('#reviewEnd', root)?.addEventListener('click', () => setPly(game.moves.length));
  $('#reviewPlay', root)?.addEventListener('click', toggleReplay);
  $('#importGameButton', root)?.addEventListener('click', openImporter);
  $('#reanalyzeGame', root)?.addEventListener('click', async () => {
    const button = $('#reanalyzeGame', root);
    if (button) button.disabled = true;
    try {
      await reanalyzeSavedGame(game, {
        depth: 16,
        onComplete: (saved) => ctx.navigate('review', { gameId: saved.id }),
      });
    } catch (err) {
      toast('Re-analysis failed', err.message || 'Try again in a moment.', 'error', 6000);
    } finally {
      if (button?.isConnected) button.disabled = false;
    }
  });
  $('#reviewPlayAgain', root)?.addEventListener('click', () => ctx.navigate('play'));
  $('#reviewPlayAgainBottom', root)?.addEventListener('click', () => {
    if (game.imported) openImporter();
    else ctx.navigate('play');
  });
  $('#reviewQualityKey', root)?.addEventListener('click', showQualityKey);
  $('#reviewGameSelect', root)?.addEventListener('change', (event) => {
    ctx.navigate('review', { gameId: event.target.value });
  });
  $('#reviewMoveList', root)?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-review-ply]');
    if (!button) return;
    setPly(Number(button.dataset.reviewPly));
  });
  $('#evalChart', root)?.addEventListener('click', (event) => {
    const segment = event.target.closest('[data-eval-ply]');
    if (!segment) return;
    setPly(Number(segment.dataset.evalPly));
  });
  for (const card of $$('[data-jump-ply]', root)) {
    card.addEventListener('click', () => {
      setPly(Number(card.dataset.jumpPly));
      $('#reviewBoard', root)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }
  $('#downloadPgn', root)?.addEventListener('click', () => {
    const pgn = pgnFromGame({
      moves: game.moves,
      startFen: game.startFen,
      white: game.playerColor === 'w' ? playerName() : game.bot.name,
      black: game.playerColor === 'b' ? playerName() : game.bot.name,
      result: pgnResultFor(game),
      date: new Date(game.createdAt || Date.now()),
    });
    downloadFile(`gambit-${game.bot.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${new Date(game.finishedAt || Date.now()).toISOString().slice(0, 10)}.pgn`, pgn);
  });

  async function takeReviewPhoto() {
    try {
      const move = currentMove();
      const classification = move?.classification;
      const dataUrl = await captureBoardPhoto({
        fen: currentFen(),
        orientation: game.playerColor,
        lastMove: move ? { from: squareIndex(move.from), to: squareIndex(move.to) } : null,
        marker: classification?.label ? { square: squareIndex(move.to), label: classification.label } : null,
      });
      const saved = addPhoto({
        dataUrl,
        label: `Review · ${move ? moveTitle(move) : 'Starting position'}`,
        kind: 'manual',
        gameId: game.id,
      });
      if (saved) toast('Photo saved', 'Open Photos in the sidebar to view it.', 'success', 3200);
    } catch (err) {
      console.warn('Could not save review photo:', err);
      toast('Could not save photo', 'Try again in a moment.', 'error', 3500);
    }
  }

  document.addEventListener('gambit:take-photo', takeReviewPhoto);

  const keyHandler = (event) => {
    if (document.querySelector('.overlay')) return;
    if (event.target?.matches?.('input, textarea, select, [contenteditable="true"]')) return;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setPly(viewPly - 1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      setPly(viewPly + 1);
    } else if (event.key === ' ') {
      event.preventDefault();
      toggleReplay();
    }
  };
  document.addEventListener('keydown', keyHandler);

  return () => {
    destroyed = true;
    stopReplay();
    document.removeEventListener('keydown', keyHandler);
    document.removeEventListener('gambit:take-photo', takeReviewPhoto);
    board?.destroy?.();
    board = null;
  };
}