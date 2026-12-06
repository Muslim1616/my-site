/* ============================================================
   EMBERFALL v2 — building: fires, workbench, forge, walls, spikes
   ============================================================ */
EF.Build = (() => {
  const U = EF.Util;
  const C = EF.Config;
  const D = EF.Data;

  const list = [];

  const DEFS = {
    fire:      { r: 14, hp: 999, fuel: 70, light: 150, name: 'Костёр' },
    torch:     { r: 8,  hp: 999, fuel: 240, light: 95, name: 'Факел' },
    workbench: { r: 16, hp: 999, fuel: 0, light: 0, name: 'Верстак' },
    forge:     { r: 17, hp: 999, fuel: 0, light: 40, name: 'Горн' },
    wall:      { r: 16, hp: 40, fuel: 0, light: 0, name: 'Стена' },
    spike:     { r: 13, hp: 30, fuel: 0, light: 0, name: 'Шипы' },
  };

  function reset() { list.length = 0; }

  function restore(saved) {
    reset();
    for (const b of saved || []) list.push(b);
  }

  /* place from a build-kit item */
  function place(itemId, invIdx) {
    const def = D.items[itemId];
    if (!def || !def.build) return;
    const kind = def.build;
    const cost = def.cost;
    for (const k in cost) {
      if (EF.Player.count(k) < cost[k]) {
        if (EF.UI) EF.UI.toast('Не хватает: ' + D.items[k].name);
        return;
      }
    }
    const P = EF.Player.P;
    const px = P.x + Math.cos(P.facing) * 36;
    const py = P.y + Math.sin(P.facing) * 36;
    if (EF.World.inPond(px, py, 6)) {
      if (EF.UI) EF.UI.toast('Нельзя строить на воде');
      return;
    }

    const bd = DEFS[kind];
    for (const k in cost) EF.Player.removeItem(k, cost[k]);
    list.push({ kind, x: px, y: py, r: bd.r, hp: bd.hp, fuel: bd.fuel, flick: U.rand(0, 5), seed: Math.random() });
    EF.Sfx.build();
    if (EF.UI) EF.UI.toast('Построено: ' + bd.name);
    EF.Player.removeItem(itemId, 1);
    EF.Game.onBuilt(kind);
    if (EF.UI) EF.UI.refreshHotbar();
  }

  function breakBuilding(b) {
    const i = list.indexOf(b);
    if (i >= 0) list.splice(i, 1);
    EF.Particles.burst(b.x, b.y, '#8a5a2b', 12);
  }

  function update(dt, game) {
    for (let i = list.length - 1; i >= 0; i--) {
      const b = list[i];
      if (b.fuel > 0) {
        const rain = game.weather === 'rain' ? 2.2 : 1;
        b.fuel = Math.max(0, b.fuel - dt * rain);
        b.flick += dt;
        if (b.kind === 'fire' && Math.random() < dt * 12) {
          EF.Particles.ember(b.x + U.rand(-6, 6), b.y - 6);
        }
      }
      if (b.kind === 'wall' && b.hp <= 0) {
        if (EF.UI) EF.UI.toast('Стена разрушена!');
        breakBuilding(b);
      }
      if (b.kind === 'spike' && b.hp <= 0) breakBuilding(b);
    }
  }

  function nearbyStation(x, y) {
    let near = { workbench: false, campfire: false, forge: false };
    for (const b of list) {
      const d = U.dist(x, y, b.x, b.y);
      if (b.kind === 'workbench' && d < 90) near.workbench = true;
      if (b.kind === 'fire' && b.fuel > 0 && d < 80) near.campfire = true;
      if (b.kind === 'forge' && d < 80) near.forge = true;
    }
    return near;
  }

  function nearFireHeal(x, y) {
    for (const b of list) {
      if (b.kind === 'fire' && b.fuel > 0 && U.dist(x, y, b.x, b.y) < 110) return true;
    }
    return false;
  }

  function refuelNearest(x, y) {
    for (const b of list) {
      if (b.kind === 'fire' && b.fuel > 0 && U.dist(x, y, b.x, b.y) < 58) return b;
    }
    return null;
  }

  return { list, DEFS, reset, restore, place, update, nearbyStation, nearFireHeal, refuelNearest, breakBuilding };
})();
