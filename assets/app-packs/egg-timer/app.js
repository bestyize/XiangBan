(() => {
  'use strict';

  const STORAGE_KEY = 'egg-timer.prefs.v1';
  const CIRCUMFERENCE = 2 * Math.PI * 102;

  const state = {
    doneness: 54,          // 0..100 (0 = 00:00 生蛋)
    eggStyle: 'realistic',
    size: 'medium',        // small | medium | large
    temp: 'fridge',        // fridge | room
    water: 'boiling',      // boiling | cold
    screen: 'setup',       // setup | timer | done
    voiceOn: true,
    voiceStartDone: true,
    voiceStage: true,
    voiceTenSec: true,
    voiceEveryMin: false,
    voiceStyle: 'gentle',  // gentle | concise | lively
    voiceRate: 1.0,
    voiceName: 'auto',
    totalSeconds: 390,
    remainingSeconds: 390,
    targetEndAt: 0,        // wall-clock timestamp so background/hide stays accurate
    paused: false,
    timerId: null,
    iceSeconds: 30,
    iceEndAt: 0,
    iceId: null,
    sheetOpen: false,
    lastTickBucket: -1,
    lastSpokenStage: '',
    lastSpokenMin: 0,
    spokeTenSec: false,
    lightOffsetX: 0,
    lightOffsetY: 0
  };

  // ===== Protocol 2 SDK Helpers (graceful fallback in standalone browser) =====
  const xb = () => window.xb;

  function applyHostTheme(theme) {
    const t = theme || xb()?.info?.theme;
    if (t === 'dark' || t === 'light') {
      document.documentElement.setAttribute('data-theme', t);
    }
  }

  function hapticImpact(style = 'light') {
    try {
      if (xb()?.can?.('haptics')) xb().haptics.impact(style);
    } catch (_) {}
  }

  function hapticNotify(type = 'success') {
    try {
      if (xb()?.can?.('haptics')) xb().haptics.notify(type);
    } catch (_) {}
  }

  function setKeepScreenOn(on) {
    try {
      if (xb()?.can?.('screen')) xb().screen.keepOn(Boolean(on));
    } catch (_) {}
  }

  async function loadPrefs() {
    let saved = null;
    try {
      if (xb()?.storage?.get) {
        saved = await xb().storage.get(STORAGE_KEY);
      } else {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) saved = JSON.parse(raw);
      }
    } catch (_) {}

    if (saved && typeof saved === 'object') {
      if (['cartoon', 'realistic'].includes(saved.eggStyle)) state.eggStyle = saved.eggStyle;
      if (typeof saved.doneness === 'number') state.doneness = clamp(saved.doneness, 0, 100);
      if (['small', 'medium', 'large'].includes(saved.size)) state.size = saved.size;
      if (['fridge', 'room'].includes(saved.temp)) state.temp = saved.temp;
      if (['boiling', 'cold'].includes(saved.water)) state.water = saved.water;
      if (typeof saved.voiceOn === 'boolean') state.voiceOn = saved.voiceOn;
      if (typeof saved.voiceStartDone === 'boolean') state.voiceStartDone = saved.voiceStartDone;
      if (typeof saved.voiceStage === 'boolean') state.voiceStage = saved.voiceStage;
      if (typeof saved.voiceTenSec === 'boolean') state.voiceTenSec = saved.voiceTenSec;
      if (typeof saved.voiceEveryMin === 'boolean') state.voiceEveryMin = saved.voiceEveryMin;
      if (['gentle', 'concise', 'lively'].includes(saved.voiceStyle)) state.voiceStyle = saved.voiceStyle;
      if (typeof saved.voiceRate === 'number') state.voiceRate = clamp(saved.voiceRate, 0.7, 1.4);
      if (typeof saved.voiceName === 'string') state.voiceName = saved.voiceName;
    }
  }

  function savePrefs() {
    const payload = {
      doneness: state.doneness,
      eggStyle: state.eggStyle,
      size: state.size,
      temp: state.temp,
      water: state.water,
      voiceOn: state.voiceOn,
      voiceStartDone: state.voiceStartDone,
      voiceStage: state.voiceStage,
      voiceTenSec: state.voiceTenSec,
      voiceEveryMin: state.voiceEveryMin,
      voiceStyle: state.voiceStyle,
      voiceRate: state.voiceRate,
      voiceName: state.voiceName
    };
    try {
      if (xb()?.storage?.set) {
        void xb().storage.set(STORAGE_KEY, payload);
      } else {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      }
    } catch (_) {}
  }

  // ===== Web Audio Feedback (resumed on user gesture & show event per Protocol 2 §4) =====
  let audioCtx = null;
  function unlockAudio() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  window.addEventListener('pointerup', unlockAudio, { passive: true });
  window.addEventListener('touchend', unlockAudio, { passive: true });

  function playTick() {
    const ctx = unlockAudio();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(900, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(380, ctx.currentTime + 0.024);
    gain.gain.setValueAtTime(0.032, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.026);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.03);
  }

  function playChime() {
    const ctx = unlockAudio();
    if (!ctx) return;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = ctx.currentTime + i * 0.11;
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.09, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.6);
    });
  }

  // ===== Chinese Voice Broadcast =====
  const voiceToast = document.getElementById('voiceToast');
  const voiceToastText = document.getElementById('voiceToastText');
  let toastHideId = null;

  function formatSpokenDuration(sec) {
    const s = Math.max(0, Math.round(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    if (m === 0) return `${r}秒`;
    if (r === 0) return `${m}分钟`;
    return `${m}分${r}秒`;
  }

  function getStyledPhrase(type, info = {}) {
    const s = state.voiceStyle;
    if (type === 'start') {
      if (s === 'concise') return `开始煮${info.name}，时长${info.dur}`;
      if (s === 'lively') return `开煮啦！目标${info.name}，全程${info.dur}，小火微沸刚刚好！`;
      return `开始煮${info.name}，预计${info.dur}，请保持中小火微沸`;
    }
    if (type === 'stage') {
      if (s === 'concise') return `当前${info.name}`;
      if (s === 'lively') return `进度更新，已经煮到${info.name}状态啦！`;
      return `已进入${info.name}阶段`;
    }
    if (type === 'minute') {
      if (s === 'concise') return `剩余${info.dur}`;
      if (s === 'lively') return `已经煮了${info.min}分钟，还剩${info.dur}就能出锅啦！`;
      return `已煮${info.min}分钟，距离出锅还有${info.dur}`;
    }
    if (type === 'tenSec') {
      if (s === 'concise') return '剩余 10 秒，准备冷水';
      if (s === 'lively') return '倒数 10 秒啦！快准备好冷水迎接出锅！';
      return '还有 10 秒即将出锅，请准备冷水';
    }
    if (type === 'done') {
      if (s === 'concise') return `${info.name}完成，立即过冷水 30 秒`;
      if (s === 'lively') return `叮咚！完美${info.name}出锅啦，快冲冷水 30 秒锁住口感！`;
      return `${info.name}煮好啦，请立即捞出过冷水 30 秒，更好剥壳且防变老`;
    }
    if (type === 'iceStart') {
      return s === 'concise' ? '过冷水 30 秒开始' : '开始过冷水 30 秒';
    }
    if (type === 'iceDone') {
      if (s === 'concise') return '过冷水完成';
      if (s === 'lively') return '冰爽完成！快剥壳品尝你的完美水煮蛋吧！';
      return '过冷水完成，现在可以剥壳享用啦';
    }
    return '';
  }

  // ===== Offline Pre-Synthesized Edge Neural TTS Audio Player =====
  const voiceAudio = new Audio();
  voiceAudio.preload = 'auto';

  function stopVoicePlayback() {
    try {
      voiceAudio.pause();
      voiceAudio.currentTime = 0;
    } catch (_) {}
    voiceToast.classList.remove('show');
  }

  function speakVoice(clipKey, captionText) {
    if (!state.voiceOn || !clipKey) return;
    if (captionText) {
      voiceToastText.textContent = captionText;
      voiceToast.classList.add('show');
      clearTimeout(toastHideId);
      toastHideId = setTimeout(() => voiceToast.classList.remove('show'), 3800);
    }
    const style = ['gentle', 'concise', 'lively'].includes(state.voiceStyle) ? state.voiceStyle : 'gentle';
    const audioSrc = `audio/${style}/${clipKey}.mp3`;
    try {
      voiceAudio.pause();
      voiceAudio.src = audioSrc;
      voiceAudio.currentTime = 0;
      voiceAudio.playbackRate = state.voiceRate;
      if ('preservesPitch' in voiceAudio) voiceAudio.preservesPitch = true;
      const playPromise = voiceAudio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {});
      }
    } catch (_) {}
  }

  // Canvas fallback while the model loads or when WebGL is unavailable.
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };

  function lerpRGB(c1, c2, t, alpha = 1) {
    const r = Math.round(lerp(c1[0], c2[0], t));
    const g = Math.round(lerp(c1[1], c2[1], t));
    const b = Math.round(lerp(c1[2], c2[2], t));
    return alpha < 1 ? `rgba(${r},${g},${b},${alpha.toFixed(3)})` : `rgb(${r},${g},${b})`;
  }

  function mulberry32(seed) {
    return function () {
      let t = (seed += 0x6D2B79F5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const crumbTex = document.createElement('canvas');
  crumbTex.width = 220;
  crumbTex.height = 220;
  (() => {
    const c = crumbTex.getContext('2d');
    const img = c.createImageData(220, 220);
    const d = img.data;
    const rand = mulberry32(20261129);
    for (let y = 0; y < 220; y++) {
      for (let x = 0; x < 220; x++) {
        const idx = (y * 220 + x) * 4;
        const v = rand() * 0.6 + rand() * 0.4;
        if (v > 0.62) {
          d[idx] = 255; d[idx + 1] = 252; d[idx + 2] = 220;
          d[idx + 3] = Math.round((v - 0.62) * 185);
        } else if (v < 0.34) {
          d[idx] = 238; d[idx + 1] = 194; d[idx + 2] = 68;
          d[idx + 3] = Math.round((0.34 - v) * 95);
        } else {
          d[idx + 3] = 0;
        }
      }
    }
    c.putImageData(img, 0, 0);
    const r2 = mulberry32(99173);
    for (let i = 0; i < 90; i++) {
      const ang = r2() * Math.PI * 2;
      const dist = Math.sqrt(r2()) * 90;
      const px = 110 + Math.cos(ang) * dist;
      const py = 110 + Math.sin(ang) * dist;
      const rad = 0.8 + r2() * 1.8;
      c.fillStyle = r2() > 0.38 ? 'rgba(255, 253, 228, 0.34)' : 'rgba(244, 200, 74, 0.18)';
      c.beginPath();
      c.ellipse(px, py, rad, rad * (0.6 + r2() * 0.5), r2() * Math.PI, 0, Math.PI * 2);
      c.fill();
    }
  })();

  function traceEggPath(ctx, cx, cy, rx, ry, bottomFlatten = 0.028) {
    ctx.beginPath();
    const steps = 96;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2 - Math.PI / 2;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      const taper = sinA < 0
        ? 1 - 0.21 * Math.pow(-sinA, 1.35)
        : 1 + 0.045 * Math.sin(sinA * Math.PI);
      let x = cx + cosA * rx * taper;
      let y = cy + sinA * ry;
      if (sinA > 0.84) {
        y -= smoothstep(0.84, 1.0, sinA) * ry * bottomFlatten;
      }
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  function drawCartoonEgg(canvas, doneness, whole) {
    const ctx = canvas.getContext('2d');
    const cooked = clamp(doneness / 100, 0, 1);
    const ink = '#614334';

    function oval(x, y, rx, ry, color, tilt = 0) {
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, tilt, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.scale(canvas.width / 420, canvas.height / 408);
    oval(213, 371, 84, 9, 'rgba(124, 82, 44, 0.13)');
    ctx.translate(210, 193);
    ctx.rotate(whole ? -0.16 : 0.08);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = 6;
    ctx.strokeStyle = ink;
    traceEggPath(ctx, 0, 0, 132, 162);
    ctx.fillStyle = whole ? '#E3AA78' : '#E8C09C';
    ctx.fill();
    ctx.stroke();

    if (whole) {
      ctx.save();
      ctx.clip();
      traceEggPath(ctx, -12, -9, 132, 159);
      ctx.fillStyle = '#F4C793';
      ctx.fill();
      ctx.restore();
      oval(-57, -82, 10, 24, '#FFF0D8', 0.55);
      oval(-73, -53, 5, 6, '#FFF0D8');
    } else {
      traceEggPath(ctx, -4, -5, 125, 153);
      ctx.fillStyle = lerpRGB([244, 226, 187], [255, 250, 230], smoothstep(0, 0.48, cooked));
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#B78B67';
      ctx.stroke();
      ctx.translate(-3, 24);
      oval(0, 4, 80, 77, '#D49D57');
      oval(0, 0, 80, 76, lerpRGB([255, 177, 61], [255, 218, 108], cooked));
      ctx.strokeStyle = '#AD692D';
      ctx.lineWidth = 4;
      ctx.stroke();
      const jam = 1 - smoothstep(0.14, 0.9, cooked);
      if (jam > 0) oval(0, 1, 68 * jam, 62 * jam, '#FF9A39');
      oval(-32, -44, 15, 6, '#FFF3BF', -0.42);
    }

    // The face sits on the selected surface, leaving the yolk's cooked rim visible.
    const faceY = whole ? 26 : 8;
    for (const side of [-1, 1]) {
      oval(side * 26, faceY, 5, 8, ink);
      oval(side * 40, faceY + 11, 8, 4, '#ED996F');
    }
    ctx.beginPath();
    ctx.moveTo(-9, faceY + 10);
    ctx.quadraticCurveTo(0, faceY + 22, 9, faceY + 10);
    ctx.lineWidth = 4;
    ctx.strokeStyle = ink;
    ctx.stroke();
    ctx.restore();
  }

  function drawRealisticEgg(canvas, donenessVal, lx = 0, ly = 0) {
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    const t = clamp(donenessVal / 100, 0, 1);

    ctx.clearRect(0, 0, W, H);
    ctx.save();

    const cx = W * 0.5;
    const cy = H * 0.49;
    const rx = W * 0.315;
    const ry = H * 0.41;

    // 1. Clean Floating Studio Shadow
    ctx.save();
    ctx.translate(10, 18);
    ctx.filter = 'blur(20px)';
    traceEggPath(ctx, cx, cy, rx * 0.96, ry * 0.95, 0.025);
    ctx.fillStyle = 'rgba(92, 74, 52, 0.12)';
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(3, 6);
    ctx.filter = 'blur(6px)';
    traceEggPath(ctx, cx, cy, rx * 0.96, ry * 0.95, 0.025);
    ctx.fillStyle = 'rgba(92, 74, 52, 0.08)';
    ctx.fill();
    ctx.restore();

    // 2. Porcelain Egg White Body
    const whiteCooked = smoothstep(0.0, 0.32, t);
    traceEggPath(ctx, cx, cy, rx, ry, 0.028);
    const bodyGrad = ctx.createRadialGradient(
      cx - rx * 0.42, cy - ry * 0.40, rx * 0.14,
      cx + rx * 0.14, cy + ry * 0.18, ry * 1.22
    );
    bodyGrad.addColorStop(0, `rgba(255, 255, 255, ${lerp(0.76, 1.0, whiteCooked).toFixed(3)})`);
    bodyGrad.addColorStop(0.62, `rgba(253, 252, 250, ${lerp(0.66, 1.0, whiteCooked).toFixed(3)})`);
    bodyGrad.addColorStop(0.88, `rgba(243, 240, 234, ${lerp(0.72, 1.0, whiteCooked).toFixed(3)})`);
    bodyGrad.addColorStop(1, `rgba(232, 227, 219, ${lerp(0.78, 1.0, whiteCooked).toFixed(3)})`);
    ctx.fillStyle = bodyGrad;
    ctx.fill();

    // 3. Clean Albumen Cut Plane
    ctx.save();
    traceEggPath(ctx, cx - 2.2, cy - 2.2, rx * 0.945, ry * 0.945, 0.024);
    const cutAlpha = lerp(0.62, 1.0, whiteCooked);
    const cutGrad = ctx.createLinearGradient(cx - rx, cy - ry, cx + rx, cy + ry);
    cutGrad.addColorStop(0, `rgba(255, 255, 255, ${cutAlpha.toFixed(3)})`);
    cutGrad.addColorStop(0.58, `rgba(254, 253, 251, ${cutAlpha.toFixed(3)})`);
    cutGrad.addColorStop(1, `rgba(247, 244, 239, ${cutAlpha.toFixed(3)})`);
    ctx.fillStyle = cutGrad;
    ctx.fill();
    ctx.clip();

    const whiteSheen = lerp(0.85, 0.35, smoothstep(0.0, 0.8, t));
    const sheenGrad = ctx.createRadialGradient(
      cx - rx * 0.40 + lx * 7, cy - ry * 0.44 + ly * 7, 4,
      cx - rx * 0.35, cy - ry * 0.36, rx * 0.78
    );
    sheenGrad.addColorStop(0, `rgba(255, 255, 255, ${whiteSheen.toFixed(3)})`);
    sheenGrad.addColorStop(0.55, `rgba(255, 255, 255, ${(whiteSheen * 0.30).toFixed(3)})`);
    sheenGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = sheenGrad;
    ctx.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);

    const yx = cx + 0.5;
    const yy = cy + ry * 0.21;
    const yR = rx * 0.645;

    const cavGrad = ctx.createRadialGradient(yx + 2.5, yy + 3.5, yR * 0.88, yx, yy, yR * 1.06);
    cavGrad.addColorStop(0, 'rgba(210, 170, 96, 0.18)');
    cavGrad.addColorStop(0.75, 'rgba(232, 208, 162, 0.08)');
    cavGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = cavGrad;
    ctx.beginPath();
    ctx.arc(yx, yy, yR * 1.07, 0, Math.PI * 2);
    ctx.fill();

    // 4. Concentric Sunlit Yolk
    ctx.save();
    ctx.beginPath();
    ctx.arc(yx, yy, yR, 0, Math.PI * 2);
    ctx.clip();

    const outerLight = t < 0.58
      ? lerpRGB([255, 190, 48], [255, 224, 96], t / 0.58)
      : lerpRGB([255, 224, 96], [255, 245, 172], (t - 0.58) / 0.42);
    const outerMid = t < 0.58
      ? lerpRGB([255, 138, 12], [255, 198, 48], t / 0.58)
      : lerpRGB([255, 198, 48], [253, 226, 108], (t - 0.58) / 0.42);
    const outerEdge = t < 0.58
      ? lerpRGB([238, 94, 0], [244, 168, 22], t / 0.58)
      : lerpRGB([244, 168, 22], [240, 202, 74], (t - 0.58) / 0.42);

    const yolkBaseGrad = ctx.createRadialGradient(
      yx - yR * 0.28 + lx * 5, yy - yR * 0.30 + ly * 5, yR * 0.08,
      yx, yy, yR * 1.04
    );
    yolkBaseGrad.addColorStop(0, outerLight);
    yolkBaseGrad.addColorStop(0.66, outerMid);
    yolkBaseGrad.addColorStop(1, outerEdge);
    ctx.fillStyle = yolkBaseGrad;
    ctx.fillRect(yx - yR - 2, yy - yR - 2, yR * 2 + 4, yR * 2 + 4);

    const crumbOp = smoothstep(0.42, 0.92, t) * 0.68;
    if (crumbOp > 0.01) {
      ctx.save();
      ctx.globalAlpha = crumbOp;
      ctx.drawImage(crumbTex, yx - yR - 6, yy - yR - 6, yR * 2 + 12, yR * 2 + 12);
      ctx.restore();
    }

    const jammyPresence = 1 - smoothstep(0.24, 0.86, t);
    if (jammyPresence > 0.01) {
      const coreRadius = yR * lerp(0.18, 1.02, Math.pow(jammyPresence, 0.72));
      const coreGrad = ctx.createRadialGradient(
        yx - coreRadius * 0.22 + lx * 4, yy - coreRadius * 0.24 + ly * 4, coreRadius * 0.06,
        yx, yy, coreRadius
      );
      coreGrad.addColorStop(0, lerpRGB([255, 174, 28], [255, 162, 24], t));
      coreGrad.addColorStop(0.62, lerpRGB([255, 114, 4], [248, 124, 10], t));
      coreGrad.addColorStop(0.88, lerpRGB([232, 78, 0], [245, 152, 22], t));
      coreGrad.addColorStop(1, 'rgba(255, 174, 32, 0)');

      ctx.save();
      ctx.globalAlpha = smoothstep(0.0, 0.25, jammyPresence);
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(yx, yy, coreRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    const domeShadow = ctx.createRadialGradient(yx - yR * 0.34, yy - yR * 0.34, yR * 0.22, yx, yy, yR * 1.02);
    domeShadow.addColorStop(0, 'rgba(255, 255, 246, 0.16)');
    domeShadow.addColorStop(0.72, 'rgba(255, 255, 255, 0)');
    domeShadow.addColorStop(1, `rgba(214, 112, 0, ${lerp(0.20, 0.08, t).toFixed(3)})`);
    ctx.fillStyle = domeShadow;
    ctx.fillRect(yx - yR, yy - yR, yR * 2, yR * 2);

    const glossAmt = 1 - smoothstep(0.10, 0.74, t);
    if (glossAmt > 0.01) {
      ctx.save();
      const gx = yx - yR * 0.34 + lx * 7;
      const gy = yy - yR * 0.34 + ly * 7;
      ctx.translate(gx, gy);
      ctx.rotate(-0.56);
      const specGrad = ctx.createLinearGradient(0, -14, 0, 14);
      specGrad.addColorStop(0, `rgba(255, 255, 255, ${(0.88 * glossAmt).toFixed(3)})`);
      specGrad.addColorStop(0.55, `rgba(255, 252, 238, ${(0.42 * glossAmt).toFixed(3)})`);
      specGrad.addColorStop(1, 'rgba(255, 252, 238, 0)');
      ctx.fillStyle = specGrad;
      ctx.beginPath();
      ctx.ellipse(0, 0, yR * 0.30, yR * 0.145, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = `rgba(255, 255, 255, ${(0.95 * glossAmt).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(-yR * 0.18, yR * 0.14, yR * 0.072, yR * 0.045, 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = `rgba(255, 240, 178, ${(0.48 * glossAmt).toFixed(3)})`;
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.filter = 'blur(2px)';
      ctx.beginPath();
      ctx.arc(yx, yy, yR * 0.80, 0.28, 1.38);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
    ctx.restore();

    // 5. Cut-Face Bevel Highlight
    ctx.save();
    traceEggPath(ctx, cx - 2.2, cy - 2.2, rx * 0.945, ry * 0.945, 0.024);
    const rimGrad = ctx.createLinearGradient(cx - rx, cy - ry, cx + rx, cy + ry);
    rimGrad.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
    rimGrad.addColorStop(0.50, 'rgba(255, 255, 255, 0.35)');
    rimGrad.addColorStop(1, 'rgba(222, 214, 202, 0.28)');
    ctx.strokeStyle = rimGrad;
    ctx.lineWidth = 2.0;
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  // ===== Cooking Time & Doneness Metadata =====
  function formatTime(sec) {
    const s = Math.max(0, Math.round(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function getDonenessMeta(val) {
    if (val === 0) return { name: '生蛋', desc: '蛋清透明未凝固，向右拖动选择熟度', idx: 0 };
    if (val < 24) return { name: '初凝蛋', desc: '蛋白边缘开始泛白，蛋黄完全液态', idx: 0 };
    if (val < 46) return { name: '温泉蛋', desc: '蛋白半凝如嫩豆腐，蛋黄完全流心', idx: 1 };
    if (val < 66) return { name: '溏心蛋', desc: '蛋白嫩滑，蛋黄如蜂蜜般润泽', idx: 2 };
    if (val < 86) return { name: '沙心蛋', desc: '外圈绵密起沙，中心微润不噎口', idx: 3 };
    return { name: '全熟蛋', desc: '蛋黄彻底凝固，蓬松香糯好切片', idx: 4 };
  }

  function computeSeconds() {
    if (state.doneness === 0) return 0;
    let base = (state.doneness / 100) * 720;
    const factor = Math.min(1, state.doneness / 25);
    if (state.size === 'small') base -= 35 * factor;
    if (state.size === 'large') base += 40 * factor;
    if (state.temp === 'room') base -= 45 * factor;
    if (state.water === 'cold') base += 120 * factor;
    return Math.max(5, Math.round(base / 5) * 5);
  }

  // ===== DOM Refs & Ticks =====
  const navBackBtn = document.getElementById('navBackBtn');
  const navVoiceBtn = document.getElementById('navVoiceBtn');
  const navVoiceText = document.getElementById('navVoiceText');
  const navTitle = document.getElementById('navTitle');
  const screens = {
    setup: document.getElementById('screenSetup'),
    timer: document.getElementById('screenTimer'),
    done: document.getElementById('screenDone')
  };

  const rulerTicks = document.getElementById('rulerTicks');
  for (let i = 0; i < 31; i++) {
    const el = document.createElement('div');
    el.className = 'ruler-tick' + (i % 10 === 0 ? ' major' : '');
    rulerTicks.appendChild(el);
  }

  const chronoTicks = document.getElementById('chronoTicks');
  for (let i = 0; i < 60; i++) {
    const angle = (i / 60) * 360;
    const isMajor = i % 5 === 0;
    const r1 = isMajor ? 115 : 118;
    const r2 = 124;
    const rad = (angle * Math.PI) / 180;
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', (133 + r1 * Math.cos(rad)).toFixed(1));
    line.setAttribute('y1', (133 + r1 * Math.sin(rad)).toFixed(1));
    line.setAttribute('x2', (133 + r2 * Math.cos(rad)).toFixed(1));
    line.setAttribute('y2', (133 + r2 * Math.sin(rad)).toFixed(1));
    line.setAttribute('stroke', isMajor ? 'rgba(128,136,146,0.42)' : 'rgba(128,136,146,0.20)');
    line.setAttribute('stroke-width', isMajor ? '1.6' : '1.1');
    line.setAttribute('stroke-linecap', 'round');
    chronoTicks.appendChild(line);
  }

  const slider = document.getElementById('donenessSlider');
  const sliderFill = document.getElementById('sliderFill');
  const estTime = document.getElementById('estTime');
  const donenessName = document.getElementById('donenessName');
  const donenessDesc = document.getElementById('donenessDesc');
  const eggWrap = document.getElementById('eggWrap');
  const eggGlow = document.getElementById('eggGlow');
  const liveEggCanvas = document.getElementById('liveEggCanvas');
  const timerEggCanvas = document.getElementById('timerEggCanvas');
  const doneEggCanvas = document.getElementById('doneEggCanvas');
  const eggStylePicker = document.getElementById('eggStylePicker');
  const { showEgg, setStyle } = createEggView(liveEggCanvas, document.getElementById('eggShellToggle'), drawRealisticEgg, drawCartoonEgg);
  eggStylePicker.addEventListener('change', event => {
    state.eggStyle = event.target.value;
    setStyle(state.eggStyle);
    hapticImpact('light');
    savePrefs();
  });
  const btnStartBoil = document.getElementById('btnStartBoil');

  const timerDigits = document.getElementById('timerDigits');
  const timerElapsed = document.getElementById('timerElapsed');
  const chronoProgress = document.getElementById('chronoProgress');
  const timerStatusPill = document.getElementById('timerStatusPill');
  const chronoWrap = document.getElementById('chronoWrap');
  const pauseText = document.getElementById('pauseText');
  const pauseIcon = document.getElementById('pauseIcon');
  const stepFill = document.getElementById('stepFill');
  const stepStartDot = document.getElementById('stepStartDot');
  const stepMidDot = document.getElementById('stepMidDot');
  const stepEndDot = document.getElementById('stepEndDot');
  const stepStartLbl = document.getElementById('stepStartLbl');
  const stepMidLbl = document.getElementById('stepMidLbl');
  const stepEndLbl = document.getElementById('stepEndLbl');

  let wobbleTimer = null;

  function syncSegmentedControls() {
    document.querySelectorAll('.seg-control').forEach(ctrl => {
      const group = ctrl.dataset.group;
      const btns = Array.from(ctrl.querySelectorAll('.seg-btn'));
      const indicator = ctrl.querySelector('.seg-indicator');
      const idx = Math.max(0, btns.findIndex(b => b.dataset.val === state[group]));
      btns.forEach((b, i) => b.classList.toggle('active', i === idx));
      indicator.style.transform = `translateX(${idx * 100}%)`;
    });
  }

  function renderSetup(triggerWobble = false) {
    const t = state.doneness / 100;
    slider.value = state.doneness;
    sliderFill.style.width = `${Math.max(4, state.doneness)}%`;

    const tickEls = rulerTicks.children;
    for (let i = 0; i < tickEls.length; i++) {
      tickEls[i].classList.toggle('passed', (i / (tickEls.length - 1)) * 100 <= state.doneness);
    }

    showEgg(liveEggCanvas, state.doneness, state.lightOffsetX, state.lightOffsetY);
    eggGlow.style.opacity = lerp(1, 0.42, t).toFixed(2);

    const meta = getDonenessMeta(state.doneness);
    donenessName.textContent = meta.name;
    donenessDesc.textContent = meta.desc;

    document.querySelectorAll('#sliderLabels .slider-label-btn').forEach((btn, idx) => {
      btn.classList.toggle('active', idx === meta.idx);
    });

    state.totalSeconds = computeSeconds();
    estTime.textContent = formatTime(state.totalSeconds);
    btnStartBoil.disabled = state.totalSeconds === 0;
    btnStartBoil.querySelector('span').textContent = state.totalSeconds === 0 ? '请先拖动选择熟度' : '开始煮蛋';

    if (triggerWobble) {
      eggWrap.classList.add('wobble');
      clearTimeout(wobbleTimer);
      wobbleTimer = setTimeout(() => eggWrap.classList.remove('wobble'), 160);
    }
  }

  // ===== Navigation + Browser History (Protocol 2 §6.3) =====
  function showScreen(name, pushHistory = true) {
    const prev = state.screen;
    state.screen = name;
    Object.entries(screens).forEach(([k, el]) => { el.hidden = k !== name; });

    if (pushHistory && prev === 'setup' && name !== 'setup') {
      try { history.pushState({ view: name }, ''); } catch (_) {}
    }

    if (name === 'setup') {
      showEgg(liveEggCanvas, state.doneness);
      navTitle.textContent = '完美煮蛋';
      navBackBtn.hidden = true;
      navVoiceBtn.classList.remove('shifted');
      stopTimer();
      stopIceTimer();
      setKeepScreenOn(false);
    } else if (name === 'timer') {
      navTitle.textContent = '正在煮蛋';
      navBackBtn.hidden = false;
      navVoiceBtn.classList.add('shifted');
      setKeepScreenOn(true);
      updateTimerUI();
    } else if (name === 'done') {
      navTitle.textContent = '完美出锅';
      navBackBtn.hidden = false;
      navVoiceBtn.classList.add('shifted');
      stopTimer();
      setKeepScreenOn(false);
      const meta = getDonenessMeta(state.doneness);
      document.getElementById('doneBadge').textContent = `${meta.name}已就绪`;
      document.getElementById('doneSub').textContent = meta.desc;
      showEgg(doneEggCanvas, state.doneness, 0.15, -0.1);
    }
  }

  // ===== Live Boiling Timer (Wall-clock synced) =====
  function updateTimerUI() {
    timerDigits.textContent = formatTime(state.remainingSeconds);
    const elapsed = Math.max(0, state.totalSeconds - state.remainingSeconds);
    const progress = state.totalSeconds > 0 ? clamp(elapsed / state.totalSeconds, 0, 1) : 0;
    timerElapsed.textContent = `已煮 ${formatTime(elapsed)} / 目标 ${formatTime(state.totalSeconds)}`;

    const currentDoneness = progress * state.doneness;
    const shimmerX = Math.sin(progress * Math.PI * 6) * 0.22;
    showEgg(timerEggCanvas, currentDoneness, shimmerX, -0.08);

    const curMeta = getDonenessMeta(Math.round(currentDoneness));
    const targetMeta = getDonenessMeta(state.doneness);
    timerStatusPill.innerHTML = `当前：<strong>${curMeta.name}</strong> → 目标：${targetMeta.name}`;

    if (state.voiceStage && progress > 0.04 && progress < 0.96 && curMeta.name !== state.lastSpokenStage) {
      const stageClipMap = { '温泉蛋': 'stage_onsen', '溏心蛋': 'stage_soft', '沙心蛋': 'stage_sandy' };
      const clip = stageClipMap[curMeta.name];
      if (clip && curMeta.name !== targetMeta.name) {
        speakVoice(clip, getStyledPhrase('stage', { name: curMeta.name }));
      }
      state.lastSpokenStage = curMeta.name;
    }

    const elapsedMin = Math.floor(elapsed / 60);
    if (state.voiceEveryMin && elapsedMin > state.lastSpokenMin && state.remainingSeconds > 15) {
      state.lastSpokenMin = elapsedMin;
      speakVoice('minute', getStyledPhrase('minute', { min: elapsedMin, dur: formatSpokenDuration(state.remainingSeconds) }));
    }

    if (state.voiceTenSec && !state.spokeTenSec && state.totalSeconds > 15 && state.remainingSeconds <= 10 && state.remainingSeconds > 2) {
      state.spokeTenSec = true;
      speakVoice('ten_sec', getStyledPhrase('tenSec'));
    }

    chronoProgress.setAttribute('stroke-dashoffset', (CIRCUMFERENCE * (1 - progress)).toFixed(2));
    stepFill.style.width = `${(progress * 100).toFixed(1)}%`;

    stepStartDot.className = progress === 0 ? 'step-dot active' : 'step-dot done';
    stepMidDot.className = progress === 0 ? 'step-dot' : (progress < 1 ? 'step-dot active' : 'step-dot done');
    stepEndDot.className = progress >= 1 ? 'step-dot active' : 'step-dot';

    stepStartLbl.classList.toggle('active', progress === 0);
    stepMidLbl.classList.toggle('active', progress > 0 && progress < 1);
    stepEndLbl.classList.toggle('active', progress >= 1);
  }

  function startTimerLoop() {
    stopTimer();
    state.paused = false;
    state.targetEndAt = Date.now() + state.remainingSeconds * 1000;
    chronoWrap.classList.remove('paused');
    pauseText.textContent = '暂停';
    pauseIcon.innerHTML = '<rect x="6" y="4" width="4" height="16" rx="1.5"/><rect x="14" y="4" width="4" height="16" rx="1.5"/>';
    setKeepScreenOn(true);

    state.timerId = setInterval(() => {
      if (state.paused) return;
      state.remainingSeconds = Math.max(0, (state.targetEndAt - Date.now()) / 1000);
      if (state.remainingSeconds <= 0) {
        state.remainingSeconds = 0;
        updateTimerUI();
        stopTimer();
        playChime();
        hapticNotify('success');
        if (state.voiceStartDone) {
          const targetMeta = getDonenessMeta(state.doneness);
          speakVoice('done', getStyledPhrase('done', { name: targetMeta.name }));
        }
        showScreen('done', false);
      } else {
        updateTimerUI();
      }
    }, 100);
  }

  function stopTimer() {
    if (state.timerId) {
      clearInterval(state.timerId);
      state.timerId = null;
    }
  }

  // ===== Ice Bath 30s Mini Timer =====
  const btnIceBath = document.getElementById('btnIceBath');
  function stopIceTimer() {
    if (state.iceId) {
      clearInterval(state.iceId);
      state.iceId = null;
    }
    state.iceSeconds = 30;
    btnIceBath.textContent = '30s 计时';
  }

  btnIceBath.addEventListener('click', () => {
    playTick();
    hapticImpact('light');
    if (state.iceId) {
      stopIceTimer();
      return;
    }
    state.iceSeconds = 30;
    state.iceEndAt = Date.now() + 30000;
    btnIceBath.textContent = '00:30';
    if (state.voiceStartDone) speakVoice('ice_start', getStyledPhrase('iceStart'));
    state.iceId = setInterval(() => {
      state.iceSeconds = Math.max(0, Math.ceil((state.iceEndAt - Date.now()) / 1000));
      if (state.iceSeconds <= 0) {
        clearInterval(state.iceId);
        state.iceId = null;
        btnIceBath.textContent = '已过冷水 ✓';
        playChime();
        hapticNotify('success');
        if (state.voiceStartDone) speakVoice('ice_done', getStyledPhrase('iceDone'));
      } else {
        btnIceBath.textContent = `00:${String(state.iceSeconds).padStart(2, '0')}`;
      }
    }, 250);
  });

  // ===== Voice Settings Sheet =====
  const voiceSheetOverlay = document.getElementById('voiceSheetOverlay');
  const swVoiceMaster = document.getElementById('swVoiceMaster');
  const voiceDetailGroup = document.getElementById('voiceDetailGroup');
  const voiceStyleGroup = document.getElementById('voiceStyleGroup');

  function syncVoiceUI() {
    navVoiceBtn.classList.toggle('on', state.voiceOn);
    navVoiceText.textContent = state.voiceOn ? '语音' : '静音';
    swVoiceMaster.classList.toggle('on', state.voiceOn);
    swVoiceMaster.setAttribute('aria-pressed', String(state.voiceOn));
    voiceDetailGroup.classList.toggle('muted', !state.voiceOn);
    voiceStyleGroup.classList.toggle('muted', !state.voiceOn);

    document.querySelectorAll('#voiceDetailGroup .ios-switch').forEach(sw => {
      const val = Boolean(state[sw.dataset.vopt]);
      sw.classList.toggle('on', val);
      sw.setAttribute('aria-pressed', String(val));
    });

    document.querySelectorAll('#segVoiceStyle button').forEach(b => {
      b.classList.toggle('active', b.dataset.val === state.voiceStyle);
    });

    document.querySelectorAll('#segVoiceRate button').forEach(b => {
      b.classList.toggle('active', Math.abs(Number(b.dataset.val) - state.voiceRate) < 0.05);
    });
    const sel = document.getElementById('selectVoiceName');
    if (sel) {
      const has = Array.from(sel.options).some(o => o.value === state.voiceName);
      sel.value = has ? state.voiceName : 'auto';
    }
  }

  function openVoiceSheet() {
    if (state.sheetOpen) return;
    playTick();
    hapticImpact('light');
    state.sheetOpen = true;
    voiceSheetOverlay.hidden = false;
    try { history.pushState({ sheet: 'voice' }, ''); } catch (_) {}
  }

  function closeVoiceSheet(fromPopstate = false) {
    if (!state.sheetOpen) return;
    state.sheetOpen = false;
    voiceSheetOverlay.hidden = true;
    if (!fromPopstate && history.state?.sheet === 'voice') {
      try { history.back(); } catch (_) {}
    }
  }

  navVoiceBtn.addEventListener('click', openVoiceSheet);
  document.getElementById('btnCloseSheet').addEventListener('click', () => closeVoiceSheet(false));
  voiceSheetOverlay.addEventListener('click', e => {
    if (e.target === voiceSheetOverlay) closeVoiceSheet(false);
  });

  // Drag-down grabber to dismiss sheet
  const sheetGrabber = document.getElementById('sheetGrabber');
  let grabY = 0;
  sheetGrabber.addEventListener('pointerdown', e => {
    grabY = e.clientY;
    sheetGrabber.setPointerCapture(e.pointerId);
  });
  sheetGrabber.addEventListener('pointerup', e => {
    if (sheetGrabber.hasPointerCapture(e.pointerId) && e.clientY - grabY > 32) closeVoiceSheet(false);
  });

  swVoiceMaster.addEventListener('click', () => {
    playTick();
    hapticImpact('light');
    state.voiceOn = !state.voiceOn;
    syncVoiceUI();
    savePrefs();
    if (!state.voiceOn) stopVoicePlayback();
  });

  document.querySelectorAll('#voiceDetailGroup .ios-switch').forEach(sw => {
    sw.addEventListener('click', () => {
      playTick();
      hapticImpact('light');
      const key = sw.dataset.vopt;
      state[key] = !state[key];
      syncVoiceUI();
      savePrefs();
    });
  });

  document.querySelectorAll('#segVoiceStyle button').forEach(btn => {
    btn.addEventListener('click', () => {
      playTick();
      hapticImpact('light');
      state.voiceStyle = btn.dataset.val;
      syncVoiceUI();
      savePrefs();
    });
  });

  document.querySelectorAll('#segVoiceRate button').forEach(btn => {
    btn.addEventListener('click', () => {
      playTick();
      hapticImpact('light');
      state.voiceRate = Number(btn.dataset.val);
      syncVoiceUI();
      savePrefs();
    });
  });

  const selectVoiceName = document.getElementById('selectVoiceName');
  if (selectVoiceName) {
    selectVoiceName.addEventListener('change', e => {
      playTick();
      hapticImpact('light');
      state.voiceName = e.target.value;
      savePrefs();
    });
  }

  document.getElementById('btnTestVoice').addEventListener('click', () => {
    playTick();
    hapticImpact('light');
    if (!state.voiceOn) {
      state.voiceOn = true;
      syncVoiceUI();
      savePrefs();
    }
    const meta = getDonenessMeta(state.doneness || 54);
    speakVoice('done', getStyledPhrase('done', { name: meta.name }));
  });

  // ===== Main Interaction Bindings =====
  liveEggCanvas.addEventListener('pointermove', e => {
    const rect = eggWrap.getBoundingClientRect();
    state.lightOffsetX = clamp(((e.clientX - rect.left) / rect.width - 0.5) * 2, -1, 1);
    state.lightOffsetY = clamp(((e.clientY - rect.top) / rect.height - 0.5) * 2, -1, 1);
    showEgg(liveEggCanvas, state.doneness, state.lightOffsetX, state.lightOffsetY);
  });

  liveEggCanvas.addEventListener('pointerleave', () => {
    state.lightOffsetX = 0;
    state.lightOffsetY = 0;
    showEgg(liveEggCanvas, state.doneness, 0, 0);
  });

  slider.addEventListener('input', e => {
    state.doneness = Number(e.target.value);
    state.lightOffsetX = (state.doneness / 100 - 0.5) * 0.7;
    const bucket = Math.floor(state.doneness / 5);
    if (bucket !== state.lastTickBucket) {
      state.lastTickBucket = bucket;
      playTick();
      hapticImpact('light');
    }
    renderSetup(true);
  });

  slider.addEventListener('change', savePrefs);

  document.querySelectorAll('#sliderLabels .slider-label-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.doneness = Number(btn.dataset.val);
      playTick();
      hapticImpact('light');
      renderSetup(true);
      savePrefs();
    });
  });

  document.querySelectorAll('.seg-control').forEach(ctrl => {
    const group = ctrl.dataset.group;
    ctrl.querySelectorAll('.seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state[group] = btn.dataset.val;
        playTick();
        hapticImpact('light');
        syncSegmentedControls();
        renderSetup(false);
        savePrefs();
      });
    });
  });

  btnStartBoil.addEventListener('click', () => {
    if (state.totalSeconds <= 0) return;
    playTick();
    hapticImpact('medium');
    state.totalSeconds = computeSeconds();
    state.remainingSeconds = state.totalSeconds;
    state.paused = false;
    state.lastSpokenStage = '生蛋';
    state.lastSpokenMin = 0;
    state.spokeTenSec = false;
    showScreen('timer', true);
    startTimerLoop();
    if (state.voiceStartDone) {
      const meta = getDonenessMeta(state.doneness);
      speakVoice('start', getStyledPhrase('start', { name: meta.name, dur: formatSpokenDuration(state.totalSeconds) }));
    }
  });

  document.getElementById('btnPause').addEventListener('click', () => {
    playTick();
    hapticImpact('light');
    state.paused = !state.paused;
    chronoWrap.classList.toggle('paused', state.paused);
    if (state.paused) {
      pauseText.textContent = '继续';
      pauseIcon.innerHTML = '<polygon points="7,4 20,12 7,20"/>';
      setKeepScreenOn(false);
    } else {
      state.targetEndAt = Date.now() + state.remainingSeconds * 1000;
      pauseText.textContent = '暂停';
      pauseIcon.innerHTML = '<rect x="6" y="4" width="4" height="16" rx="1.5"/><rect x="14" y="4" width="4" height="16" rx="1.5"/>';
      setKeepScreenOn(true);
      if (!state.timerId) startTimerLoop();
    }
  });

  document.getElementById('btnReset').addEventListener('click', () => {
    playTick();
    hapticImpact('light');
    state.remainingSeconds = state.totalSeconds;
    state.targetEndAt = Date.now() + state.totalSeconds * 1000;
    state.lastSpokenStage = '生蛋';
    state.lastSpokenMin = 0;
    state.spokeTenSec = false;
    updateTimerUI();
  });

  function navigateBack() {
    playTick();
    if (state.sheetOpen) {
      closeVoiceSheet(false);
      return;
    }
    if (state.screen !== 'setup') {
      if (history.state?.view) {
        try { history.back(); return; } catch (_) {}
      }
      showScreen('setup', false);
    }
  }

  navBackBtn.addEventListener('click', navigateBack);
  document.getElementById('btnFinish').addEventListener('click', navigateBack);
  document.getElementById('btnAgain').addEventListener('click', () => {
    playTick();
    hapticImpact('medium');
    state.remainingSeconds = state.totalSeconds;
    state.lastSpokenStage = '生蛋';
    state.lastSpokenMin = 0;
    state.spokeTenSec = false;
    showScreen('timer', false);
    startTimerLoop();
  });

  window.addEventListener('popstate', () => {
    if (state.sheetOpen) {
      closeVoiceSheet(true);
      return;
    }
    if (state.screen !== 'setup') {
      showScreen('setup', false);
    }
  });

  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && state.sheetOpen) {
      e.preventDefault();
      closeVoiceSheet(false);
    }
  });

  // ===== Protocol 2 Lifecycle Events =====
  xb()?.on?.('theme', data => applyHostTheme(data?.theme || data));
  xb()?.on?.('show', () => {
    unlockAudio();
    if (state.screen === 'timer' && !state.paused && state.targetEndAt > 0) {
      state.remainingSeconds = Math.max(0, (state.targetEndAt - Date.now()) / 1000);
      updateTimerUI();
    }
  });
  xb()?.on?.('hide', () => {
    savePrefs();
    setKeepScreenOn(false);
  });

  // ===== Boot =====
  applyHostTheme();
  loadPrefs().then(() => {
    eggStylePicker.querySelector(`input[value="${state.eggStyle}"]`).checked = true;
    setStyle(state.eggStyle);
    eggStylePicker.disabled = false;
    syncSegmentedControls();
    syncVoiceUI();
    renderSetup(false);
    requestAnimationFrame(() => xb()?.ready?.());
  });
})();
