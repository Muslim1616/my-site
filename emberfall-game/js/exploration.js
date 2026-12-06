/* ============================================================
   EMBERFALL v2 — exploration: chests, shrines, lore notes
   ============================================================ */
EF.Exploration = (() => {
  const U = EF.Util;
  const C = EF.Config;
  const D = EF.Data;

  const chests = [];
  const notes = [];
  const shrines = [];
  let readNotes = {};
  let shrineLv = { hp: 0, dmg: 0, food: 0, speed: 0 };

  /* ==================== LOOT TABLES ==================== */
  const CHEST_LOOT = [
    { table: [
      { id: 'berry', min: 2, max: 4 },
      { id: 'fiber', min: 2, max: 4 },
      { id: 'wood', min: 2, max: 5 },
      { id: 'flint', min: 1, max: 2 },
    ], weight: 4 },
    { table: [
      { id: 'raw_meat', min: 1, max: 2 },
      { id: 'hide', min: 1, max: 2 },
      { id: 'coal', min: 1, max: 2 },
    ], weight: 3 },
    { table: [
      { id: 'arrow', min: 3, max: 6 },
      { id: 'medkit', min: 1, max: 1 },
      { id: 'iron_ore', min: 1, max: 2 },
    ], weight: 2 },
    { table: [
      { id: 'iron', min: 1, max: 2 },
      { id: 'trophy', min: 1, max: 1 },
      { id: 'stew', min: 1, max: 1 },
    ], weight: 1 },
  ];

  const LORE = [
    { id: 'n1', title: 'Дневник смотрителя, стр. 1',
      text: 'Пожар уничтожил деревню за одну ночь. Мы ушли в лес, взяв только железо и то, что успели схватить. Если ты читаешь это — не оставляй костёр без дров. Тьма здесь живая.' },
    { id: 'n2', title: 'Записка на бересте',
      text: 'Видел их глазами. Зелёные, медленные, но их больше каждый день. Бегуны догоняют даже оленя. Не стой на открытом месте после заката.' },
    { id: 'n3', title: 'Дневник смотрителя, стр. 2',
      text: 'Руда лежит в камнях болот и снежных пустошей. Проклятая жадность: мы плавили её в горне, а зомби шли на дым как мотылёк. Строй горн подальше от спальни.' },
    { id: 'n4', title: 'Клочок карты',
      text: 'Болотные грибы смертельно сырые. Крестьяне варили их в похлёбке с водой из фляги — дважды прокипятишь, считай, обезвредил. Вкус — на любителя.' },
    { id: 'n5', title: 'Слова старухи',
      text: 'Каждую пятую ночь приходит ОН. Жнец. Не беги — он быстрее страха. Стой у огня, бей железом. Тот, кто падёт, оставит реликвию. Алтари принимают её как плату.' },
    { id: 'n6', title: 'Кровавые алтари',
      text: 'Четыре алтаря стоят по пустошам с древних времён. Положи реликвию — получи силу. Но помни: сила взята у ночи, и ночь придёт за процентами.' },
    { id: 'n7', title: 'Дневник смотрителя, стр. 3',
      text: 'Волки не боятся зомби. Ночью они воют и уходят на охоту стаями. Днём в снегах их можно встретить рядом с оленями — и олени это знают.' },
    { id: 'n8', title: 'Письмо солдата',
      text: 'Лук спас мне жизнь дважды: один раз от бегуна, второй — от собственного безрассудства. Стрелы легко резать из кремня, но запасись заранее.' },
    { id: 'n9', title: 'Обрывок молитвы',
      text: '…и свет да будет 武оругом тьмы. Факелы вдоль тропы, костёр в центре, стены по кругу. Кто готовится к ночи днём — переживёт ночь.' },
    { id: 'n10', title: 'Последняя запись',
      text: 'Если найдёшь этот дневник — значит, нас не стало. Закончи то, что не смогли мы. Построй, прокачайся у алтарей и убей Жнеца. За всех нас.' },
  ];

  const SHRINE_UPGRADES = [
    { id: 'hp',   icon: '❤️', name: 'Крепкое сердце',  desc: '+20 к максимуму здоровья', base: 1, max: 3, apply: () => { EF.Player.P.maxHp += 20; EF.Player.P.hp += 20; } },
    { id: 'dmg',  icon: '⚔️', name: 'Ярость',          desc: '+12% к урону',             base: 1, max: 3, apply: () => { EF.Player.P.dmgMul += 0.12; } },
    { id: 'food', icon: '🍗', name: 'Постник',         desc: '−15% к скорости голода',   base: 1, max: 3, apply: () => { EF.Player.P.foodResist = (EF.Player.P.foodResist || 0) + 0.15; } },
    { id: 'speed',icon: '👣', name: 'Лёгкая поступь',  desc: '+8% к скорости',           base: 1, max: 3, apply: () => { EF.Player.P.speedMul = (EF.Player.P.speedMul || 1) + 0.08; } },
  ];

  /* ==================== GENERATION ==================== */
  function generate() {
    chests.length = 0;
    notes.length = 0;
    shrines.length = 0;
    const S = C.WORLD;
    const rng = U.makeRng((EF.World.W.seed ^ 0x9e3779b9) >>> 0);
    const sr = (a, b) => a + rng() * (b - a);

    /* chests */
    for (let i = 0; i < 16; i++) {
      for (let t = 0; t < 20; t++) {
        const x = sr(120, S - 120), y = sr(120, S - 120);
        if (U.dist(x, y, S / 2, S / 2) < 250) continue;
        if (EF.World.inPond(x, y, 26)) continue;
        chests.push({ kind: 'chest', x, y, r: 13, opened: false, seed: rng() });
        break;
      }
    }

    /* lore notes */
    const shuffled = U.shuffle(LORE.map((n, i) => i));
    for (let i = 0; i < LORE.length; i++) {
      const idx = shuffled[i];
      for (let t = 0; t < 20; t++) {
        const x = sr(90, S - 90), y = sr(90, S - 90);
        if (EF.World.inPond(x, y, 22)) continue;
        notes.push({ kind: 'note', x, y, r: 10, lore: LORE[idx], read: false, seed: rng() });
        break;
      }
    }

    /* shrines in four quadrants */
    const quads = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]];
    for (const [qx, qy] of quads) {
      for (let t = 0; t < 30; t++) {
        const x = sr(S * qx - 350, S * qx + 350);
        const y = sr(S * qy - 350, S * qy + 350);
        if (x < 60 || y < 60 || x > S - 60 || y > S - 60) continue;
        if (EF.World.inPond(x, y, 30)) continue;
        shrines.push({ kind: 'shrine', x, y, r: 16, seed: rng() });
        break;
      }
    }
  }

  function resetRunState() {
    readNotes = {};
    shrineLv = { hp: 0, dmg: 0, food: 0, speed: 0 };
  }

  /* ==================== INTERACTION ==================== */
  function nearest(x, y, r) {
    let best = null, bd = r;
    const scan = (list) => {
      for (const o of list) {
        const d = U.dist(x, y, o.x, o.y);
        if (d < bd) { bd = d; best = o; }
      }
    };
    scan(chests);
    scan(notes);
    scan(shrines);
    return best;
  }

  function interact(o, game) {
    if (!o) return false;

    if (o.kind === 'chest') {
      if (o.opened) {
        if (EF.UI) EF.UI.toast('Сундук пуст');
        return true;
      }
      o.opened = true;
      EF.Sfx.pickup();
      EF.Particles.burst(o.x, o.y, '#ffd27e', 16);

      const totalW = CHEST_LOOT.reduce((s, e) => s + e.weight, 0);
      let roll = Math.random() * totalW;
      let picked = CHEST_LOOT[0];
      for (const e of CHEST_LOOT) {
        roll -= e.weight;
        if (roll <= 0) { picked = e; break; }
      }
      const lines = [];
      for (const l of picked.table) {
        const n = U.randInt(l.min, l.max);
        if (n > 0) {
          EF.Player.addItem(l.id, n);
          lines.push(D.items[l.id].icon + ' ×' + n);
        }
      }
      EF.Systems.Ach.counters.chests = (EF.Systems.Ach.counters.chests || 0) + 1;
      EF.Util.Event.emit('chest', { n: EF.Systems.Ach.counters.chests });
      if (EF.UI) EF.UI.toast('📦 Найдено: ' + lines.join(' '), 3000);
      return true;
    }

    if (o.kind === 'note') {
      if (!readNotes[o.lore.id]) {
        readNotes[o.lore.id] = true;
        o.read = true;
        EF.Sfx.pickup();
        const cnt = Object.keys(readNotes).length;
        EF.Systems.Ach.counters.notes = cnt;
        EF.Util.Event.emit('note', { n: cnt });
        if (EF.UI) EF.UI.toast('📜 Найдена записка (' + cnt + '/' + LORE.length + ')', 2600);
      }
      EF.UI.showLore(o.lore);
      return true;
    }

    if (o.kind === 'shrine') {
      EF.UI.toggleShrine(true, shrineLv);
      return true;
    }
    return false;
  }

  function shrineState() { return shrineLv; }

  function buyShrine(up, game) {
    const lv = shrineLv[up.id] || 0;
    if (lv >= up.max) {
      if (EF.UI) EF.UI.toast('Максимум улучшено');
      return;
    }
    const cost = up.base + lv;
    if (EF.Player.count('trophy') < cost) {
      if (EF.UI) EF.UI.toast('Нужно реликвий: ' + cost + ' 👑');
      return;
    }
    EF.Player.removeItem('trophy', cost);
    shrineLv[up.id] = lv + 1;
    up.apply();
    EF.Sfx.levelup();
    EF.Particles.burst(EF.Player.P.x, EF.Player.P.y - 20, '#c060ff', 22);
    EF.Util.Event.emit('shrine', { id: up.id, level: lv + 1 });
    if (EF.UI) {
      EF.UI.toast(up.icon + ' ' + up.name + ' ур. ' + (lv + 1), 2600);
      EF.UI.toggleShrine(true, shrineLv);
    }
  }

  function drawChest(o) {
    /* drawing handled by renderer */
  }

  return { chests, notes, shrines, LORE, SHRINE_UPGRADES, generate, resetRunState, nearest, interact, shrineState, buyShrine };
})();
