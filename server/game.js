// Lógica de una sala. El servidor es la autoridad: los clientes solo mandan
// lo que aprietan y reciben el estado. Así nadie puede hacer trampa
// moviendo su tanque a mano, y todos ven lo mismo.

import { generateMaze, pickSpawns } from './maze.js';

export const CONFIG = {
  TICK_HZ: 60,          // pasos de física por segundo
  SEND_EVERY: 2,        // mandar estado cada 2 pasos (30 por segundo)
  CELL: 4,              // tamaño de celda del laberinto
  TANK_R: 0.7,          // radio de choque del tanque
  TANK_SPEED: 4.2,      // unidades por segundo
  TURN_SPEED: 3.3,      // radianes por segundo
  BULLET_R: 0.13,
  BULLET_SPEED: 8.5,
  BULLET_LIFE: 9,       // segundos antes de que la bala desaparezca
  MAX_BULLETS: 5,       // balas vivas por jugador
  FIRE_COOLDOWN: 0.28,  // segundos entre disparos
  MUZZLE: 0.95,         // distancia del centro a la punta del cañón
  OWNER_GRACE: 0.12,    // segundos en que tu propia bala no te pega al salir
  ROUND_END_DELAY: 3,   // segundos entre que queda uno y arranca la otra ronda
  SOLO_RESPAWN: 2,      // si jugás solo y te morís, cuánto tarda en reiniciar
  MAX_PLAYERS: 10,
};

export const COLORS = [
  '#e6483d', '#3d8be6', '#3fbf5a', '#f2c230', '#a35ae0',
  '#f28a30', '#30c9c9', '#e65aa8', '#8a6b4a', '#e8e8e8',
];

function mazeSizeFor(n) {
  const k = Math.max(2, n);
  return { cols: Math.min(14, 5 + Math.ceil(k * 0.8)), rows: Math.min(10, 4 + Math.ceil(k * 0.5)) };
}

// --- Colisiones -----------------------------------------------------------

export function circleHitsRect(x, y, r, w) {
  const cx = Math.max(w.x, Math.min(x, w.x + w.w));
  const cy = Math.max(w.y, Math.min(y, w.y + w.h));
  const dx = x - cx, dy = y - cy;
  return dx * dx + dy * dy < r * r;
}

export function circleHitsWalls(x, y, r, walls) {
  for (const w of walls) if (circleHitsRect(x, y, r, w)) return true;
  return false;
}

// Empuja un círculo fuera de las paredes. Devuelve la posición corregida.
export function resolveCircle(x, y, r, walls) {
  for (let iter = 0; iter < 3; iter++) {
    let moved = false;
    for (const w of walls) {
      const cx = Math.max(w.x, Math.min(x, w.x + w.w));
      const cy = Math.max(w.y, Math.min(y, w.y + w.h));
      let dx = x - cx, dy = y - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 >= r * r) continue;
      if (d2 > 1e-9) {
        const d = Math.sqrt(d2);
        x += (dx / d) * (r - d);
        y += (dy / d) * (r - d);
      } else {
        // El centro quedó adentro de la pared: salir por el lado más cercano
        const left = x - w.x, right = w.x + w.w - x, top = y - w.y, bottom = w.y + w.h - y;
        const m = Math.min(left, right, top, bottom);
        if (m === left) x = w.x - r;
        else if (m === right) x = w.x + w.w + r;
        else if (m === top) y = w.y - r;
        else y = w.y + w.h + r;
      }
      moved = true;
    }
    if (!moved) break;
  }
  return [x, y];
}

// Mueve una bala un paso y la hace rebotar. Separa los ejes: si al moverse
// en X choca, invierte vx; lo mismo con Y. Con pasos chicos esto da rebotes
// limpios contra paredes y esquinas.
export function stepBullet(b, dt, walls, r) {
  const sub = Math.max(1, Math.ceil((Math.hypot(b.vx, b.vy) * dt) / 0.05));
  const h = dt / sub;
  for (let i = 0; i < sub; i++) {
    const nx = b.x + b.vx * h;
    if (circleHitsWalls(nx, b.y, r, walls)) b.vx = -b.vx; else b.x = nx;
    const ny = b.y + b.vy * h;
    if (circleHitsWalls(b.x, ny, r, walls)) b.vy = -b.vy; else b.y = ny;
  }
}

// --- Sala -----------------------------------------------------------------

export class Room {
  constructor(code, emit) {
    this.code = code;
    this.emit = emit;           // emit(evento, datos) a todos en la sala
    this.players = new Map();   // id -> jugador
    this.bullets = [];
    this.nextBulletId = 1;
    this.round = 0;
    this.state = 'waiting';     // waiting | playing | ending
    this.stateTimer = 0;
    this.tickCount = 0;
    this.time = 0;
    this.maze = null;
    this.newRound();
  }

  get size() { return this.players.size; }

  addPlayer(id, name) {
    const used = new Set([...this.players.values()].map((p) => p.color));
    const color = COLORS.find((c) => !used.has(c)) || COLORS[this.players.size % COLORS.length];
    const p = {
      id, name, color, score: 0,
      x: 0, y: 0, a: 0, alive: false,
      input: { th: 0, tu: 0, fire: false },
      cooldown: 0,
    };
    this.players.set(id, p);
    // Con 1 o 2 jugadores arrancamos ronda nueva para que el que entra juegue ya.
    // Con más, el nuevo mira hasta la próxima ronda.
    if (this.players.size <= 2) this.newRound();
    else this.broadcastRoom();
    return p;
  }

  removePlayer(id) {
    this.players.delete(id);
    this.bullets = this.bullets.filter((b) => b.owner !== id);
    if (this.players.size === 1 && this.state !== 'waiting') this.newRound();
    else this.broadcastRoom();
  }

  setInput(id, inp) {
    const p = this.players.get(id);
    if (!p || !inp || typeof inp !== 'object') return;
    const clamp = (v) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);
    p.input = { th: clamp(inp.th), tu: clamp(inp.tu), fire: !!inp.fire };
  }

  newRound() {
    this.round++;
    const n = Math.max(1, this.players.size);
    const { cols, rows } = mazeSizeFor(n);
    this.maze = generateMaze(cols, rows, CONFIG.CELL, (Date.now() ^ (this.round * 7919)) >>> 0);
    this.bullets = [];
    const spawns = pickSpawns(this.maze, this.players.size);
    let i = 0;
    for (const p of this.players.values()) {
      const s = spawns[i++];
      p.x = s.x; p.y = s.y; p.a = s.a; p.alive = true; p.cooldown = 0.5;
    }
    this.state = this.players.size ? 'playing' : 'waiting';
    this.stateTimer = 0;
    this.emit('maze', { round: this.round, maze: this.maze });
    this.broadcastRoom();
  }

  roomInfo() {
    return {
      code: this.code,
      round: this.round,
      state: this.state,
      players: [...this.players.values()].map((p) => ({
        id: p.id, name: p.name, color: p.color, score: p.score, alive: p.alive,
      })),
    };
  }

  broadcastRoom() { this.emit('room', this.roomInfo()); }

  fire(p) {
    const mine = this.bullets.reduce((n, b) => n + (b.owner === p.id ? 1 : 0), 0);
    if (mine >= CONFIG.MAX_BULLETS) return;
    const dx = Math.cos(p.a), dy = Math.sin(p.a);
    const b = {
      id: this.nextBulletId++, owner: p.id,
      x: p.x, y: p.y,
      vx: dx * CONFIG.BULLET_SPEED, vy: dy * CONFIG.BULLET_SPEED,
      age: 0,
    };
    // Avanzar desde el centro hasta la punta del cañón rebotando si hay pared
    // pegada (si estás contra una pared, la bala te vuelve: cuidado).
    const v = Math.hypot(b.vx, b.vy);
    stepBullet(b, CONFIG.MUZZLE / v, this.maze.walls, CONFIG.BULLET_R);
    this.bullets.push(b);
    p.cooldown = CONFIG.FIRE_COOLDOWN;
    this.emit('evt', { type: 'shot', x: r2(b.x), y: r2(b.y), color: p.color });
  }

  kill(p, killerId) {
    p.alive = false;
    const killer = this.players.get(killerId);
    this.emit('evt', {
      type: 'boom', id: p.id, x: r2(p.x), y: r2(p.y), color: p.color,
      by: killer ? killer.id : null, self: killerId === p.id,
    });
    this.broadcastRoom();
  }

  tick(dt) {
    this.time += dt;
    this.tickCount++;
    const walls = this.maze.walls;
    const alivePlayers = [...this.players.values()].filter((p) => p.alive);

    // Tanques
    for (const p of alivePlayers) {
      const { th, tu } = p.input;
      p.a += tu * CONFIG.TURN_SPEED * dt;
      if (p.a > Math.PI) p.a -= Math.PI * 2;
      if (p.a < -Math.PI) p.a += Math.PI * 2;
      const sp = th * CONFIG.TANK_SPEED * (th < 0 ? 0.7 : 1);
      p.x += Math.cos(p.a) * sp * dt;
      p.y += Math.sin(p.a) * sp * dt;
      [p.x, p.y] = resolveCircle(p.x, p.y, CONFIG.TANK_R, walls);
      p.cooldown -= dt;
      if (p.input.fire && p.cooldown <= 0) this.fire(p);
    }
    // Tanques que se chocan entre sí
    for (let i = 0; i < alivePlayers.length; i++) {
      for (let j = i + 1; j < alivePlayers.length; j++) {
        const a = alivePlayers[i], b = alivePlayers[j];
        const dx = b.x - a.x, dy = b.y - a.y;
        const d = Math.hypot(dx, dy), min = CONFIG.TANK_R * 2;
        if (d < min && d > 1e-6) {
          const push = (min - d) / 2;
          a.x -= (dx / d) * push; a.y -= (dy / d) * push;
          b.x += (dx / d) * push; b.y += (dy / d) * push;
          [a.x, a.y] = resolveCircle(a.x, a.y, CONFIG.TANK_R, walls);
          [b.x, b.y] = resolveCircle(b.x, b.y, CONFIG.TANK_R, walls);
        }
      }
    }

    // Balas
    const hitR = CONFIG.TANK_R + CONFIG.BULLET_R;
    const keep = [];
    for (const b of this.bullets) {
      b.age += dt;
      if (b.age > CONFIG.BULLET_LIFE) continue;
      stepBullet(b, dt, walls, CONFIG.BULLET_R);
      let hit = false;
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        if (p.id === b.owner && b.age < CONFIG.OWNER_GRACE) continue;
        if ((p.x - b.x) ** 2 + (p.y - b.y) ** 2 < hitR * hitR) {
          this.kill(p, b.owner);
          hit = true;
          break;
        }
      }
      if (!hit) keep.push(b);
    }
    this.bullets = keep;

    // Rondas
    const alive = [...this.players.values()].filter((p) => p.alive);
    if (this.state === 'playing') {
      const endNow = this.players.size >= 2 ? alive.length <= 1 : alive.length === 0;
      if (endNow) {
        this.state = 'ending';
        this.stateTimer = this.players.size >= 2 ? CONFIG.ROUND_END_DELAY : CONFIG.SOLO_RESPAWN;
      }
    } else if (this.state === 'ending') {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        const survivors = [...this.players.values()].filter((p) => p.alive);
        let winner = null;
        if (this.players.size >= 2 && survivors.length === 1) {
          winner = survivors[0];
          winner.score++;
        }
        this.emit('evt', { type: 'roundEnd', winner: winner ? winner.id : null, name: winner ? winner.name : null });
        this.newRound();
      }
    }

    if (this.tickCount % CONFIG.SEND_EVERY === 0) this.sendSnapshot();
  }

  sendSnapshot() {
    const k = [];
    for (const p of this.players.values()) k.push([p.id, r2(p.x), r2(p.y), r3(p.a), p.alive ? 1 : 0]);
    const b = this.bullets.map((x) => [x.id, r2(x.x), r2(x.y)]);
    this.emit('snap', { t: Math.round(this.time * 1000), k, b });
  }
}

const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;
