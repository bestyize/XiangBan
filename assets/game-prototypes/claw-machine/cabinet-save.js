const ClawSave = (() => {
  const cabinetKey = 'pocket-claw.cabinet.v1';
  const aimKey = 'pocket-claw.aim.v1';
  const legacyKey = 'pocket-claw.toys.v1';

  function create(initialCabinet) {
    let persistent = true;

    function read(key) {
      if (!persistent) return null;
      let json;
      try {
        json = localStorage.getItem(key);
      } catch {
        persistent = false;
        return null;
      }
      try {
        return JSON.parse(json);
      } catch {
        return null;
      }
    }

    function write(key, value) {
      if (!persistent) return;
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {
        persistent = false;
      }
    }

    function savedCabinet() {
      const saved = read(cabinetKey);
      return saved?.version === 1 && Array.isArray(saved.stock) && saved.counts ? saved : null;
    }

    let cabinet = savedCabinet() ?? initialCabinet(read(legacyKey));
    let checkpoint = null;

    function getCabinet() {
      cabinet = savedCabinet() ?? cabinet;
      return cabinet;
    }

    async function update(change) {
      function apply() {
        const next = structuredClone(getCabinet());
        const applied = change(next);
        if (applied) {
          cabinet = next;
          write(cabinetKey, cabinet);
        }
        return { cabinet, applied };
      }

      return persistent && navigator.locks ? navigator.locks.request(cabinetKey, apply) : apply();
    }

    function readAim(id) {
      const saved = read(aimKey) ?? checkpoint;
      return saved?.id === id ? saved : null;
    }

    function writeAim(aim) {
      checkpoint = aim;
      write(aimKey, aim);
    }

    return { cabinetKey, getCabinet, update, readAim, writeAim, isPersistent: () => persistent };
  }

  return { create };
})();
