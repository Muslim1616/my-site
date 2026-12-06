(() => {
'use strict';

/* ============================================================
   EMBERFALL — mobile 2D survival
   ============================================================ */

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const $ = (id) => document.getElementById(id);
const ui = {
  intro: $('intro'), menu: $('menu'), how: $('how'), hud: $('hud'),
  gameover: $('gameover'), emberField: $('emberField'), menuEmbers: $('menuEmbers'),
  btnPlay: $('btnPlay'), btnHow: $('btnHow'), btnSound: $('btnSound'), btnHowBack: $('btnHowBack'),
  btnAction: $('btnAction'), btnEat: $('btnEat'), btnCraft: $('btnCraft'), btnCraftClose: $('btnCraftClose'),
  craftPanel: $('craftPanel'), btnRetry: $('btnRetry'), btnToMenu: $('btnToMenu'),
  barHp: $('barHp'), barHunger: $('barHunger'), barThirst: $('barThirst'),
  resWood: $('resWood'), resStone: $('resStone'), resBerry: $('resBerry'), eatCount: $('eatCount'),
  dayPill: $('dayPill'), toast: $('toast'),
  goDays: $('goDays'), goKills: $('goKills'), goScore: $('goScore'), goBest: $('goBest'), menuBest: $('menuBest'),
  joystickZone: $('joystickZone'),
};

/* ---------------- constants ---------------- */
const WORLD = 2600;
const DAY_LEN = 70;   // seconds
const NIGHT_LEN = 42;
const TAU = Math.PI * 2;

const PLAYER = { radius: 15, speed: 178, attackRange: 62, attackCd: 0.38, attackDmg: 1 };

/* ---------------- state ---------------- */
let state = 'intro'; // intro | menu | game | over
let last = 0;
let rafId = 0;

const cam = { x: WORLD / 2, y: WORLD / 2, shake: 0 };
let W = 0, H = 0, DPR = 1;

const keys = {};

/* ---------------- audio ---------------- */
const Sfx = {
  on: localStorage.getItem('ef_sound') !== '0',
  ac: null,
  ensure() {
    if (!this.ac) {
      try { this.ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { this.ac = null; }
    }
    if (this.ac && this.ac.state === 'suspended') this.ac.resume();
  },
  blip(freq, dur, type, vol, slide) {
    if (!this.on || !this.ac) return;
    const t = this.ac.currentTime;
    const o = this.ac.createOscillator();
    const g = this.ac.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, slide), t + dur);
    g.gain.setValueAtTime(vol || 0.12, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.ac.destination);
    o.start(t); o.stop(t + dur + 0.02);
  },
  click()   { this.blip(520, 0.08, 'triangle', 0.10); },
  chop()    { this.blip(180, 0.09, 'square', 0.10, 90); },
  hit()     { this.blip(300, 0.14, 'sawtooth', 0.13, 70); },
  hurt()    { this.blip(140, 0.25, 'sawtooth', 0.16, 55); },
  pickup()  { this.blip(660, 0.10, 'sine', 0.10, 880); },
  eat()     { this.blip(440, 0.12, 'sine', 0.10, 300); },
  drink()   { this.blip(500, 0.18, 'sine', 0.09, 700); },
  craft()   { this.blip(320, 0.1, 'triangle', 0.12, 500); setTimeout(() => this.blip(480, 0.12, 'triangle', 0.12, 640), 90); },
  zspawn()  { this.blip(90, 0.5, 'sawtooth', 0.08, 60); },
  night()   { this.blip(70, 1.1, 'sine', 0.10, 45); },
  day()     { this.blip(440, 0.35, 'sine', 0.10, 880); },
  die()     { this.blip(220, 0.9, 'sawtooth', 0.18, 40); },
};

/* ---------------- helpers ---------------- */
const rand = (a, b) => a + Math.random() * (b - a);
const randInt = (a, b) => Math.floor(rand(a, b + 1));
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

function toast(msg, ms) {
  ui.toast.textContent = msg;
  ui.toast.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => ui.toast.classList.remove('show'), ms || 1400);
}

function vibrate(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} }

/* ---------------- embers (intro / menu) ---------------- */
function spawnEmbers(container, n) {
  container.innerHTML = '';
  for (let i = 0; i < n; i++) {
    const e = document.createElement('div');
    e.className = 'ember';
    e.style.left = rand(0, 100) + '%';
    e.style.animationDuration = rand(5, 12) + 's';
    e.style.animationDelay = rand(0, 10) + 's';
    const s = rand(3, 7);
    e.style.width = s + 'px';
    e.style.height = s + 'px';
    container.appendChild(e);
  }
}

/* ============================================================
   WORLD
   ============================================================ */
let player, trees, rocks, bushes, ponds, fires, walls, zombies, particles, fireflies;
let inv, dayNum, phase, phaseT, kills, spawnTimer, groundPatches;

function genWorld() {
  trees = []; rocks = []; bushes = []; ponds = []; fires = []; walls = []; zombies = []; particles = []; fireflies = [];
  groundPatches = [];

  // ponds first so entities don't overlap them
  for (let i = 0; i < 5; i++) {
    const p = { x: rand(250, WORLD - 250), y: rand(250, WORLD - 250), r: rand(70, 105) };
    ponds.push(p);
    groundPatches.push({ x: p.x, y: p.y, r: p.r + rand(20, 45), tone: rand(0, 1) });
  }

  const blocked = (x, y, r) =>
    dist(x, y, WORLD / 2, WORLD / 2) < 160 ||
    ponds.some(p => dist(x, y, p.x, p.y) < p.r + r + 24) ||
    trees.some(t => dist(x, y, t.x, t.y) < 52) ||
    rocks.some(t => dist(x, y, t.x, t.y) < 48) ||
    bushes.some(t => dist(x, y, t.x, t.y) < 46);

  let tries;
  for (let i = 0; i < 90; i++) {
    tries = 0;
    while (tries++ < 60) {
      const x = rand(60, WORLD - 60), y = rand(60, WORLD - 60);
      if (blocked(x, y, 18)) continue;
      trees.push({ x, y, r: 15, size: rand(0.85, 1.35), hp: 5, maxHp: 5, shake: 0, regrow: 0, seed: Math.random() });
      break;
    }
  }
  for (let i = 0; i < 55; i++) {
    tries = 0;
    while (tries++ < 60) {
      const x = rand(60, WORLD - 60), y = rand(60, WORLD - 60);
      if (blocked(x, y, 16)) continue;
      rocks.push({ x, y, r: 13, size: rand(0.8, 1.3), hp: 4, maxHp: 4, shake: 0, regrow: 0, seed: Math.random() });
      break;
    }
  }
  for (let i = 0; i < 55; i++) {
    tries = 0;
    while (tries++ < 60) {
      const x = rand(60, WORLD - 60), y = rand(60, WORLD - 60);
      if (blocked(x, y, 14)) continue;
      bushes.push({ x, y, r: 12, size: rand(0.8, 1.25), hp: 3, maxHp: 3, shake: 0, regrow: 0, seed: Math.random() });
      break;
    }
  }

  for (let i = 0; i < 40; i++) {
    fireflies.push({ x: rand(0, WORLD), y: rand(0, WORLD), phase: rand(0, TAU), speed: rand(0.6, 1.6) });
  }

  player = {
    x: WORLD / 2, y: WORLD / 2, vx: 0, vy: 0,
    hp: 100, hunger: 100, thirst: 100,
    facing: 0, attackT: 0, attackCd: 0, hurtT: 0, moving: 0,
  };
  inv = { wood: 0, stone: 0, berry: 0 };
  dayNum = 1; phase = 'day'; phaseT = DAY_LEN; kills = 0; spawnTimer = 3;
  cam.x = player.x; cam.y = player.y; cam.shake = 0;
}

/* ============================================================
   INPUT
   ============================================================ */
const joy = { active: false, id: null, bx: 0, by: 0, dx: 0, dy: 0, base: null, stick: null };

function initJoystick() {
  joy.base = document.createElement('div');
  joy.base.id = 'joyBase';
  joy.stick = document.createElement('div');
  joy.stick.id = 'joyStick';
  ui.joystickZone.appendChild(joy.base);
  ui.joystickZone.appendChild(joy.stick);

  const zone = ui.joystickZone;

  zone.addEventListener('touchstart', (e) => {
    for (const t of e.changedTouches) {
      if (joy.active) continue;
      joy.active = true; joy.id = t.identifier;
      joy.bx = t.clientX; joy.by = t.clientY;
      joy.base.style.left = (joy.bx - 59) + 'px';
      joy.base.style.top = (joy.by - 59) + 'px';
      joy.base.style.opacity = 1;
      joy.stick.style.opacity = 1;
      moveStick(t.clientX, t.clientY);
      e.preventDefault();
    }
  }, { passive: false });

  zone.addEventListener('touchmove', (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === joy.id) { moveStick(t.clientX, t.clientY); e.preventDefault(); }
    }
  }, { passive: false });

  const end = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === joy.id) {
        joy.active = false; joy.dx = 0; joy.dy = 0;
        joy.base.style.opacity = 0; joy.stick.style.opacity = 0;
      }
    }
  };
  zone.addEventListener('touchend', end);
  zone.addEventListener('touchcancel', end);
}

function moveStick(x, y) {
  let dx = x - joy.bx, dy = y - joy.by;
  const d = Math.hypot(dx, dy), max = 48;
  if (d > max) { dx = dx / d * max; dy = dy / d * max; }
  joy.dx = dx / max; joy.dy = dy / max;
  joy.stick.style.left = (joy.bx + dx - 26) + 'px';
  joy.stick.style.top = (joy.by + dy - 26) + 'px';
}

function bindTap(el, fn) {
  el.addEventListener('click', (e) => { e.preventDefault(); Sfx.ensure(); fn(); });
}

window.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (state === 'game') {
    if (e.code === 'Space') doAction();
    if (e.code === 'KeyE') doEat();
    if (e.code === 'KeyC') toggleCraft();
  }
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });

/* ============================================================
   ACTIONS
   ============================================================ */
function doAction() {
  if (state !== 'game' || player.attackCd > 0) return;
  player.attackCd = PLAYER.attackCd;
  player.attackT = 0.22;
  const fx = player.x + Math.cos(player.facing) * 30;
  const fy = player.y + Math.sin(player.facing) * 30;

  // drink?
  for (const p of ponds) {
    if (dist(player.x, player.y, p.x, p.y) < p.r + 26) {
      player.thirst = clamp(player.thirst + 35, 0, 100);
      Sfx.drink();
      toast('Вы напились воды 💧');
      burst(player.x, player.y, '#5eb4ff', 8);
      return;
    }
  }
  // refuel fire?
  for (const f of fires) {
    if (f.fuel > 0 && dist(player.x, player.y, f.x, f.y) < 58 && inv.wood >= 2) {
      inv.wood -= 2; f.fuel = Math.min(f.fuel + 45, 120);
      Sfx.craft(); toast('Костёр заправлен 🔥');
      return;
    }
  }

  Sfx.chop();
  let hitSomething = false;

  for (const z of zombies) {
    if (z.hp <= 0) continue;
    if (dist(fx, fy, z.x, z.y) < 34) {
      z.hp -= PLAYER.attackDmg;
      z.hitT = 0.2;
      const a = Math.atan2(z.y - player.y, z.x - player.x);
      z.x += Math.cos(a) * 22; z.y += Math.sin(a) * 22;
      Sfx.hit(); vibrate(30); cam.shake = 5;
      burst(z.x, z.y, '#7fd44a', 8);
      hitSomething = true;
      if (z.hp <= 0) {
        kills++;
        burst(z.x, z.y, '#4a7a2a', 16);
        Sfx.pickup();
        if (Math.random() < 0.35) { inv.berry++; toast('Зомби уронил ягоду 🍒'); }
      }
      return;
    }
  }

  const tryHit = (list, res, label) => {
    for (const o of list) {
      if (o.hp <= 0) continue;
      if (dist(fx, fy, o.x, o.y) < o.r + 22) {
        o.hp--; o.shake = 0.18;
        inv[res]++;
        Sfx.pickup(); vibrate(15);
        burst(o.x, o.y - 10, label, 6);
        if (o.hp <= 0) o.regrow = res === 'berry' ? 50 : 90;
        hitSomething = true;
        return true;
      }
    }
    return false;
  };
  tryHit(trees, 'wood', '#8a5a2b');
  tryHit(rocks, 'stone', '#9aa0a8');
  tryHit(bushes, 'berry', '#e04444');

  if (!hitSomething) {
    // swing at air
  }
}

function doEat() {
  if (state !== 'game' || inv.berry <= 0) return;
  inv.berry--;
  player.hunger = clamp(player.hunger + 26, 0, 100);
  player.hp = clamp(player.hp + 3, 0, 100);
  Sfx.eat();
  toast('Съедена ягода 🍒');
}

function toggleCraft() {
  if (state !== 'game') return;
  const hidden = ui.craftPanel.classList.contains('hidden');
  ui.craftPanel.classList.toggle('hidden');
  if (hidden) refreshCraft();
}

function refreshCraft() {
  document.querySelectorAll('.craft-item').forEach((item) => {
    const kind = item.dataset.craft;
    const cost = kind === 'fire' ? { wood: 5, stone: 3 } : { wood: 4 };
    const ok = inv.wood >= (cost.wood || 0) && inv.stone >= (cost.stone || 0);
    item.classList.toggle('cant', !ok);
    item.querySelector('.small-craft').disabled = !ok;
  });
}

function build(kind) {
  if (state !== 'game') return;
  if (kind === 'fire') {
    if (inv.wood < 5 || inv.stone < 3) return;
    inv.wood -= 5; inv.stone -= 3;
    fires.push({ x: player.x + Math.cos(player.facing) * 34, y: player.y + Math.sin(player.facing) * 34, fuel: 60, flick: 0 });
    Sfx.craft(); toast('Костёр построен 🔥');
  } else {
    if (inv.wood < 4) return;
    inv.wood -= 4;
    walls.push({ x: player.x + Math.cos(player.facing) * 34, y: player.y + Math.sin(player.facing) * 34, hp: 10, seed: Math.random() });
    Sfx.craft(); toast('Стена построена 🧱');
  }
  refreshCraft();
}

document.querySelectorAll('.small-craft').forEach((b) => bindTap(b, () => build(b.dataset.build)));

/* ============================================================
   PARTICLES
   ============================================================ */
function burst(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const a = rand(0, TAU), s = rand(30, 130);
    particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(0.3, 0.7), max: 0.7, color, r: rand(2, 4) });
  }
}

/* ============================================================
   UPDATE
   ============================================================ */
function update(dt) {
  // ---- day / night ----
  phaseT -= dt;
  if (phaseT <= 0) {
    if (phase === 'day') { phase = 'night'; phaseT = NIGHT_LEN; Sfx.night(); toast('🌙 Наступает ночь...', 2200); }
    else { phase = 'day'; phaseT = DAY_LEN; dayNum++; Sfx.day(); toast('☀️ Рассвет. День ' + dayNum, 2200); }
  }

  // ---- player movement ----
  let mx = 0, my = 0;
  if (joy.active) { mx = joy.dx; my = joy.dy; }
  if (keys['KeyW'] || keys['ArrowUp']) my -= 1;
  if (keys['KeyS'] || keys['ArrowDown']) my += 1;
  if (keys['KeyA'] || keys['ArrowLeft']) mx -= 1;
  if (keys['KeyD'] || keys['ArrowRight']) mx += 1;
  const ml = Math.hypot(mx, my);
  if (ml > 1) { mx /= ml; my /= ml; }

  player.moving = ml > 0.08 ? 1 : 0;
  if (ml > 0.05) player.facing = Math.atan2(my, mx);

  let nx = player.x + mx * PLAYER.speed * dt;
  let ny = player.y + my * PLAYER.speed * dt;

  // collisions with obstacles
  const solid = [];
  for (const t of trees) if (t.hp > 0) solid.push(t);
  for (const r of rocks) if (r.hp > 0) solid.push(r);
  for (const w of walls) solid.push(w);
  for (const f of fires) solid.push({ x: f.x, y: f.y, r: 12 });
  for (const p of ponds) solid.push({ x: p.x, y: p.y, r: p.r - 8 });

  const resolve = () => {
    for (const o of solid) {
      const d = dist(nx, ny, o.x, o.y);
      const min = PLAYER.radius + (o.r || 14);
      if (d < min && d > 0.001) {
        const push = (min - d);
        nx += (nx - o.x) / d * push;
        ny += (ny - o.y) / d * push;
      }
    }
    nx = clamp(nx, 20, WORLD - 20);
    ny = clamp(ny, 20, WORLD - 20);
  };
  resolve();

  player.x = nx; player.y = ny;
  player.attackCd = Math.max(0, player.attackCd - dt);
  player.attackT = Math.max(0, player.attackT - dt);
  player.hurtT = Math.max(0, player.hurtT - dt);

  // ---- survival stats ----
  player.hunger = clamp(player.hunger - dt * 0.6, 0, 100);
  player.thirst = clamp(player.thirst - dt * 0.75, 0, 100);

  let nearFire = false;
  for (const f of fires) {
    if (f.fuel > 0 && dist(player.x, player.y, f.x, f.y) < 110) nearFire = true;
  }
  if (nearFire && player.hp < 100) player.hp = clamp(player.hp + dt * 2.2, 0, 100);
  if (player.hunger <= 0 || player.thirst <= 0) player.hp -= dt * 3.5;

  // ---- resources regrow ----
  const regrow = (list, cls, seedSize) => {
    for (const o of list) {
      if (o.hp <= 0) {
        o.regrow -= dt;
        if (o.regrow <= 0) { o.hp = o.maxHp; o.size = seedSize(); }
      }
      o.shake = Math.max(0, o.shake - dt);
    }
  };
  regrow(trees, null, () => rand(0.85, 1.35));
  regrow(rocks, null, () => rand(0.8, 1.3));
  regrow(bushes, null, () => rand(0.8, 1.25));

  for (const f of fires) {
    f.fuel = Math.max(0, f.fuel - dt);
    f.flick += dt;
    if (f.fuel > 0 && Math.random() < dt * 14) {
      particles.push({ x: f.x + rand(-6, 6), y: f.y - 6, vx: rand(-8, 8), vy: rand(-55, -30), life: rand(0.4, 1), max: 1, color: Math.random() < 0.5 ? '#ffb347' : '#ff7020', r: rand(1.5, 3.2) });
    }
  }

  // ---- zombies ----
  if (phase === 'night') {
    spawnTimer -= dt;
    if (spawnTimer <= 0 && zombies.length < 6 + Math.min(dayNum * 2, 12)) {
      spawnTimer = Math.max(2.2, 6 - dayNum * 0.5);
      const a = rand(0, TAU);
      const d = Math.hypot(W, H) * 0.62;
      const zx = clamp(player.x + Math.cos(a) * d, 30, WORLD - 30);
      const zy = clamp(player.y + Math.sin(a) * d, 30, WORLD - 30);
      zombies.push({ x: zx, y: zy, r: 13, hp: 2 + Math.floor(dayNum / 2), speed: rand(46, 66) + dayNum * 1.5, hitT: 0, atkCd: 0, seed: Math.random() });
      Sfx.zspawn();
    }
  }

  for (const z of zombies) {
    z.hitT = Math.max(0, z.hitT - dt);
    z.atkCd = Math.max(0, z.atkCd - dt);

    const dp = dist(z.x, z.y, player.x, player.y);
    const a = Math.atan2(player.y - z.y, player.x - z.x);

    // fear of fire light
    let flee = 0, fa = 0;
    for (const f of fires) {
      if (f.fuel <= 0) continue;
      const df = dist(z.x, z.y, f.x, f.y);
      if (df < 130) { flee = (130 - df) / 130; fa = Math.atan2(z.y - f.y, z.x - f.x); }
    }

    let vx, vy;
    if (flee > 0.15) { vx = Math.cos(fa) * z.speed * 1.2; vy = Math.sin(fa) * z.speed * 1.2; }
    else if (dp > 26) { vx = Math.cos(a) * z.speed; vy = Math.sin(a) * z.speed; }
    else { vx = 0; vy = 0; }

    let zx = z.x + vx * dt, zy = z.y + vy * dt;

    // wall blocking
    for (const w of walls) {
      const d = dist(zx, zy, w.x, w.y);
      const min = z.r + 16;
      if (d < min && d > 0.001) {
        zx += (zx - w.x) / d * (min - d);
        zy += (zy - w.y) / d * (min - d);
        w.hp -= dt * 4;
        if (w.hp <= 0) { burst(w.x, w.y, '#8a5a2b', 12); toast('Стена разрушена!'); }
      }
    }
    z.x = clamp(zx, 20, WORLD - 20);
    z.y = clamp(zy, 20, WORLD - 20);

    // attack player
    if (dp < z.r + PLAYER.radius + 4 && z.atkCd <= 0 && flee < 0.5) {
      z.atkCd = 1.0;
      player.hp -= 8 + Math.min(dayNum, 10);
      player.hurtT = 0.35;
      cam.shake = 7;
      Sfx.hurt(); vibrate([60, 40, 60]);
      burst(player.x, player.y, '#c0392b', 10);
    }

    // burn in firelight
    for (const f of fires) {
      if (f.fuel > 0 && dist(z.x, z.y, f.x, f.y) < 64) {
        z.hp -= dt * 2.5;
        if (Math.random() < dt * 20) burst(z.x, z.y, '#ff7020', 2);
      }
    }
  }
  zombies = zombies.filter((z) => z.hp > 0);
  walls = walls.filter((w) => w.hp > 0);

  // fireflies drift
  for (const ff of fireflies) {
    ff.phase += dt * ff.speed;
    ff.x += Math.cos(ff.phase * 2.1) * 12 * dt;
    ff.y += Math.sin(ff.phase * 1.7) * 12 * dt;
  }

  // particles
  for (const p of particles) {
    p.life -= dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.vy += 40 * dt;
  }
  particles = particles.filter((p) => p.life > 0);

  // ---- camera ----
  cam.x = lerp(cam.x, player.x, 1 - Math.pow(0.0015, dt));
  cam.y = lerp(cam.y, player.y, 1 - Math.pow(0.0015, dt));
  cam.shake = Math.max(0, cam.shake - dt * 30);

  // ---- HUD ----
  ui.barHp.style.width = player.hp + '%';
  ui.barHunger.style.width = player.hunger + '%';
  ui.barThirst.style.width = player.thirst + '%';
  ui.resWood.textContent = inv.wood;
  ui.resStone.textContent = inv.stone;
  ui.resBerry.textContent = inv.berry;
  ui.eatCount.textContent = inv.berry;
  ui.dayPill.textContent = (phase === 'day' ? '☀️ День ' : '🌙 Ночь ') + dayNum;

  if (!ui.craftPanel.classList.contains('hidden')) refreshCraft();

  // ---- death ----
  if (player.hp <= 0) gameOver();
}

/* ============================================================
   DRAW
   ============================================================ */
function draw() {
  const shakeX = cam.shake ? rand(-cam.shake, cam.shake) : 0;
  const shakeY = cam.shake ? rand(-cam.shake, cam.shake) : 0;
  const ox = W / 2 - cam.x + shakeX;
  const oy = H / 2 - cam.y + shakeY;

  ctx.save();
  ctx.translate(ox, oy);

  drawGround();
  drawPonds();

  // depth-sorted drawables
  const draws = [];
  for (const t of trees) draws.push({ y: t.y, fn: () => drawTree(t) });
  for (const r of rocks) draws.push({ y: r.y, fn: () => drawRock(r) });
  for (const b of bushes) draws.push({ y: b.y, fn: () => drawBush(b) });
  for (const f of fires) draws.push({ y: f.y, fn: () => drawFire(f) });
  for (const w of walls) draws.push({ y: w.y, fn: () => drawWall(w) });
  for (const z of zombies) draws.push({ y: z.y, fn: () => drawZombie(z) });
  draws.push({ y: player.y, fn: drawPlayer });
  draws.sort((a, b) => a.y - b.y);
  for (const d of draws) d.fn();

  // particles
  for (const p of particles) {
    ctx.globalAlpha = clamp(p.life / p.max, 0, 1);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  if (phase === 'night') drawFireflies();
  drawBounds();

  ctx.restore();

  // night overlay
  if (phase === 'night' || (phase === 'day' && phaseT > DAY_LEN - 3) || (phase === 'night' && phaseT > NIGHT_LEN - 3)) {
    drawNightOverlay();
  }
  // vignette
  drawVignette();
}

function drawGround() {
  ctx.fillStyle = phase === 'night' ? '#1a2318' : '#2b3a22';
  ctx.fillRect(0, 0, WORLD, WORLD);

  // subtle patches
  for (const p of groundPatches) {
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
    g.addColorStop(0, p.tone > 0.5 ? 'rgba(90,110,60,0.25)' : 'rgba(60,75,45,0.3)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, TAU);
    ctx.fill();
  }

  // grass tufts (deterministic from world grid)
  ctx.fillStyle = phase === 'night' ? 'rgba(60,80,50,0.5)' : 'rgba(80,105,55,0.5)';
  const step = 90;
  const gx0 = Math.floor((cam.x - W / 2) / step) * step;
  const gy0 = Math.floor((cam.y - H / 2) / step) * step;
  for (let gx = gx0; gx < cam.x + W / 2 + step; gx += step) {
    for (let gy = gy0; gy < cam.y + H / 2 + step; gy += step) {
      if (gx < 0 || gy < 0 || gx > WORLD || gy > WORLD) continue;
      const s = Math.sin(gx * 12.9898 + gy * 78.233) * 43758.5453;
      const fx = gx + (s - Math.floor(s)) * step;
      const s2 = Math.sin(fx * 12.9898 + gy * 39.425) * 24634.6345;
      const fy = gy + (s2 - Math.floor(s2)) * step;
      ctx.fillRect(fx, fy, 3, 7);
    }
  }
}

function drawPonds() {
  for (const p of ponds) {
    const g = ctx.createRadialGradient(p.x, p.y, p.r * 0.2, p.x, p.y, p.r);
    g.addColorStop(0, '#2e6f9e');
    g.addColorStop(0.75, '#215477');
    g.addColorStop(1, '#1b3f5c');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, TAU);
    ctx.fill();

    ctx.strokeStyle = 'rgba(140, 200, 235, 0.35)';
    ctx.lineWidth = 2;
    const t = performance.now() / 1000;
    for (let i = 0; i < 3; i++) {
      const rr = p.r * (0.3 + i * 0.22) + Math.sin(t * 1.4 + i * 2) * 3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, rr, 0.3 + i, 2.2 + i);
      ctx.stroke();
    }
  }
}

function drawTree(t) {
  if (t.hp <= 0) {
    ctx.fillStyle = 'rgba(90, 60, 30, 0.5)';
    ctx.beginPath();
    ctx.arc(t.x, t.y, 8, 0, TAU);
    ctx.fill();
    return;
  }
  const s = t.size, sh = t.shake > 0 ? Math.sin(t.shake * 60) * 3 : 0;
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath();
  ctx.ellipse(t.x + 4, t.y + 6 * s, 16 * s, 6 * s, 0, 0, TAU);
  ctx.fill();

  ctx.fillStyle = '#5a3d20';
  ctx.fillRect(t.x - 4 * s + sh, t.y - 12 * s, 8 * s, 16 * s);

  const dark = phase === 'night';
  const g = ctx.createRadialGradient(t.x - 6 * s + sh, t.y - 30 * s, 4, t.x + sh, t.y - 20 * s, 26 * s);
  g.addColorStop(0, dark ? '#2e4a2a' : '#4e7a3a');
  g.addColorStop(1, dark ? '#1c2f1c' : '#2f5226');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(t.x + sh, t.y - 24 * s, 20 * s, 0, TAU);
  ctx.fill();

  ctx.fillStyle = dark ? '#37603a' : '#5d9245';
  ctx.beginPath();
  ctx.arc(t.x - 8 * s + sh, t.y - 20 * s, 10 * s, 0, TAU);
  ctx.arc(t.x + 9 * s + sh, t.y - 18 * s, 9 * s, 0, TAU);
  ctx.fill();
}

function drawRock(r) {
  if (r.hp <= 0) return;
  const s = r.size, sh = r.shake > 0 ? Math.sin(r.shake * 60) * 2 : 0;
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath();
  ctx.ellipse(r.x + 3, r.y + 5 * s, 14 * s, 5 * s, 0, 0, TAU);
  ctx.fill();
  const g = ctx.createLinearGradient(r.x, r.y - 14 * s, r.x, r.y + 6 * s);
  g.addColorStop(0, '#9aa0a8');
  g.addColorStop(1, '#5c6168');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(r.x - 13 * s + sh, r.y + 4 * s);
  ctx.lineTo(r.x - 8 * s + sh, r.y - 10 * s);
  ctx.lineTo(r.x + 3 * s + sh, r.y - 14 * s);
  ctx.lineTo(r.x + 13 * s + sh, r.y - 4 * s);
  ctx.lineTo(r.x + 10 * s + sh, r.y + 5 * s);
  ctx.closePath();
  ctx.fill();
}

function drawBush(b) {
  if (b.hp <= 0) return;
  const s = b.size, sh = b.shake > 0 ? Math.sin(b.shake * 60) * 2 : 0;
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath();
  ctx.ellipse(b.x + 2, b.y + 4 * s, 13 * s, 5 * s, 0, 0, TAU);
  ctx.fill();
  const dark = phase === 'night';
  ctx.fillStyle = dark ? '#26402a' : '#3c6432';
  ctx.beginPath();
  ctx.arc(b.x + sh, b.y - 4 * s, 12 * s, 0, TAU);
  ctx.fill();
  if (b.hp > 1) {
    ctx.fillStyle = '#d9363c';
    for (let i = 0; i < 3; i++) {
      const a = b.seed * TAU + i * 2.1;
      ctx.beginPath();
      ctx.arc(b.x + Math.cos(a) * 6 * s + sh, b.y - 4 * s + Math.sin(a) * 5 * s, 2.6 * s, 0, TAU);
      ctx.fill();
    }
  }
}

function drawFire(f) {
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(f.x, f.y + 5, 18, 6, 0, 0, TAU);
  ctx.fill();

  ctx.fillStyle = '#6b6f76';
  for (let i = 0; i < 5; i++) {
    const a = i * 1.256 + 0.4;
    ctx.beginPath();
    ctx.arc(f.x + Math.cos(a) * 13, f.y + 3 + Math.sin(a) * 5, 4.4, 0, TAU);
    ctx.fill();
  }

  if (f.fuel > 0) {
    const fl = 1 + Math.sin(f.flick * 11) * 0.14 + Math.sin(f.flick * 23) * 0.08;
    const glow = ctx.createRadialGradient(f.x, f.y - 4, 2, f.x, f.y - 4, 46 * fl);
    glow.addColorStop(0, 'rgba(255, 220, 150, 0.9)');
    glow.addColorStop(0.3, 'rgba(255, 150, 50, 0.55)');
    glow.addColorStop(1, 'rgba(255, 100, 20, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(f.x, f.y - 4, 46 * fl, 0, TAU);
    ctx.fill();

    ctx.fillStyle = '#ffdf9e';
    ctx.beginPath();
    ctx.ellipse(f.x, f.y - 8, 6 * fl, 13 * fl, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#ff9a3c';
    ctx.beginPath();
    ctx.ellipse(f.x, f.y - 5, 8 * fl, 9 * fl, 0, 0, TAU);
    ctx.fill();
  } else {
    ctx.fillStyle = '#3a3d42';
    ctx.beginPath();
    ctx.arc(f.x, f.y - 4, 5, 0, TAU);
    ctx.fill();
  }
}

function drawWall(w) {
  const broken = w.hp <= 0;
  ctx.save();
  ctx.globalAlpha = broken ? 0.25 : 1;
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(w.x, w.y + 8, 20, 7, 0, 0, TAU);
  ctx.fill();
  const g = ctx.createLinearGradient(w.x, w.y - 18, w.x, w.y + 8);
  g.addColorStop(0, '#a97b48');
  g.addColorStop(1, '#6e4c28');
  ctx.fillStyle = g;
  ctx.fillRect(w.x - 17, w.y - 16, 34, 24);
  ctx.strokeStyle = 'rgba(60,40,20,0.8)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.moveTo(w.x - 17, w.y - 16 + (i + 1) * 6);
    ctx.lineTo(w.x + 17, w.y - 16 + (i + 1) * 6);
    ctx.stroke();
  }
  ctx.restore();
}

function drawZombie(z) {
  const sh = z.hitT > 0 ? Math.sin(z.hitT * 90) * 3 : 0;
  const wob = Math.sin(performance.now() / 130 + z.seed * 10) * 0.08;

  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(z.x + 3, z.y + 8, 12, 5, 0, 0, TAU);
  ctx.fill();

  ctx.save();
  ctx.translate(z.x + sh, z.y);
  ctx.rotate(wob);

  ctx.fillStyle = z.hitT > 0 ? '#c7f0a0' : '#5f7d3c';
  ctx.fillRect(-9, -6, 18, 18);

  ctx.fillStyle = z.hitT > 0 ? '#ffffff' : '#7fa254';
  ctx.beginPath();
  ctx.arc(0, -12, 9, 0, TAU);
  ctx.fill();

  ctx.fillStyle = '#1a1a1a';
  ctx.beginPath();
  ctx.arc(-3.4, -13, 1.8, 0, TAU);
  ctx.arc(3.4, -13, 1.8, 0, TAU);
  ctx.fill();

  ctx.strokeStyle = '#4a6330';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(-8, -2);
  ctx.lineTo(-15, 6);
  ctx.moveTo(8, -2);
  ctx.lineTo(15, 6);
  ctx.stroke();
  ctx.restore();
}

function drawPlayer() {
  const p = player;
  const bob = p.moving ? Math.sin(performance.now() / 90) * 2 : 0;

  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.beginPath();
  ctx.ellipse(p.x + 2, p.y + 10, 12, 5, 0, 0, TAU);
  ctx.fill();

  ctx.save();
  ctx.translate(p.x, p.y + bob);

  // body
  ctx.fillStyle = p.hurtT > 0 ? '#ffb0a0' : '#c98d4b';
  ctx.beginPath();
  ctx.arc(0, -6, 11, 0, TAU);
  ctx.fill();

  // face direction indicator (eyes)
  const ex = Math.cos(p.facing), ey = Math.sin(p.facing);
  ctx.fillStyle = '#2a1c10';
  ctx.beginPath();
  ctx.arc(ex * 5 - ey * 3, -6 + ey * 5 + ex * 3, 1.8, 0, TAU);
  ctx.arc(ex * 5 + ey * 3, -6 + ey * 5 - ex * 3, 1.8, 0, TAU);
  ctx.fill();

  // axe swing
  if (p.attackT > 0) {
    const prog = 1 - p.attackT / 0.22;
    const swing = p.facing - 1.1 + prog * 2.0;
    ctx.save();
    ctx.rotate(swing);
    ctx.strokeStyle = '#7a4e22';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(8, 0);
    ctx.lineTo(30, 0);
    ctx.stroke();
    ctx.fillStyle = '#c8ccd4';
    ctx.beginPath();
    ctx.moveTo(28, -8);
    ctx.lineTo(40, 0);
    ctx.lineTo(28, 8);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  } else {
    ctx.strokeStyle = '#7a4e22';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(7, 2);
    ctx.lineTo(18, -6);
    ctx.stroke();
  }

  ctx.restore();
}

function drawFireflies() {
  const t = performance.now() / 1000;
  for (const ff of fireflies) {
    const a = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(t * 2 + ff.phase * 3));
    ctx.globalAlpha = a;
    ctx.fillStyle = '#d9f26a';
    ctx.beginPath();
    ctx.arc(ff.x, ff.y, 2.2, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawBounds() {
  ctx.strokeStyle = 'rgba(200, 60, 40, 0.35)';
  ctx.lineWidth = 6;
  ctx.setLineDash([18, 14]);
  ctx.strokeRect(0, 0, WORLD, WORLD);
  ctx.setLineDash([]);
}

function drawNightOverlay() {
  let a = 0;
  if (phase === 'night') {
    const fadeIn = phaseT > NIGHT_LEN - 3 ? (NIGHT_LEN - phaseT) / 3 : 1;
    a = 0.62 * clamp(fadeIn, 0, 1);
  } else {
    a = 0.62 * clamp(1 - (DAY_LEN - phaseT) / 3, 0, 1);
  }
  const g = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.75);
  g.addColorStop(0, `rgba(10, 16, 40, ${a * 0.55})`);
  g.addColorStop(1, `rgba(4, 7, 18, ${a})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // fire glow punches through the dark
  if (phase === 'night') {
    ctx.save();
    ctx.translate(W / 2 - cam.x, H / 2 - cam.y);
    ctx.globalCompositeOperation = 'lighter';
    for (const f of fires) {
      if (f.fuel <= 0) continue;
      const fl = 1 + Math.sin(f.flick * 11) * 0.1;
      const glow = ctx.createRadialGradient(f.x, f.y, 4, f.x, f.y, 150 * fl);
      glow.addColorStop(0, 'rgba(255, 170, 70, 0.34)');
      glow.addColorStop(1, 'rgba(255, 120, 30, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(f.x, f.y, 150 * fl, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawVignette() {
  const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.max(W, H) * 0.78);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.42)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

/* ============================================================
   SCREENS / FLOW
   ============================================================ */
function show(el) { el.classList.remove('hidden'); }
function hide(el) { el.classList.add('hidden'); }

function leaveScreen(el, cb) {
  el.classList.add('leaving');
  setTimeout(() => { el.classList.remove('leaving'); hide(el); if (cb) cb(); }, 480);
}

function goMenu() {
  state = 'menu';
  show(ui.menu);
  spawnEmbers(ui.menuEmbers, 26);
  const best = +(localStorage.getItem('ef_best') || 0);
  ui.menuBest.textContent = best ? `🏆 Лучший счёт: ${best}` : '';
}

function startGame() {
  Sfx.ensure();
  genWorld();
  hide(ui.menu); hide(ui.gameover); hide(ui.craftPanel);
  show(ui.hud);
  state = 'game';
  toast('Соберите ресурсы до наступления ночи!', 2600);
  try {
    if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  } catch (e) {}
}

function gameOver() {
  if (state !== 'game') return;
  state = 'over';
  Sfx.die(); vibrate([120, 60, 120]);
  hide(ui.hud); hide(ui.craftPanel);
  const score = (dayNum - 1) * 100 + kills * 10;
  ui.goDays.textContent = dayNum;
  ui.goKills.textContent = kills;
  ui.goScore.textContent = score;
  const best = +(localStorage.getItem('ef_best') || 0);
  if (score > best) {
    localStorage.setItem('ef_best', score);
    ui.goBest.textContent = '🏆 Новый рекорд!';
  } else {
    ui.goBest.textContent = best ? `🏆 Лучший счёт: ${best}` : '';
  }
  show(ui.gameover);
}

bindTap(ui.btnPlay, () => { Sfx.click(); startGame(); });
bindTap(ui.btnHow, () => { Sfx.click(); show(ui.how); });
bindTap(ui.btnHowBack, () => { Sfx.click(); hide(ui.how); });
bindTap(ui.btnSound, () => {
  Sfx.on = !Sfx.on;
  localStorage.setItem('ef_sound', Sfx.on ? '1' : '0');
  ui.btnSound.textContent = 'ЗВУК: ' + (Sfx.on ? 'ВКЛ' : 'ВЫКЛ');
  Sfx.click();
});
bindTap(ui.btnAction, () => doAction());
bindTap(ui.btnEat, () => doEat());
bindTap(ui.btnCraft, () => { Sfx.click(); toggleCraft(); });
bindTap(ui.btnCraftClose, () => { Sfx.click(); toggleCraft(); });
bindTap(ui.btnRetry, () => { Sfx.click(); startGame(); });
bindTap(ui.btnToMenu, () => { Sfx.click(); hide(ui.gameover); goMenu(); });

ui.btnSound.textContent = 'ЗВУК: ' + (Sfx.on ? 'ВКЛ' : 'ВЫКЛ');

/* intro tap */
ui.intro.addEventListener('click', () => {
  if (state !== 'intro') return;
  Sfx.ensure(); Sfx.click();
  state = 'menu';
  leaveScreen(ui.intro, () => goMenu());
}, { once: false });

/* ============================================================
   LOOP + RESIZE
   ============================================================ */
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}

window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 120));
resize();

function loop(ts) {
  rafId = requestAnimationFrame(loop);
  const dt = Math.min((ts - last) / 1000, 0.05);
  last = ts;
  if (state === 'game') {
    update(dt);
    draw();
  } else {
    // keep a calm animated backdrop behind menus
    ctx.fillStyle = '#0b0e14';
    ctx.fillRect(0, 0, W, H);
  }
}

genWorld();          // pre-generate so world is ready when play starts
spawnEmbers(ui.emberField, 34);
initJoystick();
last = performance.now();
rafId = requestAnimationFrame(loop);

})();
