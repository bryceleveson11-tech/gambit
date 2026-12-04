import { Chess } from '../vendor/chess.js';

const PHOTOS_KEY = 'gambit.photos.v1';
const MAX_PHOTOS = 20;
const imageCache = new Map();

export function squareIndex(name) {
  const value = String(name || '').toLowerCase();
  const file = 'abcdefgh'.indexOf(value[0]);
  const rank = Number(value[1]) - 1;
  if (file < 0 || rank < 0 || rank > 7) return -1;
  return rank * 8 + file;
}

function loadImage(src) {
  if (!src) return Promise.resolve(null);
  if (imageCache.has(src)) return imageCache.get(src);
  const promise = new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
  imageCache.set(src, promise);
  return promise;
}

function piecesFromFen(fen) {
  let chess;
  try {
    chess = new Chess(fen);
  } catch {
    return [];
  }
  const entries = [];
  for (const row of chess.board()) {
    for (const piece of row) {
      if (!piece) continue;
      entries.push({
        index: squareIndex(piece.square),
        src: `/pieces/neo/${piece.color}${piece.type}.png`,
      });
    }
  }
  return entries;
}

function displayCoordinates(index, orientation) {
  const file = index % 8;
  const rank = Math.floor(index / 8);
  return {
    displayFile: orientation === 'w' ? file : 7 - file,
    displayRank: orientation === 'w' ? 7 - rank : rank,
    file,
    rank,
  };
}

export async function captureBoardPhoto({
  fen = '',
  pieces = null,
  orientation = 'w',
  lastMove = null,
  marker = null,
  checkSquare = -1,
  size = 900,
}) {
  const cell = size / 8;
  const entries = Array.isArray(pieces) ? pieces : piecesFromFen(fen);
  const [background, markerImage, loadedPieces] = await Promise.all([
    loadImage('/boards/chesscom-green.png'),
    marker?.label ? loadImage(`/icons/quality/${marker.label}.svg`) : Promise.resolve(null),
    Promise.all(entries.map(async (entry) => ({ ...entry, image: await loadImage(entry.src) }))),
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#739552';
  ctx.fillRect(0, 0, size, size);
  if (background) ctx.drawImage(background, 0, 0, size, size);

  const lastFrom = lastMove?.from != null ? (typeof lastMove.from === 'string' ? squareIndex(lastMove.from) : lastMove.from) : -1;
  const lastTo = lastMove?.to != null ? (typeof lastMove.to === 'string' ? squareIndex(lastMove.to) : lastMove.to) : -1;
  const markerSquare = marker?.square != null ? (typeof marker.square === 'string' ? squareIndex(marker.square) : marker.square) : -1;
  const checkedSquare = checkSquare != null ? (typeof checkSquare === 'string' ? squareIndex(checkSquare) : checkSquare) : -1;

  for (let index = 0; index < 64; index += 1) {
    if (index !== lastFrom && index !== lastTo && index !== checkedSquare) continue;
    const { displayFile, displayRank } = displayCoordinates(index, orientation);
    const x = displayFile * cell;
    const y = displayRank * cell;
    if (index === lastFrom || index === lastTo) {
      ctx.fillStyle = 'rgba(255,255,51,0.5)';
      ctx.fillRect(x, y, cell, cell);
    }
    if (index === checkedSquare) {
      const gradient = ctx.createRadialGradient(
        x + cell / 2,
        y + cell / 2,
        cell * 0.06,
        x + cell / 2,
        y + cell / 2,
        cell * 0.55,
      );
      gradient.addColorStop(0, 'rgba(235,55,55,0.86)');
      gradient.addColorStop(0.55, 'rgba(235,55,55,0.32)');
      gradient.addColorStop(1, 'rgba(235,55,55,0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(x, y, cell, cell);
    }
  }

  for (const entry of loadedPieces) {
    if (!entry.image || entry.index < 0) continue;
    const { displayFile, displayRank } = displayCoordinates(entry.index, orientation);
    const x = displayFile * cell;
    const y = displayRank * cell;
    ctx.save();
    ctx.shadowColor = 'rgba(24,36,24,0.22)';
    ctx.shadowBlur = cell * 0.035;
    ctx.shadowOffsetY = cell * 0.02;
    ctx.drawImage(entry.image, x + cell * 0.03, y + cell * 0.03, cell * 0.94, cell * 0.94);
    ctx.restore();
  }

  if (markerImage && markerSquare >= 0) {
    const { displayFile, displayRank } = displayCoordinates(markerSquare, orientation);
    const x = displayFile * cell;
    const y = displayRank * cell;
    ctx.save();
    ctx.shadowColor = 'rgba(20,31,20,0.38)';
    ctx.shadowBlur = cell * 0.05;
    ctx.shadowOffsetY = cell * 0.025;
    ctx.drawImage(markerImage, x + cell * 0.61, y + cell * 0.04, cell * 0.35, cell * 0.35);
    ctx.restore();
  }

  // Coordinates match the Chess.com-style board coordinates.
  ctx.textBaseline = 'alphabetic';
  const font = `700 ${Math.max(11, Math.round(cell * 0.17))}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.font = font;
  for (let index = 0; index < 64; index += 1) {
    const { displayFile, displayRank, file, rank } = displayCoordinates(index, orientation);
    const x = displayFile * cell;
    const y = displayRank * cell;
    const lightSquare = (file + rank) % 2 !== 0;
    ctx.fillStyle = lightSquare ? '#739552' : '#ebecd0';
    ctx.globalAlpha = 0.8;
    if (displayRank === 7) {
      ctx.textAlign = 'right';
      ctx.fillText('abcdefgh'[file], x + cell - cell * 0.06, y + cell - cell * 0.06);
    }
    if (displayFile === 0) {
      ctx.textAlign = 'left';
      ctx.fillText(String(rank + 1), x + cell * 0.06, y + cell * 0.21);
    }
  }
  ctx.globalAlpha = 1;

  return canvas.toDataURL('image/jpeg', 0.88);
}

export function getPhotos() {
  try {
    const parsed = JSON.parse(localStorage.getItem(PHOTOS_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((photo) => photo && photo.dataUrl) : [];
  } catch {
    return [];
  }
}

export function getPhotoCount() {
  return getPhotos().length;
}

function persistPhotos(photos) {
  try {
    if (!photos.length) localStorage.removeItem(PHOTOS_KEY);
    else localStorage.setItem(PHOTOS_KEY, JSON.stringify(photos));
    return true;
  } catch {
    return false;
  }
}

export function addPhoto({ dataUrl, label = 'Board photo', kind = 'manual', gameId = null } = {}) {
  if (!dataUrl) return null;
  const photos = getPhotos();
  const entry = {
    id: `photo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
    dataUrl,
    label,
    kind,
    gameId,
  };
  photos.unshift(entry);
  while (photos.length > MAX_PHOTOS) photos.pop();
  let saved = persistPhotos(photos);
  while (!saved && photos.length > 1) {
    photos.pop();
    saved = persistPhotos(photos);
  }
  if (!saved) return null;
  window.dispatchEvent(new CustomEvent('gambit:photos-changed'));
  return entry;
}

export function deletePhoto(id) {
  const photos = getPhotos().filter((photo) => photo.id !== id);
  persistPhotos(photos);
  window.dispatchEvent(new CustomEvent('gambit:photos-changed'));
}

export function clearPhotos() {
  persistPhotos([]);
  window.dispatchEvent(new CustomEvent('gambit:photos-changed'));
}
