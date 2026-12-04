let cache = null;
let loadingPromise = null;

export async function loadPuzzles() {
  if (cache) return cache;
  if (loadingPromise) return loadingPromise;
  loadingPromise = fetch('/data/puzzles.json')
    .then((response) => {
      if (!response.ok) throw new Error('Could not load the puzzle library.');
      return response.json();
    })
    .then((puzzles) => {
      cache = Array.isArray(puzzles) ? puzzles : [];
      return cache;
    })
    .finally(() => {
      loadingPromise = null;
    });
  return loadingPromise;
}

export function puzzlesForMode(puzzles, mode) {
  return (puzzles || []).filter((puzzle) => puzzle.mode === mode);
}

export function getPuzzle(puzzles, id) {
  return (puzzles || []).find((puzzle) => puzzle.id === id) || null;
}

export function modeProgress(puzzles, state, mode) {
  const list = puzzlesForMode(puzzles, mode);
  const solved = state?.solved?.[mode] || [];
  return {
    total: list.length,
    solved: list.filter((puzzle) => solved.includes(puzzle.id)).length,
    percent: list.length ? Math.round((list.filter((puzzle) => solved.includes(puzzle.id)).length / list.length) * 100) : 0,
  };
}
export async function fetchLivePuzzle(mode, rating = 1000) {
  const url = `/api/puzzle/next?mode=${encodeURIComponent(mode)}&rating=${encodeURIComponent(Math.round(rating))}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(45_000) });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    /* handled below */
  }
  if (!response.ok) {
    throw new Error(payload?.error || 'The live puzzle feed is unavailable.');
  }
  if (!payload?.fen || !Array.isArray(payload.solution)) {
    throw new Error('The live puzzle feed returned an incomplete puzzle.');
  }
  return payload;
}

