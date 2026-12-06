/* ============================================================
   EMBERFALL v2 — mobs: zombies + boss AI, spawning, projectiles
   ============================================================ */
EF.Mobs = (() => {
  const U = EF.Util;
  const C = EF.Config;
  const D = EF.Data;

  const list = [];
  const projectiles = [];
  let spawnT = 3;

  function reset() {
    list.length = 0;
    projectiles.length = 0;
    spawnT = 3;
  }

  function activeCap(day) {
    return Math.min(6 + day * 2, 20);
  }

  function reaperHp(day) { return 26 + day * 3; }

  function spawnTick(dt, game) {
    const night = game.phase === 'night';
    if (!night) return;

    const diff = C.DIFFICULTY[game.difficulty];
    spawnT -= dt;
    if (spawnT > 0) return;
    spawnT = Math.max(1.6, (6 - game.day * 0.45) / diff.spawn);

    if (list.length >= activeCap(game.day)) return;

    const bossNight = game.day % 5 === 0;
    if (bossNight && !game.bossAlive && !list.some((m) => m.type === 'reaper')) {
      spawn('reaper', game);
      game.bossAlive = true;
      EF.Sfx.boss();
      if (EF.UI) EF.UI.toast('👑 НОЧНОЙ ЖНЕЦ ИДЁТ ЗА ТОБОЙ...', 3500);
      return;
    }

    const roll = Math.random();
    let type = 'walker';
    if (game.day >= 4 && roll < 0.16) type = 'spitter';
    else if (game.day >= 3 && roll < 0.36) type = 'brute';
    else if (game.day >= 2 && roll < 0.62) type = 'runner';

    spawn(type, game);
  }

  function spawn(type, game) {
    const def = D.enemies[type];
    if (!def) return null;
    if (def.minDay && game.day < def.minDay) return null;
    const diff = C.DIFFICULTY[game.difficulty];
    const a = U.rand(0, U.TAU);
    const d = Math.hypot(EF.Rend.viewW(), EF.Rend.viewH()) * 0.62;
    const x = U.clamp(EF.Player.P.x + Math.cos(a) * d, 30, C.WORLD - 30);
    const y = U.clamp(EF.Player.P.y + Math.sin(a) * d, 30, C.WORLD - 30);

    const m = {
      type,
      x, y,
      r: def.radius,
      hp: type === 'reaper' ? reaperHp(game.day) : Math.max(1, Math.round(def.hp * diff.mobHp + game.day * 0.4)),
      maxHp: 0,
      speed: def.speed + game.day * 1.2,
      hitT: 0,
      atkCd: 0,
      seed: Math.random(),
      spitting: 0,
    };
    m.maxHp = m.hp;
    list.push(m);
    if (type !== 'reaper') EF.Sfx.zspawn();
    return m;
  }

  function spawnWolfPack(game) {
    const n = U.randInt(1, 2);
    for (let i = 0; i < n; i++) spawnWolf(game);
  }

  function spawnWolf(game) {
    const def = D.enemies.wolf;
    const p = EF.Player.P;
    const a = U.rand(0, U.TAU);
    const d = Math.hypot(EF.Rend.viewW(), EF.Rend.viewH()) * 0.6;
    const m = {
      type: 'wolf',
      x: U.clamp(p.x + Math.cos(a) * d, 30, C.WORLD - 30),
      y: U.clamp(p.y + Math.sin(a) * d, 30, C.WORLD - 30),
      r: def.radius,
      hp: def.hp + Math.floor(game.day / 3),
      maxHp: 0,
      speed: def.speed + game.day,
      hitT: 0,
      atkCd: 0,
      seed: Math.random(),
      howled: false,
    };
    m.maxHp = m.hp;
    list.push(m);
    return m;
  }

  function update(dt, game) {
    const P = EF.Player.P;

    for (const m of list) {
      const def = D.enemies[m.type];
      m.hitT = Math.max(0, m.hitT - dt);
      m.atkCd = Math.max(0, m.atkCd - dt);
      if (m.spitting > 0) m.spitting -= dt;

      const dp = U.dist(m.x, m.y, P.x, P.y);
      const ang = U.angTo(m.x, m.y, P.x, P.y);

      /* fear of fire light */
      let flee = 0, fa = 0;
      for (const b of EF.Build.list) {
        if (b.kind !== 'fire' || b.fuel <= 0) continue;
        const df = U.dist(m.x, m.y, b.x, b.y);
        if (df < 135) { flee = (135 - df) / 135; fa = U.angTo(b.x, b.y, m.x, m.y); }
      }

      let vx = 0, vy = 0;
      if (flee > 0.15) {
        vx = Math.cos(fa) * m.speed * 1.25;
        vy = Math.sin(fa) * m.speed * 1.25;
      } else if (def.ranged && dp < def.range * 0.6) {
        /* strafe / hold distance */
        if (m.atkCd <= 0.6) { vx = -Math.cos(ang) * m.speed * 0.7; vy = -Math.sin(ang) * m.speed * 0.7; }
        else { vx = Math.cos(ang + 1.57) * m.speed * 0.5; vy = Math.sin(ang + 1.57) * m.speed * 0.5; }
      } else if (dp > 24) {
        vx = Math.cos(ang) * m.speed;
        vy = Math.sin(ang) * m.speed;
      }

      let nx = m.x + vx * dt;
      let ny = m.y + vy * dt;

      /* walls block; spikes hurt */
      for (const b of EF.Build.list) {
        const d2 = U.dist(nx, ny, b.x, b.y);
        if (b.kind === 'wall') {
          const min = m.r + 16;
          if (d2 < min && d2 > 0.001) {
            nx += (nx - b.x) / d2 * (min - d2);
            ny += (ny - b.y) / d2 * (min - d2);
            b.hp -= dt * 4;
            if (b.hp <= 0) {
              EF.Particles.burst(b.x, b.y, '#8a5a2b', 12);
              if (EF.UI) EF.UI.toast('Стена разрушена!');
            }
          }
        } else if (b.kind === 'spike' && d2 < b.r + m.r) {
          m.hp -= dt * 3.2;
          b.hp -= dt * 2.5;
          if (Math.random() < dt * 12) EF.Particles.burst(m.x, m.y, '#7fd44a', 2);
          if (b.hp <= 0) EF.Build.breakBuilding(b);
        }
      }

      m.x = U.clamp(nx, 20, C.WORLD - 20);
      m.y = U.clamp(ny, 20, C.WORLD - 20);

      /* melee attack */
      const diff = C.DIFFICULTY[game.difficulty];
      if (dp < m.r + C.PLAYER.radius + 4 && m.atkCd <= 0 && flee < 0.5) {
        m.atkCd = def.atkCd;
        EF.Player.hurt(def.dmg * diff.mobDmg);
        if (def.knock) {
          const kb = def.knock * 10;
          P.x += Math.cos(ang) * kb;
          P.y += Math.sin(ang) * kb;
        }
      }

      /* ranged attack */
      if (def.ranged && dp < def.range && m.atkCd <= 0) {
        m.atkCd = def.atkCd;
        m.spitting = 0.3;
        projectiles.push({
          x: m.x, y: m.y,
          vx: Math.cos(ang) * 190,
          vy: Math.sin(ang) * 190,
          life: 2.4,
          dmg: def.dmg * diff.mobDmg,
          from: 'mob',
        });
        EF.Sfx.spit();
      }

      /* burn in firelight */
      for (const b of EF.Build.list) {
        if (b.kind === 'fire' && b.fuel > 0 && U.dist(m.x, m.y, b.x, b.y) < 66) {
          m.hp -= dt * 2.6;
          if (Math.random() < dt * 18) EF.Particles.burst(m.x, m.y, '#ff7020', 2);
        }
      }
    }

    /* projectiles */
    for (const pr of projectiles) {
      pr.life -= dt;
      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;
      if (pr.from === 'player') {
        for (const m of list) {
          if (U.dist(pr.x, pr.y, m.x, m.y) < m.r + 5) {
            damage(m, EF.Player.weapon().dmg + 1, game);
            pr.life = 0;
            break;
          }
        }
      } else {
        if (U.dist(pr.x, pr.y, P.x, P.y) < C.PLAYER.radius + 5) {
          EF.Player.hurt(pr.dmg);
          pr.life = 0;
        }
      }
      if (pr.life <= 0) EF.Particles.burst(pr.x, pr.y, pr.from === 'mob' ? '#8bc34a' : '#d7ccc8', 4);
    }
    for (let i = projectiles.length - 1; i >= 0; i--) {
      if (projectiles[i].life <= 0) projectiles.splice(i, 1);
    }

    /* deaths */
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      if (m.hp <= 0) {
        const def = D.enemies[m.type];
        onKill(m, def, game);
        list.splice(i, 1);
      }
    }
  }

  function damage(m, dmg, game) {
    m.hp -= dmg;
    m.hitT = 0.2;
    EF.Sfx.hit();
    EF.Rend.shake(4);
    const ang = U.angTo(EF.Player.P.x, EF.Player.P.y, m.x, m.y);
    const def = D.enemies[m.type];
    const kb = (def.knock ? def.knock : 1) * 8;
    m.x += Math.cos(ang) * kb;
    m.y += Math.sin(ang) * kb;
    EF.Particles.burst(m.x, m.y, m.type === 'wolf' ? '#b0b0b8' : '#7fd44a', 7);
  }

  function onKill(m, def, game) {
    EF.Particles.burst(m.x, m.y, m.type === 'wolf' ? '#9a9aa2' : '#4a7a2a', m.type === 'reaper' ? 30 : 14);
    EF.Player.addXp(def.xp);
    game.kills++;
    EF.Sfx.pickup();

    const diff = C.DIFFICULTY[game.difficulty];
    for (const l of def.loot || []) {
      const n = U.randInt(l.min, Math.round(l.max * diff.loot));
      if (n > 0) EF.Player.addItem(l.id, n);
    }
    if (m.type === 'reaper') {
      game.bossAlive = false;
      game.reapersDown++;
      EF.Rend.shake(12);
      if (EF.UI) EF.UI.toast('👑 Жнец повержен! Реликвия ваша!', 3000);
      EF.Rend.flash = 0.5;
    }
    if (m.type === 'wolf') EF.Sfx.wolf();

    EF.Util.Event.emit('kill', { type: m.type });
  }

  return { list, projectiles, reset, spawnTick, spawn, spawnWolfPack, update, damage };
})();
