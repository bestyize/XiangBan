// Local browser development only. Leave this file out of the published work.
(() => {
  if (window.xb) return;
  const events = new Map();
  const key = 'xiaoban-dev:' + location.pathname;
  let values = Object.create(null);
  try { Object.assign(values, JSON.parse(localStorage.getItem(key) || '{}')); } catch { /* Use in-memory storage. */ }

  const emit = name => {
    for (const listener of events.get(name) ?? []) listener(info);
  };
  const write = next => {
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch (error) {
      if (error.name === 'QuotaExceededError') {
        throw Object.assign(new Error('Browser storage quota exceeded'), { code: 'quota' });
      }
    }
    values = next;
  };
  const getOrientation = () => innerWidth > innerHeight ? 'landscape' : 'portrait';
  const theme = matchMedia('(prefers-color-scheme: dark)');
  const info = {
    platform: 'web', sdkVersion: '2', orientation: getOrientation(),
    safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
    capsule: { top: 0, right: 0, width: 0, height: 0 },
    get theme() { return theme.matches ? 'dark' : 'light'; },
    locale: navigator.language, query: {}, legacySave: null,
  };
  const validateKey = name => {
    if (typeof name !== 'string' || !name || name.length > 128) {
      throw Object.assign(new Error('Invalid storage key'), { code: 'invalid' });
    }
  };
  window.xb = {
    info,
    ready() {},
    on(name, listener) {
      if (!events.has(name)) events.set(name, new Set());
      events.get(name).add(listener);
    },
    off(name, listener) { events.get(name)?.delete(listener); },
    can() { return false; },
    async exit() { emit('hide'); },
    storage: {
      async get(name) {
        validateKey(name);
        return Object.hasOwn(values, name) ? JSON.parse(JSON.stringify(values[name])) : null;
      },
      async set(name, value) {
        validateKey(name);
        const data = JSON.stringify(value);
        if (data === undefined) throw Object.assign(new Error('Expected a JSON value'), { code: 'invalid' });
        write(Object.assign(Object.create(null), values, { [name]: JSON.parse(data) }));
      },
      async remove(name) {
        validateKey(name);
        const next = Object.assign(Object.create(null), values);
        delete next[name];
        write(next);
      },
      async keys() { return Object.keys(values); },
    },
    game: {
      async start() {},
      async progress() {},
      async result() {},
    },
  };
  document.addEventListener('visibilitychange', () => emit(document.hidden ? 'hide' : 'show'));
  window.addEventListener('resize', () => {
    const orientation = getOrientation();
    if (orientation !== info.orientation) {
      info.orientation = orientation;
      emit('orientation');
    }
  });
  theme.addEventListener('change', () => emit('theme'));
})();
