// Smoke test for EMBERFALL v2: stub DOM/canvas/audio, load all modules,
// simulate boot -> intro tap -> menu -> new game -> thousands of frames,
// interacting with inventory/craft/shrine/lore/chest along the way.
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

/* ---------------- stubs ---------------- */

function makeCtx() {
  const gradient = { addColorStop() {} };
  const noop = () => {};
  return new Proxy({}, {
    get(t, prop) {
      if (prop === 'createRadialGradient' || prop === 'createLinearGradient') return () => gradient;
      if (prop === 'measureText') return () => ({ width: 10 });
      if (prop === 'canvas') return {};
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
    style: new Proxy({ setProperty() {} }, { get(t, p) { if (!(p in t)) t[p] = ''; return t[p]; }, set(t, p, v) { t[p] = v; return true; } }),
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
    width: 300,
    height: 150,
    disabled: false,
    appendChild(c) { this.children.push(c); return c; },
    removeChild() {},
    querySelector() { return makeEl('button'); },
    querySelectorAll() { return [makeEl('button'), makeEl('button')]; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener() {},
    getContext() { return makeCtx(); },
    getBoundingClientRect() { return { left: 0, top: 0, width: 390, height: 844 }; },
    fire(type, ev) { (listeners[type] || []).forEach((fn) => fn(ev || defaultEv())); },
    _listeners: listeners,
  };
  return el;
}

function defaultEv() {
  return {
    preventDefault() {}, stopPropagation() {},
    changedTouches: [{ clientX: 100, clientY: 700, identifier: 1 }],
    touches: [{ clientX: 100, clientY: 700, identifier: 1 }],
    key: '', code: '', which: 0,
  };
}

const byId = {};
const createdIds = [];

function getEl(id) {
  if (!byId[id]) {
    byId[id] = makeEl(id === 'game' || id === 'minimap' ? 'canvas' : 'div');
    createdIds.push(id);
  }
  return byId[id];
}

const windowListeners = {};
global.window = {
  innerWidth: 390,
  innerHeight: 844,
  devicePixelRatio: 2,
  addEventListener(type, fn) { (windowListeners[type] = windowListeners[type] || []).push(fn); },
  removeEventListener() {},
  AudioContext: undefined,
};
global.EF = global.window.EF = {};

global.document = {
  getElementById: (id) => getEl(id),
  createElement: (tag) => makeEl(tag),
  querySelectorAll: () => [makeEl('div')],
  documentElement: makeEl('html'),
  fullscreenElement: null,
  body: makeEl('body'),
  addEventListener() {},
};

let rafCb = null;
global.requestAnimationFrame = (cb) => { rafCb = cb; return 1; };
global.cancelAnimationFrame = () => {};
global.performance = { now: () => Date.now() };

Object.defineProperty(global, 'navigator', { value: { vibrate() {} }, configurable: true });

const store = {};
global.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
  clear: () => { for (const k of Object.keys(store)) delete store[k]; },
};

/* ---------------- load modules ---------------- */

const ROOT = path.join(__dirname, '..');
const ORDER = [
  'config', 'utils', 'audio', 'data', 'save', 'input', 'world', 'player',
  'mobs', 'animals', 'building', 'exploration', 'particles', 'systems',
  'render', 'minimap', 'ui', 'main',
];

for (const name of ORDER) {
  const code = fs.readFileSync(path.join(ROOT, 'js', name + '.js'), 'utf8');
  vm.runInThisContext(code, { filename: name + '.js' });
}

const EF = global.EF;
if (!EF || !EF.Game) throw new Error('EF.Game not created');
console.log('modules loaded:', ORDER.length);

/* ---------------- boot ---------------- */

const onLoad = windowListeners.load;
if (!onLoad || !onLoad.length) throw new Error('no window load handler');
onLoad[0]();

let vtime = 0;
function frames(n) {
  for (let i = 0; i < n; i++) {
    const cb = rafCb;
    rafCb = null;
    if (!cb) throw new Error('rAF loop died at frame ' + i);
    vtime += 16.7;
    cb(vtime);
  }
}

function tap(id) {
  const el = byId[id];
  if (!el) throw new Error('no element #' + id);
  el.fire('click');
}

function assert(cond, msg) { if (!cond) throw new Error('ASSERT: ' + msg); }

function framesAlive(n) {
  for (let i = 0; i < n; i++) {
    if (EF.Game.screen === 'game') {
      const P = EF.Player.P;
      P.hunger = 90; P.thirst = 90; P.hp = P.maxHp;
      EF.Mobs.list.length = 0;
      EF.Mobs.projectiles.length = 0;
    }
    frames(1);
  }
}

/* intro -> menu */
frames(30);
tap('intro');
frames(10);
assert(EF.Game.screen === 'menu' || EF.Game.screen === 'intro', 'screen after intro tap: ' + EF.Game.screen);

/* menu -> new game */
tap('btnPlay');
frames(60);
assert(EF.Game.screen === 'game', 'screen after btnPlay: ' + EF.Game.screen);
console.log('game started, screen =', EF.Game.screen);

/* simulate gameplay: several thousand frames (past day/night boundary) */
const G = EF.Game;
const P = EF.Player.P;

frames(300);

/* give player resources and test inventory */
EF.Player.addItem('wood', 10);
EF.Player.addItem('stone', 10);
EF.Player.addItem('fiber', 10);
EF.Player.addItem('berry', 5);
EF.Player.addItem('axe', 1);
assert(EF.Player.count('wood') >= 10, 'wood added');

/* hotbar */
EF.Player.P.hotbar[0] = 4;
EF.UI.assignHotbar(4);
EF.UI.buildHotbar();
frames(5);

/* craft: open, attempt craft of axe if possible */
EF.UI.toggleCraft(true);
frames(5);
EF.UI.toggleCraft(false);

/* inventory toggles */
EF.UI.toggleInventory(true);
frames(3);
EF.UI.toggleInventory(false);

/* achievement screen */
EF.UI.renderAch();
frames(3);

/* movement: fire joystick touch */
const zone = byId.joystickZone;
zone.fire('touchstart');
zone.fire('touchmove');
frames(120);
zone.fire('touchend');
frames(30);

/* action button: gather / attack */
tap('btnAction');
frames(60);
tap('btnAction');
frames(60);

/* run long enough to cross day/night boundary (DAY_LEN=80s at ~60fps) */
framesAlive(7000);

/* pause + save */
EF.UI.togglePause(true);
frames(5);
assert(EF.Game.screen === 'pause', 'paused');
tap('btnSaveNow');
frames(5);
assert(store.ef2_save, 'save written to localStorage');
EF.UI.togglePause(false);
frames(5);

/* shrine: force trophies and buy an upgrade */
EF.Player.addItem('trophy', 5);
const shrine = EF.Exploration.SHRINE_UPGRADES[0];
const tlBefore = EF.Player.count('trophy');
EF.Exploration.buyShrine(shrine, EF.Game);
assert(EF.Player.count('trophy') < tlBefore, 'trophy spent');
assert((EF.Exploration.shrineState()[shrine.id] || 0) === 1, 'shrine level applied');

/* lore modal */
const lore = EF.Exploration.LORE[0];
EF.UI.showLore(lore);
frames(3);
EF.UI.closeLore();

/* chest interact: teleport to a chest and interact */
const chest = EF.Exploration.chests.find((c) => c);
if (chest) {
  P.x = chest.x + 20; P.y = chest.y + 20;
  EF.Exploration.interact(chest, EF.Game);
  frames(10);
}

/* note interact */
const note = EF.Exploration.notes.find((n) => n);
if (note) {
  P.x = note.x + 20; P.y = note.y + 20;
  EF.Exploration.interact(note, EF.Game);
  frames(10);
}

/* shrine interact */
const shrineObj = EF.Exploration.shrines.find((s) => s);
if (shrineObj) {
  P.x = shrineObj.x + 20; P.y = shrineObj.y + 20;
  EF.Exploration.interact(shrineObj, EF.Game);
  frames(10);
  EF.UI.toggleShrine(false);
}

/* more frames: mobs should spawn at night, combat, building placement */
EF.Player.addItem('kit_fire', 2);
EF.Build.place('kit_fire', 0);
frames(60);

framesAlive(8000);

/* snapshot + restore round trip */
const snap = EF.Game.snapshot();
assert(snap && snap.player && snap.player.level >= 1, 'snapshot has player');
assert(typeof snap.seed === 'number', 'snapshot has seed');

/* continue game from save */
EF.Game.newGame();
frames(20);
EF.Game.continueGame();
framesAlive(200);
assert(EF.Game.screen === 'game', 'continueGame restores to game screen');

/* game over path */

EF.Player.hurt(1000);
frames(30);
assert(EF.Game.screen === 'over', 'game over after lethal damage: ' + EF.Game.screen);

/* retry */
tap('btnRetry');
frames(60);
assert(EF.Game.screen === 'game', 'retry starts new game');

/* long stability run */
framesAlive(6000);

/* ---------------- report ---------------- */

console.log('--- SMOKE TEST PASSED ---');
console.log('final: day', EF.Game.day, '| screen', EF.Game.screen, '| save exists:', !!store.ef2_save, '| best:', store.ef2_best);
