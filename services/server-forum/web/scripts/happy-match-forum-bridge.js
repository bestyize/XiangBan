// The forum trial has an opaque origin and keeps progress only for this session.
(() => {
  const values = new Map();
  const nonce = new URLSearchParams(location.search).get('hostNonce');
  window.xb = {
    ready() { parent.postMessage({ channel: 'xiaban.game-pack', protocol: 1, nonce, type: 'game.ready' }, '*'); },
    storage: { async get(key) { return values.get(key) ?? null; }, async set(key, value) { values.set(key, value); } },
    can() { return false; },
    info: { safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, capsule: { width: 0, height: 0 } }
  };
})();
