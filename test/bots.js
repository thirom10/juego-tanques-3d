// Prueba de punta a punta: levanta el servidor y conecta varios jugadores simulados
// a la misma sala. Manejan y disparan al azar, y revisamos que todo llegue bien.
import { spawn } from 'node:child_process';
import { io } from 'socket.io-client';
import assert from 'node:assert/strict';

const PORT = 3999;
const N = Number(process.env.BOTS) || 10;
const SECONDS = Number(process.env.SECONDS) || 25;
const url = `http://127.0.0.1:${PORT}`;

const server = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((res) => server.stdout.on('data', (d) => { if (String(d).includes('escuchando')) res(); }));

const stats = { snaps: 0, bytes: 0, booms: 0, rounds: 0, mazes: 0, shots: 0, pickups: 0, lasers: 0, blasts: 0 };
const bots = [];
let code = null;

function connect(name, room) {
  return new Promise((resolve) => {
    const s = io(url, { transports: ['websocket'], forceNew: true });
    s.on('connect', () => s.emit('join', { name, room }, (r) => resolve({ s, r })));
  });
}

try {
  // El primero crea la sala, el resto entra con el código
  const first = await connect('Bot0', '');
  assert.ok(first.r.ok, 'el primer bot entra');
  code = first.r.room;
  bots.push(first.s);
  for (let i = 1; i < N; i++) {
    const b = await connect('Bot' + i, code);
    assert.ok(b.r.ok, `entra Bot${i}`);
    bots.push(b.s);
  }
  if (N >= 10) {
    const extra = await connect('Sobrante', code);
    assert.equal(extra.r.ok, false, 'el jugador 11 no entra');
    console.log('  jugador 11 rechazado:', extra.r.error);
    extra.s.close();
  }

  const main = bots[0];
  let lastRoom = null;
  main.on('snap', (s) => { stats.snaps++; stats.bytes += JSON.stringify(s).length; stats.maxItems = Math.max(stats.maxItems || 0, s.i.length); });
  main.on('maze', () => stats.mazes++);
  main.on('room', (r) => { lastRoom = r; });
  main.on('evt', (e) => {
    if (e.type === 'boom') stats.booms++;
    if (e.type === 'roundEnd') stats.rounds++;
    if (e.type === 'shot') stats.shots++;
    if (e.type === 'pickup') stats.pickups++;
    if (e.type === 'laser') stats.lasers++;
    if (e.type === 'blast') stats.blasts++;
  });

  // Cada bot va hacia la caja de poder más cercana (en línea recta, chocando paredes)
  // y dispara al azar; si no hay cajas, maneja al azar.
  const last = new Map();
  bots.forEach((s) => s.on('snap', (snap) => last.set(s, snap)));
  const timers = bots.map((s) => setInterval(() => {
    const snap = last.get(s);
    const me = snap && snap.k.find((k) => k[0] === s.id);
    let th = Math.random() * 2 - 0.6, tu = Math.random() * 2 - 1;
    if (me && snap.i.length && Math.random() < 0.8) {
      const it = snap.i.reduce((a, b) => (Math.hypot(a[1] - me[1], a[2] - me[2]) < Math.hypot(b[1] - me[1], b[2] - me[2]) ? a : b));
      let d = Math.atan2(it[2] - me[2], it[1] - me[1]) - me[3];
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      tu = Math.max(-1, Math.min(1, d * 2));
      th = Math.abs(d) < 0.7 ? 1 : 0.2;
    }
    s.emit('input', { th, tu, fire: Math.random() < 0.5 });
  }, 100));

  await new Promise((r) => setTimeout(r, SECONDS * 1000));
  timers.forEach(clearInterval);

  const total = lastRoom.players.reduce((n, p) => n + p.score, 0);
  console.log(`  sala ${code}: ${lastRoom.players.length} jugadores, ${stats.rounds} rondas, ${stats.booms} muertes, ${stats.shots} disparos`);
  console.log(`  estados recibidos: ${stats.snaps} en ${SECONDS}s (${(stats.snaps / SECONDS).toFixed(1)}/s), ${Math.round(stats.bytes / stats.snaps)} bytes promedio`);
  console.log(`  cajas de poder a la vez: hasta ${stats.maxItems}, agarradas: ${stats.pickups}, láseres: ${stats.lasers}, explosiones de granada o mina: ${stats.blasts}`);
  console.log('  puntajes:', lastRoom.players.map((p) => `${p.name}=${p.score}`).join(' '));
  assert.equal(lastRoom.players.length, N);
  assert.ok(stats.snaps / SECONDS > 25, 'llegan ~30 estados por segundo');
  assert.ok(stats.shots > 0, 'hay disparos');
  assert.ok(stats.booms > 0, 'hay muertes');
  assert.ok(stats.rounds > 0, 'termina al menos una ronda');
  assert.ok(stats.maxItems >= 1 && stats.maxItems <= 4, 'aparecen cajas de poder en el mapa, con tope');
  assert.ok(total <= stats.rounds, 'no se reparten más puntos que rondas');

  // Alguien se va a mitad de partida y la sala sigue
  bots.pop().close();
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(lastRoom.players.length, N - 1, 'la sala nota que se fue uno');
  console.log('bots: OK');
} finally {
  bots.forEach((s) => s.close());
  server.kill();
}
