import { $, $$, esc, icon, hydrateIcons } from '../utils.js';
import { toast, confirmDialog, openOverlay } from '../ui.js';
import { playSound } from '../sound.js';
import { getProfile } from '../store.js';
import { captureBoardPhoto, addPhoto } from '../photos.js';
import {
  CustomGame,
  createEmptyBoard,
  createStandardBoard,
  cloneBoard,
  squareName,
  squareIndex,
  oppositeColor,
  validatePosition,
  chooseBotMove,
} from '../custom-engine.js';

const PIECES_KEY = 'gambit.customPieces.v1';
const LOADOUTS_KEY = 'gambit.customLoadouts.v1';
const SPRITE_SIZE = 192;
const PATTERN_RANGE = 7;
const MAX_PIECES = 20;

function readJson(key, fallback) {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || 'null');
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    toast('Could not save', 'Local storage is full. Try a smaller sprite.', 'error', 6000);
    return false;
  }
}

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function fileLetter(index) {
  return squareName(index)[0];
}

function squareColorClass(index) {
  const file = index % 8;
  const rank = Math.floor(index / 8);
  return (file + rank) % 2 === 0 ? 'dark' : 'light';
}

function orderedSquares(orientation = 'w') {
  const rows = [];
  if (orientation === 'b') {
    for (let rank = 0; rank < 8; rank += 1) {
      for (let file = 7; file >= 0; file -= 1) rows.push(rank * 8 + file);
    }
  } else {
    for (let rank = 7; rank >= 0; rank -= 1) {
      for (let file = 0; file < 8; file += 1) rows.push(rank * 8 + file);
    }
  }
  return rows;
}

function standardPieceSource(piece) {
  return `/pieces/neo/${piece.color}${piece.type}.png`;
}

function pieceSource(piece, definitions) {
  if (!piece) return '';
  if (piece.type !== 'c') return standardPieceSource(piece);
  const def = definitions[piece.customId];
  if (!def) return '';
  return piece.color === 'w' ? def.lightSprite : def.darkSprite;
}

function pieceName(piece, definitions) {
  if (!piece) return '';
  if (piece.type === 'c') return definitions[piece.customId]?.name || 'Custom piece';
  return { p: 'Pawn', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen', k: 'King' }[piece.type] || 'Piece';
}

function pieceImageHTML(piece, definitions, extraClass = '') {
  if (!piece) return '';
  const source = pieceSource(piece, definitions);
  if (!source) return `<span class="custom-missing-piece ${extraClass}">?</span>`;
  return `<img class="piece ${extraClass}" src="${esc(source)}" alt="${esc(pieceName(piece, definitions))}" draggable="false" />`;
}

function boardHTML(board, definitions, options = {}) {
  const {
    orientation = 'w',
    selected = null,
    targets = new Map(),
    lastMove = null,
    checkSquare = -1,
    matingSquares = null,
    id = '',
  } = options;
  const order = orderedSquares(orientation);
  const squares = order.map((index) => {
    const file = index % 8;
    const rank = Math.floor(index / 8);
    const piece = board[index];
    const classes = ['sq', squareColorClass(index)];
    if (selected === index) classes.push('selected');
    if (lastMove && (lastMove.from === index || lastMove.to === index)) classes.push('last-move');
    if (checkSquare === index) classes.push('in-check');
    if (matingSquares?.has?.(index)) classes.push('is-mating');
    if (targets.has(index)) {
      classes.push('legal-move');
      if (targets.get(index).captured) classes.push('legal-capture');
    }
    const displayBottom = orientation === 'w' ? rank === 0 : rank === 7;
    const displayLeft = orientation === 'w' ? file === 0 : file === 7;
    return `<button class="${classes.join(' ')}" type="button" data-square="${squareName(index)}" aria-label="${squareName(index)}">
      ${pieceImageHTML(piece, definitions)}
      ${displayBottom ? `<span class="coord coord-file">${fileLetter(index)}</span>` : ''}
      ${displayLeft ? `<span class="coord coord-rank">${rank + 1}</span>` : ''}
    </button>`;
  }).join('');
  return `<div class="board-squares custom-squares" ${id ? `id="${id}"` : ''}>${squares}</div>`;
}

function patternKey(dx, dy) {
  return `${dx},${dy}`;
}

function patternFromSet(pattern) {
  return [...pattern].map((entry) => entry.split(',').map(Number));
}

function patternPreset(name) {
  const set = new Set();
  const add = (dx, dy) => set.add(patternKey(dx, dy));
  if (name === 'king') {
    for (const [dx, dy] of [[-1,-1],[0,-1],[1,-1],[-1,0],[1,0],[-1,1],[0,1],[1,1]]) add(dx, dy);
  } else if (name === 'knight') {
    for (const [dx, dy] of [[1,2],[2,1],[2,-1],[1,-2],[-1,-2],[-2,-1],[-2,1],[-1,2]]) add(dx, dy);
  } else if (name === 'rook') {
    for (let n = 1; n <= PATTERN_RANGE; n += 1) {
      add(n, 0); add(-n, 0); add(0, n); add(0, -n);
    }
  } else if (name === 'bishop') {
    for (let n = 1; n <= PATTERN_RANGE; n += 1) {
      add(n, n); add(n, -n); add(-n, n); add(-n, -n);
    }
  } else if (name === 'queen') {
    for (let n = 1; n <= PATTERN_RANGE; n += 1) {
      add(n, 0); add(-n, 0); add(0, n); add(0, -n);
      add(n, n); add(n, -n); add(-n, n); add(-n, -n);
    }
  }
  return set;
}

function patternGridHTML(pattern) {
  const cells = [];
  for (let dy = PATTERN_RANGE; dy >= -PATTERN_RANGE; dy -= 1) {
    for (let dx = -PATTERN_RANGE; dx <= PATTERN_RANGE; dx += 1) {
      if (!dx && !dy) {
        cells.push('<span class="pattern-cell pattern-origin" aria-label="Piece origin">●</span>');
      } else {
        const active = pattern.has(patternKey(dx, dy));
        cells.push(`<button class="pattern-cell ${active ? 'is-active' : ''}" type="button" data-dx="${dx}" data-dy="${dy}" aria-label="${dx},${dy}"></button>`);
      }
    }
  }
  return cells.join('');
}

function spriteStatus(meta) {
  if (!meta) return 'No image uploaded';
  if (meta.saved) return 'Saved sprite — upload a new file to resize';
  const original = `${meta.original.width}×${meta.original.height}`;
  const rendered = `${meta.rendered.width}×${meta.rendered.height}`;
  let status;
  if (meta.enlarged) status = `${original} → enlarged to ${rendered}`;
  else if (meta.shrunk) status = `${original} → shrunk to ${rendered}`;
  else status = `${original} → kept at ${rendered}`;
  if (meta.backgroundRemoved) status += ' · background removed';
  return status;
}

function removeBackground(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const width = canvas.width;
  const height = canvas.height;
  const image = ctx.getImageData(0, 0, width, height);
  const pixels = image.data;
  const bucketSize = 16;
  const buckets = new Map();
  const sampleBorder = (x, y) => {
    const offset = (y * width + x) * 4;
    if (pixels[offset + 3] < 18) return;
    const r = pixels[offset];
    const g = pixels[offset + 1];
    const b = pixels[offset + 2];
    const key = `${Math.floor(r / bucketSize)},${Math.floor(g / bucketSize)},${Math.floor(b / bucketSize)}`;
    const bucket = buckets.get(key) || { count: 0, r: 0, g: 0, b: 0 };
    bucket.count += 1;
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    buckets.set(key, bucket);
  };
  for (let x = 0; x < width; x += 1) {
    sampleBorder(x, 0);
    sampleBorder(x, height - 1);
  }
  for (let y = 1; y < height - 1; y += 1) {
    sampleBorder(0, y);
    sampleBorder(width - 1, y);
  }
  let total = 0;
  let dominant = null;
  for (const bucket of buckets.values()) {
    total += bucket.count;
    if (!dominant || bucket.count > dominant.count) dominant = bucket;
  }
  if (!dominant || total === 0 || dominant.count / total < 0.16) {
    return { removed: false, color: null };
  }
  const bg = {
    r: dominant.r / dominant.count,
    g: dominant.g / dominant.count,
    b: dominant.b / dominant.count,
  };
  const tolerance = 44;
  const toleranceSq = tolerance * tolerance;
  const close = (offset) => {
    const dr = pixels[offset] - bg.r;
    const dg = pixels[offset + 1] - bg.g;
    const db = pixels[offset + 2] - bg.b;
    return dr * dr + dg * dg + db * db <= toleranceSq;
  };
  const visited = new Uint8Array(width * height);
  const queue = [];
  let removed = 0;
  const enqueue = (x, y) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const index = y * width + x;
    if (visited[index]) return;
    const offset = index * 4;
    if (pixels[offset + 3] === 0) {
      visited[index] = 1;
      queue.push(index);
      return;
    }
    if (!close(offset)) return;
    visited[index] = 1;
    pixels[offset + 3] = 0;
    removed += 1;
    queue.push(index);
  };
  for (let x = 0; x < width; x += 1) {
    enqueue(x, 0);
    enqueue(x, height - 1);
  }
  for (let y = 1; y < height - 1; y += 1) {
    enqueue(0, y);
    enqueue(width - 1, y);
  }
  for (let head = 0; head < queue.length; head += 1) {
    const index = queue[head];
    const x = index % width;
    const y = Math.floor(index / width);
    enqueue(x + 1, y);
    enqueue(x - 1, y);
    enqueue(x, y + 1);
    enqueue(x, y - 1);
  }
  if (!removed) return { removed: false, color: bg };
  ctx.putImageData(image, 0, 0);
  return { removed: true, color: bg };
}

async function processSprite(file, enlarge, removeBg) {
  if (!file || !file.type.startsWith('image/')) throw new Error('Choose an image file.');
  if (file.size > 20 * 1024 * 1024) throw new Error('That image is larger than 20 MB.');
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('That image could not be read.'));
      img.src = objectUrl;
    });
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (!width || !height) throw new Error('That image has no readable dimensions.');

    // Remove the background before downscaling. A 1024px working canvas keeps
    // huge uploads responsive while preserving enough edge detail.
    let source = image;
    let background = { removed: false };
    if (removeBg) {
      const workScale = Math.min(1, 1024 / width, 1024 / height);
      const workWidth = Math.max(1, Math.round(width * workScale));
      const workHeight = Math.max(1, Math.round(height * workScale));
      const work = document.createElement('canvas');
      work.width = workWidth;
      work.height = workHeight;
      work.getContext('2d').drawImage(image, 0, 0, workWidth, workHeight);
      background = removeBackground(work);
      source = work;
    }

    const max = SPRITE_SIZE;
    let scale = Math.min(1, max / width, max / height);
    if (enlarge && width < max && height < max) {
      scale = Math.min(max / width, max / height);
    }
    const renderedWidth = Math.max(1, Math.round(width * scale));
    const renderedHeight = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = max;
    canvas.height = max;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, max, max);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      source,
      Math.round((max - renderedWidth) / 2),
      Math.round((max - renderedHeight) / 2),
      renderedWidth,
      renderedHeight,
    );
    return {
      dataUrl: canvas.toDataURL('image/png'),
      original: { width, height },
      rendered: { width: renderedWidth, height: renderedHeight },
      enlarged: scale > 1,
      shrunk: scale < 1,
      backgroundRemoved: background.removed,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function mountCustom(root) {
  let mode = 'setup';
  let board = createStandardBoard();
  let turn = 'w';
  let playerColor = 'w';
  let opponent = 'bot';
  let paletteColor = 'w';
  let palette = { type: 'q', customId: null };
  let eraser = false;
  let setupError = '';
  let mateHighlight = null;
  let matePromptOpen = false;
  let loadoutName = '';
  let activeLoadoutId = null;
  let game = null;
  let matchStartBoard = null;
  let matchStartTurn = 'w';
  let selected = null;
  let legalTargets = new Map();
  let botThinking = false;
  let botTimer = null;
  let gameOverAnnounced = false;
  let checkTimer = null;
  let customPieces = readJson(PIECES_KEY, []);
  if (!Array.isArray(customPieces)) customPieces = [];
  let loadouts = readJson(LOADOUTS_KEY, []);
  if (!Array.isArray(loadouts)) loadouts = [];

  const definitions = () => Object.fromEntries(customPieces.map((piece) => [piece.id, piece]));

  function clearMateHighlight() {
    mateHighlight = null;
  }

  function soundEnabled() {
    return getProfile().settings.sound;
  }

  function saveCustomPieces() {
    if (!writeJson(PIECES_KEY, customPieces)) return false;
    return true;
  }

  function saveLoadouts() {
    return writeJson(LOADOUTS_KEY, loadouts);
  }

  function selectedLoadout() {
    const select = $('#savedLoadouts', root);
    const id = select?.value;
    return loadouts.find((entry) => entry.id === id) || null;
  }

  function applyPreset(name) {
    if (name === 'standard') {
      board = createStandardBoard();
    } else if (name === 'clear') {
      board = createEmptyBoard();
    } else if (name === 'kings') {
      board = createEmptyBoard();
      board[squareIndex('e1')] = { color: 'w', type: 'k' };
      board[squareIndex('e8')] = { color: 'b', type: 'k' };
    } else if (name === 'queens') {
      board = createEmptyBoard();
      board[squareIndex('e1')] = { color: 'w', type: 'k' };
      board[squareIndex('e8')] = { color: 'b', type: 'k' };
      for (const square of ['d1', 'f1']) board[squareIndex(square)] = { color: 'w', type: 'q' };
      for (const square of ['d8', 'f8']) board[squareIndex(square)] = { color: 'b', type: 'q' };
    } else if (name === 'queenarmy') {
      board = createEmptyBoard();
      board[squareIndex('e1')] = { color: 'w', type: 'k' };
      board[squareIndex('e8')] = { color: 'b', type: 'k' };
      for (let file = 0; file < 8; file += 1) {
        for (const rank of [0, 1, 6, 7]) {
          const index = rank * 8 + file;
          if (!board[index]) board[index] = { color: rank < 2 ? 'w' : 'b', type: 'q' };
        }
      }
    } else if (name === 'pawns') {
      board = createEmptyBoard();
      board[squareIndex('e1')] = { color: 'w', type: 'k' };
      board[squareIndex('e8')] = { color: 'b', type: 'k' };
      for (let file = 0; file < 8; file += 1) {
        board[8 + file] = { color: 'w', type: 'p' };
        board[48 + file] = { color: 'b', type: 'p' };
      }
    }
    setupError = '';
    clearMateHighlight();
    renderSetup();
  }

  function renderPalette() {
    const standard = ['k', 'q', 'r', 'b', 'n', 'p'];
    const custom = customPieces;
    const standardButtons = standard.map((type) => {
      const selectedPalette = !eraser && palette.type === type && !palette.customId;
      return `<button class="palette-piece ${selectedPalette ? 'is-selected' : ''}" type="button" data-palette-type="${type}" aria-label="${esc(type)}">
        <img src="/pieces/neo/${paletteColor}${type}.png" alt="" />
      </button>`;
    }).join('');
    const customButtons = custom.map((def) => {
      const selectedPalette = !eraser && palette.type === 'c' && palette.customId === def.id;
      const source = paletteColor === 'w' ? def.lightSprite : def.darkSprite;
      return `<button class="palette-piece ${selectedPalette ? 'is-selected' : ''}" type="button" data-palette-custom="${esc(def.id)}" title="${esc(def.name)}" aria-label="${esc(def.name)}">
        <img src="${esc(source)}" alt="" />
      </button>`;
    }).join('');
    return `<div class="palette-tabs" role="tablist" aria-label="Palette color">
      <button class="${paletteColor === 'w' ? 'is-active' : ''}" type="button" data-palette-color="w">White</button>
      <button class="${paletteColor === 'b' ? 'is-active' : ''}" type="button" data-palette-color="b">Black</button>
    </div>
    <div class="palette-grid">${standardButtons}${customButtons}</div>
    <button class="palette-eraser ${eraser ? 'is-selected' : ''}" type="button" data-eraser="true">${icon('x', 15)} Remove piece</button>
    <p class="custom-hint">Pick a piece, then click the board. Right-click a square to clear it.</p>`;
  }

  function customPiecesHTML() {
    if (!customPieces.length) {
      return `<div class="custom-piece-empty">No custom pieces yet. Invent one with its own sprites and movement.</div>`;
    }
    return customPieces.map((def) => `
      <div class="custom-piece-row">
        <div class="custom-piece-thumbs">
          <img src="${esc(def.lightSprite)}" alt="" />
          <img src="${esc(def.darkSprite)}" alt="" />
        </div>
        <div class="custom-piece-row-copy">
          <strong>${esc(def.name)}</strong>
          <span>${def.pattern.length} attack square${def.pattern.length === 1 ? '' : 's'} · ${def.canJump ? 'jumps' : 'slides'}${def.canPromote ? ' · promotion option' : ''}</span>
        </div>
        <button class="icon-button" type="button" data-edit-piece="${esc(def.id)}" aria-label="Edit ${esc(def.name)}">${icon('settings', 15)}</button>
        <button class="icon-button danger-icon" type="button" data-delete-piece="${esc(def.id)}" aria-label="Delete ${esc(def.name)}">${icon('trash', 15)}</button>
      </div>`).join('');
  }

  function renderSetup() {
    mode = 'setup';
    if (botTimer) clearTimeout(botTimer);
    if (checkTimer) clearTimeout(checkTimer);
    botTimer = null;
    botThinking = false;
    gameOverAnnounced = false;
    const defs = definitions();
    root.innerHTML = `
      <div class="custom-view">
        <div class="custom-hero">
          <div>
            <span class="eyebrow">Custom games</span>
            <h2>Build the board you want to play.</h2>
            <p>Place any pieces, invent new ones, and start a match. A side with a king can be checkmated; a side without one loses when its last piece is captured.</p>
          </div>
          <span class="custom-rule-badge">${icon('palette', 15)} Custom rules</span>
        </div>
        <div class="custom-layout">
          <section class="custom-board-column">
            <div class="card custom-board-card">
              <div class="custom-board-head">
                <div>
                  <span class="eyebrow">Board editor</span>
                  <h3>${loadoutName ? esc(loadoutName) : 'Untitled loadout'}</h3>
                </div>
                <div class="editor-presets">
                  <button type="button" data-preset="standard">Standard</button>
                  <button type="button" data-preset="kings">Kings</button>
                  <button type="button" data-preset="queens">Queen duel</button>
                  <button type="button" data-preset="queenarmy">Queen army</button>
                  <button type="button" data-preset="pawns">Pawn storm</button>
                  <button type="button" data-preset="clear">Clear</button>
                </div>
              </div>
              <div class="board-frame custom-editor-frame">
                <div class="board-surface">
                  ${boardHTML(board, defs, {
                    id: 'customEditorBoard',
                    matingSquares: mateHighlight?.squares || null,
                    checkSquare: mateHighlight?.kingIndex ?? -1,
                  })}
                </div>
              </div>
              <div class="custom-board-footer">
                <span>${icon('info', 13)} ${mateHighlight ? 'The pieces delivering checkmate are highlighted in red.' : 'Click a palette piece, then place it. Right-click removes.'}</span>
                <span>${board.filter(Boolean).length} pieces</span>
              </div>
            </div>
          </section>

          <aside class="custom-side">
            <section class="card custom-palette-card">
              <div class="card-heading-row"><div><span class="eyebrow">Piece palette</span><h3>Choose a piece</h3></div></div>
              ${renderPalette()}
            </section>

            <section class="card custom-settings-card">
              <div class="card-heading-row"><div><span class="eyebrow">Match settings</span><h3>Start the custom game</h3></div></div>
              <div class="custom-field-grid">
                <label class="field"><span>Side to move</span>
                  <select id="customTurn"><option value="w" ${turn === 'w' ? 'selected' : ''}>White</option><option value="b" ${turn === 'b' ? 'selected' : ''}>Black</option></select>
                </label>
                <label class="field"><span>You play</span>
                  <select id="customPlayerColor"><option value="w" ${playerColor === 'w' ? 'selected' : ''}>White</option><option value="b" ${playerColor === 'b' ? 'selected' : ''}>Black</option></select>
                </label>
              </div>
              <label class="field"><span>Opponent</span>
                <select id="customOpponent">
                  <option value="bot" ${opponent === 'bot' ? 'selected' : ''}>Simple bot</option>
                  <option value="local" ${opponent === 'local' ? 'selected' : ''}>Local two-player</option>
                </select>
              </label>
              <div class="custom-loadout-save">
                <label class="field"><span>Loadout name</span><input id="customLoadoutName" type="text" maxlength="60" value="${esc(loadoutName)}" placeholder="e.g. Queen storm" /></label>
                <button class="btn btn-secondary btn-sm" id="saveLoadout" type="button">Save</button>
              </div>
              <div class="custom-loadout-load">
                <select id="savedLoadouts" aria-label="Saved loadouts">
                  <option value="">Saved loadouts…</option>
                  ${loadouts.map((entry) => `<option value="${esc(entry.id)}" ${entry.id === activeLoadoutId ? 'selected' : ''}>${esc(entry.name)}</option>`).join('')}
                </select>
                <button class="btn btn-ghost btn-sm" id="loadLoadout" type="button">Load</button>
                <button class="icon-button danger-icon" id="deleteLoadout" type="button" aria-label="Delete saved loadout">${icon('trash', 15)}</button>
              </div>
              <div class="import-error" id="customSetupError" ${setupError ? '' : 'hidden'}>${esc(setupError)}</div>
              <button class="btn btn-primary btn-full" id="startCustomMatch" type="button">${icon('swords', 16)} Start custom match</button>
              <p class="custom-hint">Custom matches use simplified rules: no castling or en passant. Pawns promote to a queen or any custom piece with its pawn-promotion option enabled. A kingless side is never in check and loses when its last piece is captured. Stockfish review is not available for custom pieces. Custom pieces and loadouts stay in this browser on this device.</p>
            </section>

            <section class="card custom-pieces-card">
              <div class="card-heading-row">
                <div><span class="eyebrow">Your pieces</span><h3>Custom pieces</h3></div>
                <button class="btn btn-ghost btn-sm" id="newCustomPiece" type="button">${icon('palette', 15)} New piece</button>
              </div>
              <div class="custom-piece-list">${customPiecesHTML()}</div>
            </section>
          </aside>
        </div>
      </div>`;
    hydrateIcons(root);
    bindSetup();
  }

  function bindSetup() {
    $('#customEditorBoard', root)?.addEventListener('click', (event) => {
      const square = event.target.closest?.('[data-square]');
      if (!square) return;
      const index = squareIndex(square.dataset.square);
      if (index < 0) return;
      clearMateHighlight();
      if (eraser) board[index] = null;
      else board[index] = { color: paletteColor, type: palette.type, ...(palette.customId ? { customId: palette.customId } : {}) };
      setupError = '';
      renderSetup();
    });
    $('#customEditorBoard', root)?.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      const square = event.target.closest?.('[data-square]');
      if (!square) return;
      const index = squareIndex(square.dataset.square);
      if (index >= 0) board[index] = null;
      setupError = '';
      clearMateHighlight();
      renderSetup();
    });
    for (const button of $$('[data-palette-color]', root)) {
      button.addEventListener('click', () => {
        paletteColor = button.dataset.paletteColor === 'b' ? 'b' : 'w';
        renderSetup();
      });
    }
    for (const button of $$('[data-palette-type]', root)) {
      button.addEventListener('click', () => {
        palette = { type: button.dataset.paletteType, customId: null };
        eraser = false;
        renderSetup();
      });
    }
    for (const button of $$('[data-palette-custom]', root)) {
      button.addEventListener('click', () => {
        palette = { type: 'c', customId: button.dataset.paletteCustom };
        eraser = false;
        renderSetup();
      });
    }
    $('[data-eraser="true"]', root)?.addEventListener('click', () => {
      eraser = true;
      renderSetup();
    });
    for (const button of $$('[data-preset]', root)) {
      button.addEventListener('click', () => applyPreset(button.dataset.preset));
    }
    $('#customTurn', root)?.addEventListener('change', (event) => {
      turn = event.target.value === 'b' ? 'b' : 'w';
      clearMateHighlight();
      setupError = '';
      renderSetup();
    });
    $('#customPlayerColor', root)?.addEventListener('change', (event) => {
      playerColor = event.target.value === 'b' ? 'b' : 'w';
    });
    $('#customOpponent', root)?.addEventListener('change', (event) => {
      opponent = event.target.value === 'local' ? 'local' : 'bot';
    });
    $('#customLoadoutName', root)?.addEventListener('input', (event) => {
      loadoutName = event.target.value;
    });
    $('#saveLoadout', root)?.addEventListener('click', saveCurrentLoadout);
    $('#loadLoadout', root)?.addEventListener('click', loadSelectedLoadout);
    $('#deleteLoadout', root)?.addEventListener('click', deleteSelectedLoadout);
    $('#startCustomMatch', root)?.addEventListener('click', startMatch);
    $('#newCustomPiece', root)?.addEventListener('click', () => openPieceEditor(null));
    for (const button of $$('[data-edit-piece]', root)) {
      button.addEventListener('click', () => {
        const def = customPieces.find((entry) => entry.id === button.dataset.editPiece);
        if (def) openPieceEditor(def);
      });
    }
    for (const button of $$('[data-delete-piece]', root)) {
      button.addEventListener('click', () => deleteCustomPiece(button.dataset.deletePiece));
    }
  }

  function saveCurrentLoadout() {
    const name = loadoutName.trim() || 'Untitled loadout';
    loadoutName = name;
    const entry = {
      id: activeLoadoutId || uid('loadout'),
      name,
      board: cloneBoard(board),
      turn,
      playerColor,
      opponent,
      updatedAt: Date.now(),
    };
    const existingIndex = loadouts.findIndex((item) => item.id === entry.id);
    if (existingIndex >= 0) loadouts[existingIndex] = entry;
    else loadouts.unshift(entry);
    if (!saveLoadouts()) return;
    activeLoadoutId = entry.id;
    toast('Loadout saved', name, 'success', 3000);
    renderSetup();
  }

  function loadSelectedLoadout() {
    const entry = selectedLoadout();
    if (!entry) {
      toast('Choose a loadout', 'Pick a saved loadout first.', 'info', 2500);
      return;
    }
    board = cloneBoard(entry.board || createEmptyBoard());
    turn = entry.turn === 'b' ? 'b' : 'w';
    playerColor = entry.playerColor === 'b' ? 'b' : 'w';
    opponent = entry.opponent === 'local' ? 'local' : 'bot';
    loadoutName = entry.name || '';
    activeLoadoutId = entry.id;
    setupError = '';
    clearMateHighlight();
    renderSetup();
  }

  async function deleteSelectedLoadout() {
    const entry = selectedLoadout();
    if (!entry) {
      toast('Choose a loadout', 'Pick a saved loadout first.', 'info', 2500);
      return;
    }
    const confirmed = await confirmDialog({
      title: 'Delete this loadout?',
      body: `“${entry.name}” will be removed from your saved loadouts.`,
      confirmText: 'Delete',
      danger: true,
    });
    if (!confirmed) return;
    loadouts = loadouts.filter((item) => item.id !== entry.id);
    if (activeLoadoutId === entry.id) activeLoadoutId = null;
    saveLoadouts();
    renderSetup();
  }

  async function deleteCustomPiece(id) {
    const def = customPieces.find((entry) => entry.id === id);
    if (!def) return;
    const confirmed = await confirmDialog({
      title: `Delete “${def.name}”?`,
      body: 'Any placed copies will be removed from the current board. Saved loadouts may still reference it.',
      confirmText: 'Delete piece',
      danger: true,
    });
    if (!confirmed) return;
    customPieces = customPieces.filter((entry) => entry.id !== id);
    board = board.map((piece) => (piece?.customId === id ? null : piece));
    if (palette.customId === id) palette = { type: 'q', customId: null };
    saveCustomPieces();
    clearMateHighlight();
    renderSetup();
  }

  function matingPieceList(pieces, defs) {
    const labels = pieces.map(({ index, piece }) => {
      const name = pieceName(piece, defs);
      const label = piece.type === 'c' ? name : name.toLowerCase();
      return `${piece.color === 'w' ? "White's" : "Black's"} ${label} on ${squareName(index)}`;
    });
    if (labels.length <= 1) return labels[0] || 'The checking piece';
    return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
  }

  async function startMatch() {
    if (matePromptOpen) return;
    const defs = definitions();
    const validation = validatePosition(board, turn, defs);
    if (!validation.ok) {
      if (validation.reason === 'checkmate' && validation.checkingPieces?.length) {
        const pieces = validation.checkingPieces;
        mateHighlight = {
          squares: new Set(pieces.map((entry) => entry.index)),
          kingIndex: validation.kingIndexes?.[0] ?? -1,
        };
        setupError = '';
        renderSetup();
        const plural = pieces.length > 1;
        matePromptOpen = true;
        const remove = await confirmDialog({
          title: 'Starting position is checkmate',
          body: `${matingPieceList(pieces, defs)} ${plural ? 'are' : 'is'} delivering checkmate. Remove ${plural ? 'these pieces' : 'this piece'} from the board and keep editing?`,
          confirmText: plural ? 'Remove pieces' : 'Remove piece',
          cancelText: 'Keep editing',
          danger: true,
        });
        matePromptOpen = false;
        if (!remove) {
          setupError = 'This position is checkmate. Remove the highlighted pieces or adjust the board before starting.';
          renderSetup();
          return;
        }
        for (const entry of pieces) board[entry.index] = null;
        clearMateHighlight();
        setupError = '';
        renderSetup();
        toast(
          'Mating pieces removed',
          `Removed ${pieces.length} checkmating piece${pieces.length === 1 ? '' : 's'}. Adjust the board, then start the match.`,
          'success',
          4200,
        );
        return;
      }
      setupError = validation.error;
      renderSetup();
      return;
    }
    clearMateHighlight();
    setupError = '';
    matchStartBoard = cloneBoard(board);
    matchStartTurn = turn;
    game = new CustomGame(board, turn, defs);
    selected = null;
    legalTargets = new Map();
    botThinking = false;
    gameOverAnnounced = false;
    mode = 'match';
    renderMatch();
    scheduleBot();
  }

  function currentStatus() {
    return game ? game.status() : { over: true, type: 'normal', text: 'No game' };
  }

  async function takeCustomPhoto() {
    if (mode !== 'match' || !game) {
      toast('No custom board to photograph', 'Start a custom match first.', 'info', 2600);
      return;
    }
    try {
      const defs = definitions();
      const pieces = [];
      game.board.forEach((piece, index) => {
        if (!piece) return;
        const src = pieceSource(piece, defs);
        if (src) pieces.push({ index, src });
      });
      const status = currentStatus();
      const checkSquare = status.type === 'check' ? game.findKing(game.turn) : -1;
      const dataUrl = await captureBoardPhoto({
        pieces,
        orientation: playerColor,
        lastMove: game.lastMove,
        checkSquare,
      });
      const saved = addPhoto({
        dataUrl,
        label: `Custom board · ${playerColor === 'w' ? 'White' : 'Black'} vs ${opponent === 'bot' ? 'bot' : 'local'}`,
        kind: 'manual',
      });
      if (saved) toast('Photo saved', 'Open Photos in the sidebar to view it.', 'success', 3200);
    } catch (err) {
      console.warn('Could not take custom board photo:', err);
      toast('Could not save photo', 'Try again in a moment.', 'error', 3500);
    }
  }

  function renderMatch() {
    if (!game) return;
    mode = 'match';
    const status = currentStatus();
    const checkSquare = status.type === 'check' ? game.findKing(game.turn) : -1;
    const defs = definitions();
    const turnLabel = game.turn === 'w' ? 'White' : 'Black';
    const whiteKingless = !game.findKings('w').length;
    const blackKingless = !game.findKings('b').length;
    const rulesNote = whiteKingless && blackKingless
      ? 'Kingless battle — capture every enemy piece to win.'
      : whiteKingless || blackKingless
        ? 'Custom rules. A kingless side loses when its last piece is captured.'
        : 'Custom rules. Checkmate wins the game.';
    const opponentLabel = opponent === 'bot' ? 'Simple bot' : 'Local two-player';
    const playerLabel = playerColor === 'w' ? 'White' : 'Black';
    const moveRows = game.history.length
      ? game.history.map((move) => `<li class="custom-move-row">
          <span class="custom-move-number">${move.moveNumber}${move.color === 'w' ? '.' : '…'}</span>
          <span class="custom-move-side">${move.color === 'w' ? 'W' : 'B'}</span>
          <strong>${esc(move.notation)}</strong>
        </li>`).join('')
      : '<li class="custom-moves-empty">No moves yet.</li>';
    const materialWhite = game.material('w');
    const materialBlack = game.material('b');
    root.innerHTML = `
      <div class="custom-view custom-match-view">
        <div class="custom-match-top">
          <div>
            <span class="eyebrow">Custom match · ${esc(opponentLabel)}</span>
            <h2>${playerLabel === 'White' ? 'You play White' : 'You play Black'}</h2>
            <p>${rulesNote} No Stockfish review or rating changes.</p>
          </div>
          <div class="custom-match-actions">
            <button class="btn btn-ghost btn-sm" id="editCustomSetup" type="button">${icon('settings', 15)} Edit setup</button>
            <button class="btn btn-secondary btn-sm" id="restartCustom" type="button">${icon('refresh', 15)} Restart</button>
          </div>
        </div>
        <div class="custom-match-layout">
          <section class="custom-match-board-column">
            <div class="custom-match-status-line">
              <span class="status-dot ${status.over ? 'is-bad' : status.type === 'check' ? 'is-bad' : ''}"></span>
              <strong id="customMatchStatus">${esc(botThinking ? 'Bot thinking…' : status.text)}</strong>
              <span class="custom-match-vs">${esc(playerLabel)} vs ${esc(opponentLabel)}</span>
            </div>
            <div class="board-frame custom-match-frame">
              <div class="board-surface">
                ${boardHTML(game.board, defs, {
                  orientation: playerColor,
                  selected,
                  targets: legalTargets,
                  lastMove: game.lastMove,
                  checkSquare,
                  id: 'customMatchBoard',
                })}
              </div>
            </div>
            <div class="custom-match-footer">
              <span>${icon('info', 13)} Click a piece, then a highlighted square.</span>
              <span>White ${Math.round(materialWhite)} · Black ${Math.round(materialBlack)}</span>
            </div>
          </section>
          <aside class="custom-match-side">
            <section class="card custom-match-card">
              <span class="eyebrow">Match state</span>
              <h3>${esc(status.over ? status.text : status.type === 'check' ? `${turnLabel} is in check` : `${turnLabel} to move`)}</h3>
              <p>${status.over ? 'This custom match is finished.' : opponent === 'bot' && game.turn !== playerColor ? 'The bot is choosing a move.' : 'Play on. Custom rules apply.'}</p>
              <div class="custom-match-meta">
                <span>${status.over ? 'Finished' : `${turnLabel} to move`}</span>
                <span>${game.history.length} move${game.history.length === 1 ? '' : 's'}</span>
              </div>
            </section>
            <section class="card custom-moves-card">
              <div class="card-heading-row"><div><span class="eyebrow">Move list</span><h3>The custom game</h3></div></div>
              <ol class="custom-move-list">${moveRows}</ol>
            </section>
          </aside>
        </div>
      </div>`;
    hydrateIcons(root);
    bindMatch();
    if (status.over) {
      if (!gameOverAnnounced) {
        gameOverAnnounced = true;
        const winner = status.winner;
        if (winner) playSound(winner === playerColor ? 'win' : 'loss', soundEnabled());
        else playSound('draw', soundEnabled());
      }
    } else {
      gameOverAnnounced = false;
    }
  }

  function choosePromotion(moves, color) {
    const defs = definitions();
    const options = moves.map((move, index) => {
      const promotion = move.promotion;
      const promotedPiece = promotion.type === 'c'
        ? { color, type: 'c', customId: promotion.customId }
        : { color, type: promotion.type };
      const label = promotion.type === 'c'
        ? defs[promotion.customId]?.name || 'Custom piece'
        : 'Queen';
      return `<button class="custom-promotion-choice" type="button" data-promotion-choice="${index}">
        <img src="${esc(pieceSource(promotedPiece, defs))}" alt="" />
        <strong>${esc(label)}</strong>
      </button>`;
    }).join('');
    return new Promise((resolve) => {
      let settled = false;
      const finish = (choice) => {
        if (settled) return;
        settled = true;
        handle?.close();
        resolve(choice || null);
      };
      const handle = openOverlay(
        `<div class="promotion-dialog">
          <span class="eyebrow">Pawn promotion</span>
          <h2>Choose the new piece.</h2>
          <p>Your pawn reached the last rank.</p>
          <div class="custom-promotion-options">${options}</div>
          <div class="modal-actions">
            <button class="btn btn-ghost" data-promotion-cancel type="button">Cancel</button>
          </div>
        </div>`,
        {
          className: 'modal-small',
          onClose: () => {
            if (!settled) {
              settled = true;
              resolve(null);
            }
          },
        },
      );
      if (!handle) {
        resolve(null);
        return;
      }
      for (const button of handle.overlay.querySelectorAll('[data-promotion-choice]')) {
        button.addEventListener('click', () => {
          finish(moves[Number(button.dataset.promotionChoice)]);
        });
      }
      handle.overlay.querySelector('[data-promotion-cancel]')?.addEventListener('click', () => finish(null));
    });
  }

  function bindMatch() {
    $('#customMatchBoard', root)?.addEventListener('click', async (event) => {
      if (!game) return;
      const square = event.target.closest?.('[data-square]');
      if (!square) return;
      const index = squareIndex(square.dataset.square);
      if (index < 0) return;
      const status = currentStatus();
      if (status.over || botThinking) return;
      if (opponent === 'bot' && game.turn !== playerColor) return;
      if (selected !== null && legalTargets.has(index)) {
        const candidates = game.movesFrom(selected).filter((move) => move.to === index);
        if (candidates.length > 1) {
          const movingPiece = game.pieceAt(selected);
          const chosen = await choosePromotion(candidates, movingPiece?.color || game.turn);
          if (chosen && mode === 'match' && game) makeMatchMove(chosen);
          return;
        }
        makeMatchMove(candidates[0] || legalTargets.get(index));
        return;
      }
      const piece = game.pieceAt(index);
      if (piece && piece.color === game.turn) {
        selected = index;
        legalTargets = new Map(game.movesFrom(index).map((move) => [move.to, move]));
        renderMatch();
      } else {
        selected = null;
        legalTargets = new Map();
        renderMatch();
      }
    });
    $('#editCustomSetup', root)?.addEventListener('click', () => {
      if (botTimer) clearTimeout(botTimer);
      botTimer = null;
      botThinking = false;
      renderSetup();
    });
    $('#restartCustom', root)?.addEventListener('click', () => {
      if (!matchStartBoard) return;
      if (botTimer) clearTimeout(botTimer);
      botTimer = null;
      game = new CustomGame(matchStartBoard, matchStartTurn, definitions());
      selected = null;
      legalTargets = new Map();
      botThinking = false;
      gameOverAnnounced = false;
      renderMatch();
      scheduleBot();
    });
  }

  function makeMatchMove(move) {
    const record = game.makeMove(move);
    if (!record) return;
    selected = null;
    legalTargets = new Map();
    if (record.mate || record.eliminated) {
      playSound(record.color === playerColor ? 'win' : 'loss', soundEnabled());
    } else if (record.captured) {
      playSound('capture', soundEnabled());
    } else {
      playSound('move', soundEnabled());
    }
    if (record.check && !record.mate) {
      if (checkTimer) clearTimeout(checkTimer);
      checkTimer = setTimeout(() => playSound('check', soundEnabled()), 80);
    }
    renderMatch();
    scheduleBot();
  }

  function scheduleBot() {
    if (mode !== 'match' || !game || opponent !== 'bot') return;
    if (currentStatus().over || game.turn === playerColor || botThinking) return;
    botThinking = true;
    renderMatch();
    botTimer = setTimeout(() => {
      botTimer = null;
      if (mode !== 'match' || !game || opponent !== 'bot' || currentStatus().over || game.turn === playerColor) {
        botThinking = false;
        return;
      }
      const move = chooseBotMove(game);
      if (move) {
        const record = game.makeMove(move);
        if (record) {
          if (record.mate || record.eliminated) playSound(record.color === playerColor ? 'win' : 'loss', soundEnabled());
          else if (record.captured) playSound('capture', soundEnabled());
          else playSound('move', soundEnabled());
          if (record.check && !record.mate) {
            if (checkTimer) clearTimeout(checkTimer);
            checkTimer = setTimeout(() => playSound('check', soundEnabled()), 80);
          }
        }
      }
      botThinking = false;
      renderMatch();
    }, 450);
  }

  function openPieceEditor(existing = null) {
    let name = existing?.name || '';
    let canJump = existing?.canJump ?? true;
    let canPromote = existing?.canPromote ?? false;
    let value = existing?.value ?? 300;
    let pattern = new Set((existing?.pattern || []).map(([dx, dy]) => patternKey(dx, dy)));
    let light = {
      dataUrl: existing?.lightSprite || '',
      meta: existing ? { saved: true } : null,
      file: null,
      enlarge: false,
      removeBg: false,
    };
    let dark = {
      dataUrl: existing?.darkSprite || '',
      meta: existing ? { saved: true } : null,
      file: null,
      enlarge: false,
      removeBg: false,
    };
    let busy = false;
    let error = '';

    const spriteCard = (color) => {
      const state = color === 'light' ? light : dark;
      const label = color === 'light' ? 'White sprite' : 'Black sprite';
      return `<div class="sprite-card">
        <div class="sprite-preview" data-sprite-preview="${color}">
          ${state.dataUrl ? `<img src="${esc(state.dataUrl)}" alt="" />` : icon('download', 20)}
        </div>
        <div class="sprite-card-copy">
          <strong>${label}</strong>
          <span data-sprite-status="${color}">${esc(spriteStatus(state.meta))}</span>
          <div class="sprite-actions">
            <label class="btn btn-ghost btn-sm sprite-upload-label">
              Upload
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-sprite-file="${color}" />
            </label>
            <label class="sprite-enlarge">
              <input type="checkbox" data-sprite-enlarge="${color}" ${state.enlarge ? 'checked' : ''} ${!state.file ? 'disabled' : ''} />
              Enlarge small image
            </label>
            <label class="sprite-enlarge">
              <input type="checkbox" data-sprite-remove-bg="${color}" ${state.removeBg ? 'checked' : ''} ${!state.file ? 'disabled' : ''} />
              Remove background
            </label>
          </div>
        </div>
      </div>`;
    };

    const handle = openOverlay(
      `<div class="custom-piece-editor">
        <div class="custom-piece-editor-head">
          <span class="eyebrow">${existing ? 'Edit custom piece' : 'New custom piece'}</span>
          <h2>${existing ? esc(existing.name) : 'Invent a piece.'}</h2>
          <p>Upload two sprites and paint the squares it can attack. Images are fitted into a ${SPRITE_SIZE}px square tile; background removal works best on a solid-colour background.</p>
        </div>
        <div class="custom-piece-editor-grid">
          <div class="custom-piece-form">
            <div class="field"><label for="pieceName">Piece name</label><input id="pieceName" type="text" maxlength="40" value="${esc(name)}" placeholder="e.g. Wyvern" /></div>
            <div class="field"><label for="pieceValue">Bot value</label><input id="pieceValue" type="number" min="0" max="2000" step="10" value="${value}" /></div>
            <label class="jump-toggle">
              <input id="pieceCanPromote" type="checkbox" ${canPromote ? 'checked' : ''} />
              <span><strong>Pawn promotion option</strong><small>Allow a pawn that reaches the last rank to become this piece. Queen promotion is always available.</small></span>
            </label>
            <div class="sprite-cards">${spriteCard('light')}${spriteCard('dark')}</div>
            <div class="import-error" id="customPieceError" ${error ? '' : 'hidden'}>${esc(error)}</div>
          </div>
          <div class="custom-pattern-panel">
            <div class="custom-pattern-head">
              <div><span class="eyebrow">Attack pattern</span><h3>Squares it can reach</h3></div>
              <span class="pattern-count" id="patternCount">${pattern.size} squares</span>
            </div>
            <div class="pattern-grid" id="patternGrid" role="grid" aria-label="Attack pattern">${patternGridHTML(pattern)}</div>
            <div class="pattern-presets">
              <button type="button" data-pattern-preset="knight">Knight</button>
              <button type="button" data-pattern-preset="king">King</button>
              <button type="button" data-pattern-preset="rook">Rook</button>
              <button type="button" data-pattern-preset="bishop">Bishop</button>
              <button type="button" data-pattern-preset="queen">Queen</button>
              <button type="button" data-pattern-preset="clear">Clear</button>
            </div>
            <label class="jump-toggle">
              <input id="pieceCanJump" type="checkbox" ${canJump ? 'checked' : ''} />
              <span><strong>Can jump over pieces</strong><small>Like a knight. Turn this off for straight-line sliding patterns; non-straight offsets only work with jumping on.</small></span>
            </label>
          </div>
        </div>
        <div class="modal-actions custom-piece-actions">
          <button class="btn btn-ghost" id="cancelPiece" type="button">Cancel</button>
          <button class="btn btn-primary" id="savePiece" type="button">${icon('check', 15)} Save piece</button>
        </div>
      </div>`,
      { className: 'modal-custom-piece', scroll: true },
    );
    if (!handle) return;
    hydrateIcons(handle.overlay);
    const overlay = handle.overlay;
    const nameInput = $('#pieceName', overlay);
    const valueInput = $('#pieceValue', overlay);
    const canJumpInput = $('#pieceCanJump', overlay);
    const canPromoteInput = $('#pieceCanPromote', overlay);
    const errorBox = $('#customPieceError', overlay);
    const patternGrid = $('#patternGrid', overlay);
    const countEl = $('#patternCount', overlay);
    const saveButton = $('#savePiece', overlay);

    const showError = (message) => {
      error = message || '';
      errorBox.textContent = message || '';
      errorBox.hidden = !message;
    };
    const refreshPattern = () => {
      patternGrid.innerHTML = patternGridHTML(pattern);
      countEl.textContent = `${pattern.size} square${pattern.size === 1 ? '' : 's'}`;
    };
    const refreshSprite = (color) => {
      const state = color === 'light' ? light : dark;
      const preview = overlay.querySelector(`[data-sprite-preview="${color}"]`);
      const status = overlay.querySelector(`[data-sprite-status="${color}"]`);
      const checkbox = overlay.querySelector(`[data-sprite-enlarge="${color}"]`);
      const bgCheckbox = overlay.querySelector(`[data-sprite-remove-bg="${color}"]`);
      if (preview) preview.innerHTML = state.dataUrl ? `<img src="${esc(state.dataUrl)}" alt="" />` : icon('download', 20);
      if (status) status.textContent = spriteStatus(state.meta);
      if (checkbox) checkbox.disabled = !state.file;
      if (bgCheckbox) bgCheckbox.disabled = !state.file;
    };
    const processSpriteFor = async (color) => {
      const state = color === 'light' ? light : dark;
      if (!state.file) return;
      try {
        showError('');
        const result = await processSprite(state.file, state.enlarge, state.removeBg);
        state.dataUrl = result.dataUrl;
        state.meta = result;
        refreshSprite(color);
      } catch (err) {
        showError(err.message || 'Could not process that image.');
      }
    };

    overlay.querySelector('#patternGrid').addEventListener('click', (event) => {
      const cell = event.target.closest?.('[data-dx]');
      if (!cell) return;
      const key = patternKey(Number(cell.dataset.dx), Number(cell.dataset.dy));
      if (pattern.has(key)) pattern.delete(key);
      else pattern.add(key);
      refreshPattern();
    });
    for (const button of overlay.querySelectorAll('[data-pattern-preset]')) {
      button.addEventListener('click', () => {
        if (button.dataset.patternPreset === 'clear') pattern = new Set();
        else pattern = patternPreset(button.dataset.patternPreset);
        refreshPattern();
      });
    }
    for (const color of ['light', 'dark']) {
      overlay.querySelector(`[data-sprite-file="${color}"]`).addEventListener('change', async (event) => {
        const state = color === 'light' ? light : dark;
        state.file = event.target.files?.[0] || null;
        if (!state.file) return;
        state.meta = null;
        state.dataUrl = '';
        refreshSprite(color);
        await processSpriteFor(color);
      });
      overlay.querySelector(`[data-sprite-enlarge="${color}"]`).addEventListener('change', async (event) => {
        const state = color === 'light' ? light : dark;
        state.enlarge = event.target.checked;
        if (state.file) await processSpriteFor(color);
        else refreshSprite(color);
      });
      overlay.querySelector(`[data-sprite-remove-bg="${color}"]`).addEventListener('change', async (event) => {
        const state = color === 'light' ? light : dark;
        state.removeBg = event.target.checked;
        if (state.file) await processSpriteFor(color);
        else refreshSprite(color);
      });
    }
    overlay.querySelector('#cancelPiece').addEventListener('click', () => handle.close());
    saveButton.addEventListener('click', () => {
      if (busy) return;
      name = nameInput.value.trim();
      value = Math.max(0, Math.min(2000, Number(valueInput.value) || 0));
      canJump = canJumpInput.checked;
      canPromote = canPromoteInput.checked;
      if (!name) { showError('Give the piece a name.'); return; }
      if (!light.dataUrl || !dark.dataUrl) { showError('Upload both a white and a black sprite.'); return; }
      if (!pattern.size) { showError('Paint at least one attack square.'); return; }
      busy = true;
      const definition = {
        id: existing?.id || uid('custom'),
        name,
        lightSprite: light.dataUrl,
        darkSprite: dark.dataUrl,
        pattern: patternFromSet(pattern),
        canJump,
        canPromote,
        value,
        updatedAt: Date.now(),
      };
      const next = existing
        ? customPieces.map((entry) => (entry.id === existing.id ? definition : entry))
        : [...customPieces, definition];
      if (next.length > MAX_PIECES) {
        showError(`You can keep up to ${MAX_PIECES} custom pieces.`);
        busy = false;
        return;
      }
      customPieces = next;
      if (!saveCustomPieces()) {
        busy = false;
        return;
      }
      handle.close();
      toast(existing ? 'Custom piece updated' : 'Custom piece created', name, 'success', 3000);
      clearMateHighlight();
      renderSetup();
    });
  }

  const photoShortcut = () => {
    takeCustomPhoto();
  };
  document.addEventListener('gambit:take-photo', photoShortcut);

  renderSetup();

  return () => {
    document.removeEventListener('gambit:take-photo', photoShortcut);
    if (botTimer) clearTimeout(botTimer);
    if (checkTimer) clearTimeout(checkTimer);
  };
}
