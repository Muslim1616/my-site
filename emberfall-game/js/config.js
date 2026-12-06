/* ============================================================
   EMBERFALL v2 — config
   ============================================================ */
window.EF = window.EF || {};

EF.Config = {
  WORLD: 4000,
  DAY_LEN: 80,
  NIGHT_LEN: 46,
  TAU: Math.PI * 2,

  PLAYER: {
    radius: 15,
    speed: 180,
    attackRange: 60,
    attackCd: 0.38,
  },

  XP_BASE: 40,

  START_INV: ['axe_stone', null, 'berry', null, null],

  DIFFICULTY: {
    easy:   { label: 'Лёгкий',   drain: 0.7,  spawn: 0.7,  mobDmg: 0.8,  mobHp: 0.85, loot: 1.2 },
    normal: { label: 'Обычный',  drain: 1.0,  spawn: 1.0,  mobDmg: 1.0,  mobHp: 1.0,  loot: 1.0 },
    hard:   { label: 'Хардкор',  drain: 1.35, spawn: 1.45, mobDmg: 1.3,  mobHp: 1.2,  loot: 0.9 },
  },

  BIOME_COLORS: {
    forest: { day: '#2b3a22', night: '#1a2318', patch: 'rgba(80,105,55,0.5)' },
    plains: { day: '#3d4a26', night: '#232c19', patch: 'rgba(120,140,70,0.35)' },
    swamp:  { day: '#25301f', night: '#151c13', patch: 'rgba(60,90,60,0.45)' },
    snow:   { day: '#aebfbd', night: '#3e4c52', patch: 'rgba(255,255,255,0.35)' },
  },

  SAVE_KEY: 'ef2_save',
  BEST_KEY: 'ef2_best',
  SETTINGS_KEY: 'ef2_settings',
};
