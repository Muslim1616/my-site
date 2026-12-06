/* ============================================================
   EMBERFALL v2 — UI: HUD, hotbar, inventory, craft, menus
   ============================================================ */
EF.UI = (() => {
  const U = EF.Util;
  const C = EF.Config;
  const D = EF.Data;

  const $ = (id) => document.getElementById(id);
  const el = {};
  let toastT = null;
  let hotbarBuilt = false;

  const SCREENS = ['intro', 'menu', 'how', 'ach', 'settings', 'credits', 'gameover', 'lore'];

  function init() {
    const ids = ['intro','menu','how','ach','settings','credits','gameover','hud','toast','lore',
      'barHp','barHunger','barThirst','barXp','lvlNum','dayPill','biomePill',
      'resWood','resStone','resFiber','resBerry','questTracker','minimap',
      'hotbar','btnAction','btnCraft','btnInv','btnPause',
      'invPanel','invGrid','invDetail','btnInvClose',
      'craftPanel','craftTitle','craftList','btnCraftClose',
      'pauseMenu','btnResume','btnSaveNow','btnPauseExit',
      'btnPlay','btnContinue','btnHow','btnAch','btnSettings','btnCredits',
      'btnHowBack','btnAchBack','btnSettingsBack','btnCreditsBack',
      'setSound','setShake','setDiff','menuBest','achList',
      'shrinePanel','shrineList','btnShrineClose',
      'loreTitle','loreText','btnLoreClose',
      'statsBox',
      'goDays','goKills','goScore','goBest','btnRetry','btnToMenu'];

    for (const id of ids) el[id] = $(id);
  }

  function show(e) { e.classList.remove('hidden'); }
  function hide(e) { e.classList.add('hidden'); }
  function showId(id) { show(el[id]); }
  function hideId(id) { hide(el[id]); }

  function hideAllScreens() {
    for (const s of SCREENS) hide(el[s]);
    hide(el.pauseMenu);
    hide(el.invPanel);
    hide(el.craftPanel);
    hide(el.hud);
  }

  function toast(msg, ms) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => el.toast.classList.remove('show'), ms || 1600);
  }

  /* ==================== HUD ==================== */
  function refreshHud(game) {
    const P = EF.Player.P;
    el.barHp.style.width = (P.hp / P.maxHp * 100) + '%';
    el.barHunger.style.width = P.hunger + '%';
    el.barThirst.style.width = P.thirst + '%';
    el.barXp.style.width = (P.xp / EF.Player.xpNeed() * 100) + '%';
    el.lvlNum.textContent = P.level;
    el.dayPill.textContent = (game.phase === 'day' ? '☀️' : '🌙') + ' День ' + game.day;
    el.biomePill.textContent = EF.World.biomeName(P.x, P.y);
    el.resWood.textContent = EF.Player.count('wood');
    el.resStone.textContent = EF.Player.count('stone');
    el.resFiber.textContent = EF.Player.count('fiber');
    el.resBerry.textContent = EF.Player.count('berry');
  }

  function refreshQuest() {
    const q = EF.Systems.Quest.current();
    if (!q) {
      el.questTracker.textContent = '🏆 Все задания выполнены';
      return;
    }
    const prog = Math.min(EF.Systems.Quest.progress, q.count);
    el.questTracker.textContent = '📜 ' + q.title + ' (' + prog + '/' + q.count + ')';
  }

  /* ==================== HOTBAR ==================== */
  function buildHotbar() {
    if (hotbarBuilt) return;
    hotbarBuilt = true;
    el.hotbar.innerHTML = '';
    for (let i = 0; i < 5; i++) {
      const slot = document.createElement('div');
      slot.className = 'slot';
      slot.dataset.idx = i;
      slot.innerHTML = '<span class="slot-icon"></span><span class="slot-qty"></span><span class="slot-key">' + (i + 1) + '</span>';
      slot.addEventListener('click', (e) => {
        e.preventDefault();
        EF.Sfx.ensure();
        EF.Player.useHotbar(i);
        refreshHotbar();
      });
      el.hotbar.appendChild(slot);
    }
  }

  function refreshHotbar() {
    buildHotbar();
    const P = EF.Player.P;
    const slots = el.hotbar.children;
    for (let i = 0; i < slots.length; i++) {
      const invIdx = P.hotbar[i];
      const iconEl = slots[i].querySelector('.slot-icon');
      const qtyEl = slots[i].querySelector('.slot-qty');
      const s = invIdx != null ? P.inv[invIdx] : null;
      if (s) {
        const def = D.items[s.id];
        iconEl.textContent = def.icon;
        qtyEl.textContent = (def.kind === 'mat' || s.qty > 1) ? s.qty : '';
        slots[i].title = def.name;
      } else {
        iconEl.textContent = '';
        qtyEl.textContent = '';
      }
      slots[i].classList.toggle('sel', P.sel === i);
    }
  }

  function assignHotbar(invIdx) {
    const P = EF.Player.P;
    const cur = P.hotbar.indexOf(invIdx);
    if (cur >= 0) {
      P.hotbar[cur] = null;
      P.hotbar[cur] = invIdx;
      refreshHotbar();
      return;
    }
    const free = P.hotbar.indexOf(null);
    const target = free >= 0 ? free : P.sel;
    P.hotbar[target] = invIdx;
    refreshHotbar();
  }

  /* ==================== INVENTORY ==================== */
  function toggleInventory(force) {
    const isHidden = el.invPanel.classList.contains('hidden');
    const want = force !== undefined ? force : isHidden;
    if (want) {
      renderInventory();
      show(el.invPanel);
    } else {
      hide(el.invPanel);
    }
  }

  function renderInventory() {
    const P = EF.Player.P;
    el.invGrid.innerHTML = '';
    for (let i = 0; i < EF.Player.INV_SIZE; i++) {
      const cell = document.createElement('div');
      cell.className = 'inv-cell';
      const s = P.inv[i];
      if (s) {
        const def = D.items[s.id];
        cell.innerHTML = '<span class="inv-icon">' + def.icon + '</span><span class="inv-qty">' + (s.qty > 1 ? s.qty : '') + '</span>';
        cell.addEventListener('click', () => {
          EF.Sfx.ensure();
          showInvDetail(i);
        });
      }
      el.invGrid.appendChild(cell);
    }
    el.invDetail.innerHTML = '<span class="inv-hint">Выберите предмет: использовать / надеть / закрепить.</span>';
  }

  function showInvDetail(i) {
    const P = EF.Player.P;
    const s = P.inv[i];
    if (!s) return;
    const def = D.items[s.id];
    const w = EF.Player.weapon();

    const equipped = P.equip.weapon === s.id || P.equip.armor === s.id;
    const inHotbar = P.hotbar.includes(i);
    const hasTool = def.tool;

    el.invDetail.innerHTML =
      '<div class="inv-head">' + def.icon + ' <b>' + def.name + '</b> ×' + s.qty + '</div>' +
      '<div class="inv-desc">' + (def.desc || '') + '</div>' +
      '<div class="inv-stats">' +
        (def.dmg ? '<span>⚔️ Урон: ' + def.dmg + '</span>' : '') +
        (def.armor ? '<span>🛡️ Защита: ' + Math.round(def.armor * 100) + '%</span>' : '') +
        (def.food ? '<span>🍗 +' + def.food + '</span>' : '') +
        (def.thirst ? '<span>💧 +' + def.thirst + '</span>' : '') +
      '</div>' +
      '<div class="inv-actions">' +
        '<button data-a="use">' + (def.kind === 'food' || def.kind === 'drink' || s.id === 'medkit' || s.id === 'waterskin' ? 'Использовать' : hasTool || def.kind === 'weapon' ? (equipped ? 'Убрать' : 'Взять') : def.kind === 'armor' ? (equipped ? 'Снять' : 'Надеть') : def.kind === 'build' ? 'Построить' : 'Применить') + '</button>' +
        '<button data-a="hotbar">' + (inHotbar ? 'Снять с панели' : 'На панель') + '</button>' +
        '<button data-a="drop" class="danger">Выбросить</button>' +
      '</div>';

    el.invDetail.querySelectorAll('button').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.preventDefault();
        EF.Sfx.click();
        const a = b.dataset.a;
        if (a === 'use') EF.Player.useInvSlot(i);
        if (a === 'hotbar') assignHotbar(i);
        if (a === 'drop') {
          const removed = P.inv[i];
          P.inv[i] = null;
          const hi = P.hotbar.indexOf(i);
          if (hi >= 0) P.hotbar[hi] = null;
          if (EF.UI) EF.UI.toast('Выброшено: ' + def.name);
        }
        renderInventory();
        refreshHotbar();
      });
    });
  }

  /* ==================== CRAFT ==================== */
  function toggleCraft(force) {
    const isHidden = el.craftPanel.classList.contains('hidden');
    const want = force !== undefined ? force : isHidden;
    if (want) {
      renderCraft();
      show(el.craftPanel);
    } else {
      hide(el.craftPanel);
    }
  }

  function renderCraft() {
    const P = EF.Player.P;
    const st = EF.Build.nearbyStation(P.x, P.y);
    const stationName = st.forge ? '🏭 Горн' : st.workbench ? '🛠️ Верстак' : st.campfire ? '🔥 Костёр' : '✋ Руки';

    el.craftTitle.textContent = 'Крафт — ' + stationName;
    el.craftList.innerHTML = '';

    const available = st.forge ? ['hand', 'workbench', 'forge'] : st.workbench ? ['hand', 'workbench'] : st.campfire ? ['hand', 'campfire'] : ['hand'];

    for (const r of D.recipes) {
      if (available.indexOf(r.station) < 0) continue;
      const out = D.items[r.out];
      const can = Object.keys(r.cost).every((k) => EF.Player.count(k) >= r.cost[k]);

      const row = document.createElement('div');
      row.className = 'craft-item' + (can ? '' : ' cant');
      const costStr = Object.keys(r.cost)
        .map((k) => D.items[k].icon + ' ' + r.cost[k])
        .join(' · ');
      row.innerHTML =
        '<div class="craft-icon">' + out.icon + '</div>' +
        '<div class="craft-info"><b>' + out.name + (r.qty > 1 ? ' ×' + r.qty : '') + '</b>' +
        '<small>' + costStr + ' — ' + (out.desc || '') + '</small></div>';

      const btn = document.createElement('button');
      btn.className = 'btn small-craft';
      btn.textContent = 'СОЗДАТЬ';
      btn.disabled = !can;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        if (!can) return;
        craft(r);
      });
      row.appendChild(btn);
      el.craftList.appendChild(row);
    }
  }

  function craft(r) {
    for (const k in r.cost) EF.Player.removeItem(k, r.cost[k]);
    EF.Player.addItem(r.out, r.qty);
    if (r.give) {
      for (const k in r.give) EF.Player.addItem(k, r.give[k]);
    }
    EF.Sfx.craft();
    EF.Util.Event.emit('craft', { id: r.out });
    if (EF.UI) EF.UI.toast('Создано: ' + D.items[r.out].name);
    renderCraft();
    refreshHotbar();
  }

  /* ==================== ACHIEVEMENTS ==================== */
  function renderAch() {
    el.achList.innerHTML = '';
    for (const a of D.achievements) {
      const got = EF.Systems.Ach.unlocked[a.id];
      const row = document.createElement('div');
      row.className = 'ach-row' + (got ? ' got' : '');
      row.innerHTML = '<span class="ach-icon">' + (got ? a.icon : '🔒') + '</span>' +
        '<span class="ach-text"><b>' + a.title + '</b><small>' + a.desc + '</small></span>';
      el.achList.appendChild(row);
    }
  }

  /* ==================== SHRINE ==================== */
  function toggleShrine(force, lv) {
    const isHidden = el.shrinePanel.classList.contains('hidden');
    const want = force !== undefined ? force : isHidden;
    if (want) {
      renderShrine(lv || EF.Exploration.shrineState());
      show(el.shrinePanel);
    } else {
      hide(el.shrinePanel);
    }
  }

  function renderShrine(lv) {
    el.shrineList.innerHTML = '';
    const trophies = EF.Player.count('trophy');
    const head = document.createElement('p');
    head.className = 'shrine-head';
    head.innerHTML = 'Реликвии: 👑 ×' + trophies + ' — алтарь принимает их в плату за силу.';
    el.shrineList.appendChild(head);

    for (const up of EF.Exploration.SHRINE_UPGRADES) {
      const cur = lv[up.id] || 0;
      const maxed = cur >= up.max;
      const cost = up.base + cur;
      const can = !maxed && trophies >= cost;

      const row = document.createElement('div');
      row.className = 'craft-item' + (can ? '' : ' cant');
      row.innerHTML =
        '<div class="craft-icon">' + up.icon + '</div>' +
        '<div class="craft-info"><b>' + up.name + ' · ' + cur + '/' + up.max + '</b>' +
        '<small>' + up.desc + (maxed ? ' — максимум' : ' — цена: 👑 ×' + cost) + '</small></div>';

      const btn = document.createElement('button');
      btn.className = 'btn small-craft';
      btn.textContent = maxed ? 'MAX' : 'ВЛОЖИТЬ';
      btn.disabled = !can;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        if (!can) return;
        EF.Exploration.buyShrine(up, EF.Game);
      });
      row.appendChild(btn);
      el.shrineList.appendChild(row);
    }
  }

  /* ==================== LORE ==================== */
  function showLore(lore) {
    el.loreTitle.textContent = '📜 ' + lore.title;
    el.loreText.textContent = lore.text;
    show(el.lore);
  }

  function closeLore() { hide(el.lore); }

  /* ==================== PAUSE ==================== */
  function togglePause(force) {
    const G = EF.Game;
    if (!G) return;
    const isHidden = el.pauseMenu.classList.contains('hidden');
    const want = force !== undefined ? force : isHidden;
    if (want && G.screen === 'game') {
      G.screen = 'pause';
      if (el.statsBox) {
        const P = EF.Player.P;
        const c = (EF.Systems && EF.Systems.Ach && EF.Systems.Ach.counters) || {};
        el.statsBox.innerHTML =
          '⚔️ Убийства: ' + G.kills + ' · 👑 Жнецы: ' + G.reapersDown +
          '<br>📦 Сундуков: ' + (c.chests || 0) + ' · 📜 Записок: ' + (c.notes || 0) +
          '<br>🔋 Уровень: ' + P.level + ' · ❤️ ' + Math.ceil(P.hp) + '/' + P.maxHp;
      }
      show(el.pauseMenu);
    } else if (!want && G.screen === 'pause') {
      G.screen = 'game';
      hide(el.pauseMenu);
    }
  }

  return {
    init, toast, refreshHud, refreshQuest, refreshHotbar, buildHotbar,
    toggleInventory, toggleCraft, togglePause, toggleShrine,
    showLore, closeLore,
    renderAch, renderCraft, renderInventory, assignHotbar,
    showId, hideId, hideAllScreens, el,
  };
})();
