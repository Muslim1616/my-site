/* ============================================================
   EMBERFALL v2 — save/load + settings
   ============================================================ */
EF.Save = (() => {
  const C = EF.Config;

  function loadSettings() {
    let s = { sound: true, volume: 0.7, shake: true, difficulty: 'normal' };
    try {
      const raw = localStorage.getItem(C.SETTINGS_KEY);
      if (raw) s = Object.assign(s, JSON.parse(raw));
    } catch (e) {}
    return s;
  }

  function saveSettings(s) {
    try { localStorage.setItem(C.SETTINGS_KEY, JSON.stringify(s)); } catch (e) {}
  }

  function hasSave() {
    try { return !!localStorage.getItem(C.SAVE_KEY); } catch (e) { return false; }
  }

  function write(snapshot) {
    try {
      localStorage.setItem(C.SAVE_KEY, JSON.stringify(snapshot));
      return true;
    } catch (e) { return false; }
  }

  function read() {
    try {
      const raw = localStorage.getItem(C.SAVE_KEY);
      if (!raw) return null;
      const d = JSON.parse(raw);
      if (!d || !d.player) return null;
      return d;
    } catch (e) { return null; }
  }

  function clear() {
    try { localStorage.removeItem(C.SAVE_KEY); } catch (e) {}
  }

  function best() {
    try { return +(localStorage.getItem(C.BEST_KEY) || 0); } catch (e) { return 0; }
  }

  function setBest(score) {
    try { localStorage.setItem(C.BEST_KEY, String(score)); } catch (e) {}
  }

  return { loadSettings, saveSettings, hasSave, write, read, clear, best, setBest };
})();
