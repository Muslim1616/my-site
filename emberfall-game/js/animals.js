/* ============================================================
   EMBERFALL v2 — animals: rabbits, deer, wolves
   ============================================================ */
EF.Animals = (() => {
  const U = EF.Util;
  const C = EF.Config;
  const D = EF.Data;

  const list = [];
  let spawnT = 6;

  function reset() {
    list.length = 0;
    spawnT = 5;
  }

  function spawnTick(dt, game) {
    spawnT -= dt;
    if (spawnT > 0) return;
    spawnT = U.rand(7, 14);
    if (list.length > 10) return;

    /* wolves hunt in packs at night; prey grazes by day */
    if (game.phase === 'night') {
      if (game.day >= 2 && Math.random() < 0.4) EF.Mobs.spawnWolfPack(game);
      return;
    }
    const type = Math.random() < 0.6 ? 'rabbit' : 'deer';
    spawn(type);
  }

  function spawn(type) {
    const def = D.animals[type];
    if (!def) return null;
    const p = EF.Player.P;
    for (let tries = 0; tries < 12; tries++) {
      const a = U.rand(0, U.TAU);
      const d = U.rand(320, 620);
      const x = U.clamp(p.x + Math.cos(a) * d, 40, C.WORLD - 40);
      const y = U.clamp(p.y + Math.sin(a) * d, 40, C.WORLD - 40);
      if (!EF.World.inPond(x, y, 20)) {
        list.push({ type, x, y, r: def.radius, hp: def.hp, seed: Math.random(), fleeT: 0, wx: 0, wy: 0, wT: 0 });
        return true;
      }
    }
    return false;
  }

  function update(dt, game) {
    const P = EF.Player.P;

    for (let i = list.length - 1; i >= 0; i--) {
      const a = list[i];
      const def = D.animals[a.type];
      const dp = U.dist(a.x, a.y, P.x, P.y);

      let vx = 0, vy = 0;

      if (a.fleeT > 0) {
        a.fleeT -= dt;
        const ang = U.angTo(P.x, P.y, a.x, a.y);
        vx = Math.cos(ang) * def.speed;
        vy = Math.sin(ang) * def.speed;
      } else {
        if (dp < def.flee) {
          a.fleeT = 2.2;
        } else {
          a.wT -= dt;
          if (a.wT <= 0) {
            a.wT = U.rand(1.5, 4);
            const wa = U.rand(0, U.TAU);
            a.wx = Math.cos(wa) * def.speed * 0.25;
            a.wy = Math.sin(wa) * def.speed * 0.25;
          }
          vx = a.wx;
          vy = a.wy;
        }
      }

      a.x = U.clamp(a.x + vx * dt, 25, C.WORLD - 25);
      a.y = U.clamp(a.y + vy * dt, 25, C.WORLD - 25);

      if (a.hp <= 0) {
        for (const l of def.loot) {
          const n = U.randInt(l.min, l.max);
          if (n > 0) EF.Player.addItem(l.id, n);
        }
        EF.Player.addXp(def.xp);
        EF.Particles.burst(a.x, a.y, def.color, 10);
        EF.Sfx.pickup();
        if (EF.UI) EF.UI.toast('Добыча: ' + def.name);
        list.splice(i, 1);
      }
    }
  }

  function nearby(x, y, r) {
    let best = null, bd = r;
    for (const a of list) {
      const d = U.dist(x, y, a.x, a.y);
      if (d < bd) { bd = d; best = a; }
    }
    return best;
  }

  return { list, reset, spawnTick, update, nearby };
})();
