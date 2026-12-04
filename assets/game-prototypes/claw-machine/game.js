(() => {
  const canvas = document.querySelector('#glass');
  const paint = ClawScene.create(canvas);
  const status = document.querySelector('#status');
  const coinCount = document.querySelector('#coin-count');
  const credits = document.querySelector('#credits');
  const countdown = document.querySelector('#countdown');
  const wallet = document.querySelector('#wallet');
  const coinSlot = document.querySelector('#coin-slot');
  const coinLabel = document.querySelector('#coin-label');
  const grab = document.querySelector('#grab');
  const grabLabel = document.querySelector('#grab-label');
  const chute = document.querySelector('#chute');
  const chuteLabel = document.querySelector('#chute-label');
  const lastToy = document.querySelector('#last-toy');
  const collection = document.querySelector('#collection-list');
  const collectionCount = document.querySelector('#collection-count');
  const totalCaught = document.querySelector('#total-caught');
  const totalKinds = document.querySelector('#total-kinds');
  const pageTitle = document.querySelector('#page-title');
  const pages = Array.from(document.querySelectorAll('[data-page]'));
  const tabs = document.querySelectorAll('.tabbar a');
  const stick = document.querySelector('#stick');
  const joystick = document.querySelector('#joystick');
  const sound = document.querySelector('#sound');
  const soundLabel = document.querySelector('#sound-label');
  const saveNote = document.querySelector('#save-note');

  const kinds = [
    { id: 'bunny', name: '奶油兔', size: 134, grip: 0.37, color: '#f2d9da' },
    { id: 'duck', name: '柚子鸭', size: 115, grip: 0.42, color: '#f9e4ae' },
    { id: 'bear', name: '焦糖熊', size: 119, grip: 0.46, color: '#edd3bd' },
    { id: 'frog', name: '薄荷蛙', size: 115, grip: 0.47, color: '#d6e9d2' },
  ];

  const layout = [
    [0.12, 0.19, 1, -0.18], [0.31, 0.16, 2, 0.13], [0.50, 0.23, 0, 0.04],
    [0.69, 0.18, 3, -0.12], [0.88, 0.21, 1, 0.18],
    [0.16, 0.49, 3, -0.12], [0.37, 0.53, 0, 0.15], [0.60, 0.55, 1, -0.16], [0.83, 0.51, 2, 0.12],
    [0.34, 0.83, 2, -0.16], [0.58, 0.86, 3, 0.12], [0.83, 0.81, 0, 0.15],
  ];

  const refillCoins = 6;
  const aimDuration = 25_000;
  const parkedHeight = 187;
  const phases = { lower: 0.68, close: 0.24, lift: 0.72, return: 0.78, release: 0.56 };
  const directions = { up: [0, -1], left: [-1, 0], right: [1, 0], down: [0, 1] };
  const keys = { ArrowUp: 'up', ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'down' };
  const stickTravel = 26;
  const stickDeadZone = 0.12;
  const aimPrompt = '推摇杆，把瞄准圈移向玩偶。';
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const inputs = new Map();
  const claw = { ...ClawScene.chute, lift: parkedHeight, open: 1, sway: 0 };
  const moveButtons = Array.from(stick.querySelectorAll('button'));
  const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
  const mix = (a, b, p) => a + (b - a) * p;
  const ease = p => p * p * (3 - 2 * p);

  const save = ClawSave.create(legacy => ({
    version: 1,
    coins: refillCoins,
    credits: 0,
    nextId: 1,
    batch: 0,
    stock: layout.map((_, id) => id),
    counts: Object.fromEntries(kinds.map(({ id }) => {
      const count = legacy?.[id];
      return [id, Number.isSafeInteger(count) && count > 0 ? count : 0];
    })),
    active: null,
    tray: null,
    sound: false,
  }));

  let cabinet = null;
  let busy = false;
  let toys = [];
  let turn = null;
  let payload = null;
  let idleMessage = '';
  let frame = null;
  let lastTime = null;
  let aimDeadline = null;
  let pausedAim = aimDuration;
  let lastAimSave = -Infinity;
  let moveDelay = 0;
  let stickDrag = null;
  let audio = null;
  let activePage = '';

  for (const kind of kinds) {
    const item = document.createElement('li');
    item.className = 'collection-item';
    item.style.setProperty('--toy-color', kind.color);
    item.innerHTML = `<div class="toy-display"><img src="toys/${kind.id}.webp" alt=""></div>
      <strong>${kind.name}</strong><span class="toy-count"></span>`;
    kind.item = item;
    kind.image = item.querySelector('img');
    kind.countLabel = item.querySelector('.toy-count');
    kind.image.addEventListener('load', queueFrame);
    collection.append(item);
  }

  function updateCollection() {
    let collected = 0;
    let caught = 0;
    for (const kind of kinds) {
      const count = cabinet.counts[kind.id];
      kind.item.classList.toggle('collected', count > 0);
      kind.countLabel.textContent = count > 0 ? `已抓到 ${count} 只` : '未收集';
      caught += count;
      if (count > 0) collected++;
    }
    collectionCount.value = `${collected} / ${kinds.length}`;
    totalCaught.value = String(caught);
    totalKinds.value = collectionCount.value;
  }

  function showPage() {
    const hash = location.hash.slice(1);
    const page = pages.find(candidate => candidate.dataset.page === hash) ?? pages[0];
    if (activePage === page.dataset.page) return;
    pauseAim();
    activePage = page.dataset.page;
    for (const candidate of pages) candidate.hidden = candidate !== page;
    for (const tab of tabs) {
      if (tab.hash === `#${activePage}`) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    pageTitle.textContent = page.dataset.title;
    document.title = activePage === 'play' ? page.dataset.title : `${page.dataset.title} · 口袋娃娃机`;
    window.scrollTo(0, 0);
    resumeAim();
    clearInputs();
  }

  function play(notes) {
    if (!cabinet.sound || !audio || audio.state !== 'running') return;
    notes.forEach((frequency, i) => {
      const start = audio.currentTime + i * 0.085;
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = 'triangle';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.065, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.14);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.15);
    });
  }

  const Audio = window.AudioContext || window.webkitAudioContext;
  function resumeSound() {
    try {
      audio ??= new Audio();
      if (audio.state !== 'running') void audio.resume().catch(() => {});
    } catch {
      // The controls remain usable when the browser blocks audio.
    }
  }

  sound.addEventListener('click', () => {
    const enabled = !cabinet.sound;
    if (enabled) resumeSound();
    editCabinet(next => {
      next.sound = enabled;
      return true;
    }, () => {
      if (enabled) play([523, 659]);
      else void audio?.suspend().catch(() => {});
    });
  });

  function setStatus(message) {
    if (status.textContent !== message) status.textContent = message;
  }

  function aiming() {
    return cabinet.active?.stage === 'aim';
  }

  function timeLeft(now) {
    return aimDeadline === null ? pausedAim : clamp(aimDeadline - now, 0, aimDuration);
  }

  function rememberAim(now, force = false) {
    if (!aiming() || (!force && now - lastAimSave < 500)) return;
    save.writeAim({ id: cabinet.active.id, x: claw.x, z: claw.z, remaining: timeLeft(now) });
    lastAimSave = now;
  }

  function pauseAim() {
    if (aimDeadline === null) return;
    const now = performance.now();
    pausedAim = timeLeft(now);
    aimDeadline = null;
    rememberAim(now, true);
  }

  function resumeAim() {
    if (aiming() && aimDeadline === null && activePage === 'play' && !document.hidden) {
      aimDeadline = performance.now() + pausedAim;
    }
  }

  function updateClock(now) {
    const seconds = aiming() ? Math.ceil(timeLeft(now) / 1000) : null;
    const value = seconds === null ? '--' : String(seconds).padStart(2, '0');
    if (countdown.value !== value) countdown.value = value;
    countdown.classList.toggle('urgent', seconds !== null && seconds <= 5);
  }

  function updateControls() {
    const { active, coins, stock, tray } = cabinet;
    const stocked = stock.length > 0;
    const canRefill = coins === 0 && cabinet.credits === 0;
    coinCount.value = String(coins).padStart(2, '0');
    wallet.value = String(coins);
    credits.value = String(cabinet.credits).padStart(2, '0');
    coinSlot.disabled = busy || Boolean(active) || !stocked || (coins === 0 && !canRefill);
    coinLabel.textContent = canRefill ? '领取试玩币' : '投币';
    grab.disabled = busy || Boolean(turn) || (!active && stocked && cabinet.credits === 0);
    grabLabel.textContent = stocked ? (active ? (aiming() ? '下爪' : '抓取中') : '开始') : '补货';
    const locked = busy || !aiming();
    stick.classList.toggle('locked', locked);
    for (const button of moveButtons) button.disabled = locked;
    const prize = kinds.find(kind => kind.id === tray?.kind);
    chute.disabled = busy || !prize;
    chuteLabel.textContent = prize ? `取走${prize.name}` : '取物口';
    if (prize && prize.image.src !== lastToy.src) lastToy.src = prize.image.src;
    lastToy.hidden = !prize;
    sound.disabled = busy || !Audio;
    sound.setAttribute('aria-pressed', String(cabinet.sound));
    soundLabel.textContent = Audio ? (cabinet.sound ? '已开启' : '已关闭') : '当前不可用';
    saveNote.textContent = save.isPersistent() ? '试玩进度和收藏保存在当前浏览器。' : '试玩进度和收藏仅保存在本次访问中。';
  }

  function restoreCabinet(next) {
    const previous = cabinet;
    cabinet = next;
    if (!previous || previous.batch !== next.batch || previous.stock.length !== next.stock.length) {
      toys = next.stock.map(id => {
        const [x, z, index, tilt] = layout[id];
        return { id, x, z, kind: kinds[(index + next.batch) % kinds.length], tilt };
      }).sort((a, b) => a.z - b.z);
    }
    const active = next.active;
    if (!previous || previous.active?.id !== active?.id || previous.active?.stage !== active?.stage) {
      aimDeadline = null;
      lastAimSave = -Infinity;
      lastTime = null;
      turn = null;
      payload = null;
      idleMessage = '';
      Object.assign(claw, ClawScene.chute, { lift: parkedHeight, open: 1, sway: 0 });
      clearInputs();
      if (aiming()) {
        const checkpoint = save.readAim(active.id);
        pausedAim = Number.isFinite(checkpoint?.remaining) ? clamp(checkpoint.remaining, 0, aimDuration) : aimDuration;
        if (Number.isFinite(checkpoint?.x) && Number.isFinite(checkpoint?.z)) {
          claw.x = clamp(checkpoint.x, 0.073, 0.927);
          claw.z = clamp(checkpoint.z, 0.1, 0.92);
        }
        resumeAim();
      } else if (active) {
        claw.x = active.x;
        claw.z = active.z;
        const toy = toys.find(candidate => candidate.id === active.target);
        const grip = toy && ClawScene.gripPoint(toy);
        turn = {
          id: active.id, x: claw.x, z: claw.z, toy, grip,
          steady: active.steady && Boolean(toy), gripHeight: grip ? grip.lift + ClawScene.jawReach : 36,
          phase: 'lower', elapsed: 0,
        };
        setStatus(active.automatic ? '时间到，自动下爪…' : '下爪中…');
      }
    }
    updateCollection();
    updateClock(performance.now());
    updateControls();
    queueFrame();
  }

  async function editCabinet(change, after) {
    if (busy) return;
    busy = true;
    updateControls();
    try {
      const result = await save.update(change);
      restoreCabinet(result.cabinet);
      if (result.applied) after?.(result.applied);
    } catch {
      idleMessage = '存档暂时无法更新，请重试。';
    } finally {
      busy = false;
      updateControls();
      queueFrame();
    }
  }

  function readyPrompt() {
    if (cabinet.stock.length === 0) return '柜内空了，按「补货」。';
    if (cabinet.tray) return '点亮起的取物口拿走玩偶。';
    if (cabinet.credits > 0) return '已投币，按「开始」。';
    if (cabinet.coins === 0) return '领取试玩币，继续抓娃娃。';
    return '投入一枚试玩币，然后按开始。';
  }

  function insertCoin() {
    editCabinet(next => {
      if (next.active || next.stock.length === 0) return false;
      if (next.coins > 0) {
        next.coins--;
        next.credits++;
        return 'coin';
      }
      if (next.credits > 0) return false;
      next.coins = refillCoins;
      return 'refill';
    }, effect => {
      idleMessage = effect === 'refill' ? `领取了 ${refillCoins} 枚试玩币。` : '已投币，按「开始」。';
      if (effect === 'coin' && !reducedMotion.matches) {
        coinSlot.animate([{ filter: 'brightness(1.24)' }, { filter: 'brightness(1)' }], { duration: 250 });
      }
      play([932, 1397]);
    });
  }

  function mainAction() {
    if (activePage !== 'play' || document.hidden || busy || turn) return;
    if (aiming()) {
      startGrab(timeLeft(performance.now()) === 0);
      return;
    }
    if (cabinet.stock.length === 0) {
      editCabinet(next => {
        if (next.active || next.stock.length > 0) return false;
        next.batch++;
        next.stock = layout.map((_, id) => id);
        return true;
      }, () => { idleMessage = '玩偶补满了。'; });
      return;
    }
    if (cabinet.credits === 0) return;
    editCabinet(next => {
      if (next.active || next.credits === 0 || next.stock.length === 0) return false;
      next.credits--;
      next.active = { id: next.nextId++, stage: 'aim' };
      return true;
    }, () => play([392, 523]));
  }

  function targetAtClaw() {
    let nearest = null;
    let distance = 0.111;
    for (const toy of toys) {
      const grip = ClawScene.gripPoint(toy);
      const offset = Math.hypot((grip.x - claw.x) * 1.4, grip.z - claw.z);
      if (offset < distance) {
        nearest = { toy, grip, steady: offset <= 0.057 };
        distance = offset;
      }
    }
    return nearest;
  }

  function changePhase(phase, message) {
    turn.phase = phase;
    turn.elapsed = 0;
    setStatus(message);
  }

  function startGrab(automatic) {
    if (!aiming() || busy) return;
    const aim = targetAtClaw();
    const id = cabinet.active.id;
    const { x, z } = claw;
    editCabinet(next => {
      if (next.active?.id !== id || next.active.stage !== 'aim') return false;
      next.active = { id, stage: 'drop', x, z, target: aim?.toy.id ?? null, steady: aim?.steady ?? false, automatic };
      return true;
    }, () => play([294, 247]));
  }

  function showPayload(lift, offset, tilt = 0, opacity = 1) {
    const { toy, x, z, grip } = turn;
    const depth = claw.z + (grip.z - z) * offset;
    const angle = toy.tilt * offset + tilt;
    const posed = ClawScene.gripOffset(toy, depth, angle);
    payload = {
      toy, opacity,
      lift: Math.max(0, lift + grip.lift - posed.lift),
      x: claw.x + (grip.x - x) * offset + claw.sway - posed.x,
      z: depth,
      tilt: angle,
    };
  }

  function finishGrab(prize) {
    const { id, toy } = turn;
    editCabinet(next => {
      if (next.active?.id !== id || next.active.stage !== 'drop') return false;
      if (prize && next.stock.includes(prize.id)) {
        next.stock = next.stock.filter(slot => slot !== prize.id);
        next.counts[prize.kind.id]++;
        next.tray = { roundId: id, kind: prize.kind.id };
      }
      next.active = null;
      return true;
    }, () => {
      idleMessage = prize ? `抓到${prize.kind.name}了，点取物口取走。` : (toy ? '玩偶滑回去了。' : '抓空了。');
      play(prize ? [523, 659, 784] : [247, 196]);
    });
  }

  function takePrize() {
    const tray = cabinet.tray;
    if (!tray) return;
    editCabinet(next => {
      if (next.tray?.roundId !== tray.roundId) return false;
      next.tray = null;
      return true;
    }, () => {
      const prize = kinds.find(kind => kind.id === tray.kind);
      idleMessage = `已取走${prize.name}，可在收藏里查看。`;
      play([659, 784]);
    });
  }

  function advanceGrab(dt) {
    turn.elapsed += dt;
    const p = Math.min(1, turn.elapsed / phases[turn.phase]);
    const smooth = ease(p);
    const { gripHeight, toy, steady } = turn;
    switch (turn.phase) {
      case 'lower':
        claw.lift = mix(parkedHeight, gripHeight, smooth);
        if (p === 1) {
          play([370]);
          changePhase('close', '合爪中…');
        }
        break;
      case 'close':
        claw.open = mix(1, 0.13, smooth);
        if (p === 1) changePhase('lift', '抬爪中…');
        break;
      case 'lift': {
        claw.lift = mix(gripHeight, parkedHeight, smooth);
        if (toy && (steady || p < 0.56)) {
          const wobble = reducedMotion.matches ? 0 : Math.sin(p * Math.PI) * 0.14;
          showPayload(claw.lift - gripHeight, 1, wobble);
        } else if (toy) {
          const fall = (p - 0.56) / 0.44;
          const lift = (parkedHeight - gripHeight) * ease(0.56) * (1 - fall * fall);
          showPayload(lift, 1, 0.22 * Math.sin(Math.PI * fall));
          claw.open = mix(0.13, 1, fall);
          setStatus('玩偶滑回去了…');
        }
        if (p === 1) {
          if (!steady) payload = null;
          changePhase('return', steady ? '送往取物口…' : '夹爪归位…');
        }
        break;
      }
      case 'return':
        claw.x = mix(turn.x, ClawScene.chute.x, smooth);
        claw.z = mix(turn.z, ClawScene.chute.z, smooth);
        const swing = reducedMotion.matches ? 0 : Math.sin(Math.PI * 2 * p);
        claw.sway = swing * 0.009;
        if (steady) showPayload(parkedHeight - gripHeight, 1 - smooth, swing * 0.156);
        if (p === 1) {
          if (steady) changePhase('release', '投进取物口…');
          else finishGrab();
        }
        break;
      case 'release':
        claw.open = mix(0.13, 1, Math.min(p * 3, 1));
        showPayload((parkedHeight - gripHeight) * (1 - p * p), 0, p * 0.2, Math.min(1, (1 - p) * 2.7));
        if (p === 1) finishGrab(toy);
        break;
    }
  }

  function move(x, z) {
    claw.x = clamp(claw.x + x, 0.073, 0.927);
    claw.z = clamp(claw.z + z, 0.1, 0.92);
  }

  function canMove() {
    return aiming() && aimDeadline !== null && !busy && timeLeft(performance.now()) > 0;
  }

  function beginMove(source, direction) {
    if (!canMove() || stickDrag || inputs.has(source)) return;
    inputs.set(source, direction);
    const [x, z] = directions[direction];
    move(x * 0.018, z * 0.024);
    moveDelay = 0.13;
    queueFrame();
  }

  function endMove(source) {
    if (inputs.delete(source)) queueFrame();
  }

  function clearInputs() {
    inputs.clear();
    releaseStick();
    queueFrame();
  }

  function releaseStick() {
    if (!stickDrag) return;
    const { pointerId } = stickDrag;
    stickDrag = null;
    joystick.classList.remove('dragging');
    if (joystick.hasPointerCapture(pointerId)) joystick.releasePointerCapture(pointerId);
  }

  function renderControls(dt) {
    const held = new Set(inputs.values());
    const keyX = Number(held.has('right')) - Number(held.has('left'));
    const keyZ = Number(held.has('down')) - Number(held.has('up'));
    const keyLength = Math.hypot(keyX, keyZ) || 1;
    const x = stickDrag?.x ?? keyX / keyLength;
    const z = stickDrag?.z ?? keyZ / keyLength;
    for (const button of moveButtons) button.classList.toggle('held', held.has(button.dataset.move));
    stick.style.setProperty('--stick-x', `${x * 15}px`);
    stick.style.setProperty('--stick-z', `${z * 11}px`);
    if (!canMove()) return;
    moveDelay -= dt;
    if (stickDrag || moveDelay <= 0) move(x * dt * 0.55, z * dt * 0.71);
    claw.sway = reducedMotion.matches ? 0 : 0.006 * x;
  }

  function queueFrame() {
    if (frame === null) frame = requestAnimationFrame(draw);
  }

  function draw(now) {
    frame = null;
    if (document.hidden) {
      lastTime = null;
      return;
    }
    const dt = lastTime === null ? 1 / 60 : Math.min((now - lastTime) / 1000, 1 / 30);
    updateClock(now);
    if (aimDeadline !== null && timeLeft(now) === 0) startGrab(true);
    renderControls(dt);
    if (turn && !busy) advanceGrab(dt);
    if (aimDeadline !== null && !busy) rememberAim(now);
    const showAim = aiming() && activePage === 'play';
    const aim = showAim ? targetAtClaw() : null;
    if (!turn) {
      const hint = aim ? `${aim.steady ? '已对准' : '擦边'}${aim.toy.kind.name}。` : aimPrompt;
      setStatus(idleMessage || (showAim ? hint : readyPrompt()));
    }
    if (activePage === 'play') paint(toys, claw, aim, payload, showAim);
    if (turn || aimDeadline !== null) {
      lastTime = now;
      queueFrame();
    } else {
      lastTime = null;
    }
  }

  joystick.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !canMove() || stickDrag) return;
    event.preventDefault();
    inputs.clear();
    joystick.setPointerCapture(event.pointerId);
    stickDrag = { pointerId: event.pointerId, originX: event.clientX, originY: event.clientY, x: 0, z: 0 };
    joystick.classList.add('dragging');
    queueFrame();
  });

  joystick.addEventListener('pointermove', event => {
    if (event.pointerId !== stickDrag?.pointerId) return;
    const x = (event.clientX - stickDrag.originX) / stickTravel;
    const z = (event.clientY - stickDrag.originY) / stickTravel;
    const length = Math.hypot(x, z);
    const strength = clamp((length - stickDeadZone) / (1 - stickDeadZone), 0, 1);
    stickDrag.x = x * strength / (length || 1);
    stickDrag.z = z * strength / (length || 1);
    queueFrame();
  });

  function stopStick(event) {
    if (event.pointerId !== stickDrag?.pointerId) return;
    releaseStick();
    queueFrame();
  }

  joystick.addEventListener('pointerup', stopStick);
  joystick.addEventListener('pointercancel', stopStick);
  joystick.addEventListener('lostpointercapture', stopStick);

  for (const button of moveButtons) {
    const direction = button.dataset.move;
    button.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      beginMove(event.pointerId, direction);
    });
    button.addEventListener('lostpointercapture', event => endMove(event.pointerId));
    button.addEventListener('click', event => {
      // Keyboard and assistive clicks have no pointer type.
      if (event.pointerType || event.detail !== 0) return;
      beginMove(button, direction);
      endMove(button);
    });
  }

  window.addEventListener('keydown', event => {
    if (Audio && cabinet.sound) resumeSound();
    if (activePage !== 'play') return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const direction = keys[event.key];
    if (direction && canMove()) {
      event.preventDefault();
      if (!event.repeat) beginMove(event.key, direction);
    } else if (event.code === 'Space' && !event.target.closest?.('button')) {
      event.preventDefault();
      if (!event.repeat) mainAction();
    }
  });
  window.addEventListener('keyup', event => endMove(event.key));
  window.addEventListener('blur', clearInputs);
  window.addEventListener('pointerdown', () => {
    if (Audio && cabinet.sound) resumeSound();
  });
  window.addEventListener('hashchange', showPage);
  window.addEventListener('pagehide', pauseAim);
  window.addEventListener('pageshow', () => {
    restoreCabinet(save.getCabinet());
    resumeAim();
  });
  window.addEventListener('storage', event => {
    if (event.key === save.cabinetKey && !busy) restoreCabinet(save.getCabinet());
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pauseAim();
      lastTime = null;
      clearInputs();
    } else {
      resumeAim();
      queueFrame();
    }
  });
  coinSlot.addEventListener('click', insertCoin);
  chute.addEventListener('click', takePrize);
  grab.addEventListener('click', mainAction);
  new ResizeObserver(queueFrame).observe(canvas);

  restoreCabinet(save.getCabinet());
  showPage();
})();
