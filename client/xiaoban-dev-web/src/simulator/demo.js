// The simulator only executes this bundled sample in its opaque iframe.
(() => {
  const channel = 'xiaoban-host-demo';
  const send = (type, data) => parent.postMessage({ channel, type, data }, '*');
  const score = document.getElementById('score');
  const status = document.getElementById('status');
  const controls = [...document.querySelectorAll('button')];
  const events = new Map();
  let saved = 0;
  const emit = name => events.get(name)?.forEach(listener => listener());
  const setEnabled = enabled => controls.forEach(button => { button.disabled = !enabled; });
  window.xb = {
    info: null,
    can: name => name === 'haptics',
    ready: () => send('ready'),
    exit: () => send('exit'),
    on(name, listener) {
      if (!events.has(name)) events.set(name, new Set());
      events.get(name).add(listener);
    },
    storage: {
      get: async key => key === 'score' ? saved : null,
      async set(key, value) {
        if (key !== 'score') return;
        saved = value;
        send('score', saved);
      },
    },
    haptics: { impact: async () => send('haptic') },
  };

  window.addEventListener('message', async event => {
    if (event.source !== parent || event.data?.channel !== channel) return;
    const { type, data } = event.data;
    if (type === 'layout') {
      const old = xb.info;
      xb.info = data;
      for (const [group, values] of [['safe', data.safeArea], ['capsule', data.capsule]]) {
        for (const [key, value] of Object.entries(values)) {
          document.documentElement.style.setProperty('--xb-' + group + '-' + key, Number(value) + 'px');
        }
      }
      if (old?.orientation !== data.orientation) emit('orientation');
      emit('safearea');
    }
    if (type === 'score') {
      saved = data;
      score.value = await xb.storage.get('score');
      setEnabled(true);
      xb.ready();
    }
    if (type === 'visibility') emit(data);
    if (type === 'network') status.textContent = data;
  });

  xb.on('hide', () => setEnabled(false));
  xb.on('show', () => setEnabled(true));
  document.getElementById('add').addEventListener('click', async () => {
    await xb.storage.set('score', saved + 1);
    score.value = await xb.storage.get('score');
  });
  document.getElementById('haptic').addEventListener('click', () => xb.haptics.impact('light'));
  document.getElementById('probe').addEventListener('click', () => {
    status.textContent = '正在测试…';
    send('network');
  });
  send('hello');
})();
