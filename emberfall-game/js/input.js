/* ============================================================
   EMBERFALL v2 — input: virtual joystick, keyboard, gestures
   ============================================================ */
EF.Input = (() => {
  const U = EF.Util;

  const joy = { active: false, id: null, bx: 0, by: 0, dx: 0, dy: 0, base: null, stick: null, zone: null };
  const keys = {};
  let onAction = null, onHotbar = null, onInteract = null;

  function initJoystick(zone) {
    joy.zone = zone;
    const base = document.createElement('div');
    base.id = 'joyBase';
    const stick = document.createElement('div');
    stick.id = 'joyStick';
    zone.appendChild(base);
    zone.appendChild(stick);
    joy.base = base;
    joy.stick = stick;

    zone.addEventListener('touchstart', (e) => {
      for (const t of e.changedTouches) {
        if (joy.active) continue;
        joy.active = true;
        joy.id = t.identifier;
        joy.bx = t.clientX;
        joy.by = t.clientY;
        base.style.left = (joy.bx - 59) + 'px';
        base.style.top = (joy.by - 59) + 'px';
        base.style.opacity = 1;
        stick.style.opacity = 1;
        moveStick(t.clientX, t.clientY);
        e.preventDefault();
      }
    }, { passive: false });

    zone.addEventListener('touchmove', (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === joy.id) {
          moveStick(t.clientX, t.clientY);
          e.preventDefault();
        }
      }
    }, { passive: false });

    const end = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === joy.id) {
          joy.active = false;
          joy.dx = 0;
          joy.dy = 0;
          base.style.opacity = 0;
          stick.style.opacity = 0;
        }
      }
    };
    zone.addEventListener('touchend', end);
    zone.addEventListener('touchcancel', end);
  }

  function moveStick(x, y) {
    let dx = x - joy.bx, dy = y - joy.by;
    const d = Math.hypot(dx, dy), max = 48;
    if (d > max) { dx = dx / d * max; dy = dy / d * max; }
    joy.dx = dx / max;
    joy.dy = dy / max;
    joy.stick.style.left = (joy.bx + dx - 26) + 'px';
    joy.stick.style.top = (joy.by + dy - 26) + 'px';
  }

  /* keyboard */
  window.addEventListener('keydown', (e) => {
    keys[e.code] = true;
    if (EF.Game && EF.Game.state() === 'game') {
      if (e.code === 'Space' && onAction) onAction();
      if (e.code === 'KeyF' && onInteract) onInteract();
      if (e.code === 'KeyC' && EF.UI) EF.UI.toggleCraft();
      if (e.code === 'KeyI' && EF.UI) EF.UI.toggleInventory();
      if (e.code === 'Escape' && EF.UI) EF.UI.togglePause();
      if (e.code.startsWith('Digit')) {
        const n = +e.code.slice(5);
        if (n >= 1 && n <= 5 && onHotbar) onHotbar(n - 1);
      }
    }
  });
  window.addEventListener('keyup', (e) => { keys[e.code] = false; });

  /* movement vector combining joystick + keys */
  function moveVec() {
    let mx = 0, my = 0;
    if (joy.active) { mx = joy.dx; my = joy.dy; }
    if (keys['KeyW'] || keys['ArrowUp']) my -= 1;
    if (keys['KeyS'] || keys['ArrowDown']) my += 1;
    if (keys['KeyA'] || keys['ArrowLeft']) mx -= 1;
    if (keys['KeyD'] || keys['ArrowRight']) mx += 1;
    const l = Math.hypot(mx, my);
    if (l > 1) { mx /= l; my /= l; }
    return { x: mx, y: my, mag: l };
  }

  function bindAction(fn) { onAction = fn; }
  function bindHotbar(fn) { onHotbar = fn; }
  function bindInteract(fn) { onInteract = fn; }

  return { initJoystick, moveVec, bindAction, bindHotbar, bindInteract, keys, joy };
})();
