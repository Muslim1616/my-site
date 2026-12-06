/* ============================================================
   EMBERFALL v2 — particles
   ============================================================ */
EF.Particles = (() => {
  const U = EF.Util;

  const list = [];

  function burst(x, y, color, n) {
    for (let i = 0; i < n; i++) {
      const a = U.rand(0, U.TAU);
      const s = U.rand(30, 130);
      list.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: U.rand(0.3, 0.7), max: 0.7, color, r: U.rand(2, 4), grav: 40 });
    }
  }

  function ember(x, y) {
    list.push({
      x, y,
      vx: U.rand(-8, 8),
      vy: U.rand(-55, -30),
      life: U.rand(0.4, 1),
      max: 1,
      color: Math.random() < 0.5 ? '#ffb347' : '#ff7020',
      r: U.rand(1.5, 3.2),
      grav: -8,
    });
  }

  function update(dt) {
    for (const p of list) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += (p.grav || 0) * dt;
    }
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].life <= 0) list.splice(i, 1);
    }
  }

  function reset() { list.length = 0; }

  return { list, burst, ember, update, reset };
})();
