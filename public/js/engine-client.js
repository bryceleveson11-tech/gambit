const analysisCache = new Map();
const pendingAnalysis = new Map();

async function request(path, options = {}) {
  const response = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    signal: AbortSignal.timeout(options.timeout || 60_000),
    ...options,
  });
  let data = null;
  try {
    data = await response.json();
  } catch {
    /* no JSON */
  }
  if (!response.ok) {
    throw new Error(data?.error || `Request failed (${response.status}).`);
  }
  return data;
}

export async function getEngineStatus() {
  try {
    return await request('/api/status', { timeout: 5000 });
  } catch (err) {
    return { ok: false, engine: { ready: false, error: err.message } };
  }
}

export function analyzePosition(fen, { depth = 12, multipv = 3 } = {}) {
  const key = `${depth}|${multipv}|${fen}`;
  if (analysisCache.has(key)) return Promise.resolve(analysisCache.get(key));
  if (pendingAnalysis.has(key)) return pendingAnalysis.get(key);

  const promise = request('/api/analyze', {
    method: 'POST',
    body: JSON.stringify({ fen, depth, multipv }),
    timeout: 90_000,
  })
    .then((data) => {
      analysisCache.set(key, data);
      pendingAnalysis.delete(key);
      return data;
    })
    .catch((err) => {
      pendingAnalysis.delete(key);
      throw err;
    });

  pendingAnalysis.set(key, promise);
  return promise;
}

export async function getBotMove(fen, elo) {
  return request('/api/bot-move', {
    method: 'POST',
    body: JSON.stringify({ fen, elo }),
    timeout: 30_000,
  });
}

export async function getBrilliantChance(fen, elo, playerRating) {
  return request('/api/brilliant-chance', {
    method: 'POST',
    body: JSON.stringify({ fen, elo, playerRating }),
    timeout: 40_000,
  });
}


export function primeAnalysis(fen, { depth = 12, multipv = 3 } = {}) {
  return analyzePosition(fen, { depth, multipv }).catch(() => null);
}

export function clearAnalysisCache() {
  analysisCache.clear();
  pendingAnalysis.clear();
}