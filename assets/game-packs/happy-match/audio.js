// WebAudio engine for 快乐大消除: procedural BGM, 3-bus ducking mixer,
// synthesized SFX and a voice-over scheduler (./audio/voice/*.mp3).

let ctx = null;
let masterBus = null;
let bgmBus = null;
let sfxBus = null;
let voiceBus = null;
let reverbSend = null;
let noiseBuffer = null;

let muted = false;
let musicEnabled = true;
let sfxEnabled = true;
let paused = false;
let hidden = false;
let duckUntil = 0;
let duckTimer = null;

const MASTER_GAIN = 0.7;
const BGM_BASE = 0.38;
const SFX_BASE = 0.85;
const VOICE_BASE = 1.0;
const DUCK = 0.562; // -5 dB
const REVERB_WET = 0.12;

// C major pentatonic, semitone offsets from C5, spanning two octaves.
const PENTATONIC = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21];
const C5 = 523.25;
let sfxTranspose = 0;

const midiFreq = (semis, base = C5) => base * Math.pow(2, (semis + sfxTranspose) / 12);
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

// ---------- context & mixer ----------

const makeImpulse = (c, seconds = 0.65) => {
  const len = Math.floor(c.sampleRate * seconds);
  const buf = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      const t = i / len;
      d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 2.6) * (i < 40 ? i / 40 : 1);
    }
  }
  return buf;
};

const getCtx = () => {
  if (ctx) return ctx;
  const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
    masterBus = ctx.createGain();
    masterBus.gain.value = muted ? 0 : MASTER_GAIN;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -6;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.003;
    comp.release.value = 0.25;
    masterBus.connect(comp);
    comp.connect(ctx.destination);

    bgmBus = ctx.createGain();
    sfxBus = ctx.createGain();
    voiceBus = ctx.createGain();
    bgmBus.gain.value = bgmTarget();
    sfxBus.gain.value = sfxEnabled ? SFX_BASE : 0;
    voiceBus.gain.value = sfxEnabled ? VOICE_BASE : 0;
    bgmBus.connect(masterBus);
    sfxBus.connect(masterBus);
    voiceBus.connect(masterBus);

    try {
      const conv = ctx.createConvolver();
      conv.buffer = makeImpulse(ctx);
      const wet = ctx.createGain();
      wet.gain.value = 1;
      reverbSend = ctx.createGain();
      reverbSend.gain.value = REVERB_WET;
      reverbSend.connect(conv);
      conv.connect(wet);
      wet.connect(masterBus);
    } catch {
      reverbSend = null;
    }
  } catch {
    ctx = null;
    masterBus = bgmBus = sfxBus = voiceBus = reverbSend = null;
  }
  return ctx;
};

function bgmTarget() {
  if (!musicEnabled) return 0;
  let g = BGM_BASE;
  if (paused) g *= 0.25;
  if (ctx && ctx.currentTime < duckUntil) g *= DUCK;
  return g;
}

const ramp = (param, value, time) => {
  if (!ctx || !param) return;
  const t = ctx.currentTime;
  try {
    param.cancelScheduledValues(t);
    param.setValueAtTime(param.value, t);
    param.linearRampToValueAtTime(value, t + time);
  } catch {
    // ignore
  }
};

const refreshBgm = (time = 0.05) => {
  if (bgmBus) ramp(bgmBus.gain, bgmTarget(), time);
};

// Duck BGM by -5 dB for `duration` seconds (50ms attack, 220ms release).
const duckBgm = (duration) => {
  if (!ctx || !bgmBus) return;
  duckUntil = Math.max(duckUntil, ctx.currentTime + duration);
  refreshBgm(0.05);
  if (duckTimer) clearTimeout(duckTimer);
  duckTimer = setTimeout(() => {
    duckTimer = null;
    refreshBgm(0.22);
  }, Math.max(0, (duckUntil - ctx.currentTime) * 1000) + 10);
};

// Returns the context only when SFX should be produced right now.
const live = () => {
  if (muted || !sfxEnabled) return null;
  const c = getCtx();
  if (!c) return null;
  if (c.state === 'suspended' && !hidden) c.resume?.().catch(() => {});
  return c;
};

const getNoise = (c) => {
  if (noiseBuffer && noiseBuffer.sampleRate === c.sampleRate) return noiseBuffer;
  const len = Math.floor(c.sampleRate * 1);
  noiseBuffer = c.createBuffer(1, len, c.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return noiseBuffer;
};

// ---------- synthesis primitives (absolute time, explicit destination) ----------

const env = (c, dest, t0, dur, vol, attack = 0.005, send = 0) => {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(vol, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  g.connect(dest);
  if (send > 0 && reverbSend) {
    const s = c.createGain();
    s.gain.value = send;
    g.connect(s);
    s.connect(reverbSend);
  }
  return g;
};

const oscAt = (c, dest, freq, t0, dur, type, vol, opts = {}) => {
  const osc = c.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (opts.to) osc.frequency.exponentialRampToValueAtTime(Math.max(1, opts.to), t0 + dur);
  const g = env(c, dest, t0, dur, vol, opts.attack ?? 0.005, opts.send ?? 0);
  osc.connect(g);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
};

const noiseAt = (c, dest, t0, dur, vol, opts = {}) => {
  const src = c.createBufferSource();
  src.buffer = getNoise(c);
  const f = c.createBiquadFilter();
  f.type = opts.type || 'bandpass';
  f.frequency.setValueAtTime(opts.from || 1200, t0);
  if (opts.to) f.frequency.exponentialRampToValueAtTime(Math.max(20, opts.to), t0 + dur);
  f.Q.value = opts.q ?? 1;
  const g = env(c, dest, t0, dur, vol, 0.003, opts.send ?? 0);
  src.connect(f);
  f.connect(g);
  src.start(t0, Math.random() * 0.5);
  src.stop(t0 + dur + 0.05);
};

const marimbaAt = (c, dest, freq, t0, dur, vol, send = 1) => {
  oscAt(c, dest, freq, t0, dur, 'sine', vol, { send });
  oscAt(c, dest, freq * 4, t0, dur * 0.22, 'sine', vol * 0.2, { send });
  oscAt(c, dest, freq * 2, t0, dur * 0.45, 'triangle', vol * 0.15, { send });
};

const chimeAt = (c, dest, freq, t0, dur, vol, send = 1) => {
  oscAt(c, dest, freq, t0, dur, 'sine', vol, { send });
  oscAt(c, dest, freq * 2.76, t0, dur * 0.5, 'sine', vol * 0.25, { send });
  oscAt(c, dest, freq * 5.4, t0, dur * 0.25, 'sine', vol * 0.08, { send });
};

const ukuleleAt = (c, dest, freq, t0, dur, vol) => {
  const osc = c.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(freq, t0);
  const f = c.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(freq * 6, t0);
  f.frequency.exponentialRampToValueAtTime(freq * 1.2, t0 + dur * 0.6);
  const g = env(c, dest, t0, dur, vol, 0.004, 1);
  osc.connect(f);
  f.connect(g);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
  oscAt(c, dest, freq, t0, dur * 0.8, 'triangle', vol * 0.5, { send: 1 });
};

const bassAt = (c, dest, freq, t0, dur, vol) => {
  oscAt(c, dest, freq, t0, dur, 'sine', vol, { attack: 0.012 });
  oscAt(c, dest, freq * 2, t0, dur * 0.4, 'triangle', vol * 0.18, { attack: 0.01 });
};

// Legacy relative-time helpers for SFX (sfxBus).
const tone = (c, freq, start, dur, type, vol, opts = {}) =>
  oscAt(c, sfxBus, freq, c.currentTime + start, dur, type, vol, opts);
const noise = (c, start, dur, vol, opts = {}) => noiseAt(c, sfxBus, c.currentTime + start, dur, vol, opts);
const marimba = (c, freq, start, dur, vol) => marimbaAt(c, sfxBus, freq, c.currentTime + start, dur, vol, 0.6);
const chime = (c, freq, start, dur, vol) => chimeAt(c, sfxBus, freq, c.currentTime + start, dur, vol, 1);

// ---------- BGM themes ----------

// Menu 《晴空云岛漫步》: F major, 104 BPM, 3/4, 24 bars. Chords as semitones from F.
const F = [0, 4, 7], Cc = [7, 11, 14], Dm = [9, 12, 16], Bb = [5, 9, 12], Am = [4, 7, 11], Gm = [2, 5, 9];
const MENU_CHORDS = [
  F, Cc, Dm, Bb, F, Am, Bb, Cc,
  Dm, Am, Bb, F, Gm, Cc, F, Cc,
  Bb, F, Gm, Dm, Bb, Cc, F, F,
];
const MENU_MEL = [ // per bar: [eighth index, chord-tone index, octave]
  [[0, 2, 1], [2, 1, 1], [4, 0, 1]],
  [[0, 1, 1], [3, 2, 1]],
  [[0, 2, 1], [2, 0, 1], [4, 1, 1]],
  [[0, 2, 1], [4, 0, 2]],
];

// Battle 《阳光冰屋节拍》: C major, 116 BPM, 4/4, 32 bars A-B-A'-C. Semitones from C.
const C = [0, 4, 7], G = [7, 11, 14], A = [9, 12, 16], Fm = [5, 9, 12], E = [4, 7, 11], Dd = [2, 5, 9];
const BATTLE_CHORDS = [
  C, G, A, Fm, C, G, Fm, G, // A
  Fm, C, Dd, G, E, A, Fm, G, // B
  C, G, A, Fm, C, Fm, G, C, // A'
  A, Fm, C, G, A, Fm, Dd, G, // C
];
const PENTA = [0, 2, 4, 7, 9, 12, 14, 16];
const SECTION_RIFFS = [
  [[0, 4], [2, 3], [4, 4], [6, 5], [10, 4], [12, 3]],
  [[0, 2], [3, 3], [6, 4], [8, 6], [12, 5]],
  [[0, 5], [2, 4], [4, 3], [6, 4], [8, 2], [10, 3], [12, 4]],
  [[0, 6], [4, 5], [6, 4], [8, 7], [11, 6], [14, 5]],
];

const nearestPenta = (chord, step) => {
  const target = PENTA[step % PENTA.length];
  // Bias toward chord tones if close.
  for (const n of chord) if (Math.abs(((n % 12) - (target % 12) + 12) % 12) <= 1) return target;
  return target;
};

const themes = {
  menu: { bpm: 104, stepsPerBar: 12, bars: 24, rootMidi: 65, step: 0, next: 0, gain: null, active: false, stopAt: 0 },
  battle: { bpm: 116, stepsPerBar: 16, bars: 32, rootMidi: 72, step: 0, next: 0, gain: null, active: false, stopAt: 0 },
};
let scene = 'none';
let battleMood = 'normal';
let schedTimer = null;
const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD = 0.1;

const tempoFactor = (name) => {
  if (name !== 'battle') return 1;
  if (battleMood === 'urgent') return 125 / 116;
  if (battleMood === 'bonus') return 132 / 116;
  return 1;
};

const scheduleMenuStep = (c, th, t, stepDur) => {
  const dest = th.gain;
  const total = th.stepsPerBar * th.bars;
  const s = th.step % total;
  const bar = Math.floor(s / th.stepsPerBar);
  const inBar = s % th.stepsPerBar;
  const chord = MENU_CHORDS[bar];
  const root = th.rootMidi;
  // Bass on beat 1.
  if (inBar === 0) bassAt(c, dest, mtof(root - 24 + chord[0]), t, stepDur * 10, 0.32);
  // Ukulele arpeggio on eighths (every 2 sixteenths).
  if (inBar % 2 === 0) {
    const e = inBar / 2;
    const order = [0, 1, 2, 1, 2, 1];
    ukuleleAt(c, dest, mtof(root - 12 + chord[order[e]] + (e === 2 ? 12 : 0)), t, stepDur * 5, 0.07);
  }
  // Marimba melody.
  const mel = MENU_MEL[bar % MENU_MEL.length];
  for (const [eighth, idx, oct] of mel) {
    if (inBar === eighth * 2) {
      const variation = bar >= 16 && idx === 0 ? 2 : 0;
      marimbaAt(c, dest, mtof(root + chord[idx] + (oct - 1) * 12 + variation), t, stepDur * 6, 0.16, 1.4);
    }
  }
  // Wind chimes every 4 bars.
  if (bar % 4 === 3 && inBar === 6) {
    [24, 28, 31, 36].forEach((n, i) => chimeAt(c, dest, mtof(root + n), t + i * stepDur * 0.7, 1.2, 0.035, 2));
  }
};

const scheduleBattleStep = (c, th, t, stepDur) => {
  const dest = th.gain;
  const total = th.stepsPerBar * th.bars;
  const s = th.step % total;
  const bar = Math.floor(s / th.stepsPerBar);
  const inBar = s % th.stepsPerBar;
  const section = Math.floor(bar / 8);
  const chord = BATTLE_CHORDS[bar];
  const tr = battleMood === 'bonus' ? 2 : 0;
  const root = th.rootMidi + tr;
  // Rounded bass on 1 and 3 (with pickup on "and of 4" in sections B/C).
  if (inBar === 0 || inBar === 8) bassAt(c, dest, mtof(root - 36 + chord[0] + (inBar === 8 ? 0 : 0)), t, stepDur * 6, 0.34);
  if ((section === 1 || section === 3) && inBar === 14) bassAt(c, dest, mtof(root - 36 + chord[1]), t, stepDur * 2, 0.22);
  // Shaker 16ths.
  noiseAt(c, dest, t, stepDur * 0.7, inBar % 4 === 2 ? 0.05 : 0.025, { type: 'highpass', from: 6500, q: 0.7 });
  // Soft clap/snap on 2 & 4.
  if (inBar === 4 || inBar === 12) {
    noiseAt(c, dest, t, 0.09, 0.09, { type: 'bandpass', from: 1800, q: 1.2, send: 1.2 });
    noiseAt(c, dest, t + 0.012, 0.06, 0.06, { type: 'bandpass', from: 2400, q: 1.5 });
  }
  // Chord pad pluck on off-beats.
  if (inBar % 4 === 2) {
    chord.forEach((n) => ukuleleAt(c, dest, mtof(root - 12 + n), t, stepDur * 3, 0.025));
  }
  // Xylophone pentatonic melody.
  const riff = SECTION_RIFFS[section];
  for (const [pos, deg] of riff) {
    if (inBar === pos) {
      const varied = section === 2 && bar % 2 === 1 ? deg + 1 : deg;
      const n = nearestPenta(chord, varied);
      marimbaAt(c, dest, mtof(root + n), t, stepDur * 4, 0.15, 1);
      oscAt(c, dest, mtof(root + n + 12), t, stepDur * 1.2, 'sine', 0.03, { send: 1 });
    }
  }
  // Urgent: woodblock pulse on beats.
  if (battleMood === 'urgent' && inBar % 4 === 0) {
    oscAt(c, dest, 1250, t, 0.05, 'sine', 0.09, { to: 900 });
    noiseAt(c, dest, t, 0.03, 0.04, { type: 'bandpass', from: 2000, q: 4 });
  }
  // Bonus: sparkling upward harp arpeggios every bar.
  if (battleMood === 'bonus' && inBar === 0) {
    [0, 4, 7, 12, 16, 19, 24].forEach((n, i) =>
      oscAt(c, dest, mtof(root + 12 + n), t + i * stepDur * 0.5, 0.6, 'triangle', 0.04, { send: 2 }),
    );
  }
};

const scheduler = () => {
  const c = ctx;
  if (!c) return;
  const now = c.currentTime;
  let anyActive = false;
  for (const name of Object.keys(themes)) {
    const th = themes[name];
    if (!th.active) continue;
    if (th.stopAt && now >= th.stopAt) {
      th.active = false;
      th.stopAt = 0;
      try { th.gain.disconnect(); } catch { /* ignore */ }
      th.gain = null;
      continue;
    }
    anyActive = true;
    if (th.next < now - 0.2) th.next = now + 0.02; // resync after suspend
    const stepDur = 60 / (th.bpm * tempoFactor(name)) / 4;
    while (th.next < now + SCHEDULE_AHEAD) {
      if (musicEnabled && !muted && !hidden) {
        try {
          if (name === 'menu') scheduleMenuStep(c, th, th.next, stepDur);
          else scheduleBattleStep(c, th, th.next, stepDur);
        } catch {
          // ignore scheduling glitches
        }
      }
      th.next += stepDur;
      th.step = (th.step + 1) % (th.stepsPerBar * th.bars);
    }
  }
  if (!anyActive && schedTimer) {
    clearInterval(schedTimer);
    schedTimer = null;
  }
};

const ensureScheduler = () => {
  if (!schedTimer) schedTimer = setInterval(scheduler, LOOKAHEAD_MS);
};

const startTheme = (name) => {
  const c = getCtx();
  if (!c) return;
  const th = themes[name];
  if (th.active && !th.stopAt) return;
  if (!th.gain) {
    th.gain = c.createGain();
    th.gain.gain.value = 0;
    th.gain.connect(bgmBus);
  }
  if (!th.active) {
    th.step = 0;
    th.next = c.currentTime + 0.05;
  }
  th.active = true;
  th.stopAt = 0;
  ramp(th.gain.gain, 1, 0.4);
  ensureScheduler();
};

const stopTheme = (name) => {
  const th = themes[name];
  if (!th.active || !ctx || !th.gain) return;
  ramp(th.gain.gain, 0, 0.4);
  th.stopAt = ctx.currentTime + 0.45;
};

// ---------- voice scheduler ----------

const VOICE_IDS = [
  'voice-nice', 'voice-good', 'voice-great', 'voice-amazing', 'voice-unbelievable',
  'voice-bird', 'voice-super', 'voice-ice-clear', 'voice-start', 'voice-low-moves',
  'voice-bonus', 'voice-win', 'voice-retry',
];
const VOICE_PRIORITY = {
  'voice-bonus': 0, 'voice-win': 0, 'voice-retry': 0,
  'voice-unbelievable': 1, 'voice-bird': 1, 'voice-super': 1, 'voice-ice-clear': 1,
  'voice-great': 2, 'voice-amazing': 2, 'voice-start': 2, 'voice-low-moves': 2,
  'voice-nice': 3, 'voice-good': 3,
};
const VOICE_COOLDOWN = { 'voice-bird': 4, 'voice-super': 3 };
const ONCE_PER_MATCH = new Set([
  'voice-ice-clear', 'voice-start', 'voice-low-moves', 'voice-bonus', 'voice-win', 'voice-retry',
]);
const GLOBAL_SPACING = 1.1;

const voiceBuffers = new Map();
const voiceLoading = new Map();
const voiceLastPlayed = new Map();
const voiceUsedThisMatch = new Set();
let lastVoiceAt = -Infinity;
let currentVoice = null;

const voiceUrl = (id) => {
  try {
    return new URL(`./audio/voice/${id}.mp3`, import.meta.url).href;
  } catch {
    return `./audio/voice/${id}.mp3`;
  }
};

const loadVoice = (id) => {
  if (voiceBuffers.has(id)) return Promise.resolve(voiceBuffers.get(id));
  if (voiceLoading.has(id)) return voiceLoading.get(id);
  const c = getCtx();
  if (!c || typeof fetch !== 'function') return Promise.resolve(null);
  const p = fetch(voiceUrl(id))
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .then((ab) => (ab ? new Promise((res) => {
      try {
        const out = c.decodeAudioData(ab, res, () => res(null));
        if (out && typeof out.then === 'function') out.then(res, () => res(null));
      } catch {
        res(null);
      }
    }) : null))
    .catch(() => null)
    .then((buf) => {
      voiceLoading.delete(id);
      if (buf) voiceBuffers.set(id, buf);
      return buf;
    });
  voiceLoading.set(id, p);
  return p;
};

const parsePriority = (p) => {
  if (typeof p === 'number') return p;
  const m = /^P?([0-3])$/i.exec(String(p || ''));
  return m ? Number(m[1]) : 2;
};

const stopCurrentVoice = (fade = 0.06) => {
  if (!currentVoice || !ctx) return;
  const { src, gain } = currentVoice;
  try {
    ramp(gain.gain, 0, fade);
    src.stop(ctx.currentTime + fade + 0.01);
  } catch {
    // ignore
  }
  currentVoice = null;
};

const playVoiceImpl = (id, priority) => {
  if (!VOICE_IDS.includes(id)) return false;
  if (muted || !sfxEnabled || hidden) return false;
  const c = getCtx();
  if (!c) return false;
  const prio = VOICE_PRIORITY[id] ?? parsePriority(priority);
  const now = c.currentTime;
  if (ONCE_PER_MATCH.has(id) && voiceUsedThisMatch.has(id)) return false;
  const cd = VOICE_COOLDOWN[id];
  if (cd && now - (voiceLastPlayed.get(id) ?? -Infinity) < cd) return false;
  const playing = currentVoice && now < currentVoice.endsAt;
  if (prio !== 0) {
    if (now - lastVoiceAt < GLOBAL_SPACING) return false;
    if (playing) return false;
  }
  const buf = voiceBuffers.get(id);
  if (!buf) {
    loadVoice(id);
    return false;
  }
  if (playing) {
    if (currentVoice.priority === 0 && prio === 0) stopCurrentVoice(0.06);
    else stopCurrentVoice(0.06);
  }
  try {
    const src = c.createBufferSource();
    src.buffer = buf;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(1, now + 0.01);
    src.connect(g);
    g.connect(voiceBus);
    src.start(now);
    const entry = { id, src, gain: g, priority: prio, endsAt: now + buf.duration };
    currentVoice = entry;
    src.onended = () => {
      if (currentVoice === entry) currentVoice = null;
    };
    lastVoiceAt = now;
    voiceLastPlayed.set(id, now);
    if (ONCE_PER_MATCH.has(id)) voiceUsedThisMatch.add(id);
    duckBgm(buf.duration);
    return true;
  } catch {
    return false;
  }
};

// ---------- public API ----------

const applySwitches = () => {
  if (!ctx) return;
  ramp(masterBus.gain, muted ? 0 : MASTER_GAIN, 0.05);
  ramp(sfxBus.gain, sfxEnabled ? SFX_BASE : 0, 0.05);
  ramp(voiceBus.gain, sfxEnabled ? VOICE_BASE : 0, 0.05);
  if (!sfxEnabled) stopCurrentVoice(0.06);
  refreshBgm(0.1);
};

export const audio = {
  unlock() {
    const c = getCtx();
    if (!c) return false;
    if (c.state === 'suspended' && !hidden) c.resume?.().catch(() => {});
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
    applySwitches();
  },

  isMuted() {
    return muted;
  },

  setMusicEnabled(value) {
    musicEnabled = Boolean(value);
    applySwitches();
  },

  isMusicEnabled() {
    return musicEnabled;
  },

  setSfxEnabled(value) {
    sfxEnabled = Boolean(value);
    applySwitches();
  },

  isSfxEnabled() {
    return sfxEnabled;
  },

  // ----- BGM -----

  setScene(name) {
    const next = name === 'menu' || name === 'battle' ? name : 'none';
    if (!getCtx()) {
      scene = next;
      return;
    }
    scene = next;
    for (const key of Object.keys(themes)) if (key !== next) stopTheme(key);
    if (next !== 'none') startTheme(next);
    if (next !== 'battle') this.setBattleMood('normal');
  },

  getScene() {
    return scene;
  },

  setBattleMood(mood) {
    battleMood = mood === 'urgent' || mood === 'bonus' ? mood : 'normal';
    sfxTranspose = battleMood === 'bonus' ? 2 : 0;
  },

  getBattleMood() {
    return battleMood;
  },

  setPaused(value) {
    paused = Boolean(value);
    refreshBgm(0.25);
  },

  onHide() {
    hidden = true;
    const c = ctx;
    if (!c) return;
    ramp(masterBus.gain, 0, 0.25);
    stopCurrentVoice(0.06);
    setTimeout(() => {
      if (hidden && c.state === 'running') c.suspend?.().catch(() => {});
    }, 260);
  },

  onShow() {
    hidden = false;
    const c = ctx;
    if (!c) return;
    const p = c.state === 'suspended' ? c.resume?.() : null;
    const fadeIn = () => {
      if (hidden) return;
      for (const th of Object.values(themes)) if (th.active) th.next = c.currentTime + 0.05;
      ramp(masterBus.gain, muted ? 0 : MASTER_GAIN, 0.4);
    };
    if (p && typeof p.then === 'function') p.then(fadeIn, fadeIn);
    else fadeIn();
  },

  // ----- voice -----

  preloadVoices() {
    if (!getCtx()) return;
    VOICE_IDS.forEach((id) => loadVoice(id));
  },

  playVoice(id, priority = 'P2') {
    return playVoiceImpl(id, priority);
  },

  announceWave({ maxCombo = 0, hadBird = false, hadDualSpecial = false, iceCleared = false } = {}) {
    const combo = Number(maxCombo) || 0;
    const candidates = [];
    if (hadDualSpecial) candidates.push('voice-super');
    if (hadBird) candidates.push('voice-bird');
    if (iceCleared) candidates.push('voice-ice-clear');
    if (combo >= 6) candidates.push('voice-unbelievable');
    else if (combo >= 5) candidates.push('voice-amazing');
    else if (combo >= 4) candidates.push('voice-great');
    else if (combo >= 3) candidates.push('voice-good');
    else if (combo >= 2) candidates.push('voice-nice');
    candidates.sort((a, b) => VOICE_PRIORITY[a] - VOICE_PRIORITY[b]);
    // One voice per wave: first candidate that passes the guards wins.
    for (const id of candidates) if (playVoiceImpl(id)) return id;
    return null;
  },

  resetMatchVoiceGuards() {
    voiceUsedThisMatch.clear();
  },

  // ----- SFX -----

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
      chime(c, midiFreq(24), 0.06, 0.12, 0.5);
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
    [0, 4, 7, 12].forEach((s, i) => chime(c, midiFreq(s + 12), 0.6 + i * 0.06, 0.1, 0.6));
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

  playChime() {
    const c = live();
    if (!c) return;
    const n = PENTATONIC[5 + Math.floor(Math.random() * 4)];
    chime(c, midiFreq(n), 0, 0.2, 0.9);
    chime(c, midiFreq(n + 7), 0.07, 0.1, 0.8);
  },

  playWin() {
    const c = live();
    if (!c) return;
    duckBgm(2.2);
    [0, 4, 7, 12, 16, 19, 24].forEach((s, i) => marimba(c, midiFreq(s), i * 0.1, 0.28, 0.6));
    [12, 16, 19, 24].forEach((s) => chime(c, midiFreq(s), 0.75, 0.14, 1.4));
    [24, 28, 31, 36].forEach((s, i) => chime(c, midiFreq(s), 1.0 + i * 0.08, 0.06, 1.2));
  },

  playLose() {
    const c = live();
    if (!c) return;
    duckBgm(2.4);
    // Gentle encouraging Am - F - G cadence (semitones from C4).
    const base = C5 / 2;
    [[9, 12, 16], [5, 9, 12], [7, 11, 14]].forEach((chord, i) => {
      chord.forEach((s) => tone(c, base * Math.pow(2, s / 12), i * 0.5, 0.8, 'triangle', 0.1, { attack: 0.03, send: 1 }));
      tone(c, (base / 2) * Math.pow(2, chord[0] / 12), i * 0.5, 0.8, 'sine', 0.2, { attack: 0.02 });
    });
    marimba(c, base * Math.pow(2, 19 / 12), 1.5, 0.6, 0.3);
  },
};

export default audio;
