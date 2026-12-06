/* ============================================================
   EMBERFALL v2 — renderer: world, entities, effects
   ============================================================ */
EF.Rend = (() => {
  const U = EF.Util;
  const C = EF.Config;
  const D = EF.Data;

  let canvas, ctx;
  let W = 0, H = 0, DPR = 1;
  const cam = { x: 0, y: 0 };
  let shakeAmt = 0;
  let flash = 0;

  function init() {
    canvas = document.getElementById('game');
    ctx = canvas.getContext('2d');
    resize();
  }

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

  function viewW() { return W; }
  function viewH() { return H; }

  function shake(n) { shakeAmt = Math.max(shakeAmt, n); }
  function doFlash(n) { flash = Math.max(flash, n); }

  function centerOn(x, y, dt) {
    const k = 1 - Math.pow(0.0015, dt);
    cam.x = U.lerp(cam.x, x, k);
    cam.y = U.lerp(cam.y, y, k);
    shakeAmt = Math.max(0, shakeAmt - 30 * (1 / Math.max(dt, 0.001)) * dt);
    flash = Math.max(0, flash - dt * 1.5);
  }

  function snapTo(x, y) { cam.x = x; cam.y = y; }

  function draw(game) {
    const sx = shakeAmt && game.settings.shake ? U.rand(-shakeAmt, shakeAmt) : 0;
    const sy = shakeAmt && game.settings.shake ? U.rand(-shakeAmt, shakeAmt) : 0;
    const ox = W / 2 - cam.x + sx;
    const oy = H / 2 - cam.y + sy;

    ctx.save();
    ctx.translate(ox, oy);

    drawGround(game);
    drawPonds(game);

    /* depth sorted */
    const draws = [];
    for (const t of EF.World.W.trees) draws.push(t);
    for (const r of EF.World.W.rocks) draws.push(r);
    for (const b of EF.World.W.bushes) draws.push(b);
    for (const m of EF.World.W.mushrooms) draws.push(m);
    for (const b of EF.Build.list) draws.push(b);
    for (const c of EF.Exploration.chests) draws.push(c);
    for (const n of EF.Exploration.notes) draws.push(n);
    for (const s of EF.Exploration.shrines) draws.push(s);
    for (const a of EF.Animals.list) { a._z = a.y; draws.push(a); }
    for (const z of EF.Mobs.list) { z._z = z.y; draws.push(z); }
    const P = EF.Player.P;
    P._z = P.y;
    draws.push(P);
    draws.sort((a, b) => (a._z || a.y) - (b._z || b.y));

    for (const o of draws) {
      if (o === P) drawPlayer(game);
      else if (o.kind === 'chest') drawChest(o);
      else if (o.kind === 'note') drawNote(o);
      else if (o.kind === 'shrine') drawShrine(o);
      else if (o.kind) drawBuilding(o, game);
      else if (o.fleeT !== undefined) drawAnimal(o);
      else if (o.type) drawMob(o, game);
      else if (o.iron !== undefined) drawRock(o);
      else if (o.maxHp === 1) drawMushroom(o);
      else if (o.maxHp === 3) drawBush(o);
      else if (o.maxHp === 5) drawTree(o);
    }

    /* projectiles */
    for (const pr of EF.Mobs.projectiles) {
      ctx.fillStyle = pr.from === 'mob' ? '#8bc34a' : '#e8d9b0';
      ctx.beginPath();
      ctx.arc(pr.x, pr.y, pr.from === 'mob' ? 5 : 3.5, 0, U.TAU);
      ctx.fill();
      if (pr.from === 'player') {
        ctx.strokeStyle = '#a08c5a';
        ctx.lineWidth = 1.5;
        const l = 10;
        ctx.beginPath();
        ctx.moveTo(pr.x - pr.vx * 0.02 * l * 0.1 - 6, pr.y - pr.vy * 0.002 * l);
        ctx.lineTo(pr.x + 6, pr.y + 6 * 0);
        ctx.stroke();
      }
    }

    /* particles */
    for (const p of EF.Particles.list) {
      ctx.globalAlpha = U.clamp(p.life / p.max, 0, 1);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, U.TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    if (game.phase === 'night') drawFireflies();
    drawBounds();

    ctx.restore();

    drawWeather(game);
    drawNightOverlay(game);
    drawVignette();

    if (flash > 0) {
      ctx.fillStyle = 'rgba(255,240,210,' + (flash * 0.5) + ')';
      ctx.fillRect(0, 0, W, H);
    }
  }

  /* ---------------- ground ---------------- */
  function drawGround(game) {
    const P = EF.Player.P;
    const base = C.BIOME_COLORS;

    /* biome tiles around camera */
    const step = 200;
    const x0 = Math.floor((cam.x - W / 2) / step) * step;
    const y0 = Math.floor((cam.y - H / 2) / step) * step;
    for (let gx = x0; gx < cam.x + W / 2 + step; gx += step) {
      for (let gy = y0; gy < cam.y + H / 2 + step; gy += step) {
        if (gx < -step || gy < -step || gx > C.WORLD + step || gy > C.WORLD + step) continue;
        const b = EF.World.biomeAt(gx + step / 2, gy + step / 2);
        ctx.fillStyle = game.phase === 'night' ? base[b].night : base[b].day;
        ctx.fillRect(gx, gy, step, step);
      }
    }

    /* patches */
    for (const p of EF.World.W.patches) {
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
      g.addColorStop(0, p.tone > 0.5 ? 'rgba(90,110,60,0.25)' : 'rgba(60,75,45,0.3)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, U.TAU);
      ctx.fill();
    }

    /* grass detail */
    const detail = step / 2;
    ctx.fillStyle = game.phase === 'night' ? 'rgba(40,55,35,0.5)' : 'rgba(70,95,45,0.4)';
    const gx0 = Math.floor((cam.x - W / 2) / detail) * detail;
    const gy0 = Math.floor((cam.y - H / 2) / detail) * detail;
    for (let gx = gx0; gx < cam.x + W / 2 + detail; gx += detail) {
      for (let gy = gy0; gy < cam.y + H / 2 + detail; gy += detail) {
        if (gx < 0 || gy < 0 || gx > C.WORLD || gy > C.WORLD) continue;
        const h = U.hash2(gx, gy);
        const hx = gx + h * detail;
        const hy = gy + U.hash2(hx | 0, gy) * detail;
        const b = EF.World.biomeAt(hx, hy);
        if (b === 'snow') continue;
        ctx.fillRect(hx, hy, 3, 7);
      }
    }
  }

  function drawPonds(game) {
    for (const p of EF.World.W.ponds) {
      const g = ctx.createRadialGradient(p.x, p.y, p.r * 0.2, p.x, p.y, p.r);
      g.addColorStop(0, game.phase === 'night' ? '#1d425c' : '#2e6f9e');
      g.addColorStop(0.75, game.phase === 'night' ? '#153448' : '#215477');
      g.addColorStop(1, '#1b3f5c');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, U.TAU);
      ctx.fill();

      ctx.strokeStyle = 'rgba(140, 200, 235, 0.3)';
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

  /* ---------------- resources ---------------- */
  function drawTree(t) {
    if (t.hp <= 0) {
      ctx.fillStyle = 'rgba(90, 60, 30, 0.5)';
      ctx.beginPath();
      ctx.arc(t.x, t.y, 8, 0, U.TAU);
      ctx.fill();
      return;
    }
    const s = t.size;
    const sh = t.shake > 0 ? Math.sin(t.shake * 60) * 3 : 0;
    const pine = t.kind === 'pine';
    const night = EF.Game && EF.Game.phase === 'night';

    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.ellipse(t.x + 4, t.y + 6 * s, 16 * s, 6 * s, 0, 0, U.TAU);
    ctx.fill();

    ctx.fillStyle = '#5a3d20';
    ctx.fillRect(t.x - 4 * s + sh, t.y - 12 * s, 8 * s, 16 * s);

    if (pine) {
      ctx.fillStyle = night ? '#22392a' : '#3a6247';
      for (let i = 0; i < 3; i++) {
        const w = (20 - i * 4) * s;
        const yy = t.y - 12 * s - i * 11 * s;
        ctx.beginPath();
        ctx.moveTo(t.x - w + sh, yy);
        ctx.lineTo(t.x + w + sh, yy);
        ctx.lineTo(t.x + sh, yy - 16 * s);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.beginPath();
      ctx.moveTo(t.x - 8 * s + sh, t.y - 34 * s);
      ctx.lineTo(t.x + 8 * s + sh, t.y - 34 * s);
      ctx.lineTo(t.x + sh, t.y - 42 * s);
      ctx.closePath();
      ctx.fill();
    } else {
      const g = ctx.createRadialGradient(t.x - 6 * s + sh, t.y - 30 * s, 4, t.x + sh, t.y - 20 * s, 26 * s);
      g.addColorStop(0, night ? '#2e4a2a' : '#4e7a3a');
      g.addColorStop(1, night ? '#1c2f1c' : '#2f5226');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(t.x + sh, t.y - 24 * s, 20 * s, 0, U.TAU);
      ctx.fill();

      ctx.fillStyle = night ? '#37603a' : '#5d9245';
      ctx.beginPath();
      ctx.arc(t.x - 8 * s + sh, t.y - 20 * s, 10 * s, 0, U.TAU);
      ctx.arc(t.x + 9 * s + sh, t.y - 18 * s, 9 * s, 0, U.TAU);
      ctx.fill();
    }
  }

  function drawRock(r) {
    if (r.hp <= 0) return;
    const s = r.size;
    const sh = r.shake > 0 ? Math.sin(r.shake * 60) * 2 : 0;

    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.ellipse(r.x + 3, r.y + 5 * s, 14 * s, 5 * s, 0, 0, U.TAU);
    ctx.fill();

    const top = r.iron ? '#b08668' : '#9aa0a8';
    const bot = r.iron ? '#6e4f3a' : '#5c6168';
    const g = ctx.createLinearGradient(r.x, r.y - 14 * s, r.x, r.y + 6 * s);
    g.addColorStop(0, top);
    g.addColorStop(1, bot);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(r.x - 13 * s + sh, r.y + 4 * s);
    ctx.lineTo(r.x - 8 * s + sh, r.y - 10 * s);
    ctx.lineTo(r.x + 3 * s + sh, r.y - 14 * s);
    ctx.lineTo(r.x + 13 * s + sh, r.y - 4 * s);
    ctx.lineTo(r.x + 10 * s + sh, r.y + 5 * s);
    ctx.closePath();
    ctx.fill();

    if (r.iron) {
      ctx.fillStyle = '#d8a878';
      ctx.beginPath();
      ctx.arc(r.x - 4 * s, r.y - 5 * s, 2.2 * s, 0, U.TAU);
      ctx.arc(r.x + 5 * s, r.y - 1 * s, 1.8 * s, 0, U.TAU);
      ctx.fill();
    }
  }

  function drawBush(b) {
    if (b.hp <= 0) return;
    const s = b.size;
    const sh = b.shake > 0 ? Math.sin(b.shake * 60) * 2 : 0;
    const night = EF.Game && EF.Game.phase === 'night';

    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.beginPath();
    ctx.ellipse(b.x + 2, b.y + 4 * s, 13 * s, 5 * s, 0, 0, U.TAU);
    ctx.fill();

    ctx.fillStyle = night ? '#26402a' : '#3c6432';
    ctx.beginPath();
    ctx.arc(b.x + sh, b.y - 4 * s, 12 * s, 0, U.TAU);
    ctx.fill();

    if (b.hp > 1) {
      ctx.fillStyle = '#d9363c';
      for (let i = 0; i < 3; i++) {
        const a = b.seed * U.TAU + i * 2.1;
        ctx.beginPath();
        ctx.arc(b.x + Math.cos(a) * 6 * s + sh, b.y - 4 * s + Math.sin(a) * 5 * s, 2.6 * s, 0, U.TAU);
        ctx.fill();
      }
    }
  }

  function drawMushroom(m) {
    if (m.hp <= 0) return;
    const s = m.size;
    ctx.fillStyle = '#d8cfc0';
    ctx.fillRect(m.x - 1.5 * s, m.y - 5 * s, 3 * s, 5 * s);
    ctx.fillStyle = '#b04444';
    ctx.beginPath();
    ctx.ellipse(m.x, m.y - 5 * s, 6 * s, 4 * s, 0, 0, U.TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.beginPath();
    ctx.arc(m.x - 2 * s, m.y - 6 * s, 1 * s, 0, U.TAU);
    ctx.arc(m.x + 2.4 * s, m.y - 5 * s, 0.8 * s, 0, U.TAU);
    ctx.fill();
  }

  /* ---------------- buildings ---------------- */
  function drawBuilding(b, game) {
    if (b.kind === 'fire') return drawFire(b);
    if (b.kind === 'torch') return drawTorch(b);
    if (b.kind === 'workbench') return drawWorkbench(b);
    if (b.kind === 'forge') return drawForge(b);
    if (b.kind === 'wall') return drawWall(b);
    if (b.kind === 'spike') return drawSpike(b);
  }

  function drawFire(f) {
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(f.x, f.y + 5, 18, 6, 0, 0, U.TAU);
    ctx.fill();

    ctx.fillStyle = '#6b6f76';
    for (let i = 0; i < 5; i++) {
      const a = i * 1.256 + 0.4;
      ctx.beginPath();
      ctx.arc(f.x + Math.cos(a) * 13, f.y + 3 + Math.sin(a) * 5, 4.4, 0, U.TAU);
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
      ctx.arc(f.x, f.y - 4, 46 * fl, 0, U.TAU);
      ctx.fill();

      ctx.fillStyle = '#ffdf9e';
      ctx.beginPath();
      ctx.ellipse(f.x, f.y - 8, 6 * fl, 13 * fl, 0, 0, U.TAU);
      ctx.fill();
      ctx.fillStyle = '#ff9a3c';
      ctx.beginPath();
      ctx.ellipse(f.x, f.y - 5, 8 * fl, 9 * fl, 0, 0, U.TAU);
      ctx.fill();
    } else {
      ctx.fillStyle = '#3a3d42';
      ctx.beginPath();
      ctx.arc(f.x, f.y - 4, 5, 0, U.TAU);
      ctx.fill();
    }
  }

  function drawTorch(t) {
    ctx.fillStyle = '#5a3d20';
    ctx.fillRect(t.x - 2, t.y - 16, 4, 18);
    if (t.fuel > 0) {
      const fl = 1 + Math.sin(t.flick * 12) * 0.15;
      const glow = ctx.createRadialGradient(t.x, t.y - 20, 2, t.x, t.y - 20, 26 * fl);
      glow.addColorStop(0, 'rgba(255,220,150,0.9)');
      glow.addColorStop(1, 'rgba(255,120,30,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(t.x, t.y - 20, 26 * fl, 0, U.TAU);
      ctx.fill();
      ctx.fillStyle = '#ffd27e';
      ctx.beginPath();
      ctx.ellipse(t.x, t.y - 21, 4 * fl, 8 * fl, 0, 0, U.TAU);
      ctx.fill();
    }
  }

  function drawWorkbench(b) {
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(b.x, b.y + 8, 22, 8, 0, 0, U.TAU);
    ctx.fill();
    ctx.fillStyle = '#7c5a34';
    ctx.fillRect(b.x - 20, b.y - 12, 40, 18);
    ctx.fillStyle = '#96703f';
    ctx.fillRect(b.x - 22, b.y - 16, 44, 6);
    ctx.strokeStyle = '#4c3418';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(b.x - 14, b.y - 6);
    ctx.lineTo(b.x - 2, b.y - 6);
    ctx.moveTo(b.x + 4, b.y - 6);
    ctx.lineTo(b.x + 16, b.y - 6);
    ctx.stroke();
    ctx.fillStyle = '#c8ccd4';
    ctx.fillRect(b.x + 8, b.y - 22, 10, 6);
  }

  function drawForge(b) {
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(b.x, b.y + 9, 22, 8, 0, 0, U.TAU);
    ctx.fill();
    const g = ctx.createLinearGradient(b.x, b.y - 20, b.x, b.y + 8);
    g.addColorStop(0, '#6a6f76');
    g.addColorStop(1, '#3e4248');
    ctx.fillStyle = g;
    ctx.fillRect(b.x - 18, b.y - 18, 36, 26);
    ctx.fillStyle = '#26282c';
    ctx.beginPath();
    ctx.arc(b.x, b.y - 4, 7, 0, U.TAU);
    ctx.fill();
    const lit = EF.Build.DEFS.forge;
    ctx.fillStyle = 'rgba(255,130,40,0.85)';
    ctx.beginPath();
    ctx.arc(b.x, b.y - 4, 4 + Math.sin(b.flick * 8) * 1.2, 0, U.TAU);
    ctx.fill();
  }

  function drawWall(w) {
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(w.x, w.y + 8, 20, 7, 0, 0, U.TAU);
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
    if (w.hp < 20) {
      ctx.strokeStyle = 'rgba(30,18,8,0.7)';
      ctx.beginPath();
      ctx.moveTo(w.x - 10, w.y - 12);
      ctx.lineTo(w.x - 2, w.y - 2);
      ctx.lineTo(w.x - 8, w.y + 4);
      ctx.stroke();
    }
  }

  function drawSpike(s) {
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.ellipse(s.x, s.y + 5, 16, 6, 0, 0, U.TAU);
    ctx.fill();
    ctx.fillStyle = '#8a6a3c';
    ctx.fillRect(s.x - 14, s.y - 4, 28, 8);
    ctx.fillStyle = '#c8ccd4';
    for (let i = 0; i < 4; i++) {
      const x = s.x - 10 + i * 7;
      ctx.beginPath();
      ctx.moveTo(x - 3, s.y - 3);
      ctx.lineTo(x + 3, s.y - 3);
      ctx.lineTo(x, s.y - 15);
      ctx.closePath();
      ctx.fill();
    }
  }

  /* ---------------- exploration ---------------- */
  function drawChest(o) {
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.ellipse(o.x, o.y + 6, 14, 5, 0, 0, U.TAU);
    ctx.fill();

    ctx.fillStyle = o.opened ? '#5c4630' : '#8a5f2e';
    ctx.fillRect(o.x - 12, o.y - 8, 24, 14);
    ctx.fillStyle = o.opened ? '#4a3a28' : '#a5763c';
    ctx.fillRect(o.x - 13, o.y - 13, 26, 7);
    ctx.fillStyle = '#d8b45a';
    ctx.fillRect(o.x - 2.5, o.y - 6, 5, 6);
    if (!o.opened) {
      const t = performance.now() / 500;
      ctx.globalAlpha = 0.25 + 0.15 * Math.sin(t);
      ctx.fillStyle = '#ffd27e';
      ctx.beginPath();
      ctx.arc(o.x, o.y - 4, 18, 0, U.TAU);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  function drawNote(o) {
    const t = performance.now() / 400;
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.ellipse(o.x, o.y + 5, 10, 4, 0, 0, U.TAU);
    ctx.fill();
    ctx.fillStyle = o.read ? '#b8b0a0' : '#e8dfc8';
    ctx.save();
    ctx.translate(o.x, o.y - 3);
    ctx.rotate(0.15 + Math.sin(t + o.seed * 7) * 0.08);
    ctx.fillRect(-7, -8, 14, 16);
    ctx.strokeStyle = 'rgba(90, 70, 40, 0.6)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(-5, -4 + i * 4);
      ctx.lineTo(5, -4 + i * 4);
      ctx.stroke();
    }
    ctx.restore();
    if (!o.read) {
      ctx.globalAlpha = 0.2 + 0.12 * Math.sin(t * 1.4);
      ctx.fillStyle = '#ffe9a0';
      ctx.beginPath();
      ctx.arc(o.x, o.y - 2, 15, 0, U.TAU);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  function drawShrine(s) {
    const t = performance.now() / 700;
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.beginPath();
    ctx.ellipse(s.x, s.y + 10, 24, 9, 0, 0, U.TAU);
    ctx.fill();

    ctx.fillStyle = '#4a4556';
    ctx.fillRect(s.x - 16, s.y - 6, 32, 16);
    ctx.fillStyle = '#5c5670';
    ctx.fillRect(s.x - 12, s.y - 26, 24, 22);
    ctx.fillStyle = '#3a3548';
    ctx.beginPath();
    ctx.moveTo(s.x - 15, s.y - 26);
    ctx.lineTo(s.x + 15, s.y - 26);
    ctx.lineTo(s.x, s.y - 38);
    ctx.closePath();
    ctx.fill();

    const a = 0.35 + 0.2 * Math.sin(t);
    const glow = ctx.createRadialGradient(s.x, s.y - 16, 2, s.x, s.y - 16, 40);
    glow.addColorStop(0, 'rgba(200, 120, 255, ' + a + ')');
    glow.addColorStop(1, 'rgba(200, 120, 255, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(s.x, s.y - 16, 40, 0, U.TAU);
    ctx.fill();

    ctx.fillStyle = '#d8a8ff';
    ctx.beginPath();
    ctx.arc(s.x, s.y - 18, 3 + Math.sin(t * 2) * 1.2, 0, U.TAU);
    ctx.fill();
  }

  /* ---------------- creatures ---------------- */
  function drawAnimal(a) {
    const def = EF.Data.animals[a.type];
    const wob = Math.sin(performance.now() / 120 + a.seed * 9) * 0.06;

    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.ellipse(a.x + 2, a.y + a.r * 0.7, a.r * 1.1, a.r * 0.4, 0, 0, U.TAU);
    ctx.fill();

    ctx.save();
    ctx.translate(a.x, a.y);
    ctx.rotate(wob);
    ctx.fillStyle = def.color;

    if (a.type === 'rabbit') {
      ctx.beginPath();
      ctx.arc(0, 0, a.r, 0, U.TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(-a.r * 0.7, -a.r * 1.2, a.r * 0.28, a.r * 0.8, -0.3, 0, U.TAU);
      ctx.ellipse(-a.r * 0.1, -a.r * 1.3, a.r * 0.28, a.r * 0.85, 0.15, 0, U.TAU);
      ctx.fill();
      ctx.fillStyle = '#2a2a2a';
      ctx.beginPath();
      ctx.arc(a.r * 0.5, -a.r * 0.2, 1.4, 0, U.TAU);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.ellipse(0, 0, a.r * 1.25, a.r * 0.75, 0, 0, U.TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(a.r * 1.1, -a.r * 0.5, a.r * 0.5, 0, U.TAU);
      ctx.fill();
      ctx.strokeStyle = def.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-a.r * 1.1, -a.r * 0.3);
      ctx.lineTo(-a.r * 1.9, -a.r * 1.1);
      ctx.stroke();
      ctx.strokeStyle = '#e8dcc8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(a.r * 1.2, -a.r * 0.85);
      ctx.lineTo(a.r * 1.45, -a.r * 1.5);
      ctx.stroke();
      ctx.fillStyle = '#2a2a2a';
      ctx.beginPath();
      ctx.arc(a.r * 1.28, -a.r * 0.55, 1.5, 0, U.TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawMob(z, game) {
    const def = EF.Data.enemies[z.type];
    const sh = z.hitT > 0 ? Math.sin(z.hitT * 90) * 3 : 0;
    const wob = Math.sin(performance.now() / 130 + z.seed * 10) * 0.08;
    const boss = z.type === 'reaper';

    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(z.x + 3, z.y + z.r * 0.62, z.r, z.r * 0.4, 0, 0, U.TAU);
    ctx.fill();

    ctx.save();
    ctx.translate(z.x + sh, z.y);
    ctx.rotate(wob);

    if (boss) {
      /* tall dark cloak */
      ctx.fillStyle = '#1c1826';
      ctx.beginPath();
      ctx.moveTo(-z.r, z.r * 0.9);
      ctx.quadraticCurveTo(-z.r * 0.7, -z.r * 1.6, 0, -z.r * 1.8);
      ctx.quadraticCurveTo(z.r * 0.7, -z.r * 1.6, z.r, z.r * 0.9);
      ctx.closePath();
      ctx.fill();
      /* burning eyes */
      ctx.fillStyle = '#ff4020';
      ctx.beginPath();
      ctx.arc(-z.r * 0.3, -z.r * 0.9, 3.2, 0, U.TAU);
      ctx.arc(z.r * 0.3, -z.r * 0.9, 3.2, 0, U.TAU);
      ctx.fill();
      /* scythe */
      ctx.strokeStyle = '#3c3448';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(z.r * 0.8, z.r * 0.8);
      ctx.lineTo(z.r * 1.5, -z.r * 1.4);
      ctx.stroke();
      ctx.strokeStyle = '#c8ccd4';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(z.r * 1.5, -z.r * 1.4, z.r * 0.8, -0.4, 1.8);
      ctx.stroke();
    } else if (z.type === 'wolf') {
      ctx.fillStyle = z.hitT > 0 ? '#e8e8ee' : '#84848c';
      ctx.beginPath();
      ctx.ellipse(0, 0, z.r * 1.3, z.r * 0.7, 0, 0, U.TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(z.r * 1.1, -z.r * 0.4, z.r * 0.5, 0, U.TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(z.r * 0.9, -z.r * 0.7);
      ctx.lineTo(z.r * 1.05, -z.r * 1.2);
      ctx.lineTo(z.r * 1.3, -z.r * 0.7);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ffd040';
      ctx.beginPath();
      ctx.arc(z.r * 1.3, -z.r * 0.45, 1.8, 0, U.TAU);
      ctx.fill();
      ctx.strokeStyle = '#6a6a72';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-z.r * 1.2, -z.r * 0.2);
      ctx.lineTo(-z.r * 1.9, -z.r * 0.6);
      ctx.stroke();
    } else {
      /* classic zombie */
      ctx.fillStyle = z.hitT > 0 ? '#c7f0a0' : def.color;
      ctx.fillRect(-z.r * 0.7, -z.r * 0.45, z.r * 1.4, z.r * 1.4);

      ctx.fillStyle = z.hitT > 0 ? '#ffffff' : '#7fa254';
      ctx.beginPath();
      ctx.arc(0, -z.r * 0.9, z.r * 0.68, 0, U.TAU);
      ctx.fill();

      ctx.fillStyle = '#1a1a1a';
      ctx.beginPath();
      ctx.arc(-z.r * 0.26, -z.r * 0.98, z.r * 0.14, 0, U.TAU);
      ctx.arc(z.r * 0.26, -z.r * 0.98, z.r * 0.14, 0, U.TAU);
      ctx.fill();

      if (z.type === 'spitter') {
        ctx.fillStyle = '#9ccc3c';
        ctx.beginPath();
        ctx.arc(0, -z.r * 0.55, z.r * 0.3, 0, U.TAU);
        ctx.fill();
      }
      if (z.type === 'brute') {
        ctx.fillStyle = '#3c5224';
        ctx.fillRect(-z.r * 0.9, -z.r * 0.4, z.r * 1.8, z.r * 0.5);
      }

      ctx.strokeStyle = '#4a6330';
      ctx.lineWidth = z.r * 0.3;
      ctx.beginPath();
      ctx.moveTo(-z.r * 0.62, -z.r * 0.15);
      ctx.lineTo(-z.r * 1.15, z.r * 0.45);
      ctx.moveTo(z.r * 0.62, -z.r * 0.15);
      ctx.lineTo(z.r * 1.15, z.r * 0.45);
      ctx.stroke();
    }

    ctx.restore();

    /* hp bar for damaged elites */
    if ((z.type === 'brute' || z.type === 'spitter' || boss) && z.hp < z.maxHp) {
      const w = z.r * 2.4;
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(z.x - w / 2, z.y - z.r * 1.9, w, 4);
      ctx.fillStyle = boss ? '#c03040' : '#7fa254';
      ctx.fillRect(z.x - w / 2, z.y - z.r * 1.9, w * U.clamp(z.hp / z.maxHp, 0, 1), 4);
    }
  }

  function drawPlayer(game) {
    const p = EF.Player.P;
    const bob = p.moving ? Math.sin(performance.now() / 90) * 2 : 0;

    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.beginPath();
    ctx.ellipse(p.x + 2, p.y + 10, 12, 5, 0, 0, U.TAU);
    ctx.fill();

    ctx.save();
    ctx.translate(p.x, p.y + bob);

    const armored = p.equip.armor === 'armor_iron';
    const leath = p.equip.armor === 'armor_leather';

    ctx.fillStyle = p.hurtT > 0 ? '#ffb0a0' : armored ? '#9aa4ae' : leath ? '#a5794e' : '#c98d4b';
    ctx.beginPath();
    ctx.arc(0, -6, 11, 0, U.TAU);
    ctx.fill();

    if (armored || leath) {
      ctx.strokeStyle = armored ? '#7c8894' : '#8a6238';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, -6, 11, -2.6, -0.5);
      ctx.stroke();
    }

    const ex = Math.cos(p.facing), ey = Math.sin(p.facing);
    ctx.fillStyle = '#2a1c10';
    ctx.beginPath();
    ctx.arc(ex * 5 - ey * 3, -6 + ey * 5 + ex * 3, 1.8, 0, U.TAU);
    ctx.arc(ex * 5 + ey * 3, -6 + ey * 5 - ex * 3, 1.8, 0, U.TAU);
    ctx.fill();

    const wpn = EF.Player.weapon();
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
      if (wpn.ranged) {
        ctx.strokeStyle = '#c8ccd4';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(30, 0, 10, -1.2, 1.2);
        ctx.stroke();
      } else {
        ctx.fillStyle = wpn.dmg >= 3 ? '#dfe4ea' : '#c8ccd4';
        ctx.beginPath();
        if (wpn.range > 70) {
          ctx.moveTo(26, -3);
          ctx.lineTo(44, 0);
          ctx.lineTo(26, 3);
        } else {
          ctx.moveTo(28, -8);
          ctx.lineTo(40, 0);
          ctx.lineTo(28, 8);
        }
        ctx.closePath();
        ctx.fill();
      }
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

  /* ---------------- ambience ---------------- */
  function drawFireflies() {
    const t = performance.now() / 1000;
    for (const ff of EF.World.W.fireflies) {
      const a = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(t * 2 + ff.phase * 3));
      ctx.globalAlpha = a;
      ctx.fillStyle = '#d9f26a';
      ctx.beginPath();
      ctx.arc(ff.x, ff.y, 2.2, 0, U.TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawBounds() {
    ctx.strokeStyle = 'rgba(200, 60, 40, 0.35)';
    ctx.lineWidth = 6;
    ctx.setLineDash([18, 14]);
    ctx.strokeRect(0, 0, C.WORLD, C.WORLD);
    ctx.setLineDash([]);
  }

  function drawWeather(game) {
    if (game.weather === 'rain') {
      ctx.strokeStyle = 'rgba(160, 200, 240, 0.4)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (const d of EF.Systems.Weather.drops) {
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x + d.s * 0.06, d.y - d.s * 0.045);
      }
      ctx.stroke();
    }
  }

  function drawNightOverlay(game) {
    const near = game.phaseT < 3;
    const inNight = game.phase === 'night';
    if (!inNight && !near) return;

    let a;
    if (inNight) {
      const elapsed = C.NIGHT_LEN - game.phaseT;
      a = 0.62 * U.clamp(elapsed / 3, 0, 1);
    } else {
      a = 0.62 * U.clamp(1 - (C.DAY_LEN - game.phaseT) / 3, 0, 1);
    }
    const g = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.75);
    g.addColorStop(0, 'rgba(10, 16, 40, ' + (a * 0.55) + ')');
    g.addColorStop(1, 'rgba(4, 7, 18, ' + a + ')');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    if (game.weather === 'fog') {
      ctx.fillStyle = 'rgba(150, 160, 170, ' + (inNight ? 0.14 : 0.22) + ')';
      ctx.fillRect(0, 0, W, H);
    }

    if (inNight) {
      ctx.save();
      ctx.translate(W / 2 - cam.x, H / 2 - cam.y);
      ctx.globalCompositeOperation = 'lighter';
      for (const b of EF.Build.list) {
        const light = EF.Build.DEFS[b.kind].light;
        if (!light || b.fuel <= 0) continue;
        const fl = 1 + Math.sin(b.flick * 11) * 0.1;
        const glow = ctx.createRadialGradient(b.x, b.y, 4, b.x, b.y, light * fl);
        glow.addColorStop(0, 'rgba(255, 170, 70, 0.34)');
        glow.addColorStop(1, 'rgba(255, 120, 30, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(b.x, b.y, light * fl, 0, U.TAU);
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

  /* menu backdrop: dark + soft fire glow */
  function drawMenuBg() {
    ctx.fillStyle = '#0b0e14';
    ctx.fillRect(0, 0, W, H);
    const t = performance.now() / 1000;
    const g = ctx.createRadialGradient(W / 2, H * 0.9, 20, W / 2, H * 0.9, H * 0.7);
    g.addColorStop(0, 'rgba(255, 120, 30, ' + (0.16 + Math.sin(t * 1.4) * 0.04) + ')');
    g.addColorStop(1, 'rgba(255, 120, 30, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  return {
    init, resize, draw, drawMenuBg, centerOn, snapTo,
    viewW, viewH, shake, doFlash,
    get flash() { return flash; },
    set flash(v) { flash = v; },
    cam,
  };
})();
