import { $, $$, esc, hydrateIcons, icon, clamp, formatRating, initials, qualityBadge } from './utils.js';
import { getProfile, updateProfile, saveProfile, clearAllProgress, botForRating } from './store.js';
import { getEngineStatus } from './engine-client.js';
import { getPhotoCount } from './photos.js';
import { openOverlay, confirmDialog, toast, userAvatar, botAvatar, closeOverlay } from './ui.js';
import { playSound, primeAudio } from './sound.js';
import { mountHome } from './views/home.js';
import { mountPlay } from './views/play.js';
import { mountPuzzles } from './views/puzzles.js';
import { mountCustom } from './views/custom.js';
import { mountPhotos } from './views/photos.js';
import { mountReview } from './views/review.js';
import { mountProgress } from './views/progress.js';

const ROUTES = {
  home: {
    title: 'Home',
    subtitle: 'A small daily habit. A sharper you.',
    mount: mountHome,
  },
  play: {
    title: 'Play',
    subtitle: 'A bot that meets you where you are.',
    mount: mountPlay,
  },
  puzzles: {
    title: 'Puzzles',
    subtitle: 'Calculate. Get it wrong. Understand why.',
    mount: mountPuzzles,
  },
  custom: {
    title: 'Custom',
    subtitle: 'Build the board. Invent the pieces. Play it out.',
    mount: mountCustom,
  },
  photos: {
    title: 'Photos',
    subtitle: 'Brilliant moments and saved boards.',
    mount: mountPhotos,
  },
  review: {
    title: 'Game review',
    subtitle: 'Turn every move into a lesson.',
    mount: mountReview,
  },
  progress: {
    title: 'Progress',
    subtitle: 'The long game is the one that counts.',
    mount: mountProgress,
  },
};

const view = $('#view');
let currentRoute = null;
let currentCleanup = null;
let navigationGuard = null;
let pendingParams = null;
let pendingTarget = null;
let hashHandling = false;
let engineTimer = null;
let routeEpoch = 0;

function parseRoute() {
  const raw = (location.hash || '#/home').replace(/^#\/?/, '').split('?')[0];
  return ROUTES[raw] ? raw : 'home';
}

function currentParams(route) {
  if (pendingTarget === route && pendingParams) {
    const value = pendingParams;
    pendingParams = null;
    pendingTarget = null;
    return value;
  }
  return {};
}

export const appContext = {
  navigate(route, params = {}) {
    if (!ROUTES[route]) route = 'home';
    pendingParams = params;
    pendingTarget = route;
    const hash = `#/${route}`;
    if (location.hash === hash) {
      if (navigationGuard) {
        Promise.resolve(navigationGuard(route))
          .then((allow) => {
            if (allow) {
              pendingParams = null;
              pendingTarget = null;
              renderRoute(route, params);
            } else {
              pendingParams = null;
              pendingTarget = null;
            }
          })
          .catch(() => {});
      } else {
        pendingParams = null;
        pendingTarget = null;
        renderRoute(route, params);
      }
      return;
    }
    location.hash = hash;
  },
  refreshChrome() {
    refreshChrome();
  },
  openSettings() {
    openSettings();
  },
  setGuard(guard) {
    navigationGuard = guard;
  },
  setParams(params) {
    pendingParams = params;
  },
  getRoute() {
    return currentRoute;
  },
};

function setActiveNav(route) {
  for (const button of $$('[data-route]')) {
    const active = button.dataset.route === route;
    button.classList.toggle('is-active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
}

function refreshChrome() {
  const profile = getProfile();
  const settings = profile.settings;
  $('#sidebarName').textContent = profile.name;
  $('#sidebarRating').textContent = formatRating(profile.rating);
  $('#topAvatar').textContent = initials(profile.name);
  $('#sidebarAvatar').textContent = initials(profile.name);
  $('#streakText').textContent = `${profile.puzzleStreak || 0} day streak`;
  $('#streakPill').classList.toggle('is-hot', (profile.puzzleStreak || 0) > 1);
  const soundButton = $('#soundToggle');
  soundButton.innerHTML = icon(settings.sound ? 'volume' : 'mute', 20);
  soundButton.setAttribute('aria-label', settings.sound ? 'Mute sounds' : 'Enable sounds');
  soundButton.classList.toggle('is-muted', !settings.sound);
  document.documentElement.style.setProperty('--accent-hue', String(90 + (profile.rating % 80)));
  const photoCount = getPhotoCount();
  const photoBadge = $('#photoNavCount');
  if (photoBadge) {
    photoBadge.textContent = photoCount > 99 ? '99+' : String(photoCount);
    photoBadge.hidden = photoCount === 0;
  }
  const current = $('.nav-item.is-active');
  if (current) setActiveNav(currentRoute);
}

async function renderRoute(route = parseRoute(), params = currentParams(route)) {
  if (!ROUTES[route]) route = 'home';
  const epoch = ++routeEpoch;
  closeOverlay();
  if (currentCleanup) {
    try {
      currentCleanup();
    } catch (err) {
      console.warn('View cleanup failed:', err);
    }
    currentCleanup = null;
  }
  currentRoute = route;
  setActiveNav(route);
  const meta = ROUTES[route];
  $('#pageTitle').textContent = meta.title;
  $('#pageSubtitle').textContent = meta.subtitle;
  document.title = `Gambit — ${meta.title}`;
  view.classList.remove('view-in');
  view.replaceChildren();
  const routeRoot = document.createElement('div');
  routeRoot.className = 'route-root';
  view.append(routeRoot);
  window.scrollTo({ top: 0, behavior: 'instant' });
  refreshChrome();
  try {
    const cleanup = await meta.mount(routeRoot, { ...appContext, params, route });
    if (epoch !== routeEpoch) {
      // A different route finished mounting while this one was loading. Do
      // not let the slow view hijack the cleanup slot; its DOM is detached.
      if (typeof cleanup === 'function') cleanup();
      return;
    }
    currentCleanup = cleanup;
  } catch (err) {
    if (epoch !== routeEpoch) return;
    console.error(err);
    routeRoot.innerHTML = `<div class="empty-state card"><span class="empty-state-mark">!</span><h2>That view did not load</h2><p>${esc(err.message || 'Something went wrong.')}</p><button class="btn btn-primary" onclick="location.hash='#/home'">Back home</button></div>`;
  }
  requestAnimationFrame(() => view.classList.add('view-in'));
}

async function handleHashChange() {
  if (hashHandling) return;
  const target = parseRoute();
  if (target === currentRoute) return;
  hashHandling = true;
  if (navigationGuard) {
    let allow = true;
    try {
      allow = await navigationGuard(target);
    } catch {
      allow = false;
    }
    if (!allow) {
      history.replaceState(null, '', `#/${currentRoute}`);
      pendingParams = null;
      pendingTarget = null;
      hashHandling = false;
      return;
    }
  }
  hashHandling = false;
  renderRoute(target);
}

function openSettings() {
  primeAudio();
  const profile = getProfile();
  const bot = botForRating(profile.rating);
  const handle = openOverlay(
    `<div class="settings-dialog">
      <div class="settings-head">
        <span class="eyebrow">Your training room</span>
        <h2>Player settings</h2>
        <p>Change how Gambit addresses you and calibrates your bot.</p>
      </div>
      <div class="settings-profile-preview">
        ${userAvatar(profile.name, { size: 'lg' })}
        <div>
          <strong>${esc(profile.name)}</strong>
          <span>${formatRating(profile.rating)} · ${esc(bot.name)} will be your adaptive sparring partner</span>
        </div>
      </div>
      <div class="field">
        <label for="settingsName">Display name</label>
        <input id="settingsName" type="text" maxlength="28" value="${esc(profile.name)}" autocomplete="off" />
      </div>
      <div class="field">
        <div class="label-row">
          <label for="settingsRating">Starting rating</label>
          <strong class="range-value" id="settingsRatingValue">${formatRating(profile.rating)}</strong>
        </div>
        <input id="settingsRating" type="range" min="400" max="2400" step="25" value="${clamp(profile.rating, 400, 2400)}" />
        <p class="hint">This calibrates the adaptive bot. Every reviewed game nudges it toward your real level.</p>
      </div>
      <div class="settings-toggles">
        <label class="switch-row">
          <span><strong>Sound effects</strong><small>Chess.com piece sounds, original puzzle cues</small></span>
          <input id="settingsSound" type="checkbox" ${profile.settings.sound ? 'checked' : ''} />
        </label>
        <label class="switch-row">
          <span><strong>Live coach</strong><small>Show an explanation after every move</small></span>
          <input id="settingsCoach" type="checkbox" ${profile.settings.coach ? 'checked' : ''} />
        </label>
        <label class="switch-row">
          <span><strong>Evaluation bar</strong><small>Show the engine's live assessment</small></span>
          <input id="settingsEval" type="checkbox" ${profile.settings.showEval ? 'checked' : ''} />
        </label>
        <label class="switch-row">
          <span><strong>Share brilliant moves</strong><small>Put your brilliant moves on the public Gambit board. Only your display name, opponent and move are shared.</small></span>
          <input id="settingsShareBrilliant" type="checkbox" ${profile.settings.shareBrilliant !== false ? 'checked' : ''} />
        </label>
      </div>
      <div class="settings-danger">
        <button class="link-button danger-link" id="resetProgress" type="button">${icon('trash', 16)} Reset all local progress</button>
        <span>Games, ratings, puzzles, custom pieces, loadouts and photos are stored only in this browser on this device. They are not uploaded or synced to another device.</span>
      </div>
      <div class="modal-actions">
        <button class="btn btn-ghost" data-settings-action="cancel" type="button">Cancel</button>
        <button class="btn btn-primary" id="saveSettings" type="button">Save settings</button>
      </div>
    </div>`,
    { className: 'modal-settings', labelledBy: 'settingsTitle' },
  );
  if (!handle) return;
  const range = handle.overlay.querySelector('#settingsRating');
  const rangeValue = handle.overlay.querySelector('#settingsRatingValue');
  range.addEventListener('input', () => {
    rangeValue.textContent = formatRating(range.value);
  });
  handle.overlay.querySelector('[data-settings-action="cancel"]').addEventListener('click', () => handle.close());
  handle.overlay.querySelector('#saveSettings').addEventListener('click', () => {
    const name = handle.overlay.querySelector('#settingsName').value.trim() || 'Guest player';
    const rating = clamp(Number(range.value) || 800, 300, 3000);
    const oldRating = profile.rating;
    updateProfile((next) => {
      next.name = name;
      next.rating = rating;
      next.calibrated = true;
      next.settings = {
        ...next.settings,
        sound: handle.overlay.querySelector('#settingsSound').checked,
        coach: handle.overlay.querySelector('#settingsCoach').checked,
        showEval: handle.overlay.querySelector('#settingsEval').checked,
        shareBrilliant: handle.overlay.querySelector('#settingsShareBrilliant').checked,
      };
      if (rating !== oldRating) {
        next.ratingHistory = [...next.ratingHistory, { rating, ts: Date.now() }].slice(-40);
      }
      return next;
    });
    handle.close();
    refreshChrome();
    toast('Settings saved', 'Your next game will use the new calibration.', 'success');
    if (!['play'].includes(currentRoute)) renderRoute(currentRoute, {});
  });
  handle.overlay.querySelector('#resetProgress').addEventListener('click', async () => {
    const confirmed = await confirmDialog({
      title: 'Reset all progress?',
      body: 'Your rating, saved games, puzzle progress and daily streak will be erased from this browser. This cannot be undone.',
      confirmText: 'Erase everything',
      cancelText: 'Keep my progress',
      danger: true,
    });
    if (!confirmed) return;
    clearAllProgress();
    handle.close();
    refreshChrome();
    toast('Progress reset', 'A clean board. Start wherever you like.', 'info');
    renderRoute('home', {});
    setTimeout(onboarding, 350);
  });
}

function onboarding() {
  const profile = getProfile();
  if (profile.calibrated) return;
  const levels = [
    { rating: 600, label: 'Just starting', detail: 'Learn the patterns. No judgement.' },
    { rating: 900, label: 'Casual player', detail: 'Know the rules, want a real game.' },
    { rating: 1300, label: 'Club player', detail: 'Tactics, plans, and fewer gifts.' },
    { rating: 1750, label: 'Advanced', detail: 'Punish every loose move.' },
  ];
  let selected = 900;
  const handle = openOverlay(
    `<div class="onboarding">
      <div class="onboarding-art">
        <span class="onboarding-knight">${icon('sparkle', 28)}</span>
        <div class="onboarding-orbit orbit-a"></div>
        <div class="onboarding-orbit orbit-b"></div>
        <span class="onboarding-badge">!</span>
      </div>
      <span class="eyebrow">Welcome to Gambit</span>
      <h2>Let’s find your starting point.</h2>
      <p>Your bot will calibrate from here. You can change it any time — and it will keep adjusting to how you actually play.</p>
      <div class="field">
        <label for="onboardingName">What should we call you?</label>
        <input id="onboardingName" type="text" maxlength="28" placeholder="Your name" autocomplete="off" />
      </div>
      <div class="onboarding-levels" role="group" aria-label="Choose your starting level">
        ${levels
          .map(
            (level) => `<button class="level-option ${level.rating === selected ? 'is-selected' : ''}" data-rating="${level.rating}" type="button">
              <span class="level-rating">${level.rating}</span>
              <span class="level-copy"><strong>${level.label}</strong><small>${level.detail}</small></span>
              <span class="level-check">${icon('check', 15)}</span>
            </button>`,
          )
          .join('')}
      </div>
      <div class="modal-actions">
        <button class="btn btn-ghost" id="skipOnboarding" type="button">Calibrate later</button>
        <button class="btn btn-primary" id="finishOnboarding" type="button">Start training</button>
      </div>
      <p class="onboarding-footnote">No account, no upload, no sync. Everything stays in this browser on this device.</p>
    </div>`,
    {
      className: 'modal-onboarding',
      dismissible: false,
      labelledBy: 'onboardingTitle',
    },
  );
  if (!handle) return;
  for (const button of handle.overlay.querySelectorAll('.level-option')) {
    button.addEventListener('click', () => {
      selected = Number(button.dataset.rating);
      for (const option of handle.overlay.querySelectorAll('.level-option')) {
        option.classList.toggle('is-selected', option === button);
      }
    });
  }
  const finish = (calibrated) => {
    const name = handle.overlay.querySelector('#onboardingName').value.trim() || 'Guest player';
    updateProfile((next) => {
      next.name = name;
      next.rating = calibrated ? selected : 800;
      next.calibrated = true;
      next.ratingHistory = [{ rating: next.rating, ts: Date.now() }];
      return next;
    });
    handle.close();
    refreshChrome();
    toast(
      calibrated ? 'Calibrated' : 'Ready when you are',
      calibrated ? `${botForRating(selected).name} will start near ${selected} and adjust from there.` : 'You can set a starting rating in player settings.',
      'success',
    );
    renderRoute(currentRoute || 'home', {});
  };
  handle.overlay.querySelector('#finishOnboarding').addEventListener('click', () => finish(true));
  handle.overlay.querySelector('#skipOnboarding').addEventListener('click', () => finish(false));
}

async function pollEngine() {
  const status = await getEngineStatus();
  const pill = $('#enginePill');
  const text = $('#engineText');
  const ready = status?.engine?.ready;
  pill.classList.toggle('is-ready', Boolean(ready));
  pill.classList.toggle('is-error', Boolean(!ready && status?.engine?.error));
  text.textContent = ready ? (status.engine.name || 'Stockfish') : status?.engine?.error ? 'Engine offline' : 'Engine starting';
  pill.title = status?.engine?.error || (ready ? `${status.engine.name} · ${status.engine.threads} threads` : 'Waiting for Stockfish');
}

function bindChrome() {
  for (const button of $$('[data-route]')) {
    button.addEventListener('click', () => {
      primeAudio();
      playSound('click', getProfile().settings.sound);
      closeSidebar();
      appContext.navigate(button.dataset.route);
    });
  }
  for (const link of $$('[data-route-link]')) {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      closeSidebar();
      appContext.navigate(link.dataset.routeLink);
    });
  }
  $('#sidebarPlay').addEventListener('click', () => {
    primeAudio();
    closeSidebar();
    appContext.navigate('play', { quick: true });
  });
  $('#profileButton').addEventListener('click', openSettings);
  $('#topProfileButton').addEventListener('click', openSettings);
  $('#mobileMenu').addEventListener('click', openSidebar);
  $('#sidebarClose').addEventListener('click', closeSidebar);
  $('#sidebarScrim').addEventListener('click', closeSidebar);
  $('#streakPill').addEventListener('click', () => appContext.navigate('puzzles', { mode: 'regular' }));
  $('#soundToggle').addEventListener('click', () => {
    const profile = getProfile();
    const enabled = !profile.settings.sound;
    updateProfile((next) => ({ ...next, settings: { ...next.settings, sound: enabled } }));
    refreshChrome();
    if (enabled) playSound('notify', true);
    toast(enabled ? 'Sound on' : 'Sound off', '', 'info', 1800);
  });
  window.addEventListener('pointerdown', primeAudio, { once: true });
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target;
    if (target?.matches?.('input, textarea, select, [contenteditable="true"]')) return;
    if (event.key.toLowerCase() === 'p' && !$('.overlay')) {
      event.preventDefault();
      document.dispatchEvent(new CustomEvent('gambit:take-photo'));
    }
    if (event.key.toLowerCase() === 'q' && !$('.overlay')) {
      event.preventDefault();
      appContext.navigate('play', { quick: true });
    }
  });
  window.addEventListener('gambit:photos-changed', refreshChrome);
  window.addEventListener('beforeunload', (event) => {
    if (navigationGuard) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
}

function openSidebar() {
  $('#sidebar').classList.add('is-open');
  $('#sidebarScrim').hidden = false;
  requestAnimationFrame(() => $('#sidebarScrim').classList.add('is-visible'));
  document.body.classList.add('sidebar-open');
}

function closeSidebar() {
  $('#sidebar').classList.remove('is-open');
  $('#sidebarScrim').classList.remove('is-visible');
  setTimeout(() => {
    if (!$('#sidebar').classList.contains('is-open')) $('#sidebarScrim').hidden = true;
  }, 220);
  document.body.classList.remove('sidebar-open');
}

async function boot() {
  hydrateIcons();
  bindChrome();
  refreshChrome();
  if (!location.hash) history.replaceState(null, '', '#/home');
  currentRoute = parseRoute();
  await renderRoute(currentRoute, {});
  if (!getProfile().calibrated) setTimeout(onboarding, 380);
  await pollEngine();
  engineTimer = setInterval(pollEngine, 12000);
  window.addEventListener('hashchange', handleHashChange);
}

boot();