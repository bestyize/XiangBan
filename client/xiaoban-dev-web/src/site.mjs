import { guides } from './guides.mjs';
import { setupSimulator } from './simulator.mjs';

const $ = id => document.getElementById(id);
const $$ = selector => [...document.querySelectorAll(selector)];
const tabs = ['overview', 'docs', 'agent', 'tools'];
const schemaFiles = {
  llms: '/llms.txt',
  'llms-full': '/llms-full.txt',
  'app-schema': '/schemas/manifest-app-v2.schema.json',
  'desktop-schema': '/schemas/manifest-desktop-v2.schema.json',
  limits: '/schemas/limits.json',
};
const samples = {
  pass: '/starters/starter-game-v2.zip',
  warn: '/samples/quiz-missing-cover.zip',
  widget: '/starters/desktop/focus-card.zip',
};

let toastTimer;
function toast(message) {
  $('toast').textContent = message;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2400);
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制到剪贴板');
  } catch {
    toast('复制失败，请选中文本手动复制。');
  }
}

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function markButtons(selector, matches) {
  for (const button of $$(selector)) {
    const active = matches(button);
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
}

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $('themeToggleBtn').setAttribute('aria-pressed', String(theme === 'dark'));
}

let initialTheme;
try { initialTheme = localStorage.getItem('xiaoban-dev-theme'); } catch { /* Storage can be disabled. */ }
setTheme(initialTheme === 'light' || initialTheme === 'dark' ? initialTheme :
  (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));

$('themeToggleBtn').addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  setTheme(theme);
  try { localStorage.setItem('xiaoban-dev-theme', theme); } catch { /* Theme still applies. */ }
});

function renderGuide(key) {
  const guide = guides[key];
  const article = $('docsArticle');
  const links = node('div', undefined, 'cta-row');
  for (const [title, url] of guide.links) {
    const link = node('a', title, 'btn btn-sm');
    link.href = url;
    links.append(link);
  }
  const content = document.createElement('template');
  content.innerHTML = guide.content;
  article.replaceChildren(node('h1', guide.title), content.content, links);
  const aside = $('docsAside');
  const rows = guide.items.map(([name, value]) => {
    const row = node('div', undefined, 'aside-kv');
    row.append(node('span', name), node('strong', value, 'mono'));
    return row;
  });
  aside.replaceChildren(node('div', '速查', 'aside-title'), ...rows);
  for (const link of $$('[data-doc-nav]')) {
    const active = link.dataset.docNav === key;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  $('mobileDocSelect').value = key;
}

let schemaRequest;
let selectedSchema;
async function renderSchema(key) {
  if (selectedSchema === key) return;
  selectedSchema = key;
  schemaRequest?.abort();
  const request = new AbortController();
  schemaRequest = request;
  const path = schemaFiles[key];
  const box = $('schemaCodeBox');
  $('schemaUrlLabel').textContent = path;
  $('schemaUrlLabel').href = path;
  markButtons('[data-schema]', button => button.dataset.schema === key);
  $('copySchemaBtn').disabled = true;
  box.textContent = '正在读取…';
  try {
    const response = await fetch(path, { signal: request.signal });
    if (!response.ok) throw new Error(String(response.status));
    const value = await response.text();
    if (request.signal.aborted) return;
    box.textContent = value;
    $('copySchemaBtn').disabled = false;
  } catch {
    if (!request.signal.aborted) {
      selectedSchema = undefined;
      box.textContent = '读取失败，请重试或打开上方的原始文件。';
    }
  }
}

let worker;
let validationId = 0;

function renderReport(name, report) {
  const warnings = report.checks.filter(check => check.status === 'warn').length;
  const errors = report.checks.filter(check => check.status === 'err').length;
  const title = node('div', name, 'mono report-name');
  const meta = node('p', '本地校验 · ' + (report.size / 1024).toFixed(1) + ' KiB', 'section-sub');
  const status = errors ? 'err' : warnings ? 'warn' : 'ok';
  const badge = node('span', errors ? errors + ' 项阻断' : warnings ? warnings + ' 项提示' : '预检通过', 'chip chip-' + status);
  const head = node('div', undefined, 'report-head');
  const info = node('div');
  info.append(title, meta);
  head.append(info, badge);
  const checks = report.checks.slice(0, 40).map(check => {
    const row = node('div', undefined, 'check-item');
    const text = node('div');
    text.append(node('strong', check.label), node('div', check.detail, 'section-sub'));
    row.append(text, node('span', { ok: '通过', warn: '提示', err: '阻断' }[check.status], 'chip chip-' + check.status));
    return row;
  });
  $('validatorReport').replaceChildren(head, ...checks);
  if (report.checks.length > checks.length) {
    $('validatorReport').append(node('p', '其余 ' + (report.checks.length - checks.length) + ' 项检查可在命令行输出中查看。', 'section-sub'));
  }
  if (report.manifest) {
    $('validatorReport').append(node('h3', 'manifest.json'), node('pre', JSON.stringify(report.manifest, null, 2), 'code-block'));
  }
}

function validationStatus(text) {
  $('validatorReport').replaceChildren(node('p', text));
}

async function validate(selection, sample = false) {
  const id = ++validationId;
  worker?.terminate();
  validationStatus('正在读取 ZIP…');
  try {
    let file = selection;
    if (sample) {
      const response = await fetch(samples[selection]);
      if (!response.ok) throw new Error('样例读取失败，请重试。');
      file = await response.blob();
    }
    if (id !== validationId) return;
    const name = sample ? samples[selection].split('/').at(-1) : file.name;
    const task = new Worker('/validator-worker.mjs', { type: 'module' });
    worker = task;
    task.onmessage = ({ data }) => {
      task.terminate();
      if (id === validationId) renderReport(name, data);
    };
    task.onerror = () => {
      task.terminate();
      if (id === validationId) validationStatus('校验失败。请用新版浏览器重试，或下载命令行校验器。');
    };
    task.postMessage(file);
  } catch (error) {
    if (id === validationId) validationStatus(error.message || '校验失败，请重试。');
  }
}

const dropzone = $('zipDropzone');
for (const name of ['dragenter', 'dragover', 'dragleave', 'drop']) {
  dropzone.addEventListener(name, event => {
    event.preventDefault();
    dropzone.classList.toggle('dragover', name === 'dragenter' || name === 'dragover');
    if (name === 'drop' && event.dataTransfer.files[0]) validate(event.dataTransfer.files[0]);
  });
}
$('zipFileInput').addEventListener('change', event => {
  if (event.target.files[0]) validate(event.target.files[0]);
  event.target.value = '';
});

let loadSimulator;
function route(shouldFocus = false) {
  const [section, detail] = location.hash.slice(1).split('/');
  if (section === 'main') return;
  const tab = tabs.includes(section) ? section : 'overview';
  for (const name of tabs) {
    const panel = $('panel-' + name);
    panel.hidden = name !== tab;
    panel.classList.toggle('active', name === tab);
  }
  for (const link of $$('[data-tab]')) {
    if (link.dataset.tab === tab) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (tab === 'docs') renderGuide(Object.hasOwn(guides, detail) ? detail : 'runtime-v2');
  if (tab === 'agent' && !selectedSchema) renderSchema('llms');
  if (tab === 'tools') {
    const simulator = detail === 'simulator';
    $('subtool-validator').hidden = simulator;
    $('subtool-simulator').hidden = !simulator;
    markButtons('[data-subtool-btn]', button => button.dataset.subtoolBtn === (simulator ? 'simulator' : 'validator'));
    if (simulator) {
      loadSimulator ??= setupSimulator();
      loadSimulator();
    }
  }
  if (shouldFocus) {
    window.scrollTo(0, 0);
    $('main').focus({ preventScroll: true });
  }
}

window.addEventListener('hashchange', () => route(true));
$('mobileDocSelect').addEventListener('change', event => { location.hash = 'docs/' + event.target.value; });
$('copySchemaBtn').addEventListener('click', () => copy($('schemaCodeBox').textContent));
document.querySelector('.skip-link').addEventListener('click', event => {
  event.preventDefault();
  $('main').focus();
});
document.addEventListener('click', event => {
  const control = event.target.closest('button[data-copy],button[data-copy-el],button[data-hero-track],button[data-schema],button[data-subtool-btn],button[data-sample]');
  if (!control) return;
  const data = control.dataset;
  if (data.copy) copy(data.copy);
  if (data.copyEl) copy($(data.copyEl).textContent);
  if (data.heroTrack) {
    markButtons('[data-hero-track]', button => button === control);
    $('heroTrackAgent').hidden = data.heroTrack !== 'agent';
    $('heroTrackHuman').hidden = data.heroTrack !== 'human';
  }
  if (data.schema) renderSchema(data.schema);
  if (data.subtoolBtn) location.hash = 'tools/' + data.subtoolBtn;
  if (data.sample) validate(data.sample, true);
});
markButtons('[data-hero-track]', button => button.dataset.heroTrack === 'agent');
$('heroTrackHuman').hidden = true;
route();
