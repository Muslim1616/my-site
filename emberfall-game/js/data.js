/* ============================================================
   EMBERFALL v2 — game data: items, recipes, enemies, quests...
   ============================================================ */
EF.Data = (() => {

  /* ==================== ITEMS ==================== */
  /* kind: mat | food | drink | tool | weapon | armor | build | special */
  const items = {
    /* --- materials --- */
    wood:       { name: 'Дерево',      kind: 'mat', icon: '🪵', desc: 'Основной строительный ресурс.' },
    stone:      { name: 'Камень',      kind: 'mat', icon: '🪨', desc: 'Добывается киркой из валунов.' },
    fiber:      { name: 'Волокно',     kind: 'mat', icon: '🌾', desc: 'Рвётся из кустов и травы. Вереня и факелы.' },
    flint:      { name: 'Кремень',     kind: 'mat', icon: '⛏️', desc: 'Острый скол камня для инструментов.' },
    iron_ore:   { name: 'Руда',        kind: 'mat', icon: '🟤', desc: 'Сырое железо. Нужна плавка.' },
    iron:       { name: 'Железо',      kind: 'mat', icon: '🔗', desc: 'Слиток прочного металла.' },
    coal:       { name: 'Уголь',       kind: 'mat', icon: '⚫', desc: 'Горючее топливо для плавки.' },
    hide:       { name: 'Шкура',       kind: 'mat', icon: '🟫', desc: 'Снята с животного. Броня и верёвки.' },
    rope:       { name: 'Верёвка',     kind: 'mat', icon: '🪢', desc: 'Скрученное волокно.' },

    /* --- food --- */
    berry:      { name: 'Ягоды',       kind: 'food', icon: '🍒', food: 22, hp: 2,  desc: 'Восполняет голод.' },
    mushroom:   { name: 'Гриб',        kind: 'food', icon: '🍄', food: 14, hp: -4, desc: 'Сытно, но слегка токсично.' },
    raw_meat:   { name: 'Сырое мясо',  kind: 'food', icon: '🥩', food: 16, hp: -6, desc: 'Лучше приготовить на костре.' },
    cooked_meat:{ name: 'Жаркое',      kind: 'food', icon: '🍖', food: 42, hp: 8,  desc: 'Сытная еда, готовится на костре.' },
    stew:       { name: 'Похлёбка',    kind: 'food', icon: '🍲', food: 40, thirst: 25, hp: 12, desc: 'Настоящий праздник живота.' },

    /* --- drinks --- */
    waterskin:      { name: 'Фляга (пустая)', kind: 'special', icon: '🫙', desc: 'Можно наполнить у воды.' },
    waterskin_full: { name: 'Фляга (вода)',   kind: 'drink', icon: '🧴', thirst: 40, desc: 'Питьё в дорогу.' },

    /* --- tools --- */
    axe_stone:  { name: 'Каменный топор', kind: 'tool', icon: '🪓', dmg: 1,  range: 58, cd: 0.42, tier: 1, tool: 'axe',  desc: 'Рубит деревья.' },
    axe_iron:   { name: 'Железный топор', kind: 'tool', icon: '🪓', dmg: 2,  range: 62, cd: 0.36, tier: 2, tool: 'axe',  desc: 'Валит деревья вдвое быстрее.' },
    pick_stone: { name: 'Каменная кирка', kind: 'tool', icon: '⛏️', dmg: 1,  range: 56, cd: 0.45, tier: 1, tool: 'pick', desc: 'Дробит камни и руду.' },
    pick_iron:  { name: 'Железная кирка', kind: 'tool', icon: '⛏️', dmg: 2,  range: 60, cd: 0.38, tier: 2, tool: 'pick', desc: 'Быстро добывает руду.' },

    /* --- weapons --- */
    spear:      { name: 'Копьё',        kind: 'weapon', icon: '🔻', dmg: 2, range: 78, cd: 0.55, desc: 'Дальний размах, средний урон.' },
    sword_iron: { name: 'Железный меч', kind: 'weapon', icon: '🗡️', dmg: 4, range: 66, cd: 0.34, desc: 'Быстрый и смертоносный.' },
    bow:        { name: 'Лук',          kind: 'weapon', icon: '🏹', dmg: 2, range: 0,  cd: 0.8,  ranged: true, desc: 'Стреляет стрелами. Нужны стрелы в инвентаре.' },
    arrow:      { name: 'Стрела',       kind: 'mat',    icon: '➶',  desc: 'Боеприпас для лука.' },

    /* --- armor --- */
    armor_leather: { name: 'Кожаная броня', kind: 'armor', icon: '🥋', armor: 0.25, desc: 'Снижает урон на 25%.' },
    armor_iron:    { name: 'Железная броня', kind: 'armor', icon: '🛡️', armor: 0.45, desc: 'Снижает урон на 45%.' },

    /* --- build kits --- */
    kit_fire:      { name: 'Костёр',        kind: 'build', icon: '🔥', build: 'fire',      cost: { wood: 5, stone: 3 },              desc: 'Свет, тепло, готовка. Отпугивает тьму.' },
    kit_torch:     { name: 'Факел',         kind: 'build', icon: '🕯️', build: 'torch',     cost: { wood: 2, fiber: 2 },              desc: 'Маленький круг света.' },
    kit_workbench: { name: 'Верстак',       kind: 'build', icon: '🛠️', build: 'workbench', cost: { wood: 8, stone: 4, rope: 2 },     desc: 'Открывает сложные рецепты рядом.' },
    kit_wall:      { name: 'Стена',         kind: 'build', icon: '🧱', build: 'wall',      cost: { wood: 4 },                        desc: 'Барьер. Зомби ломают его со временем.' },
    kit_spike:     { name: 'Шипы',          kind: 'build', icon: '⚡', build: 'spike',     cost: { wood: 3, flint: 2 },              desc: 'Ранит всё, что на неё наступит.' },
    kit_forge:     { name: 'Горн',          kind: 'build', icon: '🏭', build: 'forge',     cost: { stone: 12, coal: 2, wood: 4 },    desc: 'Плавит руду в железо.' },

    /* --- special --- */
    trophy:  { name: 'Реликвия Жнеца', kind: 'special', icon: '👑', desc: 'Доказательство победы над ночным кошмаром.' },
    medkit:  { name: 'Бинты',          kind: 'special', icon: '🩹', heal: 30, desc: 'Лечит раны. Использовать из инвентаря.' },
  };

  /* ==================== RECIPES ==================== */
  /* station: hand | workbench | campfire | forge */
  const recipes = [
    { id: 'r_rope',       out: 'rope',       qty: 1, station: 'hand',      cost: { fiber: 3 } },
    { id: 'r_torch_kit',  out: 'kit_torch',  qty: 1, station: 'hand',      cost: { wood: 2, fiber: 2 } },
    { id: 'r_fire_kit',   out: 'kit_fire',   qty: 1, station: 'hand',      cost: { wood: 5, stone: 3 } },
    { id: 'r_spike_kit',  out: 'kit_spike',  qty: 1, station: 'hand',      cost: { wood: 3, flint: 2 } },
    { id: 'r_axe',        out: 'axe_stone',  qty: 1, station: 'hand',      cost: { wood: 3, stone: 2, rope: 1 } },
    { id: 'r_pick',       out: 'pick_stone', qty: 1, station: 'hand',      cost: { wood: 3, stone: 3, rope: 1 } },
    { id: 'r_spear',      out: 'spear',      qty: 1, station: 'hand',      cost: { wood: 4, flint: 2, rope: 1 } },
    { id: 'r_bandage',    out: 'medkit',     qty: 1, station: 'hand',      cost: { fiber: 4, hide: 1 } },
    { id: 'r_waterskin',  out: 'waterskin',  qty: 1, station: 'hand',      cost: { hide: 2, rope: 1 } },

    { id: 'r_workbench',  out: 'kit_workbench', qty: 1, station: 'hand',   cost: { wood: 8, stone: 4, rope: 2 } },
    { id: 'r_wall_kit',   out: 'kit_wall',   qty: 2, station: 'workbench', cost: { wood: 8 } },
    { id: 'r_forge_kit',  out: 'kit_forge',  qty: 1, station: 'workbench', cost: { stone: 12, coal: 2, wood: 4 } },
    { id: 'r_bow',        out: 'bow',        qty: 1, station: 'workbench', cost: { wood: 5, rope: 3 } },
    { id: 'r_arrows',     out: 'arrow',      qty: 5, station: 'workbench', cost: { wood: 2, flint: 2 } },
    { id: 'r_armor_l',    out: 'armor_leather', qty: 1, station: 'workbench', cost: { hide: 5, rope: 3 } },
    { id: 'r_axe_iron',   out: 'axe_iron',   qty: 1, station: 'workbench', cost: { wood: 2, iron: 3, rope: 1 } },
    { id: 'r_pick_iron',  out: 'pick_iron',  qty: 1, station: 'workbench', cost: { wood: 2, iron: 3, rope: 1 } },
    { id: 'r_sword',      out: 'sword_iron', qty: 1, station: 'workbench', cost: { wood: 1, iron: 4, hide: 1 } },
    { id: 'r_armor_i',    out: 'armor_iron', qty: 1, station: 'workbench', cost: { iron: 6, hide: 2, rope: 2 } },

    { id: 'r_cook_meat',  out: 'cooked_meat', qty: 1, station: 'campfire', cost: { raw_meat: 1 } },
    { id: 'r_stew',       out: 'stew',       qty: 1, station: 'campfire', cost: { cooked_meat: 1, mushroom: 2, waterskin_full: 1 }, give: { waterskin: 1 } },

    { id: 'r_smelt',      out: 'iron',       qty: 1, station: 'forge',    cost: { iron_ore: 2, coal: 1 } },
  ];

  /* ==================== ENEMIES ==================== */
  const enemies = {
    walker: {
      name: 'Ходок', hp: 3, speed: 52, dmg: 9, radius: 13,
      xp: 12, color: '#5f7d3c', atkCd: 1.05, night: true,
      loot: [{ id: 'fiber', min: 0, max: 1 }, { id: 'raw_meat', min: 0, max: 1 }],
    },
    runner: {
      name: 'Бегун', hp: 2, speed: 96, dmg: 6, radius: 11,
      xp: 16, color: '#7a9a48', atkCd: 0.8, night: true, minDay: 2,
      loot: [{ id: 'hide', min: 0, max: 1 }],
    },
    brute: {
      name: 'Громила', hp: 9, speed: 34, dmg: 18, radius: 19,
      xp: 45, color: '#48632c', atkCd: 1.6, night: true, minDay: 3, knock: 2.2,
      loot: [{ id: 'raw_meat', min: 1, max: 2 }, { id: 'hide', min: 1, max: 2 }],
    },
    spitter: {
      name: 'Плевун', hp: 4, speed: 40, dmg: 8, radius: 14,
      xp: 30, color: '#6d8a3a', atkCd: 2.4, night: true, minDay: 4, ranged: true, range: 260,
      loot: [{ id: 'fiber', min: 1, max: 2 }, { id: 'berry', min: 0, max: 1 }],
    },
    wolf: {
      name: 'Волк', hp: 4, speed: 88, dmg: 10, radius: 13,
      xp: 22, color: '#8a8a92', atkCd: 0.9, night: false, animal: true,
      loot: [{ id: 'raw_meat', min: 1, max: 2 }, { id: 'hide', min: 1, max: 1 }],
    },
    reaper: {
      name: 'Ночной Жнец', hp: 0, speed: 46, dmg: 26, radius: 26,
      xp: 250, color: '#2c2438', atkCd: 1.7, night: true, boss: true, knock: 3.4,
      loot: [{ id: 'trophy', min: 1, max: 1 }, { id: 'iron', min: 2, max: 4 }, { id: 'hide', min: 3, max: 5 }],
    },
  };

  /* ==================== ANIMALS ==================== */
  const animals = {
    rabbit: { name: 'Кролик', hp: 1, speed: 130, radius: 9,  flee: 150, xp: 6,
      loot: [{ id: 'raw_meat', min: 1, max: 1 }, { id: 'hide', min: 0, max: 1 }], color: '#cbb9a2' },
    deer:   { name: 'Олень',  hp: 3, speed: 110, radius: 15, flee: 190, xp: 14,
      loot: [{ id: 'raw_meat', min: 2, max: 3 }, { id: 'hide', min: 1, max: 2 }], color: '#9a7449' },
    wolf_pup: null,
  };

  /* ==================== BIOMES ==================== */
  const biomes = {
    forest: { name: 'Глухой Лес',  trees: 1.4, rocks: 1.0, bushes: 1.5, ore: 0.4 },
    plains: { name: 'Ветреные Луга', trees: 0.5, rocks: 1.2, bushes: 1.8, ore: 0.5 },
    swamp:  { name: 'Топкий Болот', trees: 1.0, rocks: 0.6, bushes: 0.8, ore: 0.9, mushrooms: true },
    snow:   { name: 'Мёрзлые Пустоши', trees: 0.8, rocks: 1.5, bushes: 0.4, ore: 1.8, cold: true },
  };

  /* ==================== QUESTS (chain) ==================== */
  const quests = [
    { id: 'q1',  title: 'Первые шаги',        type: 'collect', target: 'wood',  count: 8,
      desc: 'Срубите 8 дерева каменным топором.', reward: { xp: 30, items: { berry: 3 } } },
    { id: 'q2',  title: 'Инструмент',         type: 'collect', target: 'stone', count: 6,
      desc: 'Добудьте 6 камня киркой.', reward: { xp: 40, items: { berry: 3 } } },
    { id: 'q3',  title: 'Очаг',               type: 'build',   target: 'fire',  count: 1,
      desc: 'Постройте костёр до заката.', reward: { xp: 60, items: { berry: 2, wood: 4 } } },
    { id: 'q4',  title: 'Первая кровь',       type: 'kill',    target: 'walker', count: 3,
      desc: 'Убейте 3 ходоков.', reward: { xp: 90, items: { medkit: 1 } } },
    { id: 'q5',  title: 'Мастер верёвки',     type: 'collect', target: 'rope',  count: 2,
      desc: 'Скрутите 2 верёвки из волокна.', reward: { xp: 60, items: { fiber: 4 } } },
    { id: 'q6',  title: 'Кузня',              type: 'build',   target: 'workbench', count: 1,
      desc: 'Соберите верстак.', reward: { xp: 100, items: { coal: 2 } } },
    { id: 'q7',  title: 'Охотник',            type: 'kill',    target: 'any',   count: 10,
      desc: 'Убейте 10 любых врагов.', reward: { xp: 140, items: { cooked_meat: 2 } } },
    { id: 'q8',  title: 'Горное дело',        type: 'collect', target: 'iron_ore', count: 4,
      desc: 'Добудьте 4 руды (валуны в болотах и снегах).', reward: { xp: 160, items: { coal: 2 } } },
    { id: 'q9',  title: 'Сталь',              type: 'collect', target: 'iron',  count: 2,
      desc: 'Переплавьте руду в горне.', reward: { xp: 200, items: { iron: 1 } } },
    { id: 'q10', title: 'Ночь огня',           type: 'survive', target: null,    count: 5,
      desc: 'Переживите 5 ночей.', reward: { xp: 250, items: { medkit: 2, cooked_meat: 2 } } },
    { id: 'q11', title: 'Жатва',              type: 'kill',    target: 'reaper', count: 1,
      desc: 'Победите Ночного Жнеца (каждая 5-я ночь).', reward: { xp: 400, items: { iron: 3, medkit: 2 } } },
    { id: 'q12', title: 'Легенда лагеря',     type: 'survive', target: null,    count: 10,
      desc: 'Переживите 10 ночей.', reward: { xp: 500, items: { stew: 2, medkit: 2 } } },
  ];

  /* ==================== ACHIEVEMENTS ==================== */
  const achievements = [
    { id: 'a_first_wood',  icon: '🪵', title: 'Лесоруб',      desc: 'Добудьте первое дерево.',        ev: 'collect',  check: (e) => e.id === 'wood' },
    { id: 'a_first_kill',  icon: '⚔️', title: 'Первая кровь', desc: 'Убейте первого врага.',          ev: 'kill',     check: () => true },
    { id: 'a_builder',     icon: '🔨', title: 'Строитель',    desc: 'Постройте 5 сооружений.',        ev: 'build',    check: (e, g) => g.builtCount >= 5 },
    { id: 'a_cook',        icon: '🍖', title: 'Повар',        desc: 'Приготовьте жаркое.',            ev: 'craft',    check: (e) => e.id === 'cooked_meat' },
    { id: 'a_smelt',       icon: '🏭', title: 'Металлург',    desc: 'Выплавьте железо.',              ev: 'craft',    check: (e) => e.id === 'iron' },
    { id: 'a_blacksmith',  icon: '🗡️', title: 'Оружейник',    desc: 'Скуйте железный меч.',           ev: 'craft',    check: (e) => e.id === 'sword_iron' },
    { id: 'a_hunter10',    icon: '🏹', title: 'Охотник',      desc: 'Убейте 10 врагов.',              ev: 'kill',     check: (e, g) => g.kills >= 10 },
    { id: 'a_hunter50',    icon: '💀', title: 'Кошмар ходоков', desc: 'Убейте 50 врагов.',            ev: 'kill',     check: (e, g) => g.kills >= 50 },
    { id: 'a_boss',        icon: '👑', title: 'Жнец повержен', desc: 'Победите Ночного Жнеца.',       ev: 'kill',     check: (e) => e.type === 'reaper' },
    { id: 'a_day3',        icon: '🌅', title: 'Третий рассвет', desc: 'Переживите 3 дня.',            ev: 'day',      check: (e) => e.day >= 3 },
    { id: 'a_day7',        icon: '🌇', title: 'Неделя во тьме', desc: 'Переживите 7 дней.',           ev: 'day',      check: (e) => e.day >= 7 },
    { id: 'a_level5',      icon: '⭐', title: 'Ветеран',      desc: 'Достигните 5 уровня.',           ev: 'level',    check: (e) => e.level >= 5 },
    { id: 'a_swamp',       icon: '🍄', title: 'Болотный странник', desc: 'Побывайте в болоте.',       ev: 'biome',    check: (e) => e.biome === 'swamp' },
    { id: 'a_snow',        icon: '❄️', title: 'Полярник',     desc: 'Побывайте в снегах.',            ev: 'biome',    check: (e) => e.biome === 'snow' },
    { id: 'a_trophy3',     icon: '🏆', title: 'Коллекционер', desc: 'Соберите 3 реликвии Жнеца.',     ev: 'collect',  check: (e, g) => g.trophies >= 3 },
    { id: 'a_hard',        icon: '☠️', title: 'Хардкор',      desc: 'Победите Жнеца на сложности «Хардкор».', ev: 'kill', check: (e, g) => e.type === 'reaper' && g.difficulty === 'hard' },
    { id: 'a_chest3',      icon: '📦', title: 'Кладоискатель', desc: 'Откройте 3 сундука.',            ev: 'chest',    check: (e) => e.n >= 3 },
    { id: 'a_note5',       icon: '📜', title: 'Летописец',    desc: 'Прочитайте 5 записок.',          ev: 'note',     check: (e) => e.n >= 5 },
    { id: 'a_shrine',      icon: '🔮', title: 'Дитя алтаря',  desc: 'Вложите первую реликвию в алтарь.', ev: 'shrine', check: () => true },
    { id: 'a_iron_axe',    icon: '🪓', title: 'Тяжёлая рука',  desc: 'Скуйте железный топор.',         ev: 'craft',    check: (e) => e.id === 'axe_iron' },
  ];

  return { items, recipes, enemies, animals, biomes, quests, achievements };
})();
