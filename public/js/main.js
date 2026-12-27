// Cliente: lobby, conexión al servidor, interpolación del estado y HUD.

import { GameScene, POWER_COLORS } from './scene.js';
import { setupInput, readInput } from './input.js';

const $ = (id) => document.getElementById(id);
const scene = new GameScene($('view'), { renderer: window.__testRenderer });
const { isTouch } = setupInput();

// Dirección del servidor de partidas. Vacío = el mismo que sirve la página
// (jugar en local o con todo en el VPS). En GitHub Pages lo escribe config.js.
const SERVER = ((window.TANQUES_CONFIG && window.TANQUES_CONFIG.servidor) || '').trim();
const socket = SERVER ? io(SERVER, { transports: ['websocket', 'polling'] }) : io({ transports: ['websocket', 'polling'] });
let powerNames = {};
let myId = null;
let roomCode = null;
let room = null;
const snaps = [];               // buffer de estados recibidos
const INTERP_DELAY = 90;         // ms que mostramos "atrás" para que se vea suave
let serverOffset = null;         // estimación de reloj del servidor menos reloj local

// ---- Lobby ----------------------------------------------------------------
const params = new URLSearchParams(location.search);
$('room').value = (params.get('sala') || '').toUpperCase();
$('name').value = localStorage.getItem('tanques.name') || '';

function join() {
  const name = $('name').value.trim() || 'Tanque';
  localStorage.setItem('tanques.name', name);
  $('join').disabled = true;
  $('lobby-error').textContent = '';
  socket.emit('join', { name, room: $('room').value.trim() }, (res) => {
    $('join').disabled = false;
    if (!res || !res.ok) {
      $('lobby-error').textContent = (res && res.error) || 'No se pudo entrar';
      return;
    }
    myId = res.id;
    roomCode = res.room;
    history.replaceState(null, '', `?sala=${roomCode}`);
    $('lobby').classList.add('hidden');
    $('hud').classList.remove('hidden');
    if (isTouch) $('touch').classList.remove('hidden');
    $('room-label').textContent = `Sala ${roomCode}`;
  });
}
$('join').addEventListener('click', join);
for (const id of ['name', 'room']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });

$('copy-link').addEventListener('click', async () => {
  const link = `${location.origin}${location.pathname}?sala=${roomCode}`;
  try { await navigator.clipboard.writeText(link); flashBanner('Link copiado', 1200); }
  catch { prompt('Copiá este link y pasáselo a tus amigos:', link); }
});

// ---- Red ------------------------------------------------------------------
socket.on('maze', ({ maze }) => {
  scene.setMaze(maze);
  snaps.length = 0;
});

socket.on('room', (info) => {
  room = info;
  if (info.powers) powerNames = info.powers;
  scene.syncTanks(info.players);
  renderScores();
});

socket.on('snap', (s) => {
  const now = performance.now();
  const off = s.t - now;
  // Nos quedamos con el offset más alto visto (el paquete que llegó más rápido),
  // y lo dejamos bajar despacio por si el reloj se corre.
  serverOffset = serverOffset === null ? off : Math.max(off, serverOffset - 0.05);
  snaps.push(s);
  if (snaps.length > 60) snaps.shift();
});

socket.on('evt', (e) => {
  if (e.type === 'shot') scene.recoil(e.x, e.y);
  if (e.type === 'laser') scene.laser(e.pts, e.color);
  if (e.type === 'blast') scene.blast(e.x, e.y, e.color);
  if (e.type === 'pickup' && e.id === myId) flashBanner(`¡${e.label}!`, 1200);
  if (e.type === 'boom') {
    scene.explode(e.x, e.y, e.color);
    if (e.id === myId) flashBanner(e.self ? '¡Te mataste solo!' : 'Te destruyeron', 1500);
  }
  if (e.type === 'roundEnd') {
    if (e.name) flashBanner(`Ronda para ${e.name}`, 1800);
    else if (room && room.players.length > 1) flashBanner('Empate', 1500);
  }
});

socket.on('disconnect', () => flashBanner('Se cortó la conexión… reintentando', 4000));
socket.on('connect_error', () => {
  if (!myId) $('lobby-error').textContent = 'No se puede conectar con el servidor de partidas';
});
socket.io.on('reconnect', () => {
  // El servidor nos perdió: volvemos a entrar a la misma sala
  if (roomCode) {
    socket.emit('join', { name: localStorage.getItem('tanques.name') || 'Tanque', room: roomCode }, (res) => {
      if (res && res.ok) myId = res.id;
    });
  }
});

setInterval(() => {
  const t0 = performance.now();
  socket.emit('ping-check', () => { $('ping').textContent = `${Math.round(performance.now() - t0)} ms`; });
}, 2000);

// ---- HUD ------------------------------------------------------------------
function renderScores() {
  if (!room) return;
  const ul = $('scores');
  ul.innerHTML = '';
  const list = [...room.players].sort((a, b) => b.score - a.score);
  for (const p of list) {
    const li = document.createElement('li');
    if (!p.alive) li.classList.add('dead');
    if (p.id === myId) li.classList.add('me');
    const dot = document.createElement('span');
    dot.className = 'dot'; dot.style.background = p.color;
    const name = document.createElement('span');
    name.textContent = p.name + (p.id === myId ? ' (vos)' : '');
    const pts = document.createElement('span');
    pts.className = 'pts'; pts.textContent = p.score;
    li.append(dot, name, pts);
    ul.append(li);
  }
  if (list.length === 1) {
    const li = document.createElement('li');
    li.style.opacity = '0.7';
    li.textContent = 'Pasá el link para que entren';
    ul.append(li);
  }
}

// Poder que llevás vos, abajo al centro
let lastPower = '';
function renderPower(me) {
  const el = $('power');
  const key = me && me.alive && me.pw ? `${me.pw}:${me.ammo}` : '';
  if (key === lastPower) return;
  lastPower = key;
  if (!key) { el.classList.add('hidden'); return; }
  const name = powerNames[me.pw] || 'Poder';
  const hint = me.pw === 4 && !me.ammo ? 'apretá disparo de nuevo para que estalle' : me.pw === 3 ? `${me.ammo} balas` : me.ammo > 1 ? `${me.ammo} usos` : '1 uso';
  el.innerHTML = '';
  const dot = document.createElement('span');
  dot.className = 'dot'; dot.style.background = POWER_COLORS[me.pw];
  const txt = document.createElement('span');
  txt.textContent = `${name} · ${hint}`;
  el.append(dot, txt);
  el.classList.remove('hidden');
}

let bannerTimer = null;
function flashBanner(text, ms) {
  const b = $('banner');
  b.textContent = text;
  b.classList.add('show');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => b.classList.remove('show'), ms);
}

// ---- Interpolación --------------------------------------------------------
function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function sample() {
  if (!snaps.length || serverOffset === null) return null;
  const target = performance.now() + serverOffset - INTERP_DELAY;
  let a = snaps[0], b = snaps[snaps.length - 1];
  for (let i = 0; i < snaps.length - 1; i++) {
    if (snaps[i].t <= target && snaps[i + 1].t >= target) { a = snaps[i]; b = snaps[i + 1]; break; }
  }
  if (target >= b.t) a = b;
  const t = a === b ? 0 : Math.min(1, Math.max(0, (target - a.t) / (b.t - a.t)));
  const prevK = new Map(a.k.map((k) => [k[0], k]));
  const tanks = b.k.map(([id, x, y, ang, alive, pw, ammo]) => {
    const p = prevK.get(id);
    if (!p || !p[4]) return { id, x, y, a: ang, alive, pw, ammo };
    return { id, x: p[1] + (x - p[1]) * t, y: p[2] + (y - p[2]) * t, a: lerpAngle(p[3], ang, t), alive: alive && p[4], pw, ammo };
  });
  const prevB = new Map(a.b.map((x) => [x[0], x]));
  const bullets = b.b
    .filter(([id]) => prevB.has(id) || t > 0.5)
    .map(([id, x, y, kind, dir]) => {
      const p = prevB.get(id);
      if (!p) return { id, x, y, kind, dir };
      // Si rebotó entre dos estados la interpolación queda bien igual: la distancia es chica
      return { id, x: p[1] + (x - p[1]) * t, y: p[2] + (y - p[2]) * t, kind, dir: lerpAngle(p[4] || 0, dir || 0, t) };
    });
  const mines = (b.m || []).map(([id, x, y, owner, armed]) => ({ id, x, y, owner, armed }));
  const items = (b.i || []).map(([id, x, y, type]) => ({ id, x, y, type }));
  return { tanks, bullets, mines, items };
}

// ---- Bucle principal ------------------------------------------------------
let lastInput = '';
let lastSend = 0;
let lastFrame = performance.now();
function frame() {
  const now = performance.now();
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;

  if (myId) {
    const inp = readInput();
    const key = JSON.stringify(inp);
    if (key !== lastInput || now - lastSend > 500) {
      if (now - lastSend > 1000 / 40 || key !== lastInput && inp.fire !== JSON.parse(lastInput || '{}').fire) {
        socket.emit('input', inp);
        lastInput = key;
        lastSend = now;
      }
    }
  }

  const st = sample();
  if (st) {
    scene.updateState(st.tanks, st.bullets, dt, st.mines, st.items, myId);
    renderPower(st.tanks.find((x) => x.id === myId));
  }
  else scene.updateParticles(dt);
  scene.render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Para pruebas automáticas
window.__tanques = { socket, get myId() { return myId; }, get room() { return room; }, snaps };
