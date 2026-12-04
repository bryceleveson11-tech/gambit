import { $, esc, icon, initials, clamp, qualityBadge, QUALITY, QUALITY_ORDER } from './utils.js';

let toastId = 0;

export function toast(title, message = '', type = 'info', duration = 4200) {
  const root = $('#toastRoot');
  if (!root) return;
  const id = `toast-${++toastId}`;
  const iconName = type === 'success' ? 'check' : type === 'error' ? 'x' : type === 'quality' ? 'sparkle' : 'info';
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.id = id;
  el.innerHTML = `
    <span class="toast-icon">${icon(iconName, 18)}</span>
    <span class="toast-body">${title ? `<strong>${esc(title)}</strong>` : ''}${message ? `<span>${esc(message)}</span>` : ''}</span>
    <button class="toast-close" type="button" aria-label="Dismiss">${icon('close', 15)}</button>
  `;
  root.append(el);
  const dismiss = () => {
    el.classList.add('toast-out');
    setTimeout(() => el.remove(), 260);
  };
  el.querySelector('.toast-close').addEventListener('click', dismiss);
  setTimeout(dismiss, duration);
}

let activeOverlay = null;

export function openOverlay(content, options = {}) {
  const root = $('#modalRoot');
  if (!root) return null;
  if (activeOverlay) closeOverlay();
  const {
    className = '',
    dismissible = true,
    onClose = null,
    labelledBy = '',
    scroll = false,
  } = options;
  const overlay = document.createElement('div');
  overlay.className = `overlay ${scroll ? 'overlay-scroll' : ''}`;
  overlay.innerHTML = `
    <div class="modal ${className}" role="dialog" aria-modal="true" ${labelledBy ? `aria-labelledby="${esc(labelledBy)}"` : ''}>
      ${dismissible ? `<button class="modal-close icon-button" type="button" aria-label="Close">${icon('close', 20)}</button>` : ''}
      <div class="modal-content"></div>
    </div>
  `;
  overlay.querySelector('.modal-content').innerHTML = content;
  root.append(overlay);
  document.body.classList.add('has-overlay');
  requestAnimationFrame(() => overlay.classList.add('overlay-in'));

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKeyDown);
    overlay.classList.remove('overlay-in');
    overlay.classList.add('overlay-out');
    setTimeout(() => {
      overlay.remove();
      if (!root.children.length) document.body.classList.remove('has-overlay');
    }, 220);
    if (activeOverlay === overlay) activeOverlay = null;
    onClose?.();
  };
  const onKeyDown = (event) => {
    if (event.key === 'Escape' && dismissible) close();
  };
  document.addEventListener('keydown', onKeyDown);
  if (dismissible) {
    overlay.addEventListener('pointerdown', (event) => {
      if (event.target === overlay) close();
    });
    overlay.querySelector('.modal-close')?.addEventListener('click', close);
  }
  activeOverlay = overlay;
  return { overlay, close, modal: overlay.querySelector('.modal') };
}

export function closeOverlay() {
  if (!activeOverlay) return;
  activeOverlay.querySelector('.modal-close')?.click();
  activeOverlay = null;
}

export function confirmDialog({
  title,
  body,
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  danger = false,
} = {}) {
  return new Promise((resolve) => {
    let resolved = false;
    const finish = (value) => {
      if (resolved) return;
      resolved = true;
      handle.close();
      resolve(value);
    };
    const handle = openOverlay(
      `<div class="confirm-dialog">
        <span class="confirm-icon ${danger ? 'is-danger' : ''}">${icon(danger ? 'flag' : 'info', 24)}</span>
        <h2>${esc(title || 'Are you sure?')}</h2>
        <p>${esc(body || '')}</p>
        <div class="modal-actions">
          <button class="btn btn-ghost" data-confirm="cancel" type="button">${esc(cancelText)}</button>
          <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-confirm="ok" type="button">${esc(confirmText)}</button>
        </div>
      </div>`,
      {
        className: 'modal-small',
        onClose: () => {
          if (!resolved) {
            resolved = true;
            resolve(false);
          }
        },
      },
    );
    handle.overlay.querySelector('[data-confirm="cancel"]').addEventListener('click', () => finish(false));
    handle.overlay.querySelector('[data-confirm="ok"]').addEventListener('click', () => finish(true));
  });
}

const BOT_PALETTES = [
  { bg: 'linear-gradient(135deg,#b8df7f,#78b94f)', face: '#f6f8ed', eye: '#2f4a22', accent: '#5e913b', ring: '#d9f0b9' },
  { bg: 'linear-gradient(135deg,#83d6cc,#3aa9a0)', face: '#f2fbf8', eye: '#184c48', accent: '#238078', ring: '#c2f2ec' },
  { bg: 'linear-gradient(135deg,#e9c66c,#c58f2e)', face: '#fff9eb', eye: '#4b3610', accent: '#9b6b17', ring: '#f8e7b4' },
  { bg: 'linear-gradient(135deg,#c5a1e8,#8e66c2)', face: '#faf6ff', eye: '#3a2455', accent: '#7045a6', ring: '#e7d5f9' },
  { bg: 'linear-gradient(135deg,#f49b84,#db6859)', face: '#fff5f2', eye: '#54251f', accent: '#a94336', ring: '#fbd2c9' },
  { bg: 'linear-gradient(135deg,#8fa9c7,#536d8f)', face: '#f2f6fb', eye: '#1c2c3e', accent: '#3c516b', ring: '#d3dfed' },
];

function botImageSource(source) {
  const value = String(source || '');
  // The static Pages build lives under /gambit/, so a stored root-relative
  // path would escape the app. Normalizing keeps saved games portable.
  return value.startsWith('/') ? value.slice(1) : value;
}

export function botAvatar(bot, { size = 'md', status = false, className = '' } = {}) {
  const variant = clamp(Number(bot?.variant) || 1, 1, 6);
  const palette = BOT_PALETTES[variant - 1];
  const avatarBg = bot?.avatarBg || palette.bg;
  const happy = variant % 3 === 1;
  const visor = variant % 3 === 2;
  const eyes = happy
    ? `<path d="M31 50c3-4 7-4 10 0" /><path d="M59 50c3-4 7-4 10 0" />`
    : visor
      ? `<rect x="27" y="44" width="16" height="10" rx="5" fill="${palette.eye}"/><rect x="57" y="44" width="16" height="10" rx="5" fill="${palette.eye}"/><rect x="31" y="47" width="4" height="4" rx="2" fill="#fff" opacity=".8"/><rect x="61" y="47" width="4" height="4" rx="2" fill="#fff" opacity=".8"/>`
      : `<circle cx="37" cy="49" r="4.5" fill="${palette.eye}"/><circle cx="63" cy="49" r="4.5" fill="${palette.eye}"/><circle cx="38.5" cy="47.5" r="1.4" fill="#fff"/><circle cx="64.5" cy="47.5" r="1.4" fill="#fff"/>`;
  const mouth = variant === 5
    ? `<path d="M42 62h16" />`
    : variant === 6
      ? `<path d="M43 63h14"/><path d="M46 59v5"/><path d="M51 59v5"/><path d="M56 59v5"/>`
      : `<path d="M43 61c4 5 10 5 14 0" />`;
  const antenna = variant === 4 || variant === 6
    ? `<path d="M50 22V12"/><circle cx="50" cy="9" r="3.5" fill="${palette.accent}"/>`
    : variant === 2
      ? `<path d="M27 25 20 18"/><path d="M73 25 80 18"/><circle cx="18" cy="16" r="2.5" fill="${palette.accent}"/><circle cx="82" cy="16" r="2.5" fill="${palette.accent}"/>`
      : '';
  const portrait = bot?.image
    ? `<img class="bot-avatar-image" src="${esc(botImageSource(bot.image))}" alt="" draggable="false" />`
    : `<svg viewBox="0 0 100 100" role="img" aria-hidden="true">
        <circle cx="50" cy="50" r="47" fill="rgba(255,255,255,.16)"/>
        ${antenna}
        <rect x="18" y="32" width="64" height="53" rx="21" fill="var(--bot-face)" stroke="rgba(31,39,32,.16)" stroke-width="2"/>
        <rect x="19" y="31" width="17" height="13" rx="6" fill="var(--bot-accent)" opacity=".18"/>
        <rect x="64" y="31" width="17" height="13" rx="6" fill="var(--bot-accent)" opacity=".18"/>
        <g fill="none" stroke="var(--bot-eye)" stroke-width="3.2" stroke-linecap="round">${eyes}${mouth}</g>
        <circle cx="31" cy="45" r="2" fill="var(--bot-accent)" opacity=".3"/>
        <circle cx="69" cy="45" r="2" fill="var(--bot-accent)" opacity=".3"/>
      </svg>`;
  return `
    <span class="bot-avatar bot-avatar-${size} ${className}" style="--bot-bg:${avatarBg};--bot-face:${palette.face};--bot-eye:${palette.eye};--bot-accent:${palette.accent};--bot-ring:${palette.ring}" aria-label="${esc(bot?.name || 'Bot')}">
      ${portrait}
      ${status ? '<span class="avatar-status" aria-hidden="true"></span>' : ''}
    </span>
  `;
}

export function userAvatar(name, { size = 'md', className = '' } = {}) {
  const text = initials(name);
  let hash = 0;
  const value = String(name || 'Guest');
  for (let i = 0; i < value.length; i += 1) hash = (hash * 31 + value.charCodeAt(i)) % 360;
  const hue = 92 + (hash % 150);
  return `<span class="avatar avatar-${size} avatar-user ${className}" style="--avatar-hue:${hue}" aria-label="${esc(name || 'Guest')}">${esc(text)}</span>`;
}

export function sparkline(history = [], { width = 240, height = 64, color = '#6a9f4d', fill = true } = {}) {
  const values = history.length ? history.map((point) => point.rating ?? point) : [800, 800];
  const min = Math.min(...values) - 20;
  const max = Math.max(...values) + 20;
  const range = Math.max(40, max - min);
  const points = values.map((value, index) => {
    const x = values.length === 1 ? width / 2 : (index / (values.length - 1)) * (width - 8) + 4;
    const y = height - 8 - ((value - min) / range) * (height - 16);
    return { x, y };
  });
  const path = points.map((p, index) => `${index ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const area = `${path} L${points[points.length - 1].x},${height} L${points[0].x},${height} Z`;
  const id = `spark-${Math.random().toString(36).slice(2, 8)}`;
  return `
    <svg class="sparkline" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${color}" stop-opacity=".28"/>
          <stop offset="100%" stop-color="${color}" stop-opacity="0"/>
        </linearGradient>
      </defs>
      ${fill ? `<path d="${area}" fill="url(#${id})"/>` : ''}
      <path d="${path}" fill="none" stroke="${color}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="${points[points.length - 1].x}" cy="${points[points.length - 1].y}" r="3.4" fill="${color}" stroke="#fff" stroke-width="1.5"/>
    </svg>
  `;
}

export function setButtonLoading(button, loading, label = 'Working…') {
  if (!button) return;
  if (loading) {
    button.dataset.originalHtml = button.innerHTML;
    button.disabled = true;
    button.classList.add('is-loading');
    button.innerHTML = `<span class="spinner"></span><span>${esc(label)}</span>`;
  } else {
    button.disabled = false;
    button.classList.remove('is-loading');
    if (button.dataset.originalHtml) {
      button.innerHTML = button.dataset.originalHtml;
      delete button.dataset.originalHtml;
    }
  }
}

export function difficultyLabel(rating) {
  if (rating < 750) return 'Beginner';
  if (rating < 1100) return 'Improving';
  if (rating < 1450) return 'Club player';
  if (rating < 1800) return 'Advanced';
  if (rating < 2200) return 'Expert';
  return 'Engine';
}

export function resultLabel(result) {
  if (result === 'win') return 'Victory';
  if (result === 'loss') return 'Defeat';
  if (result === 'draw') return 'Draw';
  return 'Game';
}

export function resultTone(result) {
  if (result === 'win') return 'good';
  if (result === 'loss') return 'bad';
  return 'neutral';
}

export function showQualityKey() {
  const rows = QUALITY_ORDER.map(
    (label) => `<div class="quality-key-row">
      ${qualityBadge(label, { size: 'md' })}
      <div><strong>${esc(QUALITY[label].name)}</strong><span>${esc(QUALITY[label].description)}</span></div>
    </div>`,
  ).join('');
  openOverlay(
    `<div class="quality-key-dialog">
      <span class="eyebrow">Move review</span>
      <h2 id="qualityKeyTitle">Chess.com move icons</h2>
      <p>Every move gets a verdict. The same icon appears on the moved piece, in the move list, and in the game review.</p>
      <div class="quality-key-grid">${rows}</div>
      <div class="modal-actions"><button class="btn btn-primary" data-quality-key-close type="button">Got it</button></div>
    </div>`,
    { className: 'modal-quality-key', labelledBy: 'qualityKeyTitle' },
  );
  const button = document.querySelector('[data-quality-key-close]');
  if (button) button.addEventListener('click', () => {
    button.closest('.overlay')?.querySelector('.modal-close')?.click();
  });
}
