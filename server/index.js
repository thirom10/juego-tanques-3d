// Servidor: sirve el juego (archivos estáticos) y maneja las salas por Socket.IO.

import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Room, CONFIG } from './game.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

const app = express();
const httpServer = createServer(app);
// ORIGENES: páginas que pueden conectarse a este servidor, separadas por coma.
// Ej: ORIGENES=https://thirom10.github.io . Vacío = cualquiera puede conectarse.
// La página que sirve este mismo servidor siempre puede.
const ORIGENES = (process.env.ORIGENES || '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
function origenPermitido(origin, host) {
  if (!origin || !ORIGENES.length) return true;
  try { if (new URL(origin).host === host) return true; } catch { return false; }
  return ORIGENES.includes(origin);
}

const io = new Server(httpServer, {
  // Ping más seguido para notar rápido cuando alguien se cae
  pingInterval: 10000,
  pingTimeout: 8000,
  cors: { origin: ORIGENES.length ? ORIGENES : true },
  allowRequest: (req, cb) => {
    const ok = origenPermitido(req.headers.origin, req.headers.host);
    cb(ok ? null : 'origen no permitido', ok);
  },
});

app.use(express.static(path.join(__dirname, '..', 'public')));
// Three.js servido desde node_modules: no dependemos de un CDN
app.use('/vendor/three', express.static(path.join(__dirname, '..', 'node_modules', 'three', 'build'), { maxAge: '7d' }));
app.use('/vendor/socket.io', express.static(path.join(__dirname, '..', 'node_modules', 'socket.io', 'client-dist'), { maxAge: '7d' }));
app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.size, players: playerCount() }));

const rooms = new Map(); // código -> Room

function playerCount() {
  let n = 0;
  for (const r of rooms.values()) n += r.size;
  return n;
}

function randomCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code;
  do {
    code = Array.from({ length: 4 }, () => letters[Math.floor(Math.random() * letters.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function cleanCode(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

function cleanName(raw) {
  const n = String(raw || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
  return n || 'Tanque';
}

function getRoom(code) {
  let room = rooms.get(code);
  if (!room) {
    room = new Room(code, (ev, data) => io.to(code).emit(ev, data));
    rooms.set(code, room);
  }
  return room;
}

io.on('connection', (socket) => {
  let room = null;

  socket.on('join', (data, ack) => {
    if (typeof ack !== 'function') return;
    if (room) return ack({ ok: false, error: 'Ya estás en una sala' });
    const code = cleanCode(data && data.room) || randomCode();
    const existing = rooms.get(code);
    if (existing && existing.size >= CONFIG.MAX_PLAYERS) {
      return ack({ ok: false, error: `La sala ${code} está llena (máximo ${CONFIG.MAX_PLAYERS})` });
    }
    room = getRoom(code);
    socket.join(code);
    const p = room.addPlayer(socket.id, cleanName(data && data.name));
    ack({ ok: true, id: socket.id, room: code, color: p.color });
    // Al que entra le mandamos el laberinto y la sala aunque ya se hayan enviado
    socket.emit('maze', { round: room.round, maze: room.mazeForClient() });
    socket.emit('room', room.roomInfo());
    console.log(`[${code}] entra ${p.name} (${room.size} jugadores)`);
  });

  socket.on('input', (inp) => { if (room) room.setInput(socket.id, inp); });

  socket.on('ping-check', (ack) => { if (typeof ack === 'function') ack(); });

  socket.on('disconnect', () => {
    if (!room) return;
    room.removePlayer(socket.id);
    console.log(`[${room.code}] sale un jugador (${room.size} quedan)`);
    if (room.size === 0) rooms.delete(room.code);
    room = null;
  });
});

// Un solo reloj para todas las salas
const dt = 1 / CONFIG.TICK_HZ;
let last = performance.now();
let acc = 0;
setInterval(() => {
  const now = performance.now();
  acc += Math.min(0.25, (now - last) / 1000);
  last = now;
  while (acc >= dt) {
    for (const r of rooms.values()) if (r.size) r.tick(dt);
    acc -= dt;
  }
}, 1000 / CONFIG.TICK_HZ);

httpServer.listen(PORT, HOST, () => {
  console.log(`Tanques 3D escuchando en http://${HOST}:${PORT}`);
  console.log(ORIGENES.length ? `Páginas permitidas: ${ORIGENES.join(', ')}` : 'Páginas permitidas: todas (ORIGENES vacío)');
});
