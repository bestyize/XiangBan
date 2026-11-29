'use strict';
const view = {
  page: 'loading', name: '', iconId: 'work', workIcon: '', customIcon: '',
  orientation: 'portrait', blockers: [], warnings: [], passed: [], lastCode: 0,
  packageName: '', fileCount: 0, totalBytes: 0, result: null,
  editingIcon: false, checkOpen: false, passedOpen: false, saved: false,
  askCancel: false, installDialog: false, step: 0, progress: 0,
  password: '', filePicked: '', identityFrom: '', busy: false
};
const stageNames = ['兼容性检查', '本地资源封包', '本机密钥签名', '安装包验签'];
const stage = document.getElementById('stage');
const notice = document.getElementById('notice');
let lastPage = '';
let noticeTimer;

// A transparent Android dialog can start with a zero CSS layout height even after its WebView is measured.
function fitVisibleWindow() {
  const height = window.visualViewport?.height || window.innerHeight;
  if (height > 0) document.documentElement.style.height = height + 'px';
}
fitVisibleWindow();
window.addEventListener('resize', fitVisibleWindow);
window.visualViewport?.addEventListener('resize', fitVisibleWindow);

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[ch]));
}
function versionLabel(code) { return `v1.0.${code - 1} (${code})`; }
function sizeLabel(bytes) {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}
function iconChoices() { return [{id:'work', name:'默认图标'}, ...presets]; }
function getIconSvg(id) {
  const preset = presets.find(item => item.id === id);
  const png = id === 'custom' ? view.customIcon : view.workIcon;
  const src = preset ? preset.id + '.svg' : png ? 'data:image/png;base64,' + png : '';
  return src ? `<img class="ico-art work-icon" alt="" src="${esc(src)}">` : ico('image');
}
function detailHtml(item) {
  if (!item.reference) return esc(item.detail);
  return item.detail.split(item.reference).map(esc).join('<code>' + esc(item.reference) + '</code>');
}
function findingGroup(items, blocking) {
  const kind = blocking ? 'err' : 'warn';
  const label = blocking ? '必须修复' : '有提示 · 仍可生成';
  return `<div class="sec-eyebrow"><span>${label} (${items.length})</span>
    <span class="status-pill"><i class="s-dot ${kind}"></i>${blocking ? '已阻断' : '建议优化'}</span></div>
    <div style="display:flex;flex-direction:column;gap:10px">${items.map(item => `<div class="callout ${kind}">
      <div class="callout-title">${esc(item.title)}</div><div class="callout-desc">${detailHtml(item)}</div>
      ${item.fix ? `<div class="callout-next"><strong>下一步：</strong>${esc(item.fix)}</div>` : ''}</div>`).join('')}</div>
    <div class="sec-sep"></div>`;
}
function toast(message) {
  notice.textContent = message;
  notice.classList.add('show');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => notice.classList.remove('show'), 2800);
}
function enabledButtons() {
  const build = stage.querySelector('[data-action="build"]');
  if (build) build.disabled = view.busy || !view.name.trim() || [...view.name].length > 24 ||
      (view.iconId === 'work' && !view.workIcon);
  const restore = stage.querySelector('[data-action="do-restore"]');
  if (restore) restore.disabled = view.busy || !view.filePicked;
  const backup = stage.querySelector('[data-action="do-backup"]');
  if (backup) backup.disabled = view.busy;
}
function draw() {
  const same = lastPage === view.page;
  const scroll = same ? stage.querySelector('.sheet-scroll')?.scrollTop || 0 : 0;
  stage.classList.toggle('steady', same);
  lastPage = view.page;
  switch (view.page) {
    case 'config': stage.innerHTML = view.lastCode ? renderReexportSheet(view) : renderFirstExportSheet(view); break;
    case 'blocked': stage.innerHTML = renderBlockedSheet(view); break;
    case 'building': stage.innerHTML = renderBuildingSheet(view); break;
    case 'success': stage.innerHTML = renderSuccessSheet(view); break;
    case 'failed': stage.innerHTML = renderFailedSheet(view); break;
    case 'backup': stage.innerHTML = renderIdentityBackupSheet(view); break;
    case 'restore': case 'missing': stage.innerHTML = renderMissingSignatureSheet(view); break;
    default: return;
  }
  enabledButtons();
  if (scroll) stage.querySelector('.sheet-scroll').scrollTop = scroll;
}
function send(action, values = {}) {
  XbExport.postMessage(JSON.stringify({action, ...values}));
}
function pending(action, values) {
  if (view.busy) return;
  view.busy = true;
  enabledButtons();
  send(action, values);
}
function configuration() {
  return view.blockers.length ? 'blocked' : view.missingKey ? 'missing' : 'config';
}
function identity(page) {
  view.identityFrom = view.page;
  view.password = ''; view.filePicked = ''; view.page = page;
}
function identityBack() {
  view.password = ''; view.filePicked = '';
  send('forget-file');
  if (!view.identityFrom) { send('close'); return; }
  view.page = view.identityFrom;
}
function back() {
  if (view.askCancel) view.askCancel = false;
  else if (view.installDialog) view.installDialog = false;
  else if (view.page === 'building') view.askCancel = true;
  else if (view.page === 'restore' || view.page === 'backup') identityBack();
  else { send('close'); return; }
  draw();
}
document.addEventListener('input', e => {
  if (e.target.id === 'name-input') view.name = e.target.value;
  if (e.target.id === 'password-input') view.password = e.target.value;
  enabledButtons();
});
document.addEventListener('click', e => {
  const target = e.target.closest('[data-action]');
  if (!target || target.disabled) return;
  if (target.matches('.scrim, .dialog-mask') && target !== e.target) return;
  const action = target.dataset.action;
  switch (action) {
    case 'close': send('close'); return;
    case 'fix': send('edit'); return;
    case 'orient': view.orientation = target.dataset.value; break;
    case 'toggle-icon': view.editingIcon = !view.editingIcon; break;
    case 'icon': view.iconId = target.dataset.value; view.editingIcon = false; break;
    case 'photo': pending('photo'); return;
    case 'toggle-check': view.checkOpen = !view.checkOpen; break;
    case 'toggle-passed': view.passedOpen = !view.passedOpen; break;
    case 'recheck': case 'back-config': pending('inspect'); return;
    case 'build': case 'retry':
      if (view.busy || !view.name.trim()) return;
      view.step = 0; view.progress = 0; view.page = 'building'; view.askCancel = false;
      draw(); send('build', {name:view.name.trim(), orientation:view.orientation, icon:view.iconId}); return;
    case 'ask-cancel': view.askCancel = true; break;
    case 'cancel-keep': view.askCancel = false; break;
    case 'cancel-confirm': send('cancel'); return;
    case 'share': send('share'); return;
    case 'save-apk': if (!view.saved) pending('save'); return;
    case 'open-install': view.installDialog = true; break;
    case 'close-install': view.installDialog = false; break;
    case 'confirm-install': view.installDialog = false; draw(); send('install'); return;
    case 'open-backup': identity('backup'); break;
    case 'open-restore': identity('restore'); break;
    case 'identity-back': identityBack(); break;
    case 'pick-keyfile': pending('pick-file'); return;
    case 'do-restore': case 'do-backup':
      if (view.password.length < 6) { toast('备份口令至少 6 位'); return; }
      pending(action, {password:view.password}); return;
    default: return;
  }
  draw();
});
function receive(type, data) {
  switch (type) {
    case 'theme': {
      const accent = ACCENTS.find(item => item.id === data.accent) || ACCENTS[0];
      const colors = data.dark ? accent.dark : accent.light;
      const body = document.body;
      body.classList.toggle('dark', data.dark);
      body.classList.toggle('with-system-navigation', data.inset > 0);
      body.style.setProperty('--navigation-inset', data.inset + 'px');
      for (const [key, token] of Object.entries({accent:'btn','accent-hi':'hi','accent-soft':'soft','accent-soft-line':'line','accent-ink':'ink'}))
        body.style.setProperty('--' + key, colors[token]);
      return;
    }
    case 'inspection': {
      const first = view.page === 'loading';
      Object.assign(view, data.check);
      if (first || data.restored) Object.assign(view, data.options);
      view.checkOpen = view.warnings.length > 0;
      view.page = first && data.restore ? 'restore' : configuration();
      if (data.restored) { view.password = ''; view.filePicked = ''; toast('发布身份已恢复'); }
      break;
    }
    case 'progress':
      if (view.page !== 'building') return;
      view.step = data.step; view.progress = data.progress; break;
    case 'built':
      view.result = data; view.name = data.name; view.packageName = data.packageName;
      view.lastCode = data.code; view.saved = false; view.askCancel = false; view.page = 'success'; break;
    case 'failed':
      view.askCancel = false; view.error = data.message; view.page = 'failed'; break;
    case 'cancelled': view.askCancel = false; view.page = configuration(); break;
    case 'photo': view.customIcon = data.png; view.iconId = 'custom'; view.editingIcon = false; break;
    case 'file': view.filePicked = data.name; break;
    case 'saved': view.saved = true; toast('已保存 APK'); break;
    case 'backed-up': identityBack(); toast('已保存加密备份'); break;
    case 'finished': view.busy = false; enabledButtons(); if (data.message) toast(data.message); return;
    case 'back': back(); return;
  }
  view.busy = false; draw();
}
window.apkExportEvent = (type, json) => receive(type, JSON.parse(json));
send('ready');
