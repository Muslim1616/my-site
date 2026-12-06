/* ============================================================
   EMBERFALL v2 — main: game state machine, loop, flow
   ============================================================ */
EF.Game = (() => {
  const U = EF.Util;
  const C = EF.Config;
  const D = EF.Data;

  const G = {
    screen: 'intro',
    day: 1,
    phase: 'day',
    phaseT: C.DAY_LEN,
    kills: 0,
    builtCount: 0,
    reapersDown: 0,
    difficulty: 'normal',
    weather: 'clear',
    bossAlive: false,
    saveT: 20,
    started: false,
  };

  let last = 0;
  let settings = { sound: true, volume: 0.7, shake: true, difficulty: 'normal' };

  /* ---------------- bootstrap ---------------- */
  function boot() {
    settings = EF.Save.loadSettings();
    G.difficulty = settings.difficulty;
    applySettings();

    EF.Rend.init();
    EF.UI.init();
    EF.Minimap.init();
    EF.Systems.Ach.listen();

    EF.Input.initJoystick(document.getElementById('joystickZone'));
    EF.Input.bindAction(() => EF.Systems.Combat.doAction());
    EF.Input.bindHotbar((i) => { EF.Player.useHotbar(i); EF.UI.refreshHotbar(); });
    EF.Input.bindInteract(() => EF.UI.toggleCraft());

    bindMenuButtons();
    bindGameButtons();

    updateMenuBest();
    EF.UI.showId('intro');
    G.screen = 'intro';

    last = performance.now();
    requestAnimationFrame(loop);
  }

  function applySettings() {
    EF.Sfx.state.on = settings.sound;
    EF.Sfx.setVolume(settings.volume);
    G.difficulty = settings.difficulty;
    EF.Save.saveSettings(settings);
  }

  function updateMenuBest() {
    const b = EF.Save.best();
    const el = document.getElementById('menuBest');
    el.textContent = b ? '🏆 Лучший счёт: ' + b : '';
  }

  /* ---------------- flow ---------------- */
  function newGame() {
    EF.Sfx.ensure();
    EF.Save.clear();
    startRun(Math.floor(Math.random() * 1e9));
    EF.UI.toast('Соберите ресурсы до наступления ночи!', 2800);
  }

  function continueGame() {
    EF.Sfx.ensure();
    const save = EF.Save.read();
    if (!save) { newGame(); return; }
    startRun(save.seed);
    restoreFrom(save);
    EF.UI.toast('Игра загружена. День ' + G.day, 2400);
  }

  function startRun(seed) {
    G.day = 1;
    G.phase = 'day';
    G.phaseT = C.DAY_LEN;
    G.kills = 0;
    G.builtCount = 0;
    G.reapersDown = 0;
    G.bossAlive = false;
    G.weather = 'clear';
    G.started = true;
    G.saveT = 20;

    EF.World.generate(seed);
    EF.Exploration.generate();
    EF.Exploration.resetRunState();
    EF.Player.reset();
    EF.Mobs.reset();
    EF.Animals.reset();
    EF.Build.reset();
    EF.Particles.reset();
    EF.Systems.Weather.reset();
    EF.Systems.Quest.reset();
    EF.Systems.Ach.reset();
    G.hints = {};
    G.daily = { kills: 0, gathered: 0 };

    EF.Rend.snapTo(EF.Player.P.x, EF.Player.P.y);

    EF.UI.hideAllScreens();
    EF.UI.showId('hud');
    EF.UI.buildHotbar();
    EF.UI.refreshHotbar();
    EF.UI.refreshQuest();
    G.screen = 'game';
  }

  function restoreFrom(save) {
    const P = EF.Player.P;
    const p = save.player;
    P.x = p.x; P.y = p.y;
    P.hp = p.hp; P.maxHp = p.maxHp;
    P.hunger = p.hunger; P.thirst = p.thirst;
    P.xp = p.xp; P.level = p.level;
    P.dmgMul = p.dmgMul || 1;
    P.equip = p.equip || { weapon: 'axe_stone', armor: null };
    P.inv = p.inv || [];
    while (P.inv.length < EF.Player.INV_SIZE) P.inv.push(null);
    P.hotbar = p.hotbar || [0, null, null, null, null];
    P.sel = p.sel || 0;

    G.day = save.day || 1;
    G.kills = save.kills || 0;
    G.builtCount = save.builtCount || 0;
    G.reapersDown = save.reapersDown || 0;
    G.phase = save.phase || 'day';
    G.phaseT = save.phaseT || (G.phase === 'day' ? C.DAY_LEN : C.NIGHT_LEN);
    G.weather = save.weather || 'clear';
    G.bossAlive = !!save.bossAlive;

    EF.Systems.Quest.restore(save.quests);
    EF.Systems.Ach.restore(save.achievements);
    EF.Build.restore(save.buildings);
    EF.Systems.Weather.type = G.weather;
    EF.Systems.Weather.t = 30;
    EF.Systems.Weather.drops = [];

    EF.Rend.snapTo(P.x, P.y);
    EF.UI.refreshHotbar();
    EF.UI.refreshQuest();
  }

  function snapshot() {
    const P = EF.Player.P;
    return {
      version: 2,
      seed: EF.World.W.seed,
      day: G.day,
      phase: G.phase,
      phaseT: G.phaseT,
      kills: G.kills,
      builtCount: G.builtCount,
      reapersDown: G.reapersDown,
      bossAlive: G.bossAlive,
      weather: G.weather,
      player: {
        x: P.x, y: P.y,
        hp: P.hp, maxHp: P.maxHp,
        hunger: P.hunger, thirst: P.thirst,
        xp: P.xp, level: P.level,
        dmgMul: P.dmgMul,
        equip: P.equip,
        inv: P.inv,
        hotbar: P.hotbar,
        sel: P.sel,
      },
      buildings: EF.Build.list,
      quests: EF.Systems.Quest.snapshot(),
      achievements: EF.Systems.Ach.snapshot(),
    };
  }

  function saveNow(silent) {
    if (!G.started) return;
    const ok = EF.Save.write(snapshot());
    if (!silent) EF.UI.toast(ok ? '💾 Игра сохранена' : 'Ошибка сохранения');
  }

  function onBuilt(kind) {
    G.builtCount++;
    EF.Systems.Ach.updateBuilt(G.builtCount);
    EF.Systems.Quest.checkBuild(kind);
    EF.Util.Event.emit('build', { kind });
  }

  function score() {
    return (G.day - 1) * 120 + G.kills * 15 + G.reapersDown * 400 + EF.Player.P.level * 40;
  }

  function gameOver() {
    G.screen = 'over';
    EF.Sfx.die();
    EF.Save.clear();

    const s = score();
    const best = EF.Save.best();
    document.getElementById('goDays').textContent = G.day;
    document.getElementById('goKills').textContent = G.kills;
    document.getElementById('goScore').textContent = s;
    if (s > best) {
      EF.Save.setBest(s);
      document.getElementById('goBest').textContent = '🏆 Новый рекорд!';
    } else {
      document.getElementById('goBest').textContent = best ? '🏆 Лучший счёт: ' + best : '';
    }

    EF.UI.hideAllScreens();
    EF.UI.showId('gameover');
  }

  function toMenu() {
    G.screen = 'menu';
    G.started = false;
    EF.UI.hideAllScreens();
    EF.UI.showId('menu');
    updateMenuBest();
  }

  /* ---------------- update ---------------- */
  function update(dt) {
    /* day/night */
    G.phaseT -= dt;
    if (G.phaseT <= 0) {
      if (G.phase === 'day') {
        G.phase = 'night';
        G.phaseT = C.NIGHT_LEN;
        EF.Sfx.night();
        EF.UI.toast('🌙 Наступает ночь...', 2400);
      } else {
        G.phase = 'day';
        G.phaseT = C.DAY_LEN;
        G.day++;
        EF.Sfx.day();
        const d = G.daily || { kills: 0, gathered: 0 };
        EF.UI.toast('☀️ День ' + G.day + ' — ночью убито ' + d.kills, 3000);
        G.daily = { kills: 0, gathered: 0 };
        EF.Util.Event.emit('day', { day: G.day });
        EF.Systems.Quest.checkDay(G.day);
        if (G.day % 5 === 0) {
          setTimeout(() => EF.UI.toast('⚠️ Этой ночью придёт Жнец. Готовься!', 4000), 3200);
        }
      }
    }

    EF.Input.moveVec();
    updatePlayer(dt);
    EF.World.regrowTick(dt);
    EF.Build.update(dt, G);
    EF.Mobs.spawnTick(dt, G);
    EF.Mobs.update(dt, G);
    EF.Animals.spawnTick(dt, G);
    EF.Animals.update(dt, G);
    EF.Systems.Weather.update(dt, G);
    EF.Particles.update(dt);
    EF.Sfx.updateMusic(dt, G.phase);

    /* biome events */
    const biome = EF.World.biomeAt(EF.Player.P.x, EF.Player.P.y);
    if (biome !== G.lastBiome) {
      G.lastBiome = biome;
      EF.Util.Event.emit('biome', { biome });
    }

    /* auto-save */
    G.saveT -= dt;
    if (G.saveT <= 0) {
      G.saveT = 30;
      saveNow(true);
    }

    updateHints();

    EF.Rend.centerOn(EF.Player.P.x, EF.Player.P.y, dt);
    EF.UI.refreshHud(G);
    EF.Minimap.draw();

    if (EF.Player.P.hp <= 0) gameOver();
  }

  /* ---------------- contextual hints ---------------- */
  function updateHints() {
    const P = EF.Player.P;
    const hint = (id, msg) => {
      if (G.hints[id]) return;
      G.hints[id] = true;
      EF.UI.toast(msg, 3500);
    };

    if (G.phase === 'night' && EF.Mobs.list.length > 0) hint('night', '🧟 Зомби идут к свету. Проверьте костёр!');
    if (P.hunger < 30) hint('hunger', '🍗 Вы голодаете! Съешьте ягоды или жаркое');
    if (P.thirst < 30) hint('thirst', '💧 Жажда! Подойдите к воде и нажмите ⚔️');
    if (EF.Player.count('iron_ore') > 0 && !EF.Build.list.some((b) => b.kind === 'forge')) {
      hint('ore', '🏭 Руда есть — постройте горн для плавки');
    }
    if (EF.Player.count('trophy') > 0) hint('trophy', '👑 Реликвия Жнеца! Найдите алтарь (розовый)');
  }

  function updatePlayer(dt) {
    const P = EF.Player.P;
    const mv = EF.Input.moveVec();
    const diff = C.DIFFICULTY[G.difficulty];

    P.moving = mv.mag > 0.08 ? 1 : 0;
    if (mv.mag > 0.05) P.facing = Math.atan2(mv.y, mv.x);

    const spd = C.PLAYER.speed * (P.speedMul || 1);
    let nx = P.x + mv.x * spd * dt;
    let ny = P.y + mv.y * spd * dt;

    /* collisions */
    const solid = [];
    for (const t of EF.World.W.trees) if (t.hp > 0) solid.push(t);
    for (const r of EF.World.W.rocks) if (r.hp > 0) solid.push(r);
    for (const b of EF.Build.list) solid.push({ x: b.x, y: b.y, r: b.r });
    for (const p of EF.World.W.ponds) solid.push({ x: p.x, y: p.y, r: p.r - 8 });

    for (const o of solid) {
      const d = U.dist(nx, ny, o.x, o.y);
      const min = C.PLAYER.radius + (o.r || 14);
      if (d < min && d > 0.001) {
        const push = min - d;
        nx += (nx - o.x) / d * push;
        ny += (ny - o.y) / d * push;
      }
    }
    P.x = U.clamp(nx, 20, C.WORLD - 20);
    P.y = U.clamp(ny, 20, C.WORLD - 20);

    P.attackCd = Math.max(0, P.attackCd - dt);
    P.attackT = Math.max(0, P.attackT - dt);
    P.hurtT = Math.max(0, P.hurtT - dt);

    /* stats drain */
    P.hunger = U.clamp(P.hunger - dt * 0.55 * diff.drain * (1 - (P.foodResist || 0)), 0, 100);
    P.thirst = U.clamp(P.thirst - dt * 0.7 * diff.drain, 0, 100);
    const cold = EF.World.biomeAt(P.x, P.y) === 'snow';
    if (cold) P.hunger = U.clamp(P.hunger - dt * 0.35 * diff.drain, 0, 100);

    if (EF.Build.nearFireHeal(P.x, P.y) && P.hp < P.maxHp) {
      P.hp = U.clamp(P.hp + dt * 2.4, 0, P.maxHp);
    }
    if (P.hunger <= 0 || P.thirst <= 0) P.hp -= dt * 3.5 * diff.drain;

    /* footsteps */
    P.stepT -= dt;
    if (P.moving && P.stepT <= 0) {
      P.stepT = 0.32;
      EF.Sfx.step();
    }
  }

  /* ---------------- loop ---------------- */
  function loop(ts) {
    requestAnimationFrame(loop);
    const dt = Math.min((ts - last) / 1000, 0.05);
    last = ts;

    if (G.screen === 'game') {
      update(dt);
      EF.Rend.draw(G);
    } else if (G.screen === 'pause') {
      EF.Rend.draw(G);
    } else {
      EF.Rend.drawMenuBg();
    }
  }

  /* ---------------- bindings ---------------- */
  function bindTap(el, fn) {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      EF.Sfx.ensure();
      fn();
    });
  }

  function bindMenuButtons() {
    const q = (id) => document.getElementById(id);

    /* intro */
    q('intro').addEventListener('click', () => {
      if (G.screen !== 'intro') return;
      EF.Sfx.ensure();
      EF.Sfx.click();
      G.screen = 'menu';
      EF.UI.hideId('intro');
      EF.UI.showId('menu');
    });

    bindTap(q('btnPlay'), () => { EF.Sfx.click(); newGame(); });
    bindTap(q('btnContinue'), () => { EF.Sfx.click(); continueGame(); });
    bindTap(q('btnHow'), () => { EF.Sfx.click(); EF.UI.showId('how'); });
    bindTap(q('btnHowBack'), () => { EF.Sfx.click(); EF.UI.hideId('how'); });
    bindTap(q('btnAch'), () => { EF.Sfx.click(); EF.UI.renderAch(); EF.UI.showId('ach'); });
    bindTap(q('btnAchBack'), () => { EF.Sfx.click(); EF.UI.hideId('ach'); });
    bindTap(q('btnSettings'), () => { EF.Sfx.click(); EF.UI.showId('settings'); syncSettingsUi(); });
    bindTap(q('btnSettingsBack'), () => { EF.Sfx.click(); EF.UI.hideId('settings'); });
    bindTap(q('btnCredits'), () => { EF.Sfx.click(); EF.UI.showId('credits'); });
    bindTap(q('btnCreditsBack'), () => { EF.Sfx.click(); EF.UI.hideId('credits'); });

    /* settings */
    bindTap(q('setSound'), () => {
      settings.sound = !settings.sound;
      applySettings();
      syncSettingsUi();
      EF.Sfx.click();
    });
    bindTap(q('setShake'), () => {
      settings.shake = !settings.shake;
      applySettings();
      syncSettingsUi();
    });
    for (const d of ['easy', 'normal', 'hard']) {
      bindTap(q('setDiff' + d.charAt(0).toUpperCase() + d.slice(1)), () => {
        settings.difficulty = d;
        applySettings();
        syncSettingsUi();
        EF.Sfx.click();
      });
    }

    /* gameover */
    bindTap(q('btnRetry'), () => { EF.Sfx.click(); newGame(); });
    bindTap(q('btnToMenu'), () => { EF.Sfx.click(); toMenu(); });

    if (!EF.Save.hasSave()) q('btnContinue').classList.add('disabled');
  }

  function syncSettingsUi() {
    const q = (id) => document.getElementById(id);
    q('setSound').textContent = 'ЗВУК: ' + (settings.sound ? 'ВКЛ' : 'ВЫКЛ');
    q('setShake').textContent = 'ТРЯСКА: ' + (settings.shake ? 'ВКЛ' : 'ВЫКЛ');
    q('setDiffEasy').classList.toggle('active', settings.difficulty === 'easy');
    q('setDiffNormal').classList.toggle('active', settings.difficulty === 'normal');
    q('setDiffHard').classList.toggle('active', settings.difficulty === 'hard');
  }

  function bindGameButtons() {
    const q = (id) => document.getElementById(id);

    bindTap(q('btnAction'), () => EF.Systems.Combat.doAction());
    bindTap(q('btnCraft'), () => { EF.Sfx.click(); EF.UI.toggleCraft(); });
    bindTap(q('btnInv'), () => { EF.Sfx.click(); EF.UI.toggleInventory(); });
    bindTap(q('btnPause'), () => { EF.Sfx.click(); EF.UI.togglePause(); });
    bindTap(q('btnCraftClose'), () => { EF.Sfx.click(); EF.UI.toggleCraft(false); });
    bindTap(q('btnInvClose'), () => { EF.Sfx.click(); EF.UI.toggleInventory(false); });
    bindTap(q('btnShrineClose'), () => { EF.Sfx.click(); EF.UI.toggleShrine(false); });
    bindTap(q('btnLoreClose'), () => { EF.Sfx.click(); EF.UI.closeLore(); });
    bindTap(q('btnResume'), () => { EF.Sfx.click(); EF.UI.togglePause(false); });
    bindTap(q('btnSaveNow'), () => { EF.Sfx.click(); saveNow(false); });
    bindTap(q('btnPauseExit'), () => {
      EF.Sfx.click();
      saveNow(true);
      EF.UI.togglePause(false);
      toMenu();
    });
  }

  return {
    boot, update, loop,
    newGame, continueGame, snapshot,
    get screen() { return G.screen; },
    set screen(v) { G.screen = v; },
    get day() { return G.day; },
    get phase() { return G.phase; },
    get phaseT() { return G.phaseT; },
    get difficulty() { return G.difficulty; },
    get weather() { return G.weather; },
    snap: () => ({ kills: G.kills, day: G.day, reapersDown: G.reapersDown }),
    onBuilt,
    saveNow,
    state: () => G.screen,
  };
})();

window.addEventListener('load', () => EF.Game.boot());
