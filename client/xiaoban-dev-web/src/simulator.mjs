const $ = id => document.getElementById(id);
const channel = 'xiaoban-host-demo';
const safeAreas = {
  portrait: { top: 38, right: 0, bottom: 24, left: 0 },
  landscape: { top: 0, right: 32, bottom: 0, left: 32 },
  desktop: { top: 0, right: 0, bottom: 0, left: 0 },
};

export function setupSimulator() {
  const frame = $('simFrame');
  const screen = $('simScreen');
  const device = $('simDevice');
  const capsule = $('simCapsuleExit');
  const log = $('simLogBox');
  const cssDisplay = $('simCssVarsBox');
  const scoreKey = 'xiaoban-dev-demo-score';
  let mode = 'portrait';
  let paused = false;
  let network = true;
  let ready = false;
  let started;
  let score = 0;
  try { score = Math.max(0, Number.parseInt(localStorage.getItem(scoreKey), 10) || 0); } catch { /* Optional persistence. */ }

  const send = (type, data) => frame.contentWindow?.postMessage({ channel, type, data }, '*');
  function appendLog(message) {
    const row = document.createElement('div');
    row.className = 'sim-log-line';
    const time = document.createElement('time');
    time.className = 'sim-log-t';
    time.textContent = new Date().toLocaleTimeString('zh-CN');
    const text = document.createElement('span');
    text.textContent = message;
    row.append(time, text);
    log.prepend(row);
    if (log.childElementCount > 24) log.lastElementChild.remove();
  }

  function syncLayout() {
    const safeArea = safeAreas[mode];
    const bounds = frame.getBoundingClientRect();
    const rect = capsule.getBoundingClientRect();
    if (!bounds.width) return;
    const measuredCapsule = {
      top: Math.round(rect.top - bounds.top), right: Math.round(bounds.right - rect.right),
      width: Math.round(rect.width), height: Math.round(rect.height),
    };
    const values = Object.entries(safeArea).map(([key, value]) => '--xb-safe-' + key + ': ' + value + 'px;')
      .concat(Object.entries(measuredCapsule).map(([key, value]) => '--xb-capsule-' + key + ': ' + value + 'px;'));
    cssDisplay.textContent = values.join('\n');
    for (const [key, value] of Object.entries(safeArea)) {
      screen.style.setProperty('--preview-safe-' + key, value + 'px');
    }
    if (ready) send('layout', {
      platform: mode === 'desktop' ? 'desktop' : 'android',
      orientation: mode === 'portrait' ? 'portrait' : 'landscape',
      safeArea,
      capsule: measuredCapsule,
      theme: 'dark', locale: 'zh-CN', query: {}, legacySave: null, sdkVersion: '2',
    });
  }

  function setPaused(value, message) {
    paused = value;
    screen.classList.toggle('is-hidden-state', paused);
    $('simPausedText').textContent = message ?? '作品已收到 hide 事件';
    frame.inert = paused;
    send('visibility', paused ? 'hide' : 'show');
    appendLog('宿主 → ' + (paused ? 'hide' : 'show'));
  }

  function showStorage() {
    $('simStorageBox').textContent = JSON.stringify({ score }, null, 2);
  }

  window.addEventListener('message', async ({ source, data }) => {
    if (source !== frame.contentWindow || data?.channel !== channel) return;
    switch (data.type) {
      case 'hello':
        ready = true;
        syncLayout();
        showStorage();
        send('score', score);
        appendLog('宿主 → 已注入模拟环境和存档');
        break;
      case 'ready':
        appendLog('作品 → xb.ready() · ' + Math.round(performance.now() - started) + ' ms');
        break;
      case 'score':
        if (paused || !Number.isSafeInteger(data.data) || data.data < 0) return;
        score = data.data;
        try { localStorage.setItem(scoreKey, String(score)); } catch { /* In-memory demo still works. */ }
        showStorage();
        appendLog('作品 → xb.storage.set("score", ' + score + ')');
        break;
      case 'haptic':
        if (!paused) appendLog('作品 → xb.haptics.impact("light") · 模拟反馈');
        break;
      case 'exit':
        setPaused(true, '作品已退出');
        break;
      case 'network': {
        if (paused) return;
        if (!network) {
          send('network', '模拟断网，保留离线计分。');
          appendLog('宿主 → 模拟断网');
          break;
        }
        try {
          const response = await fetch('/simulator/ping.txt', { cache: 'no-store' });
          if (!response.ok) throw new Error('HTTP ' + response.status);
          send('network', '同站测试请求成功');
          appendLog('宿主 → 同站测试请求 HTTP ' + response.status);
        } catch {
          send('network', '测试请求失败，计分仍可用。');
          appendLog('宿主 → 同站测试请求失败');
        }
        break;
      }
      default:
        break;
    }
  });

  for (const button of document.querySelectorAll('[data-sim-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.simMode === mode));
    button.addEventListener('click', () => {
      mode = button.dataset.simMode;
      device.className = 'sim-device mode-' + mode;
      for (const option of document.querySelectorAll('[data-sim-mode]')) {
        option.classList.toggle('active', option === button);
        option.setAttribute('aria-pressed', String(option === button));
      }
      syncLayout();
      appendLog('宿主 → 切换至 ' + button.textContent);
    });
  }

  $('toggleSafeOverlayBtn').setAttribute('aria-pressed', 'true');
  $('toggleSafeOverlayBtn').addEventListener('click', () => {
    const visible = screen.classList.toggle('show-safe');
    $('toggleSafeOverlayBtn').setAttribute('aria-pressed', String(visible));
    $('toggleSafeOverlayBtn').textContent = '安全区红线：' + (visible ? '开' : '关');
  });
  $('simFireHideBtn').addEventListener('click', () => setPaused(true));
  $('simFireShowBtn').addEventListener('click', () => setPaused(false));
  $('simResumeBtn').addEventListener('click', () => {
    setPaused(false);
    capsule.focus();
  });
  capsule.addEventListener('click', () => {
    setPaused(true, '作品已退出');
    $('simResumeBtn').focus();
  });
  $('simToggleNetBtn').setAttribute('aria-pressed', 'false');
  $('simToggleNetBtn').addEventListener('click', () => {
    network = !network;
    $('simToggleNetBtn').setAttribute('aria-pressed', String(!network));
    $('simToggleNetBtn').textContent = network ? '模拟断网' : '恢复联网';
    appendLog('宿主 → ' + (network ? '恢复联网' : '开启断网模拟'));
  });
  $('simClearLogBtn').addEventListener('click', () => log.replaceChildren());
  new ResizeObserver(syncLayout).observe(screen);

  return () => {
    if (started === undefined) {
      started = performance.now();
      frame.src = '/simulator/demo.html';
    }
    syncLayout();
  };
}
