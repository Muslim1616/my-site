/* ============================================================
   EMBERFALL v2 — player: movement, stats, inventory, equipment
   ============================================================ */
EF.Player = (() => {
  const U = EF.Util;
  const C = EF.Config;
  const D = EF.Data;

  const P = {
    x: 0, y: 0, vx: 0, vy: 0,
    hp: 100, maxHp: 100,
    hunger: 100, thirst: 100,
    xp: 0, level: 1,
    facing: 0, attackT: 0, attackCd: 0, hurtT: 0, moving: 0,
    equip: { weapon: 'axe_stone', armor: null },
    inv: [],
    hotbar: [0, null, null, null, null],
    sel: 0,
    dmgMul: 1,
    stepT: 0,
  };

  const INV_SIZE = 20;

  function reset() {
    P.x = C.WORLD / 2; P.y = C.WORLD / 2;
    P.hp = 100; P.maxHp = 100;
    P.hunger = 100; P.thirst = 100;
    P.xp = 0; P.level = 1;
    P.facing = 0; P.attackT = 0; P.attackCd = 0; P.hurtT = 0; P.moving = 0;
    P.equip = { weapon: 'axe_stone', armor: null };
    P.inv = new Array(INV_SIZE).fill(null);
    P.inv[0] = { id: 'axe_stone', qty: 1 };
    P.inv[1] = { id: 'berry', qty: 2 };
    P.inv[2] = { id: 'wood', qty: 2 };
    P.hotbar = [0, null, null, null, null];
    P.sel = 0;
    P.dmgMul = 1;
  }

  function xpNeed() { return C.XP_BASE * P.level; }

  function addXp(n) {
    P.xp += n;
    while (P.xp >= xpNeed()) {
      P.xp -= xpNeed();
      P.level++;
      P.maxHp += 5;
      P.hp = Math.min(P.maxHp, P.hp + 20);
      if (P.level % 3 === 0) P.dmgMul += 0.08;
      EF.Sfx.levelup();
      EF.Util.Event.emit('level', { level: P.level });
      if (EF.UI) EF.UI.toast('⭐ Уровень ' + P.level + '! Здоровье +5');
    }
  }

  /* ---------- inventory ---------- */
  function count(id) {
    let n = 0;
    for (const s of P.inv) if (s && s.id === id) n += s.qty;
    return n;
  }

  function freeSlot() {
    for (let i = 0; i < P.inv.length; i++) if (!P.inv[i]) return i;
    return -1;
  }

  function addItem(id, qty) {
    qty = qty || 1;
    const def = D.items[id];
    if (!def) return 0;
    let left = qty;

    if (def.kind === 'mat' || def.kind === 'food' || def.kind === 'drink' || def.kind === 'mat') {
      for (const s of P.inv) {
        if (left <= 0) break;
        if (s && s.id === id && s.qty < 20) {
          const add = Math.min(20 - s.qty, left);
          s.qty += add;
          left -= add;
        }
      }
    }
    while (left > 0) {
      const i = freeSlot();
      if (i < 0) break;
      const put = def.kind === 'mat' || def.kind === 'food' || def.kind === 'drink' ? Math.min(20, left) : 1;
      P.inv[i] = { id, qty: put };
      left -= put;
    }
    const got = qty - left;
    if (got > 0) U.Event.emit('collect', { id, n: got });
    return got;
  }

  function removeItem(id, qty) {
    let left = qty;
    for (let i = 0; i < P.inv.length; i++) {
      const s = P.inv[i];
      if (!s || s.id !== id) continue;
      const take = Math.min(s.qty, left);
      s.qty -= take;
      left -= take;
      if (s.qty <= 0) {
        P.inv[i] = null;
        const hi = P.hotbar.indexOf(i);
        if (hi >= 0) P.hotbar[hi] = null;
      }
      if (left <= 0) break;
    }
    return qty - left;
  }

  function slotAt(i) { return P.inv[i] || null; }

  /* tap on hotbar cell: use / equip / drink */
  function useHotbar(idx) {
    const invIdx = P.hotbar[idx];
    if (invIdx == null) { P.sel = idx; return; }
    P.sel = idx;
    useInvSlot(invIdx);
  }

  function useInvSlot(i) {
    const s = P.inv[i];
    if (!s) return;
    const def = D.items[s.id];

    if (def.kind === 'food' || def.kind === 'drink') {
      consume(s.id, i);
    } else if (def.kind === 'tool' || def.kind === 'weapon') {
      const same = P.equip.weapon === s.id;
      P.equip.weapon = same ? null : s.id;
      EF.Sfx.click();
      if (EF.UI) EF.UI.toast((same ? 'Убрано: ' : 'Взято: ') + def.name);
    } else if (def.kind === 'armor') {
      P.equip.armor = P.equip.armor === s.id ? null : s.id;
      EF.Sfx.click();
      if (EF.UI) EF.UI.toast((P.equip.armor ? 'Надето: ' : 'Снято: ') + def.name);
    } else if (def.kind === 'build') {
      EF.Build.place(s.id, i);
    } else if (s.id === 'medkit') {
      if (P.hp >= P.maxHp) { if (EF.UI) EF.UI.toast('Здоровье полное'); return; }
      P.hp = Math.min(P.maxHp, P.hp + def.heal);
      removeItem('medkit', 1);
      EF.Sfx.eat();
      if (EF.UI) EF.UI.toast('Раны перевязаны 🩹');
    } else if (s.id === 'waterskin') {
      if (EF.World.inPond(P.x, P.y, 30)) {
        removeItem('waterskin', 1);
        addItem('waterskin_full', 1);
        EF.Sfx.drink();
        if (EF.UI) EF.UI.toast('Фляга наполнена 🧴');
      } else if (EF.UI) EF.UI.toast('Нужно подойти к воде');
    } else if (s.id === 'waterskin_full') {
      consume(s.id, i);
    }
    if (EF.UI) EF.UI.refreshHotbar();
  }

  function consume(id, invIdx) {
    const def = D.items[id];
    if (id === 'waterskin_full' && P.thirst > 96) return;
    removeItem(id, 1);
    if (def.food) P.hunger = U.clamp(P.hunger + def.food, 0, 100);
    if (def.thirst) P.thirst = U.clamp(P.thirst + def.thirst, 0, 100);
    if (def.hp) P.hp = U.clamp(P.hp + def.hp, 0, P.maxHp);
    EF.Sfx.eat();
    if (EF.UI) EF.UI.toast('Съедено: ' + def.name);
  }

  /* weapon in hands */
  function weapon() {
    const id = P.equip.weapon;
    if (id && D.items[id] && (D.items[id].kind === 'weapon' || D.items[id].kind === 'tool')) return D.items[id];
    return { name: 'Кулаки', dmg: 1, range: 44, cd: 0.4, icon: '✊' };
  }

  function armorValue() {
    const id = P.equip.armor;
    return id && D.items[id] ? D.items[id].armor || 0 : 0;
  }

  function damageTaken(raw) {
    return Math.max(1, Math.round(raw * (1 - armorValue())));
  }

  function hurt(raw) {
    P.hp -= damageTaken(raw);
    P.hurtT = 0.35;
    EF.Sfx.hurt();
    if (EF.Rend) EF.Rend.shake(7);
    EF.Particles.burst(P.x, P.y, '#c0392b', 10);
  }

  return { P, reset, addXp, xpNeed, count, addItem, removeItem, slotAt, useHotbar, useInvSlot, weapon, armorValue, damageTaken, hurt, consume, INV_SIZE };
})();
