import {
  $,
  $$,
  esc,
  formatRating,
  relativeDate,
  plural,
  icon,
  hydrateIcons,
} from '../utils.js';
import {
  getProfile,
  getGames,
  getPuzzleProgress,
  botForRating,
  botForId,
  PUZZLE_MODES,
  recentForm,
  accuracyAverage,
} from '../store.js';
import { botAvatar, userAvatar, sparkline, difficultyLabel, resultTone, resultLabel } from '../ui.js';
import { renderMiniBoard } from '../board.js';
import { loadPuzzles, puzzlesForMode } from '../puzzle-data.js';
import { loadBrilliantFeed, localBrilliantMoves } from '../community.js';

function resultLetter(result) {
  if (result === 'win') return 'W';
  if (result === 'loss') return 'L';
  return 'D';
}

function timeControlLabel(game) {
  const id = game.timeControl?.id;
  if (!id || id === 'casual') return 'Casual';
  return game.timeControl.label || id;
}

function objectiveFor(puzzle) {
  if (!puzzle) return 'Find the best move.';
  if (puzzle.mode === 'mate') return `Mate in ${puzzle.mateIn || 1}`;
  if (puzzle.mode === 'brilliant') return 'Find the brilliant move';
  return 'Find the best move';
}

export async function mountHome(root, ctx) {
  const profile = getProfile();
  const games = getGames();
  const puzzleState = getPuzzleProgress();
  const allPuzzles = await loadPuzzles();
  const bot = botForRating(profile.rating);
  const lastGame = games[0] || null;
  const accuracy = accuracyAverage(games);
  const played = profile.gamesPlayed || 0;
  const winRate = played ? Math.round(((profile.wins || 0) / played) * 100) : 0;
  const ratingHistory = profile.ratingHistory?.length ? profile.ratingHistory : [{ rating: profile.rating, ts: Date.now() }];
  const lastRating = ratingHistory[ratingHistory.length - 1];
  const firstRecent = ratingHistory.find((point) => point.ts > Date.now() - 7 * 86_400_000) || ratingHistory[0];
  const ratingDelta = Math.round((lastRating?.rating || profile.rating) - (firstRecent?.rating || profile.rating));
  const form = recentForm(games, 5);
  const solvedTotal = puzzleState.totalSolved || 0;

  const dayIndex = Math.floor(Date.now() / 86_400_000);
  const dailyModes = profile.rating < 1100 ? ['regular', 'mate'] : ['regular', 'mate', 'brilliant'];
  const dailyMode = dailyModes[dayIndex % dailyModes.length];
  const modePuzzles = puzzlesForMode(allPuzzles, dailyMode);
  const solvedForMode = puzzleState.solved[dailyMode] || [];
  const unsolvedDaily = modePuzzles.filter((puzzle) => !solvedForMode.includes(puzzle.id));
  const dailyPool = unsolvedDaily.length ? unsolvedDaily : modePuzzles;
  const dailyPuzzle =
    [...dailyPool].sort((a, b) => Math.abs(a.rating - profile.rating) - Math.abs(b.rating - profile.rating))[0] ||
    modePuzzles[0];

  const lastReview = lastGame?.review;
  const takeaway = lastReview?.takeaways?.[0];
  const recentWins = games.filter((game) => game.result === 'win' && !game.imported).slice(0, 5);
  const localBrilliants = localBrilliantMoves(games, profile, 3);

  function brilliantRow(item, local = false) {
    const itemBot = botForId(item.botId) || bot;
    const who = local || item.player === profile.name ? 'You' : item.player;
    return `<div class="community-brilliant-row">
      <span class="community-brilliant-badge"><img src="/icons/quality/brilliant.svg" alt="" /></span>
      <span class="community-row-main"><strong>${esc(who)} played ${esc(item.san)}</strong><span>vs ${esc(itemBot.name)} · ${relativeDate(item.ts)}</span></span>
      ${botAvatar(itemBot, { size: 'xs' })}
    </div>`;
  }

  const recentWinsHTML = recentWins.length
    ? recentWins.map((game) => {
        const gameBot = game.bot || bot;
        const accuracyText = game.review?.playerAccuracy != null ? `${game.review.playerAccuracy.toFixed(0)}%` : '—';
        return `<button class="community-win-row" data-game-id="${esc(game.id)}" type="button">
          <span class="result-chip result-good">W</span>
          ${botAvatar(gameBot, { size: 'sm' })}
          <span class="community-row-main"><strong>You beat ${esc(gameBot.name)}</strong><span>${esc(timeControlLabel(game))} · ${relativeDate(game.finishedAt || game.createdAt)} · ${accuracyText} accuracy</span></span>
          <span class="community-chevron">${icon('chevronRight', 14)}</span>
        </button>`;
      }).join('')
    : `<div class="community-empty"><span class="community-empty-mark">${icon('trophy', 19)}</span><div><strong>No wins yet</strong><span>Beat one of the cast and it will appear here.</span></div><button class="btn btn-secondary btn-sm" data-home-action="play" type="button">Play a game</button></div>`;

  const localBrilliantHTML = localBrilliants.length
    ? localBrilliants.map((item) => brilliantRow(item, true)).join('')
    : `<div class="community-empty"><span class="community-empty-mark">${icon('sparkle', 19)}</span><div><strong>No brilliant moves yet</strong><span>Play a game and find a sound sacrifice.</span></div></div>`;

  root.innerHTML = `
    <div class="home-view">
      <div class="home-grid">
        <section class="hero-card">
          <div class="hero-noise" aria-hidden="true"></div>
          <div class="hero-copy">
            <span class="eyebrow eyebrow-light"><span class="live-dot"></span> ADAPTIVE TRAINING</span>
            <h2>Every move gets<br /><em>a second look.</em></h2>
            <p class="hero-lede">Play a bot that calibrates to you, see a verdict after every move, and turn the finished game into a clear plan for next time.</p>
            <div class="hero-actions">
              <button class="btn btn-lime btn-lg" data-home-action="play">
                <span data-icon="swords" data-icon-size="18"></span>
                Play a game
              </button>
              <button class="btn btn-dark-ghost btn-lg" data-home-action="${lastGame ? 'review' : 'puzzles'}" ${!lastGame && !dailyPuzzle ? 'disabled' : ''}>
                <span data-icon="${lastGame ? 'chart' : 'puzzle'}" data-icon-size="18"></span>
                ${lastGame ? 'Last review' : 'Try a puzzle'}
              </button>
            </div>
            <div class="hero-proof">
              <div class="hero-proof-item"><strong>${esc(bot.name)}</strong><span>adapts to ${formatRating(profile.rating)}</span></div>
              <div class="hero-proof-item"><strong>${solvedTotal}</strong><span>puzzles solved</span></div>
              <div class="hero-proof-item"><strong>${profile.puzzleStreak || 0}</strong><span>day training streak</span></div>
            </div>
          </div>
          <div class="hero-visual" aria-hidden="true">
            <span class="hero-grid-pattern"></span>
            <div class="hero-bot-card">
              <div class="hero-bot-glow"></div>
              ${botAvatar(bot, { size: 'xl', status: true })}
              <div class="hero-bot-copy">
                <strong>${esc(bot.name)}</strong>
                <span>${esc(bot.title)}</span>
              </div>
              <span class="adaptive-chip"><span class="adaptive-dot"></span> Adaptive ${formatRating(profile.rating)}</span>
            </div>
            <span class="floating-verdict verdict-best"><img class="verdict-icon" src="/icons/quality/best.svg" alt="" width="26" height="26" /><span><strong>Best move</strong><small>Nf3 keeps the edge</small></span></span>
            <span class="floating-verdict verdict-brilliant"><img class="verdict-icon" src="/icons/quality/brilliant.svg" alt="" width="26" height="26" /><span><strong>Brilliant</strong><small>Sound sacrifice</small></span></span>
            <span class="floating-eval"><span>+1.4</span><small>White</small></span>
          </div>
        </section>

        <aside class="card rating-card">
          <div class="card-heading-row">
            <div>
              <span class="eyebrow">Your rating</span>
              <div class="rating-big">${formatRating(profile.rating)}</div>
            </div>
            <span class="rating-tier">${difficultyLabel(profile.rating)}</span>
          </div>
          <div class="rating-meta">
            <span class="${ratingDelta >= 0 ? 'positive' : 'negative'}">${ratingDelta >= 0 ? '+' : ''}${ratingDelta}</span>
            <span>in the last 7 days</span>
          </div>
          ${sparkline(ratingHistory)}
          <div class="rating-next">
            <span class="rating-next-label">NEXT CALIBRATION</span>
            <div class="rating-next-main">
              ${botAvatar(bot, { size: 'sm' })}
              <div><strong>${esc(bot.name)} · ${formatRating(profile.rating)}</strong><span>The next game meets you at your current level.</span></div>
            </div>
          </div>
          <div class="rating-stats">
            <div><strong>${played}</strong><span>games</span></div>
            <div><strong>${winRate}%</strong><span>win rate</span></div>
            <div><strong>${accuracy == null ? '—' : `${Math.round(accuracy)}%`}</strong><span>accuracy</span></div>
          </div>
          <div class="rating-form">${form.length ? form.map((entry) => `<span class="form-dot form-${entry.result}" title="${resultLabel(entry.result)}"></span>`).join('') : '<span class="form-empty">Your form will appear here</span>'}</div>
        </aside>

        <section class="card daily-card">
          <div class="section-heading">
            <div>
              <span class="eyebrow">Daily puzzle</span>
              <h3>${dailyPuzzle ? esc(dailyPuzzle.title) : 'A fresh tactic is coming'}</h3>
            </div>
            <span class="rating-tag">${dailyPuzzle ? dailyPuzzle.rating : '—'}</span>
          </div>
          <div class="daily-body">
            <div class="mini-board-shell">
              <div class="mini-board" id="dailyMiniBoard"></div>
              <span class="mini-board-caption">${dailyPuzzle ? `${objectiveFor(dailyPuzzle)} · ${dailyPuzzle.fen.split(' ')[1] === 'w' ? 'White' : 'Black'} to move` : ''}</span>
            </div>
            <div class="daily-copy">
              <div class="theme-pill"><span data-icon="target" data-icon-size="14"></span> ${esc(dailyPuzzle?.theme || 'Tactics')}</div>
              <p>${esc(dailyPuzzle?.hint || 'Come back after a game for a personalised recommendation.')}</p>
              <div class="daily-puzzle-meta">
                <span>${PUZZLE_MODES[dailyMode]?.title || 'Puzzles'}</span>
                <span>·</span>
                <span>${solvedForMode.length} solved · Unlimited</span>
              </div>
              <button class="btn btn-secondary" data-home-action="daily" type="button">
                <span data-icon="puzzle" data-icon-size="16"></span> Solve the puzzle
                <span class="btn-arrow" data-icon="arrowRight" data-icon-size="15"></span>
              </button>
            </div>
          </div>
        </section>

        <section class="card training-card">
          <div class="section-heading">
            <div>
              <span class="eyebrow">Training room</span>
              <h3>Choose your kind of sharp.</h3>
            </div>
            <button class="text-link" data-home-action="all-puzzles" type="button">All puzzles ${'<span data-icon="chevronRight" data-icon-size="14"></span>'}</button>
          </div>
          <div class="training-list">
            ${Object.values(PUZZLE_MODES)
              .map((mode) => {
                const solved = puzzleState.solved[mode.id]?.length || 0;
                const iconName = mode.id === 'regular' ? 'target' : mode.id === 'mate' ? 'crown' : 'sparkle';
                const modeIconMarkup = mode.id === 'brilliant'
                  ? '<img src="/icons/quality/brilliant.svg" alt="" />'
                  : icon(iconName, 22);
                return `<button class="training-row training-${mode.accent}" data-home-mode="${mode.id}" type="button">
                  <span class="training-icon">${modeIconMarkup}</span>
                  <span class="training-row-copy">
                    <strong>${esc(mode.title)}</strong>
                    <small>${esc(mode.description)}</small>
                    <span class="training-unlimited"><span>∞</span> Unlimited puzzles</span>
                  </span>
                  <span class="training-count">${solved}<small> solved</small></span>
                  <span class="training-arrow" data-icon="chevronRight" data-icon-size="16"></span>
                </button>`;
              })
              .join('')}
          </div>
        </section>

        <section class="card recent-card">
          <div class="section-heading">
            <div>
              <span class="eyebrow">Recent games</span>
              <h3>${games.length ? 'Pick up where you left off.' : 'Your games will live here.'}</h3>
            </div>
            ${games.length ? `<button class="text-link" data-home-action="review" type="button">Open review ${'<span data-icon="chevronRight" data-icon-size="14"></span>'}</button>` : ''}
          </div>
          <div class="recent-list">
            ${
              games.length
                ? games
                    .slice(0, 4)
                    .map((game) => {
                      const gameBot = game.bot || bot;
                      const review = game.review;
                      const gameAvatar = game.imported ? userAvatar(gameBot.name, { size: 'sm' }) : botAvatar(gameBot, { size: 'sm' });
                      const gameMeta = game.imported
                        ? `Imported ${game.source === 'chesscom' ? 'from Chess.com' : 'PGN'} · ${relativeDate(game.finishedAt || game.createdAt)}`
                        : game.mode === 'brilliant'
                          ? `Brilliant chance · ${relativeDate(game.finishedAt || game.createdAt)}`
                          : `${timeControlLabel(game)} · ${relativeDate(game.finishedAt || game.createdAt)}`;
                      return `<button class="recent-row" data-game-id="${esc(game.id)}" type="button">
                        <span class="result-chip result-${resultTone(game.result)}">${resultLetter(game.result)}</span>
                        ${gameAvatar}
                        <span class="recent-main">
                          <strong>${esc(gameBot.name)} <span class="recent-vs">vs you</span>${game.imported ? ' <span class="recent-imported">imported</span>' : ''}</strong>
                          <span>${esc(gameMeta)}</span>
                        </span>
                        <span class="recent-accuracy"><strong>${review?.playerAccuracy != null ? `${review.playerAccuracy.toFixed(0)}%` : '—'}</strong><span>accuracy</span></span>
                        <span class="recent-delta ${(game.ratingChange?.delta || 0) >= 0 ? 'positive' : 'negative'}">${game.ratingChange?.delta != null ? `${game.ratingChange.delta >= 0 ? '+' : ''}${game.ratingChange.delta}` : ''}</span>
                        <span class="recent-chevron" data-icon="chevronRight" data-icon-size="16"></span>
                      </button>`;
                    })
                    .join('')
                : `<div class="recent-empty">
                    <span class="recent-empty-mark">♞</span>
                    <div><strong>No game history yet</strong><p>Play the bot once and this space becomes a scouting report.</p></div>
                    <button class="btn btn-secondary btn-sm" data-home-action="play" type="button">Play first game</button>
                  </div>`
            }
          </div>
        </section>

        <section class="card insight-card">
          <div class="insight-trail">
            <span class="insight-icon" data-icon="${takeaway ? 'coach' : 'spark'}" data-icon-size="22"></span>
            <span class="eyebrow">Coach’s note</span>
          </div>
          ${
            takeaway
              ? `<h3>${esc(takeaway.title)}</h3><p>${esc(takeaway.body)}</p><button class="text-link" data-home-action="review" type="button">See the full review ${icon('arrowUpRight', 14)}</button>`
              : `<h3>Improvement starts with a baseline.</h3><p>Play one calibrated game, solve one puzzle, then open Progress. Gambit will turn the data into a simple weekly plan.</p><div class="insight-steps"><span><b>1</b> Play a game</span><span><b>2</b> Review the misses</span><span><b>3</b> Train the pattern</span></div><button class="text-link" data-home-action="play" type="button">Start the first game ${icon('arrowUpRight', 14)}</button>`
          }
          <div class="insight-footer">
            <span>${solvedTotal ? `${plural(solvedTotal, 'puzzle')} solved` : '0 puzzles solved'}</span>
            <span>·</span>
            <span>${accuracy != null ? `${Math.round(accuracy)}% average accuracy` : 'no accuracy data yet'}</span>
          </div>
        </section>

        <section class="card community-card">
          <div class="section-heading">
            <div>
              <span class="eyebrow">Gambit board</span>
              <h3>Wins and brilliant moments.</h3>
            </div>
            <span class="community-count">${recentWins.length} recent win${recentWins.length === 1 ? '' : 's'}</span>
          </div>
          <div class="community-grid">
            <section class="community-panel">
              <div class="community-panel-head">
                <div><span class="eyebrow">Recent wins</span><h4>Bots you've beaten.</h4></div>
                <span class="community-panel-mark">${icon('trophy', 16)}</span>
              </div>
              <div class="community-list">${recentWinsHTML}</div>
            </section>
            <section class="community-panel">
              <div class="community-panel-head">
                <div><span class="eyebrow">Brilliant moves</span><h4>Brilliant moves from the board.</h4></div>
                <span class="community-status" id="brilliantFeedStatus">${localBrilliants.length ? 'From your games' : 'Checking the board…'}</span>
              </div>
              <div class="community-list" id="brilliantFeedList">${localBrilliantHTML}</div>
            </section>
          </div>
          <p class="community-note">${icon('info', 12)} Brilliant highlights are public summaries from Gambit games — display name, bot and move only. Imported games and personal progress never leave this device. Sharing can be turned off in Settings.</p>
        </section>
      </div>
    </div>
  `;

  hydrateIcons(root);

  loadBrilliantFeed().then(({ items, error }) => {
    if (!root.isConnected) return;
    const list = $('#brilliantFeedList', root);
    const status = $('#brilliantFeedStatus', root);
    if (!list || !status) return;
    if (items.length) {
      const localOnly = localBrilliants.filter((localItem) => !items.some((remoteItem) =>
        remoteItem.botId === localItem.botId &&
        remoteItem.san === localItem.san &&
        remoteItem.player === localItem.player &&
        Math.abs(remoteItem.ts - localItem.ts) < 6 * 60 * 60 * 1000,
      ));
      const merged = [...localOnly.map((item) => ({ ...item, local: true })), ...items]
        .sort((a, b) => b.ts - a.ts)
        .slice(0, 6);
      list.innerHTML = merged.map((item) => brilliantRow(item, Boolean(item.local))).join('');
      status.textContent = 'Live board';
      status.classList.add('is-live');
    } else if (error) {
      status.textContent = 'Board offline';
      status.classList.add('is-offline');
    } else {
      status.textContent = localBrilliants.length ? 'From your games' : 'Quiet now';
    }
  });

  const miniRoot = $('#dailyMiniBoard', root);
  if (miniRoot && dailyPuzzle) {
    const lastMove = dailyPuzzle.lastMove
      ? { from: dailyPuzzle.lastMove.slice(0, 2), to: dailyPuzzle.lastMove.slice(2, 4) }
      : null;
    renderMiniBoard(miniRoot, {
      fen: dailyPuzzle.fen,
      orientation: dailyPuzzle.fen.split(' ')[1] === 'w' ? 'w' : 'b',
      lastMove,
    });
  }

  const clicks = (selector, handler) => {
    for (const el of $$(selector, root)) el.addEventListener('click', handler);
  };

  clicks('[data-home-action="play"]', () => ctx.navigate('play'));
  clicks('[data-home-action="review"]', () => ctx.navigate('review'));
  clicks('[data-home-action="all-puzzles"]', () => ctx.navigate('puzzles'));
  clicks('[data-home-action="daily"]', () => {
    if (!dailyPuzzle) return;
    ctx.navigate('puzzles', { mode: dailyMode, puzzleId: dailyPuzzle.id });
  });
  clicks('[data-home-mode]', (event) => ctx.navigate('puzzles', { mode: event.currentTarget.dataset.homeMode }));
  clicks('[data-game-id]', (event) => ctx.navigate('review', { gameId: event.currentTarget.dataset.gameId }));

  return () => {};
}