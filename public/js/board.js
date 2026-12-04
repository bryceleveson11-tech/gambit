import { Chess } from '../vendor/chess.js';
import { PIECE_NAMES, QUALITY, esc } from './utils.js';

const FILES = 'abcdefgh';
const ARROW_COLORS = {
  green: '#7bc96f',
  gold: '#f4c44f',
  blue: '#5d9ee8',
  red: '#e56b64',
  teal: '#38c9c1',
  dark: '#202821',
};

function squareColor(fileIndex, rank) {
  return (fileIndex + rank) % 2 === 1 ? 'dark' : 'light';
}

function pieceMarkup(piece) {
  if (!piece) return '';
  return `<img class="piece" src="/pieces/neo/${piece.color}${piece.type}.png" alt="${piece.color === 'w' ? 'White' : 'Black'} ${PIECE_NAMES[piece.type] || piece.type}" draggable="false" />`;
}

function boardCoordinates(orientation) {
  return orientation === 'w'
    ? {
        ranks: [8, 7, 6, 5, 4, 3, 2, 1],
        files: [0, 1, 2, 3, 4, 5, 6, 7],
        bottomRank: 1,
        leftFile: 0,
      }
    : {
        ranks: [1, 2, 3, 4, 5, 6, 7, 8],
        files: [7, 6, 5, 4, 3, 2, 1, 0],
        bottomRank: 8,
        leftFile: 7,
      };
}

function squareCenter(square, orientation) {
  const file = FILES.indexOf(square[0]);
  const rank = Number(square[1]);
  if (orientation === 'w') return { x: file + 0.5, y: 8 - rank + 0.5 };
  return { x: 8 - file - 0.5, y: rank - 0.5 };
}

export class ChessBoard {
  constructor(root, options = {}) {
    this.root = root;
    this.options = {
      fen: new Chess().fen(),
      orientation: 'w',
      interactive: false,
      playerColor: null,
      lastMove: null,
      arrows: [],
      markers: [],
      highlights: [],
      showCoordinates: true,
      onMove: () => {},
      ...options,
    };
    this.selected = null;
    this.legalTargets = new Map();
    this.promotionState = null;
    this.drag = null;
    this.dragGhost = null;
    this.hoverSquare = null;
    this.lastMarkerSignature = '';
    this.destroyed = false;
    this.#build();
    this.#bind();
    this.render();
  }

  #build() {
    this.root.classList.add('chessboard');
    this.root.innerHTML = `
      <div class="board-surface">
        <div class="board-squares" role="grid" aria-label="Chess board"></div>
        <svg class="board-arrows" viewBox="0 0 8 8" preserveAspectRatio="none" aria-hidden="true"></svg>
        <div class="promotion-overlay" hidden>
          <div class="promotion-panel" role="dialog" aria-label="Choose promotion piece">
            <span class="promotion-label">Promote to</span>
            <div class="promotion-choices"></div>
            <button class="promotion-cancel" type="button">Cancel</button>
          </div>
        </div>
      </div>
    `;
    this.surface = this.root.querySelector('.board-surface');
    this.squareLayer = this.root.querySelector('.board-squares');
    this.arrowLayer = this.root.querySelector('.board-arrows');
    this.promotionOverlay = this.root.querySelector('.promotion-overlay');
    this.promotionChoices = this.root.querySelector('.promotion-choices');
    this.promotionCancel = this.root.querySelector('.promotion-cancel');
  }

  #bind() {
    this.surface.addEventListener('pointerdown', (event) => this.#onPointerDown(event));
    this.surface.addEventListener('pointermove', (event) => this.#onPointerMove(event));
    this.surface.addEventListener('pointerup', (event) => this.#onPointerUp(event));
    this.surface.addEventListener('pointercancel', () => this.#clearDrag());
    this.promotionChoices.addEventListener('click', (event) => {
      const button = event.target.closest('[data-promotion]');
      if (!button) return;
      const piece = button.dataset.promotion;
      const pending = this.promotionState;
      this.promotionOverlay.hidden = true;
      this.promotionState = null;
      this.selected = null;
      this.legalTargets.clear();
      if (pending) this.options.onMove({ from: pending.from, to: pending.to, promotion: piece });
    });
    this.promotionCancel.addEventListener('click', () => {
      this.promotionOverlay.hidden = true;
      this.promotionState = null;
      this.selected = null;
      this.render();
    });
  }

  setOptions(next = {}) {
    const changedFen = next.fen && next.fen !== this.options.fen;
    this.options = { ...this.options, ...next };
    if (changedFen) {
      this.selected = null;
      this.legalTargets.clear();
    }
    if (!this.destroyed) this.render();
  }

  setInteractive(interactive) {
    this.options.interactive = Boolean(interactive);
    this.root.classList.toggle('is-interactive', this.options.interactive);
  }

  destroy() {
    this.destroyed = true;
    this.#clearDrag();
    this.root.innerHTML = '';
    this.root.classList.remove('chessboard');
  }

  render() {
    if (this.destroyed) return;
    const { ranks, files, bottomRank, leftFile } = boardCoordinates(this.options.orientation);
    let chess;
    try {
      chess = new Chess(this.options.fen);
    } catch {
      chess = new Chess();
    }
    const board = chess.board();
    const pieces = new Map();
    for (const row of board) {
      for (const piece of row) {
        if (piece) pieces.set(piece.square, piece);
      }
    }
    const turn = chess.turn();
    const checkedKing = chess.isCheck()
      ? board.flat().find((piece) => piece && piece.type === 'k' && piece.color === turn)?.square
      : null;
    const last = this.options.lastMove;
    const highlights = new Set(this.options.highlights || []);
    const markerList = (this.options.markers || []).filter((marker) => marker?.square);
    const markerSignature = JSON.stringify(markerList.map((marker) => [marker.square, marker.label]).sort());
    const animateMarkers = markerSignature !== this.lastMarkerSignature;
    this.lastMarkerSignature = markerSignature;
    const markers = new Map(markerList.map((marker) => [marker.square, marker]));

    const fragment = document.createDocumentFragment();
    for (const rank of ranks) {
      for (const fileIndex of files) {
        const file = FILES[fileIndex];
        const square = `${file}${rank}`;
        const squareEl = document.createElement('div');
        squareEl.className = `sq ${squareColor(fileIndex, rank)}`;
        squareEl.dataset.square = square;
        squareEl.setAttribute('role', 'gridcell');
        squareEl.setAttribute('aria-label', square);
        if (last && (square === last.from || square === last.to)) squareEl.classList.add('last-move');
        if (this.selected === square) squareEl.classList.add('selected');
        if (checkedKing === square) squareEl.classList.add('in-check');
        if (highlights.has(square)) squareEl.classList.add('is-highlighted');
        if (this.legalTargets.has(square)) {
          squareEl.classList.add('legal-move');
          if (this.legalTargets.get(square)?.capture) squareEl.classList.add('legal-capture');
        }
        const piece = pieces.get(square);
        if (piece) squareEl.innerHTML = pieceMarkup(piece);
        const qualityMarker = markers.get(square);
        if (qualityMarker) {
          const label = QUALITY[qualityMarker.label] ? qualityMarker.label : 'unrated';
          const quality = QUALITY[label];
          squareEl.insertAdjacentHTML(
            'beforeend',
            `<span class="piece-quality-marker ${animateMarkers ? 'is-new' : ''}" title="${esc(quality.name)}"><img src="/icons/quality/${label}.svg" alt="${esc(quality.name)}" draggable="false" /></span>`,
          );
        }
        if (this.options.showCoordinates) {
          if (rank === bottomRank) {
            const coord = document.createElement('span');
            coord.className = 'coord coord-file';
            coord.textContent = file;
            squareEl.append(coord);
          }
          if (fileIndex === leftFile) {
            const coord = document.createElement('span');
            coord.className = 'coord coord-rank';
            coord.textContent = String(rank);
            squareEl.append(coord);
          }
        }
        fragment.append(squareEl);
      }
    }
    this.squareLayer.replaceChildren(fragment);
    this.squareLayer.setAttribute(
      'aria-label',
      this.options.interactive ? 'Chess board. Select a piece to move.' : 'Chess board.',
    );
    this.#renderArrows();
    this.root.classList.toggle('is-interactive', this.options.interactive);
    this.root.classList.toggle('is-flipped', this.options.orientation === 'b');
  }

  #renderArrows() {
    const arrows = (this.options.arrows || []).filter((arrow) => arrow?.from && arrow?.to);
    const pieces = [];
    for (const [index, arrow] of arrows.entries()) {
      const orientation = this.options.orientation;
      const from = squareCenter(arrow.from, orientation);
      const to = squareCenter(arrow.to, orientation);
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const length = Math.hypot(dx, dy);
      if (!length) continue;
      const ux = dx / length;
      const uy = dy / length;
      const startX = from.x + ux * 0.18;
      const startY = from.y + uy * 0.18;
      const endX = to.x - ux * 0.18;
      const endY = to.y - uy * 0.18;
      const color = ARROW_COLORS[arrow.color] || arrow.color || ARROW_COLORS.green;
      const width = arrow.width || 0.1;
      const head = 0.2;
      const baseX = endX - ux * head;
      const baseY = endY - uy * head;
      const perpX = -uy * head * 0.55;
      const perpY = ux * head * 0.55;
      pieces.push(
        `<line x1="${startX}" y1="${startY}" x2="${baseX}" y2="${baseY}" stroke="rgba(20,24,20,.22)" stroke-width="${width + 0.055}" stroke-linecap="round"/>`,
        `<line x1="${startX}" y1="${startY}" x2="${baseX}" y2="${baseY}" stroke="${color}" stroke-width="${width}" stroke-linecap="round" opacity="${arrow.opacity ?? 0.92}"/>`,
        `<polygon points="${endX},${endY} ${baseX + perpX},${baseY + perpY} ${baseX - perpX},${baseY - perpY}" fill="${color}" opacity="${arrow.opacity ?? 0.95}"/>`,
        `<circle cx="${from.x}" cy="${from.y}" r="${width * 0.7}" fill="${color}" opacity=".95"/>`,
      );
    }
    this.arrowLayer.innerHTML = pieces.join('');
  }

  #onPointerDown(event) {
    if (!this.options.interactive || this.promotionState) return;
    if (event.button != null && event.button !== 0) return;
    const squareEl = event.target.closest?.('.sq');
    if (!squareEl) return;
    const square = squareEl.dataset.square;
    const chess = new Chess(this.options.fen);
    const turn = chess.turn();
    if (this.options.playerColor && turn !== this.options.playerColor) return;

    // Complete a click-to-move if a piece is already selected.
    if (this.selected && this.legalTargets.has(square)) {
      event.preventDefault();
      this.#attemptMove(this.selected, square);
      return;
    }

    const piece = chess.get(square);
    if (!piece || piece.color !== turn) {
      if (this.selected) {
        this.selected = null;
        this.legalTargets.clear();
        this.render();
      }
      return;
    }

    event.preventDefault();
    this.selected = square;
    this.legalTargets.clear();
    for (const move of chess.moves({ square, verbose: true })) {
      this.legalTargets.set(move.to, { capture: Boolean(move.captured), promotion: move.promotion });
    }
    this.render();
    this.drag = {
      pointerId: event.pointerId,
      from: square,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      ghost: null,
    };
    try {
      this.surface.setPointerCapture?.(event.pointerId);
    } catch {
      /* Synthetic pointers and older browsers may not support capture. */
    }
  }

  #onPointerMove(event) {
    if (!this.drag || this.promotionState) return;
    const dx = event.clientX - this.drag.startX;
    const dy = event.clientY - this.drag.startY;
    if (!this.drag.moved && Math.hypot(dx, dy) < 5) return;
    if (!this.drag.moved) {
      this.drag.moved = true;
      const original = this.squareLayer.querySelector(`[data-square="${this.drag.from}"] .piece`);
      if (original) {
        const rect = original.getBoundingClientRect();
        const ghost = document.createElement('img');
        ghost.src = original.src;
        ghost.alt = '';
        ghost.className = 'piece drag-ghost';
        ghost.style.width = `${rect.width}px`;
        ghost.style.height = `${rect.height}px`;
        ghost.style.left = `${event.clientX - rect.width / 2}px`;
        ghost.style.top = `${event.clientY - rect.height / 2}px`;
        document.body.append(ghost);
        this.dragGhost = ghost;
        original.classList.add('piece-dragging');
      }
    }
    event.preventDefault();
    if (this.dragGhost) {
      const width = this.dragGhost.offsetWidth;
      const height = this.dragGhost.offsetHeight;
      this.dragGhost.style.left = `${event.clientX - width / 2}px`;
      this.dragGhost.style.top = `${event.clientY - height / 2}px`;
    }
    this.#setHoverSquare(this.#squareAtPoint(event.clientX, event.clientY));
  }

  #onPointerUp(event) {
    if (!this.drag) return;
    const drag = this.drag;
    this.drag = null;
    if (drag.moved) {
      const target = this.#squareAtPoint(event.clientX, event.clientY);
      this.#clearDrag();
      if (target && this.legalTargets.has(target)) {
        event.preventDefault();
        this.#attemptMove(drag.from, target);
      } else {
        this.#setHoverSquare(null);
        this.render();
      }
    }
    try {
      this.surface.releasePointerCapture?.(event.pointerId);
    } catch {
      /* empty */
    }
  }

  #setHoverSquare(square) {
    if (this.hoverSquare === square) return;
    if (this.hoverSquare) {
      this.squareLayer.querySelector(`[data-square="${this.hoverSquare}"]`)?.classList.remove('drag-over');
    }
    this.hoverSquare = square;
    if (square) {
      const el = this.squareLayer.querySelector(`[data-square="${square}"]`);
      if (el && this.legalTargets.has(square)) el.classList.add('drag-over');
    }
  }

  #squareAtPoint(x, y) {
    const el = document.elementFromPoint(x, y)?.closest?.('.sq');
    if (!el || !this.root.contains(el)) return null;
    return el.dataset.square || null;
  }

  #clearDrag() {
    this.drag = null;
    if (this.dragGhost) {
      this.dragGhost.remove();
      this.dragGhost = null;
    }
    this.#setHoverSquare(null);
    this.squareLayer.querySelector('.piece-dragging')?.classList.remove('piece-dragging');
  }

  #attemptMove(from, to) {
    const chess = new Chess(this.options.fen);
    const moves = chess.moves({ square: from, verbose: true }).filter((move) => move.to === to);
    if (!moves.length) return;
    const promotionMoves = moves.filter((move) => move.promotion);
    if (promotionMoves.length) {
      this.#showPromotion(from, to, chess.turn());
      return;
    }
    this.selected = null;
    this.legalTargets.clear();
    this.render();
    this.options.onMove({ from, to, promotion: null });
  }

  #showPromotion(from, to, color) {
    this.promotionState = { from, to };
    this.promotionOverlay.hidden = false;
    const pieces = ['q', 'r', 'b', 'n'];
    this.promotionChoices.innerHTML = pieces
      .map(
        (piece) =>
          `<button class="promotion-choice" type="button" data-promotion="${piece}" aria-label="Promote to ${PIECE_NAMES[piece]}"><img src="/pieces/neo/${color}${piece}.png" alt="" /></button>`,
      )
      .join('');
    this.render();
  }

  flash(squares = [], tone = 'bad') {
    const list = Array.isArray(squares) ? squares : [squares];
    for (const square of list) {
      const el = this.squareLayer.querySelector(`[data-square="${square}"]`);
      if (!el) continue;
      el.classList.remove('flash-good', 'flash-bad');
      // Restart animation if the same square is flashed twice.
      void el.offsetWidth;
      el.classList.add(tone === 'good' ? 'flash-good' : 'flash-bad');
      setTimeout(() => el.classList.remove('flash-good', 'flash-bad'), 900);
    }
  }

  pulse() {
    this.root.classList.remove('board-pulse');
    void this.root.offsetWidth;
    this.root.classList.add('board-pulse');
    setTimeout(() => this.root.classList.remove('board-pulse'), 700);
  }
}

export function renderMiniBoard(root, { fen, orientation = 'w', lastMove = null, arrow = null } = {}) {
  let chess;
  try {
    chess = new Chess(fen);
  } catch {
    chess = new Chess();
  }
  const board = chess.board();
  const pieces = new Map();
  for (const row of board) {
    for (const piece of row) {
      if (piece) pieces.set(piece.square, piece);
    }
  }
  const { ranks, files } = boardCoordinates(orientation);
  const squares = [];
  for (const rank of ranks) {
    for (const fileIndex of files) {
      const square = `${FILES[fileIndex]}${rank}`;
      const classes = ['mini-sq', squareColor(fileIndex, rank)];
      if (lastMove && (lastMove.from === square || lastMove.to === square)) classes.push('last-move');
      if (arrow && (arrow.from === square || arrow.to === square)) classes.push('arrow-square');
      const piece = pieces.get(square);
      squares.push(
        `<div class="${classes.join(' ')}" data-square="${square}">${pieceMarkup(piece)}</div>`,
      );
    }
  }
  root.classList.add('mini-board');
  root.innerHTML = squares.join('');
  if (arrow) {
    root.style.setProperty('--mini-arrow-color', ARROW_COLORS[arrow.color] || ARROW_COLORS.green);
  }
  return root;
}

export function squareName(fileIndex, rank) {
  return `${FILES[fileIndex]}${rank}`;
}