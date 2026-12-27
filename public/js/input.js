// Junta teclado, gamepad y táctil en una sola entrada:
// th = acelerar (-1 a 1), tu = girar (-1 a 1, positivo gira a la derecha en pantalla), fire.

const keys = new Set();
const touch = { th: 0, tu: 0, fire: false, active: false };

export function setupInput() {
  window.addEventListener('keydown', (e) => {
    if (e.target && e.target.tagName === 'INPUT') return;
    keys.add(e.code);
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());

  const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  if (isTouch) setupTouch();
  return { isTouch };
}

function setupTouch() {
  const stick = document.getElementById('stick');
  const knob = document.getElementById('knob');
  const fire = document.getElementById('fire');
  let stickId = null;
  const R = 55;

  const moveKnob = (dx, dy) => {
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
  };
  const update = (t) => {
    const r = stick.getBoundingClientRect();
    let dx = t.clientX - (r.left + r.width / 2);
    let dy = t.clientY - (r.top + r.height / 2);
    const d = Math.hypot(dx, dy);
    if (d > R) { dx *= R / d; dy *= R / d; }
    moveKnob(dx, dy);
    touch.th = deadzone(-dy / R, 0.15);
    touch.tu = deadzone(dx / R, 0.15);
  };

  stick.addEventListener('touchstart', (e) => {
    e.preventDefault();
    const t = e.changedTouches[0];
    stickId = t.identifier;
    touch.active = true;
    update(t);
  }, { passive: false });
  stick.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) if (t.identifier === stickId) update(t);
  }, { passive: false });
  const endStick = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === stickId) {
        stickId = null; touch.th = 0; touch.tu = 0; moveKnob(0, 0);
      }
    }
  };
  stick.addEventListener('touchend', endStick);
  stick.addEventListener('touchcancel', endStick);

  fire.addEventListener('touchstart', (e) => { e.preventDefault(); touch.fire = true; touch.active = true; fire.classList.add('on'); }, { passive: false });
  const endFire = (e) => { e.preventDefault(); touch.fire = false; fire.classList.remove('on'); };
  fire.addEventListener('touchend', endFire, { passive: false });
  fire.addEventListener('touchcancel', endFire, { passive: false });
}

function deadzone(v, dz) {
  if (Math.abs(v) < dz) return 0;
  return Math.sign(v) * Math.min(1, (Math.abs(v) - dz) / (1 - dz));
}

export function readInput() {
  let th = 0, tu = 0, fire = false;

  // Teclado
  if (keys.has('KeyW') || keys.has('ArrowUp')) th += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) th -= 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) tu -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) tu += 1;
  if (keys.has('Space') || keys.has('Enter') || keys.has('KeyQ') || keys.has('KeyM')) fire = true;

  // Gamepad (el primero conectado)
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (const gp of pads) {
    if (!gp || !gp.connected) continue;
    const ax = deadzone(gp.axes[0] || 0, 0.2);
    const ay = deadzone(gp.axes[1] || 0, 0.2);
    th += -ay; tu += ax;
    const b = (i) => gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value > 0.5);
    if (b(12)) th += 1;
    if (b(13)) th -= 1;
    if (b(14)) tu -= 1;
    if (b(15)) tu += 1;
    if (b(0) || b(7) || b(5)) fire = true;
    break;
  }

  // Táctil
  th += touch.th; tu += touch.tu; fire = fire || touch.fire;

  const clamp = (v) => Math.max(-1, Math.min(1, v));
  return { th: round2(clamp(th)), tu: round2(clamp(tu)), fire };
}

const round2 = (v) => Math.round(v * 100) / 100;
