/* ============================================================
   EMBERFALL v2 — systems: combat, quests, achievements, weather
   ============================================================ */
EF.Systems = (() => {
  const U = EF.Util;
  const C = EF.Config;
  const D = EF.Data;

  /* ==================== WEATHER ==================== */
  const Weather = {
    type: 'clear',
    t: 0,
    drops: [],

    reset() {
      this.type = 'clear';
      this.t = C.DAY_LEN * 0.5;
      this.drops = [];
    },

    update(dt, game) {
      this.t -= dt;
      if (this.t <= 0) {
        const roll = Math.random();
        this.type = roll < 0.55 ? 'clear' : (roll < 0.85 ? 'rain' : 'fog');
        this.t = U.rand(40, 90);
        if (this.type === 'rain' && EF.UI) EF.UI.toast('🌧️ Начинается дождь...', 2200);
        if (this.type === 'fog' && EF.UI) EF.UI.toast('🌫️ Опускается туман...', 2200);
      }
      if (this.type === 'rain') {
        if (this.drops.length < 90) {
          for (let i = 0; i < 4; i++) {
            this.drops.push({
              x: EF.Player.P.x + U.rand(-EF.Rend.viewW(), EF.Rend.viewW()) / 2,
              y: EF.Player.P.y + U.rand(-EF.Rend.viewH(), EF.Rend.viewH()) / 2,
              s: U.rand(380, 560),
            });
          }
        }
        for (const d of this.drops) {
          d.y += d.s * dt;
          d.x -= d.s * 0.25 * dt;
        }
        for (let i = this.drops.length - 1; i >= 0; i--) {
          if (this.drops[i].y > EF.Player.P.y + EF.Rend.viewH() / 2 + 20) this.drops.splice(i, 1);
        }
        /* rain quenches thirst slowly */
        EF.Player.P.thirst = U.clamp(EF.Player.P.thirst + dt * 0.5, 0, 100);
      }
    },
  };

  /* ==================== QUESTS ==================== */
  const Quest = {
    idx: 0,
    progress: 0,
    done: false,

    reset() { this.idx = 0; this.progress = 0; this.done = false; },

    current() { return D.quests[this.idx] || null; },

    add(n) {
      const q = this.current();
      if (!q) return;
      this.progress += n;
      if (this.progress >= q.count) this.complete();
      else if (EF.UI) EF.UI.refreshQuest();
    },

    checkCollect(id, n) {
      const q = this.current();
      if (!q) return;
      if (q.type === 'collect' && q.target === id) this.add(n);
    },

    checkKill(type) {
      const q = this.current();
      if (!q) return;
      if (q.type === 'kill' && (q.target === type || q.target === 'any')) this.add(1);
    },

    checkBuild(kind) {
      const q = this.current();
      if (!q) return;
      if (q.type === 'build' && q.target === kind) this.add(1);
    },

    checkDay(day) {
      const q = this.current();
      if (!q) return;
      if (q.type === 'survive') {
        this.progress = day;
        if (day >= q.count) this.complete();
        else if (EF.UI) EF.UI.refreshQuest();
      }
    },

    complete() {
      const q = this.current();
      if (!q) return;
      this.progress = q.count;
      EF.Sfx.quest();
      if (EF.UI) EF.UI.toast('✅ Квест: ' + q.title, 3000);

      const r = q.reward;
      EF.Player.addXp(r.xp || 0);
      if (r.items) {
        for (const id in r.items) EF.Player.addItem(id, r.items[id]);
      }
      if (EF.UI) EF.UI.refreshQuest();
      this.idx++;
      this.progress = 0;
      if (this.idx >= D.quests.length) {
        this.done = true;
        if (EF.UI) EF.UI.toast('🏆 Все задания выполнены!', 4000);
      }
    },

    snapshot() { return { idx: this.idx, progress: this.progress, done: this.done }; },
    restore(s) {
      if (!s) { this.reset(); return; }
      this.idx = s.idx || 0;
      this.progress = s.progress || 0;
      this.done = !!s.done;
    },
  };

  /* ==================== ACHIEVEMENTS ==================== */
  const Ach = {
    unlocked: {},
    counters: {},

    reset() { this.unlocked = {}; this.counters = {}; },

    restore(s) {
      this.unlocked = (s && s.unlocked) || {};
      this.counters = (s && s.counters) || {};
    },

    snapshot() { return { unlocked: this.unlocked, counters: this.counters }; },

    updateBuilt(n) { this.counters.builtCount = n; },
    updateTrophies(n) { this.counters.trophies = n; },

    listen() {
      U.Event.on('kill', (e) => this.check('kill', e));
      U.Event.on('collect', (e) => {
        this.counters.wood = e.id === 'wood' ? (this.counters.wood || 0) + e.n : this.counters.wood;
        this.check('collect', e);
      });
      U.Event.on('craft', (e) => this.check('craft', e));
      U.Event.on('build', (e) => this.check('build', e));
      U.Event.on('day', (e) => this.check('day', e));
      U.Event.on('level', (e) => this.check('level', e));
      U.Event.on('biome', (e) => this.check('biome', e));
      U.Event.on('chest', (e) => this.check('chest', e));
      U.Event.on('note', (e) => this.check('note', e));
    },

    check(ev, e) {
      const g = {
        kills: EF.Game ? EF.Game.snap().kills : 0,
        builtCount: this.counters.builtCount || 0,
        trophies: this.counters.trophies || 0,
        difficulty: EF.Game ? EF.Game.difficulty : 'normal',
      };
      for (const a of D.achievements) {
        if (this.unlocked[a.id] || a.ev !== ev) continue;
        if (a.check(e, g)) {
          this.unlocked[a.id] = true;
          EF.Sfx.achieve();
          if (EF.UI) EF.UI.toast(a.icon + ' Достижение: ' + a.title, 3000);
        }
      }
    },
  };

  /* ==================== COMBAT / ACTION ==================== */
  const Combat = {
    doAction() {
      const G = EF.Game;
      if (!G || G.screen !== 'game') return;
      const P = EF.Player.P;
      const wpn = EF.Player.weapon();
      if (P.attackCd > 0) return;
      P.attackCd = wpn.cd || C.PLAYER.attackCd;
      P.attackT = 0.22;

      /* ranged weapon */
      if (wpn.ranged) {
        if (EF.Player.count('arrow') <= 0) {
          if (EF.UI) EF.UI.toast('Нет стрел!');
          return;
        }
        EF.Player.removeItem('arrow', 1);
        EF.Mobs.projectiles.push({
          x: P.x + Math.cos(P.facing) * 20,
          y: P.y + Math.sin(P.facing) * 20,
          vx: Math.cos(P.facing) * 430,
          vy: Math.sin(P.facing) * 430,
          life: 1.6,
          dmg: wpn.dmg * P.dmgMul,
          from: 'player',
        });
        EF.Sfx.bow();
        if (EF.UI) EF.UI.refreshHotbar();
        return;
      }

      const range = wpn.range || C.PLAYER.attackRange;
      const fx = P.x + Math.cos(P.facing) * (range * 0.55);
      const fy = P.y + Math.sin(P.facing) * (range * 0.55);

      /* exploration objects: chests, notes, shrines */
      const point = EF.Exploration.nearest(P.x, P.y, 44);
      if (point && EF.Exploration.interact(point, G)) return;

      /* drink from pond */
      if (EF.World.inPond(P.x, P.y, 26)) {
        P.thirst = U.clamp(P.thirst + 35, 0, 100);
        EF.Sfx.drink();
        if (EF.UI) EF.UI.toast('Вы напились воды 💧');
        EF.Particles.burst(P.x, P.y, '#5eb4ff', 8);
        return;
      }

      /* refuel fire */
      const fire = EF.Build.refuelNearest(P.x, P.y);
      if (fire && EF.Player.count('wood') >= 2) {
        EF.Player.removeItem('wood', 2);
        fire.fuel = Math.min(fire.fuel + 40, 130);
        EF.Sfx.craft();
        if (EF.UI) EF.UI.toast('Костёр заправлен 🔥');
        if (EF.UI) EF.UI.refreshHotbar();
        return;
      }

      /* attack mobs */
      let hit = false;
      for (const m of EF.Mobs.list) {
        if (m.hp <= 0) continue;
        if (U.dist(fx, fy, m.x, m.y) < 36) {
          EF.Mobs.damage(m, Math.round(wpn.dmg * P.dmgMul), G);
          hit = true;
          break;
        }
      }
      if (hit) return;

      /* attack animals */
      const animal = EF.Animals.nearby(fx, fy, 30);
      if (animal) {
        animal.hp -= Math.max(1, wpn.dmg);
        animal.fleeT = 3;
        EF.Sfx.hit();
        EF.Particles.burst(animal.x, animal.y, '#b55', 5);
        return;
      }

      /* gather resources */
      const gather = (list, res, tool, sfx) => {
        const o = EF.World.nearby(list, fx, fy, 26);
        if (!o) return false;
        if (tool && EF.Player.equip.weapon !== tool) {
          if (EF.UI) EF.UI.toast('Нужен инструмент: ' + D.items[tool].name);
          return true;
        }
        o.hp--;
        o.shake = 0.18;
        const bonus = EF.Player.equip.weapon === 'axe_iron' || EF.Player.equip.weapon === 'pick_iron' ? 1 : 0;
        const n = 1 + (o.hp <= 0 ? bonus : 0);
        EF.Player.addItem(res, n);
        EF.Sfx[sfx]();
        EF.Particles.burst(o.x, o.y - 10, res === 'wood' ? '#8a5a2b' : res === 'iron_ore' ? '#a07050' : '#9aa0a8', 6);
        if (o.hp <= 0) {
          o.regrow = res === 'berry' || res === 'mushroom' ? 50 : 90;
          EF.Systems.Quest.checkCollect(res, n);
          if (res === 'stone' && o.iron) {
            const ore = 1 + bonus;
            EF.Player.addItem('iron_ore', ore);
            EF.Systems.Quest.checkCollect('iron_ore', ore);
          }
        }
        return true;
      };

      if (gather(EF.World.W.trees, 'wood', 'axe_stone', 'pickup')) return;
      if (gather(EF.World.W.rocks, 'stone', 'pick_stone', 'pickup')) return;
      if (gather(EF.World.W.bushes, 'berry', null, 'pickup')) return;
      if (gather(EF.World.W.mushrooms, 'mushroom', null, 'pickup')) return;
    },
  };

  return { Weather, Quest, Ach, Combat };
})();
