import {
  $,
  $$,
  esc,
  formatRating,
  formatDate,
  qualityBadge,
  QUALITY,
  QUALITY_ORDER,
  hydrateIcons,
  icon,
} from '../utils.js';
import {
  getProfile,
  getGames,
  getPuzzleProgress,
  botForRating,
  accuracyAverage,
  recentForm,
  PUZZLE_MODES,
} from '../store.js';
import { sparkline, userAvatar, botAvatar, difficultyLabel, resultLabel, resultTone } from '../ui.js';

function resultLetter(result) {
  if (result === 'win') return 'W';
  if (result === 'loss') return 'L';
  return 'D';
}

function formatPct(value) {
  return value == null ? '—' : `${Math.round(value)}%`;
}

export async function mountProgress(root, ctx) {
  const profile = getProfile();
  const games = getGames();
  const puzzleState = getPuzzleProgress();
  const bot = botForRating(profile.rating);
  const avgAccuracy = accuracyAverage(games, 10);
  const played = profile.gamesPlayed || 0;
  const winRate = played ? Math.round(((profile.wins || 0) / played) * 100) : 0;
  const drawRate = played ? Math.round(((profile.draws || 0) / played) * 100) : 0;
  const lossRate = Math.max(0, 100 - winRate - drawRate);
  const form = recentForm(games, 8);
  const history = profile.ratingHistory?.length ? profile.ratingHistory : [{ rating: profile.rating, ts: Date.now() }];
  const recentRating = profile.rating - (history[Math.max(0, history.length - 6)]?.rating || profile.rating);

  const allPlayerMoves = games.flatMap((game) => (game.moves || []).filter((move) => move.color === game.playerColor && move.classification));
  const qualityCounts = Object.fromEntries(QUALITY_ORDER.map((label) => [label, 0]));
  for (const move of allPlayerMoves) {
    const label = move.classification?.label;
    if (label && qualityCounts[label] != null) qualityCounts[label] += 1;
  }
  const totalTracked = allPlayerMoves.length;
  const bestRate = totalTracked
    ? Math.round(((qualityCounts.brilliant + qualityCounts.great + qualityCounts.best + qualityCounts.excellent) / totalTracked) * 100)
    : 0;
  const errorRate = totalTracked
    ? Math.round(((qualityCounts.mistake + qualityCounts.miss + qualityCounts.blunder) / totalTracked) * 100)
    : 0;
  const latestReview = games[0]?.review;
  const mateSolved = puzzleState.solved?.mate?.length || 0;
  const regularSolved = puzzleState.solved?.regular?.length || 0;
  const latestErrors = (latestReview?.qualityCounts?.player?.blunder || 0) + (latestReview?.qualityCounts?.player?.mistake || 0) + (latestReview?.qualityCounts?.player?.miss || 0);
  const focusTakeaway = latestReview?.takeaways?.[2] || latestReview?.takeaways?.[0] || null;
  const focusText = `${focusTakeaway?.title || ''} ${focusTakeaway?.body || ''}`.toLowerCase();
  const focusMode = !latestReview
    ? 'regular'
    : focusText.includes('mate') || focusText.includes('endgame')
      ? 'mate'
      : focusText.includes('sacrific') || focusText.includes('brilliant')
        ? 'brilliant'
        : latestErrors > 0
          ? 'regular'
          : mateSolved < regularSolved
            ? 'mate'
            : 'brilliant';

  const solvedTotal = puzzleState.totalSolved || 0;
  const gamesForChart = games
    .slice(0, 8)
    .reverse()
    .map((game) => ({
      label: formatDate(game.finishedAt || game.createdAt, { month: 'numeric', day: 'numeric' }),
      value: game.review?.playerAccuracy || 0,
      result: game.result,
    }));

  root.innerHTML = `
    <div class="progress-view">
      <div class="progress-head">
        <div>
          <span class="eyebrow">Your training log</span>
          <h2>The long game counts.</h2>
          <p>Every reviewed game, every solved puzzle and every recalibration lives here.</p>
        </div>
        <button class="btn btn-primary" data-progress-action="play" type="button">${icon('swords', 17)} Play a game</button>
      </div>

      <div class="progress-grid">
        <section class="card rating-journey-card">
          <div class="card-heading-row">
            <div><span class="eyebrow">Rating journey</span><div class="progress-rating"><strong>${formatRating(profile.rating)}</strong><span class="${recentRating >= 0 ? 'positive' : 'negative'}">${recentRating >= 0 ? '+' : ''}${recentRating} recent</span></div></div>
            <span class="rating-tier">${difficultyLabel(profile.rating)}</span>
          </div>
          <div class="rating-chart-large">${sparkline(history, { width: 560, height: 110, color: '#6f9f52' })}</div>
          <div class="rating-journey-foot">
            <span><strong>${formatRating(history[0]?.rating || profile.rating)}</strong> starting point</span>
            <span><strong>${formatRating(profile.rating)}</strong> today</span>
            <span><strong>${bot.name}</strong> next adaptive bot</span>
          </div>
        </section>

        <aside class="card record-card">
          <div class="card-heading-row"><div><span class="eyebrow">Record</span><h3>${played ? `${played} games played` : 'No games yet'}</h3></div><span class="record-avatar">${userAvatar(profile.name, { size: 'md' })}</span></div>
          <div class="record-donut-wrap">
            <div class="record-donut" style="--win:${winRate};--draw:${drawRate};--loss:${lossRate}">
              <div class="record-donut-center"><strong>${winRate}%</strong><span>win rate</span></div>
            </div>
            <div class="record-legend">
              <span><i class="dot win"></i>Wins <strong>${profile.wins || 0}</strong></span>
              <span><i class="dot draw"></i>Draws <strong>${profile.draws || 0}</strong></span>
              <span><i class="dot loss"></i>Losses <strong>${profile.losses || 0}</strong></span>
            </div>
          </div>
          <div class="form-strip"><span>Recent form</span><div>${form.length ? form.map((entry) => `<span class="form-result form-${entry.result}" title="${resultLabel(entry.result)}">${resultLetter(entry.result)}</span>`).join('') : '<span class="muted">No games yet</span>'}</div></div>
        </aside>

        <section class="card accuracy-progress-card">
          <div class="card-heading-row"><div><span class="eyebrow">Accuracy</span><h3>${avgAccuracy == null ? 'Waiting for data' : `${Math.round(avgAccuracy)}% average`}</h3></div><span class="metric-highlight">${latestReview?.playerGrade || '—'}</span></div>
          <div class="accuracy-bars ${gamesForChart.length === 1 ? 'is-single' : ''}">
            ${
              gamesForChart.length === 0
                ? '<div class="progress-empty-inline">Play a game to start the accuracy chart.</div>'
                : gamesForChart.length === 1
                  ? `<div class="accuracy-single">
                      <div class="accuracy-single-value">${Math.round(gamesForChart[0].value)}<span>%</span></div>
                      <div class="accuracy-single-copy"><strong>First review logged</strong><span>${esc(gamesForChart[0].label)} · ${resultLabel(gamesForChart[0].result)}</span><p>Play one more game to unlock the trend line. One accurate game is a snapshot; two is the start of a pattern.</p></div>
                    </div>`
                  : gamesForChart.map((entry) => `<div class="accuracy-bar-col"><span class="accuracy-bar-value">${Math.round(entry.value)}</span><div class="accuracy-bar-track"><span class="${entry.result}" style="height:${Math.max(8, Math.min(100, entry.value))}%"></span></div><span class="accuracy-bar-label">${entry.label}</span></div>`).join('')
            }
          </div>
        </section>

        <section class="card quality-pattern-card">
          <div class="card-heading-row"><div><span class="eyebrow">Patterns</span><h3>What your moves say.</h3></div><span class="pattern-count">${totalTracked} reviewed ${totalTracked === 1 ? 'move' : 'moves'}</span></div>
          <div class="pattern-grid">
            <div class="pattern-stat good"><strong>${bestRate}%</strong><span>best or better</span><small>${qualityCounts.best + qualityCounts.excellent + qualityCounts.great + qualityCounts.brilliant} moves</small></div>
            <div class="pattern-stat warn"><strong>${errorRate}%</strong><span>errors</span><small>${qualityCounts.mistake + qualityCounts.miss + qualityCounts.blunder} ${qualityCounts.mistake + qualityCounts.miss + qualityCounts.blunder === 1 ? 'move' : 'moves'}</small></div>
            <div class="pattern-stat"><strong>${qualityCounts.brilliant}</strong><span>brilliant</span><small>sound sacrifices</small></div>
          </div>
          <div class="quality-pattern-list">
            ${QUALITY_ORDER.map((label) => {
              const count = qualityCounts[label] || 0;
              const percent = totalTracked ? Math.round((count / totalTracked) * 100) : 0;
              return `<div class="quality-pattern-row">${qualityBadge(label, { size: 'xs' })}<span>${esc(QUALITY[label].name)}</span><div class="pattern-track"><span style="width:${percent}%"></span></div><strong>${count}</strong></div>`;
            }).join('')}
          </div>
        </section>

        <section class="card puzzle-progress-card">
          <div class="card-heading-row"><div><span class="eyebrow">Puzzle library</span><h3>${solvedTotal} solved. ${profile.puzzleStreak || 0} day streak.</h3></div><span class="streak-icon">${icon('flame', 18)}</span></div>
          <div class="puzzle-progress-list">
            ${Object.values(PUZZLE_MODES).map((mode) => {
              const solved = (puzzleState.solved?.[mode.id] || []).length;
              return `<button class="puzzle-progress-row" data-progress-mode="${mode.id}" type="button">
                <span class="puzzle-mode-mark mode-${mode.accent}">${icon(mode.id === 'mate' ? 'crown' : mode.id === 'brilliant' ? 'sparkle' : 'target', 18)}</span>
                <span class="puzzle-progress-copy"><strong>${esc(mode.title)}</strong><span class="puzzle-unlimited"><span>∞</span> Unlimited live puzzles</span></span>
                <span class="puzzle-progress-num">${solved}<small> solved</small></span>
                <span class="puzzle-progress-arrow">${icon('chevronRight', 14)}</span>
              </button>`;
            }).join('')}
          </div>
        </section>

        <section class="card focus-card">
          <div class="focus-head">
            <span class="eyebrow">Next focus</span>
            <span class="coach-orb">${icon('coach', 17)}</span>
          </div>
          <h3>${esc(focusTakeaway?.title || 'Build the baseline first.')}</h3>
          <p>${esc(focusTakeaway?.body || 'One reviewed game will give the coach something concrete to work with.')}</p>
          <div class="focus-actions">
            <button class="btn btn-secondary btn-sm" data-progress-action="focus-puzzles" type="button">${icon('puzzle', 15)} ${focusMode === 'mate' ? 'Train mating patterns' : focusMode === 'brilliant' ? 'Train sacrifices' : 'Train tactics'}</button>
            <button class="btn btn-ghost btn-sm" data-progress-action="review" type="button">${icon('chart', 15)} Open review</button>
          </div>
          <div class="focus-quote">${icon('spark', 15)} <span>${latestReview ? `Estimated performance from that game: ${latestReview.performanceRating}.` : `Next bot calibration: ${bot.name} near ${formatRating(profile.rating)}.`}</span></div>
        </section>
      </div>
    </div>
  `;
  hydrateIcons(root);

  for (const button of $$('[data-progress-action="play"]', root)) {
    button.addEventListener('click', () => ctx.navigate('play'));
  }
  for (const button of $$('[data-progress-mode]', root)) {
    button.addEventListener('click', () => ctx.navigate('puzzles', { mode: button.dataset.progressMode }));
  }
  for (const button of $$('[data-progress-action="focus-puzzles"]', root)) {
    button.addEventListener('click', () => ctx.navigate('puzzles', { mode: focusMode }));
  }
  const reviewButton = $('[data-progress-action="review"]', root);
  if (reviewButton) reviewButton.addEventListener('click', () => ctx.navigate('review'));

  return () => {};
}