// Lógica de una sala. El servidor es la autoridad: los clientes solo mandan
// lo que aprietan y reciben el estado. Así nadie puede hacer trampa
// moviendo su tanque a mano, y todos ven lo mismo.

import { generateMaze, pickSpawns, cellOf, bfs, canPass } from './maze.js';
import { POWERS, POWER_TYPES, POWER_HOLD, P, maxItemsFor, traceLaser } from './powers.js';

export const CONFIG = {
  TICK_HZ: 60,          // pasos de física por segundo
  SEND_EVERY: 2,        // mandar estado cada 2 pasos (30 por segundo)
  CELL: 4,              // tamaño de celda del laberinto
  TANK_R: 0.7,          // radio de choque del tanque
  TANK_SPEED: 4.2,      // unidades por segundo
  TURN_SPEED: 3.3,      // radianes por segundo
  BULLET_R: 0.13,
  BULLET_SPEED: 8.5,
  BULLET_LIFE: 5,       // segundos antes de que la bala desaparezca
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

// El laberinto crece con la cantidad de jugadores: 2 jugadores 9x7, 4 jugadores 11x8,
// 6 jugadores 13x9, 10 jugadores 17x11 (celdas de 4 unidades).
export function mazeSizeFor(n) {
  const k = Math.max(2, n);
  return { cols: Math.min(18, 7 + k), rows: Math.min(12, 5 + Math.ceil(k * 0.6)) };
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

const KIND = { n: 0, mg: 1, mis: 2, gr: 3, frag: 4 };

export class Room {
  constructor(code, emit) {
    this.code = code;
    this.emit = emit;           // emit(evento, datos) a todos en la sala
    this.players = new Map();   // id -> jugador
    this.bullets = [];          // balas, misiles, granadas y esquirlas
    this.mines = [];
    this.items = [];            // cajas de poder en el mapa
    this.nextId = 1;
    this.round = 0;
    this.state = 'waiting';     // waiting | playing | ending
    this.stateTimer = 0;
    this.tickCount = 0;
    this.time = 0;
    this.nextItemAt = 0;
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
      fireWas: false, cooldown: 0,
      power: null,          // { type, ammo, until }
      grenade: null,        // granada propia en vuelo, para detonarla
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
    this.mines = this.mines.filter((m) => m.owner !== id);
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
    this.mines = [];
    this.items = [];
    this.nextItemAt = this.time + 1.5 + Math.random() * 1.5;
    const spawns = pickSpawns(this.maze, this.players.size);
    let i = 0;
    for (const p of this.players.values()) {
      const s = spawns[i++];
      p.x = s.x; p.y = s.y; p.a = s.a; p.alive = true; p.cooldown = 0.5;
      p.power = null; p.grenade = null; p.fireWas = true;
    }
    this.state = this.players.size ? 'playing' : 'waiting';
    this.stateTimer = 0;
    // h y v (estructura interna del laberinto) no hacen falta en el cliente
    const { h, v, ...mazeForClient } = this.maze;
    this.emit('maze', { round: this.round, maze: mazeForClient });
    this.broadcastRoom();
  }

  mazeForClient() {
    const { h, v, ...m } = this.maze;
    return m;
  }

  roomInfo() {
    return {
      code: this.code,
      round: this.round,
      state: this.state,
      powers: Object.fromEntries(POWER_TYPES.map((t) => [POWERS[t].code, POWERS[t].label])),
      players: [...this.players.values()].map((p) => ({
        id: p.id, name: p.name, color: p.color, score: p.score, alive: p.alive,
      })),
    };
  }

  broadcastRoom() { this.emit('room', this.roomInfo()); }

  // --- Disparos -------------------------------------------------------------

  addProjectile(p, kind, angle, speed, r, life, grace, extra = {}) {
    const b = {
      id: this.nextId++, owner: p.id, kind,
      x: p.x, y: p.y,
      vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
      r, life, grace, age: 0, ...extra,
    };
    // Avanzar desde el centro hasta la punta del cañón rebotando si hay pared
    // pegada (si estás contra una pared, la bala te vuelve: cuidado).
    stepBullet(b, CONFIG.MUZZLE / speed, this.maze.walls, r);
    this.bullets.push(b);
    return b;
  }

  fire(p) {
    const mine = this.bullets.reduce((n, b) => n + (b.owner === p.id && b.kind === 'n' ? 1 : 0), 0);
    if (mine >= CONFIG.MAX_BULLETS) return;
    const b = this.addProjectile(p, 'n', p.a, CONFIG.BULLET_SPEED, CONFIG.BULLET_R, CONFIG.BULLET_LIFE, CONFIG.OWNER_GRACE);
    p.cooldown = CONFIG.FIRE_COOLDOWN;
    this.emit('evt', { type: 'shot', x: r2(b.x), y: r2(b.y), color: p.color });
  }

  usePower(p, press) {
    const pw = p.power;
    if (this.time > pw.until) { p.power = null; return false; }
    if (pw.type === 'metra') {
      if (p.input.fire && p.cooldown <= 0) {
        const ang = p.a + (Math.random() * 2 - 1) * P.MG_SPREAD;
        this.addProjectile(p, 'mg', ang, P.MG_SPEED, P.MG_R, P.MG_LIFE, CONFIG.OWNER_GRACE);
        p.cooldown = P.MG_RATE;
        pw.ammo--;
      }
    } else if (press && p.cooldown <= 0) {
      if (pw.type === 'laser') {
        const tanks = [...this.players.values()];
        const { pts, victim } = traceLaser(p.x, p.y, p.a, this.maze.walls, tanks, p.id, CONFIG.TANK_R);
        this.emit('evt', { type: 'laser', pts: pts.map(([x, y]) => [r2(x), r2(y)]), color: p.color });
        if (victim) this.kill(victim, p.id);
        p.cooldown = P.LASER_COOLDOWN;
      } else if (pw.type === 'misil') {
        this.addProjectile(p, 'mis', p.a, P.MISSILE_SPEED, P.MISSILE_R, P.MISSILE_LIFE, P.MISSILE_GRACE, { route: null, routeAt: -1 });
        p.cooldown = CONFIG.FIRE_COOLDOWN;
      } else if (pw.type === 'granada') {
        p.grenade = this.addProjectile(p, 'gr', p.a, P.GRENADE_SPEED, P.GRENADE_R, P.GRENADE_FUSE, CONFIG.OWNER_GRACE);
        p.cooldown = CONFIG.FIRE_COOLDOWN;
      } else if (pw.type === 'minas') {
        let mx = p.x - Math.cos(p.a) * 1.0, my = p.y - Math.sin(p.a) * 1.0;
        if (circleHitsWalls(mx, my, 0.3, this.maze.walls)) { mx = p.x; my = p.y; }
        this.mines.push({ id: this.nextId++, owner: p.id, x: mx, y: my, armAt: this.time + P.MINE_ARM });
        p.cooldown = CONFIG.FIRE_COOLDOWN;
      }
      pw.ammo--;
    }
    if (pw.ammo <= 0) p.power = null;
    return true;
  }

  detonate(g) {
    this.bullets = this.bullets.filter((b) => b !== g);
    const owner = this.players.get(g.owner);
    if (owner && owner.grenade === g) owner.grenade = null;
    for (let i = 0; i < P.FRAGS; i++) {
      const ang = (i / P.FRAGS) * Math.PI * 2 + Math.random() * 0.2;
      this.bullets.push({
        id: this.nextId++, owner: g.owner, kind: 'frag', x: g.x, y: g.y,
        vx: Math.cos(ang) * P.FRAG_SPEED, vy: Math.sin(ang) * P.FRAG_SPEED,
        r: P.FRAG_R, life: P.FRAG_LIFE, grace: 0, age: 0,
      });
    }
    this.emit('evt', { type: 'blast', x: r2(g.x), y: r2(g.y), color: owner ? owner.color : '#ffffff' });
  }

  // Misil teledirigido: busca al rival más cercano siguiendo los pasillos
  steerMissile(b, dt) {
    if (b.age < P.MISSILE_HOMING_AFTER) return;
    const m = this.maze;
    const [br, bc] = cellOf(m, b.x, b.y);
    if (b.routeAt < 0 || this.time - b.routeAt > 0.2) {
      const dist = bfs(m, br, bc);
      let target = null, best = Infinity;
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        if (p.id === b.owner && (b.age < P.MISSILE_GRACE + 0.5 || this.players.size > 1 && this.aliveCount() > 1)) continue;
        const [pr, pc] = cellOf(m, p.x, p.y);
        const d = dist[pr][pc];
        if (d >= 0 && d < best) { best = d; target = p; }
      }
      b.target = target ? target.id : null;
      b.route = target ? bfs(m, ...cellOf(m, target.x, target.y)) : null;
      b.routeAt = this.time;
    }
    const target = b.target && this.players.get(b.target);
    if (!target || !target.alive || !b.route) return;
    let gx = target.x, gy = target.y;
    const here = b.route[br][bc];
    if (here > 0) {
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        if (canPass(m, br, bc, dr, dc) && b.route[br + dr][bc + dc] === here - 1) {
          gx = (bc + dc + 0.5) * m.cell; gy = (br + dr + 0.5) * m.cell;
          break;
        }
      }
    }
    const want = Math.atan2(gy - b.y, gx - b.x);
    const cur = Math.atan2(b.vy, b.vx);
    let d = want - cur;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    const turn = Math.max(-P.MISSILE_TURN * dt, Math.min(P.MISSILE_TURN * dt, d));
    const sp = Math.hypot(b.vx, b.vy);
    b.vx = Math.cos(cur + turn) * sp; b.vy = Math.sin(cur + turn) * sp;
  }

  aliveCount() {
    let n = 0;
    for (const p of this.players.values()) if (p.alive) n++;
    return n;
  }

  kill(p, killerId) {
    if (!p.alive) return;
    p.alive = false;
    p.power = null;
    const killer = this.players.get(killerId);
    this.emit('evt', {
      type: 'boom', id: p.id, x: r2(p.x), y: r2(p.y), color: p.color,
      by: killer ? killer.id : null, self: killerId === p.id,
    });
    this.broadcastRoom();
  }

  spawnItem() {
    const m = this.maze;
    const tanks = [...this.players.values()].filter((p) => p.alive);
    for (let tries = 0; tries < 30; tries++) {
      const c = Math.floor(Math.random() * m.cols), r = Math.floor(Math.random() * m.rows);
      const x = (c + 0.5) * m.cell, y = (r + 0.5) * m.cell;
      if (tanks.some((p) => Math.hypot(p.x - x, p.y - y) < m.cell * 1.5)) continue;
      if (this.items.some((it) => Math.hypot(it.x - x, it.y - y) < m.cell)) continue;
      const type = POWER_TYPES[Math.floor(Math.random() * POWER_TYPES.length)];
      this.items.push({ id: this.nextId++, type, x, y });
      return;
    }
  }

  // --- Paso de simulación -----------------------------------------------------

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

      const press = p.input.fire && !p.fireWas;
      p.fireWas = p.input.fire;
      if (p.grenade) {
        // Con una granada en vuelo, apretar de nuevo la hace estallar
        if (press && p.grenade.age >= P.GRENADE_MIN) this.detonate(p.grenade);
        continue;
      }
      if (p.power) { if (this.usePower(p, press)) continue; }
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

    // Cajas de poder
    if (this.state === 'playing' && this.time >= this.nextItemAt) {
      if (this.items.length < maxItemsFor(this.players.size)) this.spawnItem();
      this.nextItemAt = this.time + P.ITEM_EVERY_MIN + Math.random() * (P.ITEM_EVERY_MAX - P.ITEM_EVERY_MIN);
    }
    for (const p of alivePlayers) {
      if (!p.alive || p.power || p.grenade) continue;
      const it = this.items.find((it) => Math.hypot(it.x - p.x, it.y - p.y) < CONFIG.TANK_R + P.ITEM_R);
      if (!it) continue;
      this.items = this.items.filter((x) => x !== it);
      const def = POWERS[it.type];
      p.power = { type: it.type, ammo: def.ammo, until: this.time + POWER_HOLD };
      this.emit('evt', { type: 'pickup', id: p.id, power: def.code, label: def.label, x: r2(it.x), y: r2(it.y) });
    }

    // Balas
    const keep = [];
    const grenadesToBlow = [];
    for (const b of this.bullets) {
      b.age += dt;
      if (b.age > b.life) {
        if (b.kind === 'gr') grenadesToBlow.push(b);
        continue;
      }
      if (b.kind === 'mis') this.steerMissile(b, dt);
      stepBullet(b, dt, walls, b.r);
      let hit = false;
      const hitR = CONFIG.TANK_R + b.r;
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        if (p.id === b.owner && b.age < b.grace) continue;
        if ((p.x - b.x) ** 2 + (p.y - b.y) ** 2 < hitR * hitR) {
          this.kill(p, b.owner);
          hit = true;
          break;
        }
      }
      if (hit) {
        const owner = this.players.get(b.owner);
        if (owner && owner.grenade === b) owner.grenade = null;
      } else keep.push(b);
    }
    this.bullets = keep;
    for (const g of grenadesToBlow) { this.bullets.push(g); this.detonate(g); }

    // Minas
    const left = [];
    for (const m of this.mines) {
      const armed = this.time >= m.armAt;
      const trig = armed && [...this.players.values()].some((p) => p.alive && Math.hypot(p.x - m.x, p.y - m.y) < P.MINE_TRIGGER + CONFIG.TANK_R * 0.3);
      if (!trig) { left.push(m); continue; }
      this.emit('evt', { type: 'blast', x: r2(m.x), y: r2(m.y), color: '#ffaa33' });
      for (const p of this.players.values()) {
        if (p.alive && Math.hypot(p.x - m.x, p.y - m.y) < P.MINE_BLAST) this.kill(p, m.owner);
      }
    }
    this.mines = left;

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
    for (const p of this.players.values()) {
      const pw = p.power ? POWERS[p.power.type].code : (p.grenade ? POWERS.granada.code : 0);
      const ammo = p.power ? p.power.ammo : 0;
      k.push([p.id, r2(p.x), r2(p.y), r3(p.a), p.alive ? 1 : 0, pw, ammo]);
    }
    const b = this.bullets.map((x) => [x.id, r2(x.x), r2(x.y), KIND[x.kind], r2(Math.atan2(x.vy, x.vx))]);
    const m = this.mines.map((x) => [x.id, r2(x.x), r2(x.y), x.owner, this.time >= x.armAt ? 1 : 0]);
    const i = this.items.map((x) => [x.id, r2(x.x), r2(x.y), POWERS[x.type].code]);
    this.emit('snap', { t: Math.round(this.time * 1000), k, b, m, i });
  }
}

const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;
