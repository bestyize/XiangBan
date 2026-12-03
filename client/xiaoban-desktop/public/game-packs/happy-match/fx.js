// 《快乐大消除》视觉特效：光束、爆炸、闪电、粒子、分数、连击、飞向目标、彩带。

export const PET_SRC = { fox:'./assets/pet-fox.png', frog:'./assets/pet-frog.png', chick:'./assets/pet-chick.png', hippo:'./assets/pet-hippo.png', owl:'./assets/pet-owl.png', sheep:'./assets/pet-sheep.png', bird:'./assets/pet-bird.png' };

const SVG_NS = 'http://www.w3.org/2000/svg';
const JELLY_COLORS = ['#ff6b8b', '#ffb84d', '#ffe35c', '#6ee08a', '#5cc8ff', '#b784ff'];
const PET_COLORS = {
  fox: '#ff8d47',
  frog: '#91c83e',
  chick: '#ffc234',
  hippo: '#66a6f8',
  owl: '#b485e0',
  sheep: '#eea5bd',
  bird: '#88dcd5',
};
const ICE_COLORS = ['#e8fbff', '#9be7ff', '#5cc8ff', '#ffffff'];
const FX_LIFETIME = 550;
const MAX_PARTICLES = 48;

const pct = (n, cols) => (n * 100) / cols;
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function make(parent, cls, styles = {}, tag = 'div') {
  const el = document.createElement(tag);
  el.className = cls;
  Object.assign(el.style, styles);
  parent.appendChild(el);
  return el;
}

function removeLater(el, ms = FX_LIFETIME) {
  setTimeout(() => el.remove(), ms);
}

function shake(el, amp = 4, duration = 320) {
  if (!el || reduced() || !el.animate) return;
  el.animate([
    { transform: 'translate(0,0)' },
    { transform: `translate(${-amp}px, ${amp / 2}px)` },
    { transform: `translate(${amp}px, ${-amp / 2}px)` },
    { transform: `translate(${-amp / 2}px, 0)` },
    { transform: 'translate(0,0)' },
  ], { duration, easing: 'ease-out' });
}

function beamH(layer, r, cols) {
  const el = make(layer, 'fx-laser-h', { top: `calc((${r} + 0.25) * ${pct(1, cols)}%)` });
  removeLater(el);
}

function beamV(layer, c, cols) {
  const el = make(layer, 'fx-laser-v', { left: `calc((${c} + 0.25) * ${pct(1, cols)}%)` });
  removeLater(el);
}

function blast(layer, r, c, size, cols, extra = '') {
  const el = make(layer, `fx-blast ${extra}`.trim(), {
    left: `${pct(c + 0.5, cols)}%`, top: `${pct(r + 0.5, cols)}%`,
    width: `${size}%`, height: `${size}%`,
  });
  removeLater(el);
}

function lightning(layer, from, targets, cols) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'fx-lightning');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('preserveAspectRatio', 'none');
  const pt = (r, c) => [pct(c + 0.5, cols), pct(r + 0.5, cols)];
  const [x0, y0] = pt(from.r, from.c);
  const list = targets && targets.length ? targets : [{ r: (cols - 1) / 2, c: (cols - 1) / 2 }];
  for (const t of list) {
    const [x1, y1] = pt(t.r, t.c);
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    const jx = (Math.random() - 0.5) * 8, jy = (Math.random() - 0.5) * 8;
    const d = `M${x0} ${y0} L${mx + jx} ${my + jy} L${(mx + x1) / 2 - jx} ${(my + y1) / 2 - jy} L${x1} ${y1}`;
    for (const [w, color, op] of [[2.4, '#8fd8ff', 0.55], [0.9, '#ffffff', 1]]) {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d);
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', color);
      p.setAttribute('stroke-width', w);
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
      p.setAttribute('opacity', op);
      svg.appendChild(p);
    }
  }
  layer.appendChild(svg);
  svg.animate?.([{ opacity: 1 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }], { duration: FX_LIFETIME, easing: 'ease-out' });
  removeLater(svg);
}

export function playFxEvents(boardFxEl, boardFrameEl, fxEvents, cols = 8) {
  if (!boardFxEl || !Array.isArray(fxEvents)) return;
  boardFxEl.style.setProperty('--cols', cols);
  for (const ev of fxEvents) {
    const { r = 0, c = 0 } = ev;
    switch (ev.type) {
      case 'stripe-h': case 'laser-h': beamH(boardFxEl, r, cols); break;
      case 'stripe-v': case 'laser-v': beamV(boardFxEl, c, cols); break;
      case 'cross': beamH(boardFxEl, r, cols); beamV(boardFxEl, c, cols); shake(boardFrameEl, 3); break;
      case 'cross-3': case 'stripe-bomb':
        for (let i = -1; i <= 1; i++) {
          if (r + i >= 0 && r + i < cols) beamH(boardFxEl, r + i, cols);
          if (c + i >= 0 && c + i < cols) beamV(boardFxEl, c + i, cols);
        }
        shake(boardFrameEl, 5);
        break;
      case 'bomb': blast(boardFxEl, r, c, 38, cols); shake(boardFrameEl, 4); break;
      case 'mega-bomb': case 'bomb-bomb': blast(boardFxEl, r, c, 62, cols); shake(boardFrameEl, 7, 420); break;
      case 'bird': case 'lightning': case 'bird-transform': case 'transform':
        lightning(boardFxEl, { r, c }, ev.targets || ev.cells, cols);
        break;
      case 'rainbow': case 'bird-bird': case 'rainbow-all': {
        const el = make(boardFxEl, 'fx-blast fx-rainbow', {
          left: '50%', top: '50%', width: '150%', height: '150%',
          background: 'radial-gradient(circle, #fff 0%, #ffe35c55 25%, #ff6b8b44 45%, #5cc8ff33 65%, transparent 72%)',
        });
        el.animate?.([{ opacity: 0, transform: 'translate(-50%,-50%) scale(0.2)' }, { opacity: 1, offset: 0.35 }, { opacity: 0, transform: 'translate(-50%,-50%) scale(1)' }], { duration: FX_LIFETIME, easing: 'ease-out' });
        removeLater(el);
        shake(boardFrameEl, 8, 450);
        break;
      }
      case 'bonus-burst':
        blast(boardFxEl, r, c, 46, cols, 'fx-gold');
        boardFxEl.lastElementChild.style.background = 'radial-gradient(circle, #fff8 0%, #ffd34d99 40%, transparent 70%)';
        break;
      default: break;
    }
  }
}

function burst(layer, x, y, color, n, dist, size, duration) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const d = dist * (0.5 + Math.random() * 0.7);
    const s = size * (0.7 + Math.random() * 0.6);
    const p = make(layer, 'particle', {
      left: `${x}%`, top: `${y}%`, width: `${s}px`, height: `${s}px`,
      background: color, borderRadius: '50%', position: 'absolute', pointerEvents: 'none',
    });
    const anim = p.animate?.([
      { transform: 'translate(-50%,-50%) scale(1)', opacity: 1 },
      { transform: `translate(calc(-50% + ${Math.cos(a) * d}px), calc(-50% + ${Math.sin(a) * d + 10}px)) scale(0.2)`, opacity: 0 },
    ], { duration: 420 + Math.random() * 200, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'forwards' });
    if (anim) anim.onfinish = () => p.remove(); else p.remove();
    removeLater(p, 800);
  }
}

export function spawnClearParticles(boardFxEl, cleared = [], iceDamaged = [], cols = 8) {
  if (!boardFxEl || reduced()) return;
  let budget = MAX_PARTICLES;
  for (const t of cleared) {
    if (budget <= 0) break;
    const n = Math.min(budget, 4 + Math.floor(Math.random() * 3));
    budget -= n;
    const color = PET_COLORS[t.pet] || JELLY_COLORS[(t.kind ?? t.color ?? Math.floor(Math.random() * 6)) % JELLY_COLORS.length] || JELLY_COLORS[0];
    burst(boardFxEl, pct(t.c + 0.5, cols), pct(t.r + 0.5, cols), color, n, 34, 7, 500);
  }
  for (const t of iceDamaged.slice(0, 8)) {
    const color = ICE_COLORS[Math.floor(Math.random() * ICE_COLORS.length)];
    burst(boardFxEl, pct(t.c + 0.5, cols), pct(t.r + 0.5, cols), color, 4, 40, 6, 520);
  }
}

export function showScorePop(boardFxEl, r, c, points, cols = 8) {
  if (!boardFxEl) return;
  const el = make(boardFxEl, 'score-pop', {
    position: 'absolute', left: `${pct(c + 0.5, cols)}%`, top: `${pct(r + 0.5, cols)}%`,
    font: '900 20px/1 system-ui, sans-serif', color: '#fff6c9', pointerEvents: 'none', zIndex: 5,
    textShadow: '0 0 6px #ffc83d, 0 2px 0 #c98a00, 0 0 2px #7a4a00', whiteSpace: 'nowrap',
  });
  el.textContent = `+${points}`;
  const anim = el.animate?.([
    { transform: 'translate(-50%,-30%) scale(0.6)', opacity: 0 },
    { transform: 'translate(-50%,-80%) scale(1.2)', opacity: 1, offset: 0.25 },
    { transform: 'translate(-50%,-190%) scale(1)', opacity: 0 },
  ], { duration: 800, easing: 'ease-out', fill: 'forwards' });
  if (anim) anim.onfinish = () => el.remove();
  removeLater(el, 1000);
}

const COMBO_TEXT = ['', 'NICE!', 'GOOD!', 'GREAT!', 'AMAZING!', 'UNBELIEVABLE!'];

export function showComboBanner(calloutEl, boardFrameEl, combo) {
  if (!calloutEl || combo < 2) return;
  calloutEl.textContent = COMBO_TEXT[Math.min(combo, 5)];
  calloutEl.classList.remove('show');
  void calloutEl.offsetWidth; // 强制重排以重启动画
  calloutEl.classList.add('show');
  if (calloutEl.animate && !reduced()) {
    calloutEl.animate([
      { opacity: 0, transform: 'translate(-50%,-50%) scale(0.5)' },
      { opacity: 1, transform: 'translate(-50%,-50%) scale(1.15)', offset: 0.3 },
      { opacity: 1, transform: 'translate(-50%,-50%) scale(1)', offset: 0.7 },
      { opacity: 0, transform: 'translate(-50%,-70%) scale(1)' },
    ], { duration: 900, easing: 'ease-out' });
  }
  if (combo >= 3) shake(boardFrameEl, Math.min(combo, 6));
}

export function flyToGoal(flyLayerEl, fromRect, toRect, kind, pet, onArrive) {
  if (!flyLayerEl || !fromRect || !toRect) { onArrive?.(); return; }
  const size = 34;
  const x0 = fromRect.left + fromRect.width / 2, y0 = fromRect.top + fromRect.height / 2;
  const x1 = toRect.left + toRect.width / 2, y1 = toRect.top + toRect.height / 2;
  let el;
  if (kind === 'ice') {
    el = document.createElementNS(SVG_NS, 'svg');
    el.setAttribute('viewBox', '0 0 24 24');
    el.innerHTML = '<path d="M12 1l4 7-2 3 5 1-3 6-4 5-4-5-3-6 5-1-2-3z" fill="#bff1ff" stroke="#5cc8ff" stroke-width="1.2" stroke-linejoin="round"/>';
  } else {
    el = document.createElement('img');
    el.src = PET_SRC[pet || 'fox'] || PET_SRC.fox;
    el.alt = '';
  }
  Object.assign(el.style, {
    position: 'fixed', left: `${x0 - size / 2}px`, top: `${y0 - size / 2}px`, width: `${size}px`, height: `${size}px`,
    pointerEvents: 'none', zIndex: 60, filter: 'drop-shadow(0 0 6px #ffe98a)', willChange: 'transform',
  });
  flyLayerEl.appendChild(el);
  const dx = x1 - x0, dy = y1 - y0;
  const lift = -Math.max(60, Math.abs(dy) * 0.35); // 弧线顶点上抬
  const done = () => { el.remove(); onArrive?.(); };
  if (!el.animate) { done(); return; }
  const anim = el.animate([
    { transform: 'translate(0,0) scale(1.2)', opacity: 1 },
    { transform: `translate(${dx * 0.5}px, ${dy * 0.5 + lift}px) scale(1.35)`, opacity: 1, offset: 0.5 },
    { transform: `translate(${dx}px, ${dy}px) scale(0.6)`, opacity: 0.9 },
  ], { duration: 480, easing: 'cubic-bezier(.4,0,.6,1)', fill: 'forwards' });
  anim.onfinish = done;
}

export function launchConfetti(flyLayerEl, count = 42) {
  if (!flyLayerEl) return;
  const W = window.innerWidth, H = window.innerHeight;
  for (let i = 0; i < count; i++) {
    const w = 6 + Math.random() * 6;
    const p = make(flyLayerEl, 'confetti', {
      position: 'fixed', left: `${Math.random() * W}px`, top: '-20px', width: `${w}px`, height: `${w * 1.6}px`,
      background: JELLY_COLORS[i % JELLY_COLORS.length], borderRadius: '2px', pointerEvents: 'none', zIndex: 70,
    });
    const sway = (Math.random() - 0.5) * 160;
    const dur = 1800 + Math.random() * 1400;
    const anim = p.animate?.([
      { transform: 'translate(0,0) rotate(0deg)', opacity: 1 },
      { transform: `translate(${sway}px, ${H * 0.5}px) rotate(${360 + Math.random() * 360}deg)`, opacity: 1, offset: 0.6 },
      { transform: `translate(${-sway / 2}px, ${H + 40}px) rotate(${720 + Math.random() * 360}deg)`, opacity: 0.8 },
    ], { duration: dur, delay: Math.random() * 500, easing: 'ease-in', fill: 'forwards' });
    if (anim) anim.onfinish = () => p.remove(); else p.remove();
    removeLater(p, dur + 1000);
  }
}
