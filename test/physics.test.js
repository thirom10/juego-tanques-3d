// Pruebas de física sin red: laberinto cerrado, rebotes, tanques que no atraviesan paredes.
import assert from 'node:assert/strict';
import { generateMaze, pickSpawns } from '../server/maze.js';
import { Room, CONFIG, stepBullet, circleHitsWalls } from '../server/game.js';

// 1. Una bala contra una pared vertical rebota y vuelve
{
  const walls = [{ x: 5, y: -10, w: 0.3, h: 20 }];
  const b = { x: 0, y: 0, vx: 8, vy: 0 };
  for (let i = 0; i < 120; i++) stepBullet(b, 1 / 60, walls, 0.13);
  assert.ok(b.vx < 0, 'la bala debería ir para atrás después del rebote');
  assert.ok(b.x < 5, 'la bala no cruza la pared');
}

// 2. Muchos laberintos: balas y tanques nunca salen del mapa
let escaped = 0;
for (let seed = 1; seed <= 40; seed++) {
  const events = [];
  const room = new Room('TEST', (ev, d) => events.push(ev));
  for (let i = 0; i < 6; i++) room.addPlayer('p' + i, 'Bot' + i);
  // Mantener el mismo laberinto: sin muertes ni fin de ronda en esta prueba
  const m = room.maze;
  for (let t = 0; t < 60 * 20; t++) {
    for (const p of room.players.values()) {
      if (t % 30 === 0) room.setInput(p.id, { th: Math.random() * 2 - 1, tu: Math.random() * 2 - 1, fire: Math.random() < 0.5 });
    }
    room.tick(1 / 60);
    for (const p of room.players.values()) {
      if (p.x < 0 || p.y < 0 || p.x > room.maze.width || p.y > room.maze.height) escaped++;
      if (p.alive && circleHitsWalls(p.x, p.y, CONFIG.TANK_R - 0.02, room.maze.walls)) escaped++;
    }
    for (const b of room.bullets) {
      if (b.x < 0 || b.y < 0 || b.x > room.maze.width || b.y > room.maze.height) escaped++;
    }
  }
  assert.ok(events.includes('evt'), 'debería haber disparos o muertes');
}
assert.equal(escaped, 0, `hubo ${escaped} casos de tanques o balas fuera del laberinto o metidos en paredes`);

// 3. Rondas: con 2 jugadores, si uno muere el otro gana un punto
{
  const evs = [];
  const room = new Room('R', (ev, d) => evs.push([ev, d]));
  room.addPlayer('a', 'A'); room.addPlayer('b', 'B');
  const a = room.players.get('a'), b = room.players.get('b');
  room.kill(b, 'a');
  for (let t = 0; t < 60 * (CONFIG.ROUND_END_DELAY + 0.5); t++) room.tick(1 / 60);
  assert.equal(a.score, 1, 'A tendría que tener 1 punto');
  assert.equal(b.alive, true, 'B revive en la ronda nueva');
  assert.ok(evs.some(([e, d]) => e === 'evt' && d.type === 'roundEnd' && d.winner === 'a'));
}

// 4. Spawns distintos
{
  const m = generateMaze(13, 9, 4, 123);
  const s = pickSpawns(m, 10);
  assert.equal(new Set(s.map((p) => p.x + ',' + p.y)).size, 10);
}

console.log('physics.test: OK');
