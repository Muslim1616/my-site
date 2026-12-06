/* ============================================================
   EMBERFALL v2 — world: biomes, generation, resources
   ============================================================ */
EF.World = (() => {
  const U = EF.Util;
  const C = EF.Config;
  const D = EF.Data;

  const W = {
    seed: 1,
    trees: [], rocks: [], bushes: [], mushrooms: [], ponds: [], patches: [],
    fireflies: [],
  };

  function biomeAt(x, y) {
    const n1 = U.fbm(x * 0.0009 + W.seed * 0.017, y * 0.0009, 3);
    const n2 = U.fbm(x * 0.0013 + 500, y * 0.0013 + 500, 2);
    if (n1 > 0.62) return 'snow';
    if (n1 < 0.36) return 'swamp';
    return n2 > 0.52 ? 'plains' : 'forest';
  }

  function biomeName(x, y) {
    return D.biomes[biomeAt(x, y)].name;
  }

  function inPond(x, y, pad) {
    for (const p of W.ponds) {
      if (U.dist(x, y, p.x, p.y) < p.r + (pad || 0)) return p;
    }
    return null;
  }

  function generate(seed) {
    W.seed = seed >>> 0;
    U.seedRng(W.seed);
    W.trees = []; W.rocks = []; W.bushes = []; W.mushrooms = []; W.ponds = []; W.patches = [];
    W.fireflies = [];

    const S = C.WORLD;

    /* ponds */
    for (let i = 0; i < 9; i++) {
      const x = U.srand(260, S - 260), y = U.srand(260, S - 260);
      const r = U.srand(65, 110);
      W.ponds.push({ x, y, r });
      W.patches.push({ x, y, r: r + U.srand(24, 52), tone: U.srand(0, 1) });
    }

    /* resources per biome via grid jitter sampling */
    const step = 105;
    for (let gx = 60; gx < S - 60; gx += step) {
      for (let gy = 60; gy < S - 60; gy += step) {
        const x = gx + U.srand(-38, 38);
        const y = gy + U.srand(-38, 38);
        if (U.dist(x, y, S / 2, S / 2) < 190) continue;
        if (inPond(x, y, 30)) continue;
        const b = biomeAt(x, y);
        const defs = D.biomes[b];
        const roll = U.srand(0, 1);
        const common = { shake: 0, regrow: 0, seed: U.srand(0, 1) };

        let acc = 0;
        acc += defs.trees * 0.34;
        if (roll < acc) {
          W.trees.push(Object.assign({ x, y, r: 15, size: U.srand(0.85, 1.4), hp: 5, maxHp: 5, kind: b === 'snow' ? 'pine' : 'oak' }, common));
          continue;
        }
        acc += defs.rocks * 0.22;
        if (roll < acc) {
          const iron = U.srand(0, 1) < 0.3 + defs.ore * 0.12;
          W.rocks.push(Object.assign({ x, y, r: 13, size: U.srand(0.8, 1.3), hp: 4, maxHp: 4, iron }, common));
          continue;
        }
        acc += defs.bushes * 0.2;
        if (roll < acc) {
          W.bushes.push(Object.assign({ x, y, r: 12, size: U.srand(0.8, 1.25), hp: 3, maxHp: 3 }, common));
          continue;
        }
        if (defs.mushrooms && U.srand(0, 1) < 0.16) {
          W.mushrooms.push(Object.assign({ x, y, r: 9, size: U.srand(0.8, 1.2), hp: 1, maxHp: 1 }, common));
        }
      }
    }

    /* fireflies */
    for (let i = 0; i < 60; i++) {
      W.fireflies.push({ x: U.srand(0, S), y: U.srand(0, S), phase: U.srand(0, U.TAU), speed: U.srand(0.6, 1.6) });
    }
  }

  function nearby(list, x, y, r) {
    let best = null, bd = r;
    for (const o of list) {
      if (o.hp <= 0) continue;
      const d = U.dist(x, y, o.x, o.y);
      if (d < bd + (o.r || 10)) { bd = d; best = o; }
    }
    return best;
  }

  function regrowTick(dt) {
    const tick = (list, sizeFn) => {
      for (const o of list) {
        if (o.hp <= 0) {
          o.regrow -= dt;
          if (o.regrow <= 0) { o.hp = o.maxHp; if (sizeFn) o.size = sizeFn(); }
        }
        o.shake = Math.max(0, o.shake - dt);
      }
    };
    tick(W.trees, () => U.rand(0.85, 1.4));
    tick(W.rocks, () => U.rand(0.8, 1.3));
    tick(W.bushes, () => U.rand(0.8, 1.25));
    tick(W.mushrooms, () => U.rand(0.8, 1.2));
  }

  return { W, biomeAt, biomeName, inPond, generate, nearby, regrowTick };
})();
