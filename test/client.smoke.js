// Corre el cliente real (main.js) en Node con un DOM falso y dos jugadores, para ver
// que entra a la sala, recibe estados, interpola y dibuja sin tirar errores.
import { spawn } from 'node:child_process';
import { io } from 'socket.io-client';
import assert from 'node:assert/strict';

const PORT = 3998;
const server = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((res) => server.stdout.on('data', (d) => { if (String(d).includes('escuchando')) res(); }));

const els = {};
const el = (id) => (els[id] ||= {
  id, value: '', textContent: '', innerHTML: '', disabled: false, style: {},
  classList: { add() {}, remove() {} }, listeners: {},
  addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
  append() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
});
const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => ((t[k] = v), true) });
const errors = [];
let usedUrl = null;
let frames = 0;
Object.assign(globalThis, {
  window: { innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1, addEventListener() {},
    // Como en GitHub Pages: la página apunta a un servidor de partidas aparte
    TANQUES_CONFIG: { servidor: `http://127.0.0.1:${PORT}` },
    __testRenderer: { setPixelRatio() {}, setSize() {}, render() { frames++; }, shadowMap: {} } },
  document: { getElementById: el, createElement: (t) => (t === 'canvas' ? { getContext: () => ctx } : el('x' + Math.random())) },
  location: { search: '', origin: 'http://test' },
  history: { replaceState() {} },
  localStorage: { getItem: () => null, setItem() {} },
  requestAnimationFrame: (fn) => setTimeout(() => { try { fn(); } catch (e) { errors.push(e); } }, 16),
  io: (u, opts) => { usedUrl = u; return io(u, { ...opts, forceNew: true }); },
});
Object.defineProperty(globalThis, 'navigator', { value: { maxTouchPoints: 0, getGamepads: () => [] }, configurable: true });

try {
  await import('../public/js/main.js');
  const T = globalThis.window.__tanques;
  await new Promise((r) => T.socket.on('connect', r));
  el('name').value = 'Thiago';
  el('join').listeners.click[0]();
  await new Promise((r) => setTimeout(r, 500));
  assert.ok(T.myId, 'el cliente entró a una sala');
  assert.equal(usedUrl, `http://127.0.0.1:${PORT}`, 'usa el servidor de config.js');
  const code = T.room.code;
  // Un rival entra con el código y dispara
  const rival = io(`http://127.0.0.1:${PORT}`, { transports: ['websocket'], forceNew: true });
  await new Promise((r) => rival.on('connect', () => rival.emit('join', { name: 'Juan', room: code }, r)));
  rival.emit('input', { th: 1, tu: 0.3, fire: true });
  await new Promise((r) => setTimeout(r, 4000));
  assert.equal(T.room.players.length, 2, 'el cliente ve a los dos jugadores');
  assert.ok(T.snaps.length > 10, 'llegan estados');
  assert.ok(frames > 100, 'se dibujan cuadros');
  assert.equal(errors.length, 0, 'sin errores en el bucle: ' + errors.map(String).join(' | '));
  console.log(`client.smoke: OK (sala ${code}, ${frames} cuadros, ${T.snaps.length} estados en buffer)`);
  rival.close();
  T.socket.close();
} finally {
  server.kill();
  setTimeout(() => process.exit(errors.length ? 1 : 0), 100);
}
