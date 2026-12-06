/* ============================================================
   EMBERFALL v2 — minimap
   ============================================================ */
EF.Minimap = (() => {
  const C = EF.Config;

  let canvas, ctx;
  const SIZE = 110;
  let frame = 0;

  function init() {
    canvas = document.getElementById('minimap');
    if (!canvas) return;
    canvas.width = SIZE;
    canvas.height = SIZE;
    ctx = canvas.getContext('2d');
  }

  function draw() {
    if (!ctx) return;
    if (frame++ % 12 !== 0 && frame > 1) return;

    const scale = SIZE / C.WORLD;
    const P = EF.Player.P;

    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.fillStyle = 'rgba(8, 10, 16, 0.75)';
    ctx.fillRect(0, 0, SIZE, SIZE);

    /* biome sampling grid */
    const step = 320;
    for (let x = 0; x < C.WORLD; x += step) {
      for (let y = 0; y < C.WORLD; y += step) {
        const b = EF.World.biomeAt(x + step / 2, y + step / 2);
        ctx.fillStyle = b === 'forest' ? '#2f4026' : b === 'plains' ? '#4a5628' : b === 'swamp' ? '#26301f' : '#8fa3a1';
        ctx.fillRect((x / C.WORLD) * SIZE, (y / C.WORLD) * SIZE, (step / C.WORLD) * SIZE + 1, (step / C.WORLD) * SIZE + 1);
      }
    }

    /* ponds */
    ctx.fillStyle = '#2e6f9e';
    for (const p of EF.World.W.ponds) {
      ctx.beginPath();
      ctx.arc(p.x * scale, p.y * scale, Math.max(2, p.r * scale), 0, Math.PI * 2);
      ctx.fill();
    }

    /* fires */
    ctx.fillStyle = '#ffb347';
    for (const b of EF.Build.list) {
      if (b.kind !== 'fire' && b.kind !== 'torch') continue;
      ctx.beginPath();
      ctx.arc(b.x * scale, b.y * scale, 2, 0, Math.PI * 2);
      ctx.fill();
    }

    /* player */
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(P.x * scale, P.y * scale, 3, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 154, 60, 0.5)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(0.75, 0.75, SIZE - 1.5, SIZE - 1.5);
  }

  return { init, draw };
})();
