// Pure WebAudio synthesizer for 快乐大消除. No external audio files.

let ctx = null;
let master = null;
let noiseBuffer = null;
let muted = false;

const MASTER_GAIN = 0.7;
// C major pentatonic, semitone offsets from C5, spanning two octaves.
const PENTATONIC = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21];
const C5 = 523.25;

const midiFreq = (semis, base = C5) => base * Math.pow(2, semis / 12);

const getCtx = () => {
  if (ctx) return ctx;
  const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : MASTER_GAIN;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    master.connect(comp);
    comp.connect(ctx.destination);
  } catch {
    ctx = null;
    master = null;
  }
  return ctx;
};

// Returns the context only when sound should be produced right now.
const live = () => {
  if (muted) return null;
  const c = getCtx();
  if (!c) return null;
  if (c.state === 'suspended') c.resume?.().catch(() => {});
  return c;
};

const getNoise = (c) => {
  if (noiseBuffer && noiseBuffer.sampleRate === c.sampleRate) return noiseBuffer;
  const len = c.sampleRate;
  noiseBuffer = c.createBuffer(1, len, c.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return noiseBuffer;
};

// Single oscillator with attack/exponential decay. opts: { to, attack, delay }
const tone = (c, freq, start, dur, type = 'sine', vol = 0.3, opts = {}) => {
  const t0 = c.currentTime + start;
  const attack = opts.attack ?? 0.005;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (opts.to) osc.frequency.exponentialRampToValueAtTime(Math.max(1, opts.to), t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(vol, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g);
  g.connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
};

// Filtered noise burst. opts: { type, from, to, q }
const noise = (c, start, dur, vol = 0.2, opts = {}) => {
  const t0 = c.currentTime + start;
  const src = c.createBufferSource();
  src.buffer = getNoise(c);
  src.loop = true;
  const f = c.createBiquadFilter();
  f.type = opts.type ?? 'bandpass';
  f.Q.value = opts.q ?? 1;
  f.frequency.setValueAtTime(opts.from ?? 1000, t0);
  if (opts.to) f.frequency.exponentialRampToValueAtTime(Math.max(20, opts.to), t0 + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(vol, t0 + Math.min(0.01, dur / 3));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(f);
  f.connect(g);
  g.connect(master);
  src.start(t0);
  src.stop(t0 + dur + 0.05);
};

// Warm marimba: sine fundamental plus a quickly fading 4x overtone.
const marimba = (c, freq, start, vol = 0.3, dur = 0.5) => {
  tone(c, freq, start, dur, 'sine', vol);
  tone(c, freq * 4, start, dur * 0.25, 'sine', vol * 0.22);
  tone(c, freq * 2, start, dur * 0.5, 'triangle', vol * 0.18);
};

// Soft bell/chime partials.
const chime = (c, freq, start, vol = 0.2, dur = 0.8) => {
  tone(c, freq, start, dur, 'sine', vol);
  tone(c, freq * 2.76, start, dur * 0.5, 'sine', vol * 0.25);
  tone(c, freq * 5.4, start, dur * 0.25, 'sine', vol * 0.08);
};

export const audio = {
  unlock() {
    const c = getCtx();
    if (!c) return false;
    if (c.state === 'suspended') c.resume?.().catch(() => {});
    // Playing a silent buffer unlocks audio on older iOS WebViews.
    try {
      const buf = c.createBuffer(1, 1, c.sampleRate);
      const src = c.createBufferSource();
      src.buffer = buf;
      src.connect(c.destination);
      src.start(0);
    } catch {
      // Not critical.
    }
    return true;
  },

  setMuted(value) {
    muted = Boolean(value);
    if (ctx && master) {
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setTargetAtTime(muted ? 0 : MASTER_GAIN, t, 0.02);
    }
  },

  isMuted() {
    return muted;
  },

  playTap() {
    const c = live();
    if (!c) return;
    tone(c, 620, 0, 0.06, 'triangle', 0.18, { to: 420 });
  },

  playSelect() {
    const c = live();
    if (!c) return;
    marimba(c, midiFreq(7), 0, 0.22, 0.22);
    marimba(c, midiFreq(12), 0.06, 0.22, 0.28);
  },

  playSwap() {
    const c = live();
    if (!c) return;
    noise(c, 0, 0.14, 0.1, { type: 'bandpass', from: 500, to: 1800, q: 1.5 });
    tone(c, 330, 0, 0.14, 'sine', 0.16, { to: 560 });
  },

  playInvalid() {
    const c = live();
    if (!c) return;
    tone(c, 220, 0, 0.14, 'triangle', 0.25, { to: 180 });
    tone(c, 185, 0.12, 0.2, 'triangle', 0.25, { to: 140 });
  },

  playMatch(combo = 1) {
    const c = live();
    if (!c) return;
    const level = Math.min(8, Math.max(1, Math.floor(Number(combo)) || 1));
    const idx = level - 1;
    const root = PENTATONIC[idx];
    marimba(c, midiFreq(root), 0, 0.3, 0.55);
    marimba(c, midiFreq(PENTATONIC[Math.min(idx + 2, PENTATONIC.length - 1)]), 0.07, 0.24, 0.5);
    if (level >= 3) chime(c, midiFreq(root + 12), 0.04, 0.12, 0.7);
    if (level >= 6) chime(c, midiFreq(root + 19), 0.12, 0.1, 0.8);
  },

  playIceCrack(broken = false) {
    const c = live();
    if (!c) return;
    noise(c, 0, 0.07, 0.22, { type: 'highpass', from: 3500, q: 0.7 });
    tone(c, 2400, 0, 0.05, 'triangle', 0.1, { to: 1500 });
    if (broken) {
      noise(c, 0.05, 0.22, 0.28, { type: 'highpass', from: 2200, q: 0.7 });
      [2600, 3300, 2900, 3800].forEach((f, i) => tone(c, f, 0.06 + i * 0.045, 0.12, 'sine', 0.1, { to: f * 0.7 }));
      tone(c, 160, 0.03, 0.18, 'sine', 0.25, { to: 70 });
    }
  },

  playStripe() {
    const c = live();
    if (!c) return;
    noise(c, 0, 0.35, 0.22, { type: 'bandpass', from: 400, to: 5000, q: 2 });
    tone(c, 400, 0, 0.35, 'sawtooth', 0.09, { to: 1800 });
    marimba(c, midiFreq(19), 0.28, 0.2, 0.4);
  },

  playBomb() {
    const c = live();
    if (!c) return;
    tone(c, 150, 0, 0.5, 'sine', 0.55, { to: 38 });
    noise(c, 0, 0.45, 0.4, { type: 'lowpass', from: 1800, to: 120, q: 0.8 });
    tone(c, 900, 0, 0.1, 'square', 0.08, { to: 200 });
  },

  playBird() {
    const c = live();
    if (!c) return;
    const chirp = (start, base) => {
      tone(c, base, start, 0.1, 'sine', 0.2, { to: base * 1.6 });
      tone(c, base * 1.6, start + 0.1, 0.1, 'sine', 0.2, { to: base * 1.1 });
    };
    chirp(0, 1100);
    chirp(0.22, 1400);
    chirp(0.44, 1700);
    [0, 4, 7, 12, 16].forEach((s, i) => chime(c, midiFreq(s + 12), 0.6 + i * 0.07, 0.14, 0.7));
  },

  playGoalHit() {
    const c = live();
    if (!c) return;
    chime(c, midiFreq(12), 0, 0.26, 0.7);
    chime(c, midiFreq(19), 0.08, 0.2, 0.8);
  },

  playBonusPop() {
    const c = live();
    if (!c) return;
    const freq = 500 + Math.random() * 500;
    tone(c, freq, 0, 0.09, 'sine', 0.26, { to: freq * 2.2 });
    noise(c, 0, 0.04, 0.08, { type: 'highpass', from: 4000 });
  },

  playWin() {
    const c = live();
    if (!c) return;
    [0, 4, 7, 12, 16, 19, 24].forEach((s, i) => marimba(c, midiFreq(s), i * 0.1, 0.28, 0.6));
    [12, 16, 19, 24].forEach((s) => chime(c, midiFreq(s), 0.75, 0.14, 1.4));
  },

  playLose() {
    const c = live();
    if (!c) return;
    [7, 3, 0, -5].forEach((s, i) => {
      tone(c, midiFreq(s, C5 / 2), i * 0.2, 0.45, 'triangle', 0.26, { to: midiFreq(s - 0.6, C5 / 2) });
    });
  },
};

export default audio;
