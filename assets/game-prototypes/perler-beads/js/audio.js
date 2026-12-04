// 豆豆工坊 - 纯 WebAudio 温暖手作解压音效引擎

const PENTATONIC_HZ = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];

class CraftAudioEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.hidden = false;
    this.noiseBuffer = null;
    this.streak = 0;
    this.lastPlaceAt = 0;
    this.ironNodes = null;
  }

  ensureContext() {
    if (this.muted || this.hidden) return null;
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (!this.noiseBuffer && this.ctx) {
      const length = this.ctx.sampleRate * 1.5;
      const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i += 1) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buffer;
    }
    return this.ctx;
  }

  unlock() {
    this.ensureContext();
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.muted) {
      this.stopIroning();
    }
  }

  onHide() {
    this.hidden = true;
    this.stopIroning();
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  onShow() {
    this.hidden = false;
    if (!this.muted && this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  // 放下一颗拼豆：清脆塑料落钉音 + 温暖木琴泛音（连涂时轻柔上行）
  playBeadPlace(isCorrect = true) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    if (!isCorrect) {
      // 轻柔木质提示音（不刺耳）
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(145, now + 0.11);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.11, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.13);
      this.streak = 0;
      return;
    }

    if (now - this.lastPlaceAt < 0.42) {
      this.streak = Math.min(this.streak + 1, PENTATONIC_HZ.length - 1);
    } else {
      this.streak = 0;
    }
    this.lastPlaceAt = now;

    const baseFreq = PENTATONIC_HZ[this.streak];

    // 1. 塑料珠碰钉瞬间清脆咔哒声
    const clickOsc = ctx.createOscillator();
    const clickGain = ctx.createGain();
    clickOsc.type = 'sine';
    clickOsc.frequency.setValueAtTime(baseFreq * 2.1, now);
    clickOsc.frequency.exponentialRampToValueAtTime(baseFreq * 1.05, now + 0.032);
    clickGain.gain.setValueAtTime(0.001, now);
    clickGain.gain.linearRampToValueAtTime(0.12, now + 0.004);
    clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    clickOsc.connect(clickGain).connect(ctx.destination);
    clickOsc.start(now);
    clickOsc.stop(now + 0.06);

    // 2. 温暖丸子音尾韵
    const bodyOsc = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    bodyOsc.type = 'triangle';
    bodyOsc.frequency.setValueAtTime(baseFreq, now);
    bodyGain.gain.setValueAtTime(0.001, now);
    bodyGain.gain.linearRampToValueAtTime(0.075, now + 0.008);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    bodyOsc.connect(bodyGain).connect(ctx.destination);
    bodyOsc.start(now);
    bodyOsc.stop(now + 0.14);
  }

  // 镊子取走豆子
  playBeadRemove() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.055);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.07, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.075);
  }

  // 切换颜色盒：轻拨塑料小格沙沙声
  playColorSelect() {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2400, now);
    filter.Q.setValueAtTime(2.6, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.06, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);

    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(now, Math.random() * 0.5, 0.065);

    const tone = ctx.createOscillator();
    const tGain = ctx.createGain();
    tone.type = 'sine';
    tone.frequency.setValueAtTime(740, now);
    tGain.gain.setValueAtTime(0.001, now);
    tGain.gain.linearRampToValueAtTime(0.045, now + 0.005);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    tone.connect(tGain).connect(ctx.destination);
    tone.start(now);
    tone.stop(now + 0.055);
  }

  // 某一色全部拼完的小叮咚
  playColorFinished() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.065;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.09, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  }

  // 铺助烫纸 / 揭助烫纸的轻脆纸张沙啦声
  playPaperRustle(bright = false) {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(bright ? 1900 : 1200, now);
    filter.frequency.exponentialRampToValueAtTime(bright ? 3400 : 1750, now + 0.28);
    filter.Q.setValueAtTime(1.2, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.095, now + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(now, 0, 0.36);
  }

  // 熨斗加热持续嘶嘶声（根据移动速度动态调制音量和频段）
  updateIroning(intensity = 0) {
    if (this.muted || this.hidden || intensity <= 0.02) {
      this.stopIroning();
      return;
    }
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;

    const clamped = Math.min(1, Math.max(0.05, intensity));
    if (!this.ironNodes) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1650;
      filter.Q.value = 0.9;

      const gain = ctx.createGain();
      gain.gain.value = 0.001;

      src.connect(filter).connect(gain).connect(ctx.destination);
      src.start();
      this.ironNodes = { src, filter, gain };
    }

    const now = ctx.currentTime;
    this.ironNodes.gain.gain.setTargetAtTime(0.032 + clamped * 0.058, now, 0.06);
    this.ironNodes.filter.frequency.setTargetAtTime(1350 + clamped * 1100, now, 0.08);
  }

  stopIroning() {
    if (!this.ironNodes) return;
    const { src, gain } = this.ironNodes;
    this.ironNodes = null;
    try {
      if (this.ctx) {
        const now = this.ctx.currentTime;
        gain.gain.setTargetAtTime(0.0001, now, 0.04);
        setTimeout(() => {
          try { src.stop(); } catch (_) {}
        }, 120);
      } else {
        src.stop();
      }
    } catch (_) {}
  }

  // 完工温暖八音盒和弦
  playCompleteFanfare() {
    this.stopIroning();
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const melody = [
      { f: 523.25, t: 0.0, d: 0.36 },
      { f: 659.25, t: 0.09, d: 0.36 },
      { f: 783.99, t: 0.18, d: 0.4 },
      { f: 1046.5, t: 0.28, d: 0.68 },
      { f: 1318.51, t: 0.38, d: 0.72 },
    ];
    melody.forEach((n) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const start = now + n.t;
      osc.frequency.setValueAtTime(n.f, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.11, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, start + n.d);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + n.d + 0.03);
    });
  }

  // 双人搭子落豆轻盈气泡音
  playPartnerPop() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(990, now + 0.045);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.055, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  // 拍照定格 / 导出海报快门叮咚
  playShutter() {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(1800, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.09, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(now, 0.1, 0.07);
  }
}

export const sound = new CraftAudioEngine();
