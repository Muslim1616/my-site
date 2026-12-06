// Smoke test: stub DOM + canvas, load game.js, simulate intro -> menu -> game frames.
'use strict';

function makeCtx() {
  const gradient = { addColorStop() {} };
  const noop = () => {};
  return new Proxy({}, {
    get(t, prop) {
      if (prop === 'createRadialGradient' || prop === 'createLinearGradient') return () => gradient;
      if (prop === 'measureText') return () => ({ width: 10 });
      if (!(prop in t)) t[prop] = noop;
      return t[prop];
    },
    set(t, prop, v) { t[prop] = v; return true; },
  });
}

function makeEl(tag) {
  const listeners = {};
  const el = {
    tagName: (tag || 'div').toUpperCase(),
    style: { setProperty() {} },
    dataset: {},
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      toggle(c, force) {
        const has = this._s.has(c);
        const want = force === undefined ? !has : force;
        if (want) this._s.add(c); else this._s.delete(c);
        return want;
      },
      contains(c) { return this._s.has(c); },
    },
    children: [],
    textContent: '',
    innerHTML: '',
    disabled: false,
    appendChild(c) { this.children.push(c); return c; },
    querySelector() { return makeEl('button'); },
    querySelectorAll() { return [makeEl('button'), makeEl('button')]; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener() {},
    getContext() { return makeCtx(); },
    fire(type, ev) { (listeners[type] || []).forEach((fn) => fn(ev || { preventDefault() {}, changedTouches: [] })); },
    _listeners: listeners,
  };
  return el;
}

const ids = ['game','intro','menu','how','hud','gameover','emberField','menuEmbers','btnPlay','btnHow','btnSound',
  'btnHowBack','btnAction','btnEat','btnCraft','btnCraftClose','craftPanel','btnRetry','btnToMenu','barHp','barHunger',
  'barThirst','resWood','resStone','resBerry','eatCount','dayPill','toast','goDays','goKills','goScore','goBest',
  'menuBest','joystickZone'];

const byId = {};
for (const id of ids) byId[id] = makeEl(id === 'game' ? 'canvas' : 'div');

global.document = {
  getElementById: (id) => { if (!byId[id]) throw new Error('missing element #' + id); return byId[id]; },
  createElement: (tag) => makeEl(tag),
  querySelectorAll: () => [makeEl('div')],
  documentElement: makeEl('html'),
  fullscreenElement: null,
};

let rafCb = null;
global.requestAnimationFrame = (cb) => { rafCb = cb; return 1; };
global.cancelAnimationFrame = () => {};
global.window = {
  innerWidth: 390, innerHeight: 844, devicePixelRatio: 2,
  addEventListener() {},
  AudioContext: undefined,
};
Object.defineProperty(global, 'navigator', { value: { vibrate() {} }, configurable: true });
const store = {};
global.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
};

require('../js/game.js');

// intro tap -> menu
byId.intro.fire('click');

// press play -> game starts
byId.btnPlay.fire('click');

// simulate joystick touch + 60 frames
const zone = byId.joystickZone;
const touch = { identifier: 1, clientX: 100, clientY: 700 };
zone.fire('touchstart', { changedTouches: [touch], preventDefault() {} });
zone.fire('touchmove', { changedTouches: [{ ...touch, clientX: 140, clientY: 660 }], preventDefault() {} });

let t = 1000;
for (let i = 0; i < 600; i++) {
  t += 16.7;
  const cb = rafCb;
  if (!cb) throw new Error('no rAF scheduled');
  rafCb = null;
  cb(t);
}

// exercise buttons during game
byId.btnAction.fire('click');
byId.btnEat.fire('click');
byId.btnCraft.fire('click');
byId.btnCraftClose.fire('click');

// more frames (past first night transition)
for (let i = 0; i < 5500; i++) {
  t += 16.7;
  const cb = rafCb;
  if (!cb) throw new Error('no rAF scheduled');
  rafCb = null;
  cb(t);
}

// game over -> retry + menu
byId.btnRetry.fire('click');
for (let i = 0; i < 300; i++) { t += 16.7; const cb = rafCb; rafCb = null; if (cb) cb(t); }
byId.btnToMenu.fire('click');
byId.btnHow.fire('click');
byId.btnHowBack.fire('click');
byId.btnSound.fire('click');
byId.btnSound.fire('click');

console.log('SMOKE TEST PASSED');
