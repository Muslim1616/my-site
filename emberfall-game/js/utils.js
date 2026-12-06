/* ============================================================
   EMBERFALL v2 — utils: math, rng, noise, event bus
   ============================================================ */
EF.Util = (() => {

  const TAU = Math.PI * 2;

  const rand = (a, b) => a + Math.random() * (b - a);
  const randInt = (a, b) => Math.floor(rand(a, b + 1));
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const angTo = (ax, ay, bx, by) => Math.atan2(by - ay, bx - ax);

  /* --- seeded rng (mulberry32) --- */
  function makeRng(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  let rng = makeRng(1);
  function seedRng(seed) { rng = makeRng(seed); }
  const srand = (a, b) => a + rng() * (b - a);

  /* --- value noise, seeded --- */
  function hash2(x, y) {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + 1442695041;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  function smooth(t) { return t * t * (3 - 2 * t); }

  function noise2(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const a = hash2(xi, yi), b = hash2(xi + 1, yi);
    const c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
    const u = smooth(xf), v = smooth(yf);
    return lerp(lerp(a, b, u), lerp(c, d, u), v);
  }

  function fbm(x, y, oct) {
    let v = 0, amp = 0.5, f = 1, norm = 0;
    for (let i = 0; i < oct; i++) {
      v += noise2(x * f, y * f) * amp;
      norm += amp;
      amp *= 0.5;
      f *= 2.07;
    }
    return v / norm;
  }

  /* --- event bus --- */
  const listeners = {};
  const Event = {
    on(name, fn) { (listeners[name] = listeners[name] || []).push(fn); },
    emit(name, data) {
      const list = listeners[name];
      if (list) for (const fn of list) fn(data || {});
    },
  };

  /* --- misc --- */
  function fmtTime(sec) {
    const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  return {
    TAU, rand, randInt, pick, dist, clamp, lerp, angTo,
    makeRng, seedRng, srand, noise2, fbm, hash2,
    Event, fmtTime, shuffle,
  };
})();
