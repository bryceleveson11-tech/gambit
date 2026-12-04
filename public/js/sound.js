// Piece-movement sounds come from the official Chess.com default sound set,
// bundled locally so the desktop app works offline. Puzzle, UI and result cues
// stay on Gambit's original sound design.
const CHESSCOM_SOUNDS = {
  move: 'move-self',
  moveOpponent: 'move-opponent',
  capture: 'capture',
  castle: 'castle',
  promote: 'promote',
  check: 'move-check',
};

const SOURCE_ROOT = '/sounds/chesscom';

let audioContext = null;
const buffers = new Map();
const loading = new Map();
const rawAudio = new Map();

for (const [name, file] of Object.entries(CHESSCOM_SOUNDS)) {
  rawAudio.set(
    name,
    fetch(`${SOURCE_ROOT}/${file}.mp3`)
      .then((response) => (response.ok ? response.arrayBuffer() : null))
      .catch(() => null),
  );
}

function context() {
  if (!audioContext) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    audioContext = new AudioCtx();
  }
  if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
  return audioContext;
}

function tone({ freq = 220, type = 'sine', duration = 0.08, gain = 0.08, delay = 0, slide = 0 }) {
  const ctx = context();
  if (!ctx) return;
  const start = ctx.currentTime + delay;
  const oscillator = ctx.createOscillator();
  const amp = ctx.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(freq, start);
  if (slide) oscillator.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), start + duration);
  amp.gain.setValueAtTime(0.0001, start);
  amp.gain.exponentialRampToValueAtTime(gain, start + 0.008);
  amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(amp).connect(ctx.destination);
  oscillator.start(start);
  oscillator.stop(start + duration + 0.02);
}

// The app's original non-movement sound design. Puzzles, Brilliant feedback,
// UI clicks and game results keep these cues.
const synthSounds = {
  correct() {
    tone({ freq: 660, type: 'sine', duration: 0.12, gain: 0.06 });
    tone({ freq: 880, type: 'sine', duration: 0.16, gain: 0.055, delay: 0.09 });
    tone({ freq: 1320, type: 'sine', duration: 0.2, gain: 0.04, delay: 0.18 });
  },
  wrong() {
    tone({ freq: 210, type: 'sawtooth', duration: 0.12, gain: 0.035, slide: -60 });
    tone({ freq: 160, type: 'sine', duration: 0.18, gain: 0.04, delay: 0.09 });
  },
  brilliant() {
    tone({ freq: 523, type: 'sine', duration: 0.2, gain: 0.055 });
    tone({ freq: 784, type: 'sine', duration: 0.24, gain: 0.05, delay: 0.1 });
    tone({ freq: 1046, type: 'sine', duration: 0.3, gain: 0.045, delay: 0.2 });
    tone({ freq: 1568, type: 'sine', duration: 0.4, gain: 0.03, delay: 0.34 });
  },
  win() {
    [523, 659, 784, 1046].forEach((freq, index) =>
      tone({ freq, type: 'triangle', duration: 0.35, gain: 0.04, delay: index * 0.1 }),
    );
  },
  loss() {
    [330, 294, 220].forEach((freq, index) =>
      tone({ freq, type: 'sine', duration: 0.32, gain: 0.04, delay: index * 0.13 }),
    );
  },
  draw() {
    tone({ freq: 392, type: 'triangle', duration: 0.25, gain: 0.04 });
    tone({ freq: 392, type: 'triangle', duration: 0.35, gain: 0.035, delay: 0.18 });
  },
  click() {
    tone({ freq: 500, type: 'sine', duration: 0.025, gain: 0.018 });
  },
  notify() {
    tone({ freq: 740, type: 'sine', duration: 0.08, gain: 0.035 });
    tone({ freq: 980, type: 'sine', duration: 0.12, gain: 0.03, delay: 0.08 });
  },
};

async function loadSound(name) {
  if (buffers.has(name)) return buffers.get(name);
  if (loading.has(name)) return loading.get(name);
  const ctx = context();
  if (!ctx) return null;
  const promise = (async () => {
    const data = await rawAudio.get(name);
    if (!data) return null;
    try {
      const buffer = await ctx.decodeAudioData(data.slice(0));
      buffers.set(name, buffer);
      return buffer;
    } catch {
      return null;
    }
  })();
  loading.set(name, promise);
  return promise;
}

function playBuffer(buffer) {
  const ctx = context();
  if (!ctx || !buffer) return;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.start();
}

export function playSound(name, enabled = true) {
  if (!enabled) return;
  if (synthSounds[name]) {
    try {
      synthSounds[name]();
    } catch {
      /* Sound must never break the game. */
    }
    return;
  }
  const buffer = buffers.get(name);
  if (buffer) {
    try {
      playBuffer(buffer);
    } catch {
      /* Sound must never break the game. */
    }
    return;
  }
  loadSound(name)
    .then((loaded) => {
      if (loaded) playBuffer(loaded);
    })
    .catch(() => {
      /* Sound must never break the game. */
    });
}

export function primeAudio() {
  if (!context()) return;
  for (const name of Object.keys(CHESSCOM_SOUNDS)) loadSound(name);
}