(() => {
  'use strict';

  const configEl = document.getElementById('toolbox-config');
  const CONFIG = JSON.parse(configEl.textContent || '{}');
  const APPS = Array.isArray(CONFIG.apps) ? CONFIG.apps : [];
  const TOOLS_BASE_URL = String(CONFIG.toolsBaseUrl || CONFIG.defaultToolsBaseUrl || '').replace(/\/+$/, '');

  // Lightweight, failure-isolated analytics; batches while the page is visible.
  const analytics = (() => {
    let id = '';
    try { id = document.cookie.match(/(?:^|;\s*)xb_vid=([A-Za-z0-9]{32})(?:;|$)/)?.[1] || localStorage.getItem('xb_vid') || ''; } catch { /* storage unavailable */ }
    if (!/^[A-Za-z0-9]{32}$/.test(id)) {
      const bytes = new Uint8Array(16);
      try { crypto.getRandomValues(bytes); } catch { for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256); }
      id = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    }
    try { localStorage.setItem('xb_vid', id); } catch { /* unavailable */ }
    try { const domain = /(^|\.)xiangban\.xyz$/.test(location.hostname) ? '; Domain=.xiangban.xyz' : /(^|\.)xiaban\.xyz$/.test(location.hostname) ? '; Domain=.xiaban.xyz' : ''; document.cookie = `xb_vid=${id}; Path=/; Max-Age=31536000; SameSite=Lax; Secure${domain}`; } catch { /* unavailable */ }
    let source = 'direct';
    try {
      const value = (new URLSearchParams(location.search).get('utm_source') || (document.referrer ? new URL(document.referrer).hostname : '')).toLowerCase();
      source = !value ? 'direct' : /wechat|weixin|weibo|qq|xiaohongshu|douyin|tiktok/.test(value) ? 'social' : /(^|\.)(xiangban|xiaban)\.xyz$/.test(value) ? 'community' : /baidu|google|bing|sogou|so\.com|360|quark|sm\.cn/.test(value) ? 'search' : 'external';
    } catch { /* direct */ }
    let queue = [], started = document.visibilityState === 'visible' ? Date.now() : 0;
    function flush() {
      try {
        const now = Date.now(), active = started ? Math.max(0, now - started) : 0;
        if (started) started = now;
        if (!queue.length && !active) return;
        const events = queue.splice(0, 30);
        void fetch(CONFIG.analyticsEndpoint || 'https://manager.xiangban.xyz/api/v1/metrics/collect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true, mode: 'cors', body: JSON.stringify({ site: 'toolbox', visitor_id: id, logged_in: false, user_key: null, device_type: /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ? 'mobile' : 'desktop', source, active_ms: active, events }) }).catch(() => {});
        if (queue.length) flush();
      } catch { /* never interrupt the app */ }
    }
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') started = Date.now(); else { flush(); started = 0; } });
    window.addEventListener('pagehide', () => { flush(); started = 0; });
    window.addEventListener('pageshow', () => { if (document.visibilityState === 'visible' && !started) started = Date.now(); });
    window.setInterval(flush, 15000);
    return (name, dim = '-', sub_dim) => { try { queue.push({ name, dim, ...(sub_dim ? { sub_dim } : {}) }); if (queue.length >= 30) flush(); } catch { /* ignore */ } };
  })();
  analytics('page_view', 'desktop');

  const WALLPAPERS = ['sequoia', 'sonoma', 'monterey', 'sand'];
  const STORAGE_KEY = 'xiangban_toolbox_desktop_v1';
  const WALLPAPER_KEY = 'xiangban_toolbox_wallpaper_v1';

  const desktopEl = document.getElementById('desktop');
  const desktopArea = document.getElementById('desktop-area');
  const windowsLayer = document.getElementById('windows-layer');
  const dockEl = document.getElementById('dock');
  const tooltipEl = document.getElementById('icon-tooltip');
  const toastEl = document.getElementById('toast');
  const marqueeEl = document.getElementById('marquee');

  const folderModalEl = document.getElementById('folder-modal');
  const folderPanelEl = document.getElementById('folder-panel');
  const folderTitleInput = document.getElementById('folder-title-input');
  const folderGridEl = document.getElementById('folder-grid');
  const folderPickerEl = document.getElementById('folder-picker');

  const spotlightEl = document.getElementById('spotlight');
  const spotlightBoxEl = document.getElementById('spotlight-box');
  const spotlightInput = document.getElementById('spotlight-input');
  const spotlightList = document.getElementById('spotlight-list');

  const aboutBackdrop = document.getElementById('about-backdrop');
  const appInfoBackdrop = document.getElementById('app-info-backdrop');
  const appInfoContent = document.getElementById('app-info-content');

  let desktopItems = [];
  let wallpaperIndex = 0;
  let currentOpenFolderId = null;
  let activeCtxFolderId = null;
  let activeCtxAppId = null;
  let lastCtxPos = { x: 160, y: 120 };
  let toastTimer = null;
  let zCounter = 120;
  const openWindows = new Map();

  function getAppById(id) {
    return APPS.find(a => a.id === id);
  }

  function getAppLaunchUrl(app) {
    if (!app) return '#';
    if (app.externalUrl) return app.externalUrl;
    if (app.url && /^https?:\/\//i.test(app.url)) return app.url;
    const path = app.path.startsWith('/') ? app.path : '/' + app.path;
    return `${TOOLS_BASE_URL}${path}${app.query || ''}`;
  }

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.add('visible');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove('visible');
    }, 2400);
  }

  /* ========= Embedded macOS Window Manager & Launch ========= */
  function focusWindow(targetWin) {
    openWindows.forEach(w => w.classList.remove('focused'));
    if (targetWin) {
      targetWin.style.display = 'flex';
      targetWin.style.zIndex = ++zCounter;
      targetWin.classList.add('focused');
    }
    syncDockDots();
  }

  function closeAllWindows() {
    openWindows.forEach(win => win.remove());
    openWindows.clear();
    syncDockDots();
  }

  function openAppWindow(appId, opts = {}) {
    const app = getAppById(appId);
    if (!app) return;
    if (['photocraft', 'vectorcraft', 'pdfcraft', 'cadcraft', 'excalidraw', 'drawio'].includes(appId)) analytics('tool_launch', appId, opts.entry || 'desktop');
    if (app.externalUrl) {
      window.open(app.externalUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    closeFolderModal();

    if (openWindows.has(appId)) {
      const existing = openWindows.get(appId);
      const isHidden = existing.style.display === 'none';
      if (opts.toggleFromDock && !isHidden && existing.classList.contains('focused')) {
        existing.style.display = 'none';
        existing.classList.remove('focused');
        return;
      }
      focusWindow(existing);
      return;
    }

    if (['photocraft', 'vectorcraft', 'pdfcraft', 'cadcraft', 'excalidraw', 'drawio'].includes(appId)) analytics('tool_launch', appId, 'desktop');
    const targetUrl = getAppLaunchUrl(app);
    const isLight = app.id === 'excalidraw' || app.id === 'drawio';

    const win = document.createElement('section');
    win.className = 'mac-window focused';
    win.setAttribute('aria-label', app.name);
    const offset = (openWindows.size % 5) * 24;
    const w = Math.min(1040, window.innerWidth - 44);
    const h = Math.min(680, window.innerHeight - 130);
    win.style.left = `${Math.max(8, Math.round((window.innerWidth - w) / 2 + offset))}px`;
    win.style.top = `${Math.max(36, Math.round((window.innerHeight - h) / 2 - 12 + offset))}px`;
    win.style.width = `${w}px`;
    win.style.height = `${h}px`;

    win.innerHTML = `
      <div class="win-titlebar">
        <div class="traffic-lights">
          <button type="button" class="tl-btn tl-close" title="关闭">×</button>
          <button type="button" class="tl-btn tl-min" title="最小化到 Dock">−</button>
          <button type="button" class="tl-btn tl-max" title="铺满桌面 / 还原">+</button>
        </div>
        <div class="win-title-center">
          <span>${app.name}</span>
          <span class="win-badge">纯前端本地运行</span>
        </div>
        <div class="win-actions">
          <button type="button" class="win-action-btn js-win-reload" title="重新加载应用">↻</button>
          <button type="button" class="win-action-btn js-win-fullscreen" title="浏览器真全屏 (ESC 退出)">⛶</button>
          <a class="win-action-btn" href="${targetUrl}" target="_blank" rel="noopener noreferrer">新标签打开 ↗</a>
        </div>
      </div>
      <div class="win-body ${isLight ? 'light-bg' : ''}">
        <iframe class="win-iframe" src="${targetUrl}" title="${app.name}" allow="cross-origin-isolated; clipboard-read; clipboard-write; fullscreen" allowfullscreen></iframe>
        <div class="win-iframe-loading">
          <div class="win-spinner"></div>
          <div>正在启动 ${app.name} 本地引擎…</div>
        </div>
      </div>
      <div class="win-resize win-resize-e" data-dir="e"></div>
      <div class="win-resize win-resize-s" data-dir="s"></div>
      <div class="win-resize win-resize-se" data-dir="se"></div>
    `;

    const frame = win.querySelector('.win-iframe');
    const loadingMask = win.querySelector('.win-iframe-loading');
    frame.addEventListener('load', () => loadingMask.classList.add('hidden'));

    win.querySelector('.js-win-reload').addEventListener('click', e => {
      e.stopPropagation();
      loadingMask.classList.remove('hidden');
      frame.src = targetUrl;
    });

    win.querySelector('.js-win-fullscreen').addEventListener('click', e => {
      e.stopPropagation();
      if (document.fullscreenElement === win) {
        if (document.exitFullscreen) document.exitFullscreen();
      } else if (win.requestFullscreen) {
        win.requestFullscreen().catch(() => {
          win.classList.toggle('maximized');
        });
      } else {
        win.classList.toggle('maximized');
      }
    });

    win.addEventListener('pointerdown', () => focusWindow(win));

    win.querySelector('.tl-close').addEventListener('click', e => {
      e.stopPropagation();
      if (document.fullscreenElement === win && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
      win.remove();
      openWindows.delete(appId);
      const topWin = Array.from(openWindows.values()).filter(item => item.style.display !== 'none').pop();
      if (topWin) focusWindow(topWin);
      else syncDockDots();
    });

    win.querySelector('.tl-min').addEventListener('click', e => {
      e.stopPropagation();
      if (document.fullscreenElement === win && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
      win.style.display = 'none';
      win.classList.remove('focused');
    });

    win.querySelector('.tl-max').addEventListener('click', e => {
      e.stopPropagation();
      win.classList.toggle('maximized');
    });

    const bar = win.querySelector('.win-titlebar');
    bar.addEventListener('pointerdown', e => {
      if (e.target.closest('button, a') || win.classList.contains('maximized')) return;
      const sx = e.clientX;
      const sy = e.clientY;
      const ox = parseFloat(win.style.left);
      const oy = parseFloat(win.style.top);
      win.classList.add('is-interacted');
      bar.setPointerCapture(e.pointerId);

      const move = ev => {
        win.style.left = `${Math.max(-240, Math.min(window.innerWidth - 120, ox + ev.clientX - sx))}px`;
        win.style.top = `${Math.max(30, Math.min(window.innerHeight - 60, oy + ev.clientY - sy))}px`;
      };
      const up = () => {
        win.classList.remove('is-interacted');
        bar.removeEventListener('pointermove', move);
        bar.removeEventListener('pointerup', up);
      };
      bar.addEventListener('pointermove', move);
      bar.addEventListener('pointerup', up);
    });

    bar.addEventListener('dblclick', e => {
      if (!e.target.closest('button, a')) win.classList.toggle('maximized');
    });

    win.querySelectorAll('.win-resize').forEach(handle => {
      handle.addEventListener('pointerdown', e => {
        if (win.classList.contains('maximized')) return;
        e.stopPropagation();
        const dir = handle.dataset.dir;
        const sx = e.clientX;
        const sy = e.clientY;
        const ow = win.offsetWidth;
        const oh = win.offsetHeight;
        win.classList.add('is-interacted');
        handle.setPointerCapture(e.pointerId);

        const move = ev => {
          if (dir.includes('e')) {
            win.style.width = `${Math.max(440, Math.min(window.innerWidth - parseFloat(win.style.left) - 8, ow + ev.clientX - sx))}px`;
          }
          if (dir.includes('s')) {
            win.style.height = `${Math.max(320, Math.min(window.innerHeight - parseFloat(win.style.top) - 8, oh + ev.clientY - sy))}px`;
          }
        };
        const up = () => {
          win.classList.remove('is-interacted');
          handle.removeEventListener('pointermove', move);
          handle.removeEventListener('pointerup', up);
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
      });
    });

    windowsLayer.appendChild(win);
    openWindows.set(appId, win);
    focusWindow(win);
  }

  function launchApp(appId, opts = {}) {
    const app = getAppById(appId);
    if (!app) return;
    if (app.externalUrl) {
      window.open(app.externalUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    openAppWindow(appId, opts);
  }

  function launchAppInNewTab(appId) {
    const app = getAppById(appId);
    if (!app) return;
    const targetUrl = getAppLaunchUrl(app);
    window.open(targetUrl, '_blank', 'noopener,noreferrer');
    showToast(`已在新标签页打开 ${app.name}`);
  }

  /* ========= Clock ========= */
  function updateClock() {
    const now = new Date();
    const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    const m = now.getMonth() + 1;
    const d = now.getDate();
    const w = weekdays[now.getDay()];
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    document.getElementById('clock').textContent = `${m}月${d}日 ${w} ${hh}:${mm}`;
  }
  updateClock();
  setInterval(updateClock, 15000);

  /* ========= Wallpaper ========= */
  function setWallpaper(name, persist = true) {
    const valid = WALLPAPERS.includes(name) ? name : WALLPAPERS[0];
    desktopEl.dataset.wallpaper = valid;
    wallpaperIndex = WALLPAPERS.indexOf(valid);
    if (persist) {
      try { localStorage.setItem(WALLPAPER_KEY, valid); } catch (_) {}
    }
  }

  function cycleWallpaper() {
    wallpaperIndex = (wallpaperIndex + 1) % WALLPAPERS.length;
    setWallpaper(WALLPAPERS[wallpaperIndex], true);
  }

  function loadSavedWallpaper() {
    try {
      const saved = localStorage.getItem(WALLPAPER_KEY);
      if (saved && WALLPAPERS.includes(saved)) {
        setWallpaper(saved, false);
        return;
      }
    } catch (_) {}
    setWallpaper('sequoia', false);
  }

  /* ========= Desktop Grid & Persistence ========= */
  function getGridSlot(index) {
    const w = window.innerWidth;
    if (w <= 720) {
      const cols = 3;
      const cellW = Math.min(112, (w - 28) / cols);
      const startX = (w - cols * cellW) / 2;
      const startY = 54;
      const col = index % cols;
      const row = Math.floor(index / cols);
      return {
        x: Math.round(startX + col * cellW + (cellW - 104) / 2),
        y: Math.round(startY + row * 124)
      };
    }
    const startX = 36;
    const startY = 58;
    const gapX = 122;
    const gapY = 128;
    const maxRows = Math.max(3, Math.floor((window.innerHeight - 170) / gapY));
    const col = Math.floor(index / maxRows);
    const row = index % maxRows;
    return {
      x: startX + col * gapX,
      y: startY + row * gapY
    };
  }

  function buildDefaultItems() {
    return APPS.map((app, i) => {
      const slot = getGridSlot(i);
      return { type: 'app', id: app.id, x: slot.x, y: slot.y };
    });
  }

  function saveDesktopState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ items: desktopItems }));
    } catch (_) {}
  }

  function loadDesktopState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return buildDefaultItems();
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed.items)) return buildDefaultItems();

      const seenApps = new Set();
      const cleaned = [];
      parsed.items.forEach(item => {
        if (item.type === 'app' && getAppById(item.id) && !seenApps.has(item.id)) {
          seenApps.add(item.id);
          cleaned.push({
            type: 'app',
            id: item.id,
            x: typeof item.x === 'number' ? item.x : 36,
            y: typeof item.y === 'number' ? item.y : 58
          });
        } else if (item.type === 'folder' && typeof item.id === 'string') {
          const validApps = (item.apps || []).filter(aid => getAppById(aid) && !seenApps.has(aid));
          validApps.forEach(aid => seenApps.add(aid));
          cleaned.push({
            type: 'folder',
            id: item.id,
            name: String(item.name || '未命名文件夹').slice(0, 24),
            apps: validApps,
            x: typeof item.x === 'number' ? item.x : 36,
            y: typeof item.y === 'number' ? item.y : 58
          });
        }
      });

      APPS.forEach(app => {
        if (!seenApps.has(app.id)) {
          const slot = getGridSlot(cleaned.length);
          cleaned.push({ type: 'app', id: app.id, x: slot.x, y: slot.y });
        }
      });

      return cleaned;
    } catch (_) {
      return buildDefaultItems();
    }
  }

  function createAppIconImg(app) {
    const img = document.createElement('img');
    img.src = app.icon.startsWith('/') ? app.icon : '/' + app.icon;
    img.alt = `${app.name} 图标`;
    img.draggable = false;
    return img;
  }

  function createSquircleIcon(app) {
    const wrap = document.createElement('div');
    wrap.className = `squircle-icon ${app.iconClass || ''}`;
    wrap.appendChild(createAppIconImg(app));
    return wrap;
  }

  function createFolderIconEl(folder) {
    const wrap = document.createElement('div');
    if (!folder.apps.length) {
      wrap.className = 'folder-icon empty-folder';
      wrap.innerHTML = `
        <svg width="38" height="38" viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <path d="M6 14C6 11.8 7.8 10 10 10H19.5L23.5 14H38C40.2 14 42 15.8 42 18V35C42 37.2 40.2 39 38 39H10C7.8 39 6 37.2 6 35V14Z" fill="rgba(125,211,252,0.85)" stroke="rgba(255,255,255,0.65)" stroke-width="1.5"/>
          <path d="M6 20H42V35C42 37.2 40.2 39 38 39H10C7.8 39 6 37.2 6 35V20Z" fill="rgba(56,189,248,0.92)"/>
        </svg>
      `;
      return wrap;
    }

    wrap.className = 'folder-icon';
    folder.apps.slice(0, 4).forEach(aid => {
      const app = getAppById(aid);
      if (!app) return;
      const cell = document.createElement('div');
      cell.className = `folder-mini-cell ${app.iconClass || ''}`;
      cell.appendChild(createAppIconImg(app));
      wrap.appendChild(cell);
    });

    if (folder.apps.length > 4) {
      const badge = document.createElement('div');
      badge.className = 'folder-count-badge';
      badge.textContent = String(folder.apps.length);
      wrap.appendChild(badge);
    }
    return wrap;
  }

  function findDropTargetTile(draggedTile, clientX, clientY) {
    const tiles = desktopArea.querySelectorAll('.app-tile');
    for (const t of tiles) {
      if (t === draggedTile) continue;
      const r = t.getBoundingClientRect();
      const padX = r.width * 0.16;
      const padY = r.height * 0.16;
      if (clientX >= r.left + padX && clientX <= r.right - padX && clientY >= r.top + padY && clientY <= r.bottom - padY) {
        return t;
      }
    }
    return null;
  }

  function selectOnly(targetTile) {
    desktopArea.querySelectorAll('.app-tile').forEach(t => {
      t.classList.toggle('selected', t === targetTile);
    });
  }

  function renderDesktopIcons() {
    desktopArea.querySelectorAll('.app-tile').forEach(el => el.remove());

    desktopItems.forEach(item => {
      const tile = document.createElement('div');
      tile.className = 'app-tile';
      tile.dataset.itemType = item.type;
      tile.dataset.itemId = item.id;
      tile.style.left = `${item.x}px`;
      tile.style.top = `${item.y}px`;

      const label = document.createElement('div');
      label.className = 'app-label';

      if (item.type === 'app') {
        const app = getAppById(item.id);
        if (!app) return;
        tile.dataset.appId = app.id;
        tile.appendChild(createSquircleIcon(app));
        label.textContent = app.name;
        tile.appendChild(label);

        tile.addEventListener('mouseenter', () => {
          tooltipEl.innerHTML = '';
          const strong = document.createElement('strong');
          strong.textContent = app.name;
          const sub = document.createElement('span');
          sub.className = 'tt-sub';
          sub.textContent = app.subtitle;
          tooltipEl.append(strong, sub);
          tooltipEl.classList.add('visible');
        });

        tile.addEventListener('contextmenu', e => {
          e.preventDefault();
          e.stopPropagation();
          closeMenus();
          selectOnly(tile);
          activeCtxAppId = app.id;
          const actx = document.getElementById('app-context-menu');
          actx.style.left = `${Math.min(window.innerWidth - 220, e.clientX)}px`;
          actx.style.top = `${Math.min(window.innerHeight - 150, e.clientY)}px`;
          actx.classList.add('open');
        });
      } else {
        tile.dataset.folderId = item.id;
        tile.appendChild(createFolderIconEl(item));
        label.textContent = item.name;
        tile.appendChild(label);

        tile.addEventListener('mouseenter', () => {
          tooltipEl.innerHTML = '';
          const strong = document.createElement('strong');
          strong.textContent = item.name;
          const sub = document.createElement('span');
          sub.className = 'tt-sub';
          sub.textContent = item.apps.length ? `包含 ${item.apps.length} 个应用 · 点击展开` : '空文件夹 · 可拖入应用图标';
          tooltipEl.append(strong, sub);
          tooltipEl.classList.add('visible');
        });

        tile.addEventListener('contextmenu', e => {
          e.preventDefault();
          e.stopPropagation();
          closeMenus();
          selectOnly(tile);
          activeCtxFolderId = item.id;
          const fctx = document.getElementById('folder-context-menu');
          fctx.style.left = `${Math.min(window.innerWidth - 220, e.clientX)}px`;
          fctx.style.top = `${Math.min(window.innerHeight - 150, e.clientY)}px`;
          fctx.classList.add('open');
        });
      }

      tile.addEventListener('mousemove', e => {
        const tx = Math.min(window.innerWidth - 265, e.clientX + 16);
        const ty = Math.min(window.innerHeight - 72, e.clientY + 18);
        tooltipEl.style.left = `${tx}px`;
        tooltipEl.style.top = `${ty}px`;
      });

      tile.addEventListener('mouseleave', () => {
        tooltipEl.classList.remove('visible');
      });

      let startX = 0;
      let startY = 0;
      let origX = 0;
      let origY = 0;
      let moved = false;
      let currentDropTile = null;

      tile.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        e.stopPropagation();
        closeMenus();
        selectOnly(tile);
        startX = e.clientX;
        startY = e.clientY;
        origX = item.x;
        origY = item.y;
        moved = false;
        currentDropTile = null;
        tile.setPointerCapture(e.pointerId);

        const onMove = ev => {
          const dx = ev.clientX - startX;
          const dy = ev.clientY - startY;
          if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
            moved = true;
            tile.classList.add('dragging');
            tooltipEl.classList.remove('visible');
            const nx = Math.max(8, Math.min(window.innerWidth - 112, origX + dx));
            const ny = Math.max(38, Math.min(window.innerHeight - 196, origY + dy));
            tile.style.left = `${nx}px`;
            tile.style.top = `${ny}px`;

            if (item.type === 'app') {
              const hit = findDropTargetTile(tile, ev.clientX, ev.clientY);
              if (currentDropTile && currentDropTile !== hit) {
                currentDropTile.classList.remove('drop-target');
              }
              currentDropTile = hit;
              if (currentDropTile) {
                currentDropTile.classList.add('drop-target');
              }
            }
          }
        };

        const onUp = () => {
          tile.classList.remove('dragging');
          if (currentDropTile) currentDropTile.classList.remove('drop-target');
          tile.removeEventListener('pointermove', onMove);
          tile.removeEventListener('pointerup', onUp);

          if (!moved) {
            if (item.type === 'app') {
              launchApp(item.id);
            } else {
              openFolderModal(item.id);
            }
            return;
          }

          if (item.type === 'app' && currentDropTile) {
            const targetType = currentDropTile.dataset.itemType;
            const targetId = currentDropTile.dataset.itemId;
            if (targetType === 'folder') {
              addAppToFolder(item.id, targetId);
            } else if (targetType === 'app') {
              mergeAppsIntoNewFolder(item.id, targetId);
            }
            return;
          }

          item.x = parseFloat(tile.style.left);
          item.y = parseFloat(tile.style.top);
          saveDesktopState();
        };

        tile.addEventListener('pointermove', onMove);
        tile.addEventListener('pointerup', onUp);
      });

      desktopArea.appendChild(tile);
    });
  }

  /* ========= Folder Actions ========= */
  function createNewFolder(x, y) {
    analytics('folder_create');
    const slot = getGridSlot(desktopItems.length);
    const fx = typeof x === 'number' ? Math.max(16, Math.min(window.innerWidth - 120, x - 52)) : slot.x;
    const fy = typeof y === 'number' ? Math.max(44, Math.min(window.innerHeight - 200, y - 52)) : slot.y;
    const folderCount = desktopItems.filter(i => i.type === 'folder').length + 1;
    const newFolder = {
      type: 'folder',
      id: `folder_${Date.now()}`,
      name: folderCount === 1 ? '新建文件夹' : `新建文件夹 ${folderCount}`,
      apps: [],
      x: fx,
      y: fy
    };
    desktopItems.push(newFolder);
    saveDesktopState();
    renderDesktopIcons();
    openFolderModal(newFolder.id, true);
  }

  function mergeAppsIntoNewFolder(draggedAppId, targetAppId) {
    const targetItem = desktopItems.find(i => i.type === 'app' && i.id === targetAppId);
    if (!targetItem) return;
    analytics('folder_create');
    const fx = targetItem.x;
    const fy = targetItem.y;
    desktopItems = desktopItems.filter(i => !(i.type === 'app' && (i.id === draggedAppId || i.id === targetAppId)));
    const folderCount = desktopItems.filter(i => i.type === 'folder').length + 1;
    const newFolder = {
      type: 'folder',
      id: `folder_${Date.now()}`,
      name: folderCount === 1 ? '工具文件夹' : `工具文件夹 ${folderCount}`,
      apps: [targetAppId, draggedAppId],
      x: fx,
      y: fy
    };
    desktopItems.push(newFolder);
    saveDesktopState();
    renderDesktopIcons();
    openFolderModal(newFolder.id, true);
  }

  function addAppToFolder(appId, folderId) {
    const folder = desktopItems.find(i => i.type === 'folder' && i.id === folderId);
    if (!folder) return;
    desktopItems = desktopItems.filter(i => !(i.type === 'app' && i.id === appId));
    if (!folder.apps.includes(appId)) {
      folder.apps.push(appId);
    }
    saveDesktopState();
    renderDesktopIcons();
    if (currentOpenFolderId === folderId) {
      renderFolderModalContent();
    }
  }

  function removeAppFromFolder(appId, folderId) {
    const folder = desktopItems.find(i => i.type === 'folder' && i.id === folderId);
    if (!folder) return;
    folder.apps = folder.apps.filter(id => id !== appId);
    const slot = getGridSlot(desktopItems.length);
    desktopItems.push({ type: 'app', id: appId, x: slot.x, y: slot.y });
    saveDesktopState();
    renderDesktopIcons();
    if (currentOpenFolderId === folderId) {
      renderFolderModalContent();
    }
  }

  function dissolveFolder(folderId) {
    const folder = desktopItems.find(i => i.type === 'folder' && i.id === folderId);
    if (!folder) return;
    const returnedApps = [...folder.apps];
    desktopItems = desktopItems.filter(i => !(i.type === 'folder' && i.id === folderId));
    returnedApps.forEach(aid => {
      const slot = getGridSlot(desktopItems.length);
      desktopItems.push({ type: 'app', id: aid, x: slot.x, y: slot.y });
    });
    if (currentOpenFolderId === folderId) {
      closeFolderModal();
    }
    saveDesktopState();
    renderDesktopIcons();
    showToast('文件夹已解散，应用已退回桌面');
  }

  function arrangeDesktopGrid() {
    desktopItems.forEach((item, idx) => {
      const slot = getGridSlot(idx);
      item.x = slot.x;
      item.y = slot.y;
    });
    saveDesktopState();
    renderDesktopIcons();
  }

  function resetDefaultLayout() {
    closeFolderModal();
    desktopItems = buildDefaultItems();
    saveDesktopState();
    renderDesktopIcons();
    showToast('已恢复默认桌面布局');
  }

  /* ========= Folder Modal ========= */
  function openFolderModal(folderId, focusTitle = false) {
    const folder = desktopItems.find(i => i.type === 'folder' && i.id === folderId);
    if (!folder) return;
    currentOpenFolderId = folderId;
    folderPickerEl.classList.remove('open');
    renderFolderModalContent();
    folderModalEl.classList.add('open');
    if (focusTitle) {
      setTimeout(() => {
        folderTitleInput.focus();
        folderTitleInput.select();
      }, 40);
    }
  }

  function closeFolderModal() {
    folderModalEl.classList.remove('open');
    folderPickerEl.classList.remove('open');
    currentOpenFolderId = null;
  }

  function renderFolderModalContent() {
    const folder = desktopItems.find(i => i.type === 'folder' && i.id === currentOpenFolderId);
    if (!folder) return;
    folderTitleInput.value = folder.name;
    folderGridEl.innerHTML = '';

    if (!folder.apps.length) {
      const hint = document.createElement('div');
      hint.className = 'folder-empty-hint';
      hint.innerHTML = `
        <div style="font-size:14px; font-weight:600; color:rgba(255,255,255,0.86);">这个文件夹还是空的</div>
        <div>点击下方「+ 放入桌面应用」，或关闭后把任意图标直接拖到文件夹上</div>
      `;
      folderGridEl.appendChild(hint);
    } else {
      folder.apps.forEach(aid => {
        const app = getAppById(aid);
        if (!app) return;
        const cell = document.createElement('div');
        cell.className = 'folder-app-cell';

        const ejectBtn = document.createElement('button');
        ejectBtn.type = 'button';
        ejectBtn.className = 'folder-eject-btn';
        ejectBtn.title = '移回桌面';
        ejectBtn.textContent = '↗';
        ejectBtn.addEventListener('click', e => {
          e.stopPropagation();
          removeAppFromFolder(app.id, folder.id);
        });

        const label = document.createElement('div');
        label.className = 'app-label';
        label.textContent = app.name;

        cell.append(ejectBtn, createSquircleIcon(app), label);
        cell.addEventListener('click', () => {
          closeFolderModal();
          launchApp(app.id, { entry: 'folder' });
        });
        folderGridEl.appendChild(cell);
      });
    }

    const looseApps = desktopItems.filter(i => i.type === 'app').map(i => getAppById(i.id)).filter(Boolean);
    const addBtn = document.getElementById('folder-add-btn');
    addBtn.style.opacity = looseApps.length ? '1' : '0.45';
    folderPickerEl.innerHTML = '';

    if (!looseApps.length) {
      const emptyMsg = document.createElement('span');
      emptyMsg.style.cssText = 'font-size:12px; color:rgba(255,255,255,0.55);';
      emptyMsg.textContent = '桌面上所有应用都已收入文件夹';
      folderPickerEl.appendChild(emptyMsg);
    } else {
      looseApps.forEach(a => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'picker-chip';
        const img = createAppIconImg(a);
        const span = document.createElement('span');
        span.textContent = `+ ${a.name}`;
        chip.append(img, span);
        chip.addEventListener('click', () => addAppToFolder(a.id, folder.id));
        folderPickerEl.appendChild(chip);
      });
    }
  }

  folderModalEl.addEventListener('click', closeFolderModal);
  folderPanelEl.addEventListener('click', e => e.stopPropagation());
  document.getElementById('folder-add-btn').addEventListener('click', () => folderPickerEl.classList.toggle('open'));
  document.getElementById('folder-dissolve-btn').addEventListener('click', () => dissolveFolder(currentOpenFolderId));
  document.getElementById('folder-done-btn').addEventListener('click', closeFolderModal);

  folderTitleInput.addEventListener('input', () => {
    const folder = desktopItems.find(i => i.type === 'folder' && i.id === currentOpenFolderId);
    if (!folder) return;
    folder.name = folderTitleInput.value.trim() || '未命名文件夹';
    saveDesktopState();
    renderDesktopIcons();
  });

  folderTitleInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') folderTitleInput.blur();
  });

  /* ========= Dock ========= */
  function renderDock() {
    dockEl.innerHTML = '';
    APPS.filter(app => !app.externalUrl).forEach(app => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dock-item' + (openWindows.has(app.id) ? ' opened' : '');
      btn.dataset.appId = app.id;
      btn.dataset.name = app.name;
      btn.setAttribute('aria-label', `打开 ${app.name}`);
      const dot = document.createElement('div');
      dot.className = 'dock-dot';
      btn.append(createSquircleIcon(app), dot);
      btn.addEventListener('click', () => launchApp(app.id, { toggleFromDock: true, entry: 'dock' }));
      dockEl.appendChild(btn);
    });

    const sep = document.createElement('div');
    sep.className = 'dock-divider';
    dockEl.appendChild(sep);

    APPS.filter(app => app.externalUrl).forEach(app => {
      const portalBtn = document.createElement('button');
      portalBtn.type = 'button';
      portalBtn.className = 'dock-item';
      portalBtn.dataset.appId = app.id;
      portalBtn.dataset.name = `${app.name} · ${app.repoLabel || 'xiaban.xyz'}`;
      portalBtn.setAttribute('aria-label', `打开 ${app.name}`);
      const dot = document.createElement('div');
      dot.className = 'dock-dot';
      portalBtn.append(createSquircleIcon(app), dot);
      portalBtn.addEventListener('click', () => launchApp(app.id));
      dockEl.appendChild(portalBtn);
    });

    const aboutBtn = document.createElement('button');
    aboutBtn.type = 'button';
    aboutBtn.className = 'dock-item';
    aboutBtn.dataset.name = '关于公益站';
    aboutBtn.setAttribute('aria-label', '关于公益站');
    aboutBtn.innerHTML = `
      <div class="squircle-icon dock-util-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="#0f172a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9"></circle>
          <line x1="12" y1="16" x2="12" y2="12"></line>
          <line x1="12" y1="8" x2="12.01" y2="8"></line>
        </svg>
      </div>
      <div class="dock-dot"></div>
    `;
    aboutBtn.addEventListener('click', openAbout);
    dockEl.appendChild(aboutBtn);
  }

  function syncDockDots() {
    dockEl.querySelectorAll('.dock-item[data-app-id]').forEach(el => {
      el.classList.toggle('opened', openWindows.has(el.dataset.appId));
    });
  }

  /* ========= Top Menus & Context Menus ========= */
  const menuBindings = {
    'menu-brand-btn': 'dropdown-brand',
    'menu-apps-btn': 'dropdown-apps',
    'menu-wallpaper-btn': 'dropdown-wallpaper'
  };

  function closeMenus() {
    document.querySelectorAll('.dropdown-menu').forEach(m => m.classList.remove('open'));
    document.querySelectorAll('.menubar-item').forEach(b => b.classList.remove('active'));
  }

  Object.entries(menuBindings).forEach(([btnId, menuId]) => {
    const btn = document.getElementById(btnId);
    const menu = document.getElementById(menuId);
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const wasOpen = menu.classList.contains('open');
      closeMenus();
      if (!wasOpen) {
        const rect = btn.getBoundingClientRect();
        menu.style.left = `${Math.min(window.innerWidth - 224, rect.left)}px`;
        menu.classList.add('open');
        btn.classList.add('active');
      }
    });
  });

  // Populate Apps top menu
  const appsListEl = document.getElementById('dropdown-apps-list');
  APPS.forEach(app => {
    const row = document.createElement('div');
    row.className = 'menu-row';
    const nameSpan = document.createElement('span');
    nameSpan.textContent = app.name;
    const licSpan = document.createElement('span');
    licSpan.className = 'shortcut';
    licSpan.textContent = app.externalUrl ? '↗' : '窗口';
    row.append(nameSpan, licSpan);
    row.addEventListener('click', () => {
      closeMenus();
      launchApp(app.id);
    });
    appsListEl.appendChild(row);
  });

  // Bind menu actions
  document.querySelectorAll('[data-action]').forEach(el => {
    el.addEventListener('click', () => {
      const action = el.dataset.action;
      closeMenus();
      if (action === 'open-about') openAbout();
      else if (action === 'open-portal') window.open('https://xiaban.xyz', '_blank', 'noopener,noreferrer');
      else if (action === 'new-folder') createNewFolder();
      else if (action === 'new-folder-at-cursor') createNewFolder(lastCtxPos.x, lastCtxPos.y);
      else if (action === 'arrange-grid') arrangeDesktopGrid();
      else if (action === 'reset-layout') resetDefaultLayout();
      else if (action === 'cycle-wallpaper') cycleWallpaper();
      else if (action === 'open-spotlight') openSpotlight();
      else if (action === 'close-all-windows') closeAllWindows();
    });
  });

  document.querySelectorAll('[data-wallpaper-pick]').forEach(el => {
    el.addEventListener('click', () => {
      setWallpaper(el.dataset.wallpaperPick, true);
      closeMenus();
    });
  });

  document.querySelectorAll('[data-app-ctx]').forEach(el => {
    el.addEventListener('click', () => {
      const action = el.dataset.appCtx;
      const app = getAppById(activeCtxAppId);
      closeMenus();
      if (!app) return;
      if (action === 'launch') launchApp(app.id);
      else if (action === 'launch-tab') launchAppInNewTab(app.id);
      else if (action === 'info') openAppInfo(app.id);
      else if (action === 'copy-url') {
        const url = getAppLaunchUrl(app);
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(() => showToast(`已复制 ${app.name} 直链`)).catch(() => showToast(url));
        } else {
          showToast(url);
        }
      }
    });
  });

  document.querySelectorAll('[data-folder-ctx]').forEach(el => {
    el.addEventListener('click', () => {
      const action = el.dataset.folderCtx;
      const fid = activeCtxFolderId;
      closeMenus();
      if (!fid) return;
      if (action === 'open') openFolderModal(fid, false);
      else if (action === 'rename') openFolderModal(fid, true);
      else if (action === 'dissolve') dissolveFolder(fid);
    });
  });

  document.getElementById('menu-about-btn').addEventListener('click', openAbout);
  document.getElementById('menu-privacy-btn').addEventListener('click', openAbout);
  document.getElementById('privacy-pill').addEventListener('click', openAbout);
  document.getElementById('quick-wallpaper-btn').addEventListener('click', cycleWallpaper);

  // Desktop right-click
  desktopArea.addEventListener('contextmenu', e => {
    e.preventDefault();
    closeMenus();
    lastCtxPos = { x: e.clientX, y: e.clientY };
    const ctx = document.getElementById('context-menu');
    ctx.style.left = `${Math.min(window.innerWidth - 224, e.clientX)}px`;
    ctx.style.top = `${Math.min(window.innerHeight - 210, e.clientY)}px`;
    ctx.classList.add('open');
  });

  // Desktop marquee selection
  desktopArea.addEventListener('pointerdown', e => {
    if (e.target !== desktopArea || e.button !== 0) return;
    closeMenus();
    selectOnly(null);
    const sx = e.clientX;
    const sy = e.clientY;

    const onMove = ev => {
      const x = Math.min(sx, ev.clientX);
      const y = Math.min(sy, ev.clientY);
      const w = Math.abs(ev.clientX - sx);
      const h = Math.abs(ev.clientY - sy);
      if (w > 4 || h > 4) {
        marqueeEl.style.display = 'block';
        marqueeEl.style.left = `${x}px`;
        marqueeEl.style.top = `${y}px`;
        marqueeEl.style.width = `${w}px`;
        marqueeEl.style.height = `${h}px`;
        const mRect = { left: x, top: y, right: x + w, bottom: y + h };
        desktopArea.querySelectorAll('.app-tile').forEach(tile => {
          const r = tile.getBoundingClientRect();
          const hit = !(r.right < mRect.left || r.left > mRect.right || r.bottom < mRect.top || r.top > mRect.bottom);
          tile.classList.toggle('selected', hit);
        });
      }
    };

    const onUp = () => {
      marqueeEl.style.display = 'none';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  });

  window.addEventListener('click', e => {
    if (!e.target.closest('.dropdown-menu') && !e.target.closest('.menubar-item')) {
      closeMenus();
    }
  });

  /* ========= Spotlight ========= */
  function renderSpotlight(query = '') {
    const q = query.trim().toLowerCase();
    const matched = APPS.filter(a => {
      if (!q) return true;
      const haystack = [
        a.name,
        a.subtitle,
        a.tech,
        ...(Array.isArray(a.keywords) ? a.keywords : []),
        ...(Array.isArray(a.formats) ? a.formats : [])
      ].join(' ').toLowerCase();
      return haystack.includes(q);
    });
    spotlightList.innerHTML = '';

    if (!matched.length) {
      const empty = document.createElement('div');
      empty.style.cssText = 'padding:18px; text-align:center; font-size:13px; opacity:0.6;';
      empty.textContent = '没有找到匹配的开源工具';
      spotlightList.appendChild(empty);
      return;
    }

    matched.forEach((app, idx) => {
      const row = document.createElement('div');
      row.className = 'spotlight-row' + (idx === 0 ? ' active' : '');
      row.dataset.appId = app.id;

      const left = document.createElement('div');
      left.className = 'spotlight-row-left';

      const textWrap = document.createElement('div');
      const title = document.createElement('div');
      title.style.cssText = 'font-size:13.5px; font-weight:600;';
      title.textContent = app.name;
      const sub = document.createElement('div');
      sub.style.cssText = 'font-size:11.5px; opacity:0.74;';
      sub.textContent = app.subtitle;
      textWrap.append(title, sub);
      left.append(createSquircleIcon(app), textWrap);

      const hint = document.createElement('span');
      hint.style.cssText = 'font-size:11.5px; opacity:0.65;';
      hint.textContent = app.externalUrl ? '新标签打开 ↗' : '应用内打开 ↵';

      row.append(left, hint);
      row.addEventListener('click', () => {
        closeSpotlight();
        launchApp(app.id, { entry: 'spotlight' });
      });
      spotlightList.appendChild(row);
    });
  }

  function openSpotlight() {
    analytics('spotlight_open');
    closeMenus();
    spotlightEl.classList.add('open');
    spotlightInput.value = '';
    renderSpotlight('');
    setTimeout(() => spotlightInput.focus(), 20);
  }

  function closeSpotlight() {
    spotlightEl.classList.remove('open');
  }

  document.getElementById('spotlight-trigger').addEventListener('click', openSpotlight);
  spotlightEl.addEventListener('click', closeSpotlight);
  spotlightBoxEl.addEventListener('click', e => e.stopPropagation());
  spotlightInput.addEventListener('input', e => renderSpotlight(e.target.value));
  spotlightInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      const first = spotlightList.querySelector('.spotlight-row');
      if (first) {
        closeSpotlight();
        launchApp(first.dataset.appId, { entry: 'spotlight' });
      }
    } else if (e.key === 'Escape') {
      closeSpotlight();
    }
  });

  /* ========= App Info & About Modals ========= */
  function openAppInfo(appId) {
    const app = getAppById(appId);
    if (!app) return;
    const url = getAppLaunchUrl(app);
    appInfoContent.innerHTML = '';

    const iconWrap = createSquircleIcon(app);
    iconWrap.style.cssText = 'width:64px; height:64px; margin:0 auto 14px;';

    const h2 = document.createElement('h2');
    h2.textContent = app.name;

    const p = document.createElement('p');
    p.className = 'about-sub';
    p.textContent = app.subtitle;

    const specs = document.createElement('div');
    specs.className = 'about-specs';
    specs.innerHTML = `
      <div><span>运行技术</span><strong>${app.tech}</strong></div>
      <div><span>开源协议</span><strong>${app.license}</strong></div>
      <div><span>上游仓库</span><strong>${app.repoLabel}</strong></div>
      <div><span>启动地址</span><strong>${url}</strong></div>
    `;

    const row = document.createElement('div');
    row.className = 'btn-row';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'btn-primary';
    openBtn.textContent = app.externalUrl ? '新标签页打开 ↗' : '在窗口中打开';
    openBtn.addEventListener('click', () => {
      closeAppInfo();
      launchApp(app.id);
    });

    const repoLink = document.createElement('a');
    repoLink.className = 'btn-secondary';
    repoLink.href = app.repo;
    repoLink.target = '_blank';
    repoLink.rel = 'noopener noreferrer';
    repoLink.textContent = app.externalUrl ? '访问门户' : 'GitHub 源码';

    row.append(openBtn, repoLink);
    appInfoContent.append(iconWrap, h2, p, specs, row);
    appInfoBackdrop.classList.add('open');
  }

  function closeAppInfo() {
    appInfoBackdrop.classList.remove('open');
  }

  function openAbout() {
    closeMenus();
    aboutBackdrop.classList.add('open');
  }

  function closeAbout() {
    aboutBackdrop.classList.remove('open');
  }

  document.getElementById('about-close').addEventListener('click', closeAbout);
  document.getElementById('about-ok-btn').addEventListener('click', closeAbout);
  aboutBackdrop.addEventListener('click', e => {
    if (e.target === aboutBackdrop) closeAbout();
  });

  document.getElementById('app-info-close').addEventListener('click', closeAppInfo);
  appInfoBackdrop.addEventListener('click', e => {
    if (e.target === appInfoBackdrop) closeAppInfo();
  });

  // Render open-source credits inside About modal
  const creditsEl = document.getElementById('about-credits');
  APPS.filter(app => !app.externalUrl).forEach(app => {
    const a = document.createElement('a');
    a.className = 'credit-link';
    a.href = app.repo;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = `${app.name} (${app.license})`;
    creditsEl.appendChild(a);
  });

  /* ========= Global Shortcuts & Resize ========= */
  window.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      spotlightEl.classList.contains('open') ? closeSpotlight() : openSpotlight();
    } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      createNewFolder();
    } else if (e.key === 'Escape') {
      closeSpotlight();
      closeAbout();
      closeAppInfo();
      closeFolderModal();
      closeMenus();
    }
  });

  window.addEventListener('resize', () => {
    if (window.innerWidth <= 720) {
      arrangeDesktopGrid();
    }
  });

  /* ========= Boot ========= */
  loadSavedWallpaper();
  desktopItems = loadDesktopState();
  renderDesktopIcons();
  renderDock();

  // Support deep-link auto-launch from SEO landing pages: /?open=<appId>
  try {
    const params = new URLSearchParams(window.location.search);
    const openId = (params.get('open') || '').trim().toLowerCase();
    if (openId) {
      const targetApp = getAppById(openId);
      if (targetApp && !targetApp.externalUrl) {
        openAppWindow(targetApp.id);
        params.delete('open');
        const nextSearch = params.toString();
        const nextUrl = window.location.pathname + (nextSearch ? `?${nextSearch}` : '') + window.location.hash;
        window.history.replaceState(null, '', nextUrl);
      }
    }
  } catch (_) {}
})();
