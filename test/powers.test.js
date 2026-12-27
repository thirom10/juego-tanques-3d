// Pruebas de los poderes y del laberinto nuevo, sin red.
import assert from 'node:assert/strict';
import { Room, CONFIG, mazeSizeFor } from '../server/game.js';
import { POWERS, POWER_TYPES, POWER_HOLD, P, traceLaser } from '../server/powers.js';
import { generateMaze, bfs, deadEnds } from '../server/maze.js';

const DT = 1 / 60;
const run = (room, secs, each) => { for (let t = 0; t < secs * 60; t++) { each && each(t); room.tick(DT); } };

// Sala de prueba con un pasillo largo y vacío: sin paredes internas
function testRoom(n = 2) {
  const evs = [];
  const room = new Room('T', (ev, d) => evs.push([ev, d]));
  for (let i = 0; i < n; i++) room.addPlayer('p' + i, 'P' + i);
  const W = 40, H = 8;
  room.maze = {
    cols: 10, rows: 2, cell: 4, width: W, height: H,
    h: [Array(10).fill(true), Array(10).fill(false), Array(10).fill(true)],
    v: [[true, ...Array(9).fill(false), true], [true, ...Array(9).fill(false), true]],
    walls: [
      { x: -0.15, y: -0.15, w: W + 0.3, h: 0.3 }, { x: -0.15, y: H - 0.15, w: W + 0.3, h: 0.3 },
      { x: -0.15, y: -0.15, w: 0.3, h: H + 0.3 }, { x: W - 0.15, y: -0.15, w: 0.3, h: H + 0.3 },
    ],
  };
  room.items = [];
  room.nextItemAt = Infinity; // no aparecen cajas solas
  const ps = [...room.players.values()];
  ps.forEach((p, i) => { p.x = 4 + i * 30; p.y = 4; p.a = i ? Math.PI : 0; p.cooldown = 0; p.alive = true; p.fireWas = false; });
  return { room, evs, ps };
}
const give = (p, type, room) => { p.power = { type, ammo: POWERS[type].ammo, until: room.time + POWER_HOLD }; };
const press = (room, p) => { room.setInput(p.id, { th: 0, tu: 0, fire: true }); room.tick(DT); room.setInput(p.id, { th: 0, tu: 0, fire: false }); room.tick(DT); };

// Bala normal: dura 5 segundos
{
  assert.equal(CONFIG.BULLET_LIFE, 5);
  const { room, ps } = testRoom(1);
  ps[0].a = Math.PI / 2; // dispara hacia la pared de abajo y queda rebotando
  press(room, ps[0]);
  assert.equal(room.bullets.length, 1);
  ps[0].x = 30; // correrse para que la bala que rebota no le pegue
  run(room, 4.5);
  assert.equal(room.bullets.length, 1, 'a los 4,5 s sigue');
  run(room, 0.6);
  assert.equal(room.bullets.length, 0, 'a los 5 s desaparece');
}

// Agarrar una caja: solo si no tenés poder, y te da el poder con sus usos
{
  const { room, ps, evs } = testRoom(2);
  room.items = [{ id: 99, type: 'metra', x: ps[0].x + 0.5, y: ps[0].y }, { id: 98, type: 'laser', x: ps[0].x + 0.6, y: ps[0].y }];
  room.tick(DT);
  assert.equal(ps[0].power.type, 'metra');
  assert.equal(room.items.length, 1, 'la segunda caja queda: no se pueden llevar dos');
  assert.ok(evs.some(([e, d]) => e === 'evt' && d.type === 'pickup'));
}

// Ametralladora: 25 balas y se termina
{
  const { room, ps } = testRoom(2);
  ps[0].a = 0; ps[1].x = 36; // las balas de ametralladora no llegan a 30 unidades
  give(ps[0], 'metra', room);
  room.setInput('p0', { th: 0, tu: 0, fire: true });
  const ids = new Set();
  run(room, 3, () => { for (const b of room.bullets) if (b.kind === 'mg') ids.add(b.id); });
  assert.equal(ps[0].power, null, 'se gastó');
  assert.equal(ids.size, POWERS.metra.ammo, `tiró ${ids.size} balas`);
  assert.equal(ps[0].alive && ps[1].alive, true);
  const shot = room.bullets.filter((b) => b.kind === 'n').length;
  assert.ok(shot >= 1, 'después vuelve al cañón normal');
}

// Láser: un uso, rebota y mata
{
  const { room, ps } = testRoom(2);
  give(ps[0], 'laser', room);
  press(room, ps[0]);
  assert.equal(ps[1].alive, false, 'el láser mata al de enfrente');
  assert.equal(ps[0].power, null, 'un solo uso');
  // Rebote: rayo a 45° en el pasillo de 8 de alto pega en las paredes
  const res = traceLaser(4, 4, Math.PI / 4, room.maze.walls, [], 'x', CONFIG.TANK_R);
  assert.ok(res.pts.length > 3, 'el láser rebota varias veces');
  const len = res.pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - res.pts[i][0], p[1] - res.pts[i][1]), 0);
  assert.ok(len <= P.LASER_LENGTH + 0.01, 'no pasa del largo máximo');
  // Te podés matar con tu propio láser después de un rebote
  const back = traceLaser(36, 4, 0, room.maze.walls, [{ id: 'yo', x: 36, y: 4, alive: true }], 'yo', CONFIG.TANK_R);
  assert.equal(back.victim && back.victim.id, 'yo');
}

// Teledirigido: un uso y persigue a un rival que está a la vuelta
{
  const { room, ps } = testRoom(2);
  ps[0].x = 4; ps[0].y = 2; ps[0].a = 0;
  ps[1].x = 34; ps[1].y = 6; // otra fila, no en línea recta
  give(ps[0], 'misil', room);
  press(room, ps[0]);
  assert.equal(ps[0].power, null);
  assert.equal(room.bullets.filter((b) => b.kind === 'mis').length, 1);
  let dead = false;
  run(room, P.MISSILE_LIFE, () => { if (!ps[1].alive) dead = true; });
  assert.ok(dead, 'el misil alcanza al rival');
}

// Teledirigido en un laberinto real: llega por los pasillos
{
  let hits = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const room = new Room('M', () => {});
    room.addPlayer('a', 'A'); room.addPlayer('b', 'B');
    room.maze = generateMaze(9, 7, 4, seed);
    room.nextItemAt = Infinity;
    const [a, b] = [...room.players.values()];
    a.x = 2; a.y = 2; a.a = 0; b.x = 22; b.y = 18; a.fireWas = false; a.cooldown = 0;
    give(a, 'misil', room);
    press(room, a);
    let dead = false;
    run(room, P.MISSILE_LIFE, () => { if (!b.alive) dead = true; });
    if (dead) hits++;
  }
  assert.ok(hits >= 7, `el misil llegó en ${hits} de 10 laberintos`);
  console.log(`  teledirigido: llegó en ${hits} de 10 laberintos al azar`);
}

// Granada: un uso, estalla al volver a apretar y suelta esquirlas que duran poco
{
  const { room, ps, evs } = testRoom(2);
  ps[1].x = 20; ps[1].y = 6.5;
  give(ps[0], 'granada', room);
  press(room, ps[0]);
  assert.equal(ps[0].power, null);
  assert.ok(ps[0].grenade, 'granada en vuelo');
  run(room, 1);
  press(room, ps[0]);
  assert.ok(evs.some(([e, d]) => e === 'evt' && d.type === 'blast'), 'estalló');
  assert.equal(room.bullets.filter((b) => b.kind === 'frag').length <= P.FRAGS, true);
  run(room, P.FRAG_LIFE + 0.1);
  assert.equal(room.bullets.filter((b) => b.kind === 'frag').length, 0, 'las esquirlas desaparecen');
  // Si no la detonás, estalla sola
  const t2 = testRoom(1);
  give(t2.ps[0], 'granada', t2.room);
  press(t2.room, t2.ps[0]);
  run(t2.room, P.GRENADE_FUSE + 0.1);
  assert.ok(t2.evs.some(([e, d]) => e === 'evt' && d.type === 'blast'), 'estalla sola');
}

// Minas: 3 usos, se arman y explotan cuando pasa alguien
{
  const { room, ps } = testRoom(2);
  ps[1].x = 30;
  give(ps[0], 'minas', room);
  for (let i = 0; i < 3; i++) { press(room, ps[0]); run(room, 0.35, () => room.setInput('p0', { th: 1, tu: 0, fire: false })); }
  assert.equal(room.mines.length, 3);
  assert.equal(ps[0].power, null, 'tres minas y se termina');
  room.setInput('p0', { th: 0, tu: 0, fire: false });
  const mine = room.mines[0];
  ps[1].x = mine.x + 3; ps[1].y = mine.y; ps[1].a = Math.PI;
  room.setInput('p1', { th: 1, tu: 0, fire: false });
  run(room, 2);
  assert.equal(ps[1].alive, false, 'la mina explota al pasar');
}

// Una mina recién puesta no explota hasta armarse
{
  const { room, ps } = testRoom(2);
  give(ps[0], 'minas', room);
  press(room, ps[0]);
  run(room, P.MINE_ARM * 0.5);
  assert.equal(ps[0].alive, true, 'no explota antes de armarse');
}

// El poder vence si no lo usás
{
  const { room, ps } = testRoom(2);
  give(ps[0], 'laser', room);
  run(room, POWER_HOLD + 0.1, () => room.setInput('p0', { th: 0, tu: 0, fire: false }));
  press(room, ps[0]);
  assert.equal(ps[1].alive, true, 'pasados 20 s ya no tenés el láser');
}

// Morir o empezar ronda nueva saca el poder y limpia el mapa
{
  const { room, ps } = testRoom(2);
  give(ps[0], 'laser', room);
  room.mines.push({ id: 1, owner: 'p0', x: 1, y: 1, armAt: 0 });
  room.kill(ps[0], 'p1');
  assert.equal(ps[0].power, null);
  run(room, CONFIG.ROUND_END_DELAY + 0.2);
  assert.equal(room.mines.length, 0);
  assert.equal(room.items.length, 0);
}

// Las cajas aparecen solas con límite según jugadores
{
  const room = new Room('I', () => {});
  for (let i = 0; i < 4; i++) room.addPlayer('p' + i, 'P');
  for (const p of room.players.values()) p.alive = true;
  let max = 0;
  run(room, 60, (t) => { for (const p of room.players.values()) p.power = { type: 'laser', ammo: 1, until: Infinity }; max = Math.max(max, room.items.length); });
  assert.ok(max >= 1 && max <= 3, `con 4 jugadores hubo hasta ${max} cajas a la vez`);
}

// Laberinto: crece con los jugadores, conectado y casi sin callejones sin salida
{
  let prev = 0, de = 0, cells = 0;
  for (const n of [2, 4, 6, 8, 10]) {
    const { cols, rows } = mazeSizeFor(n);
    assert.ok(cols * rows > prev, 'más jugadores, laberinto más grande');
    prev = cols * rows;
    for (let s = 1; s <= 30; s++) {
      const m = generateMaze(cols, rows, 4, s * 13 + n);
      assert.ok(bfs(m, 0, 0).flat().every((d) => d >= 0), 'todas las celdas se pueden alcanzar');
      de += deadEnds(m); cells += cols * rows;
    }
  }
  assert.ok(de / cells < 0.05, `callejones sin salida: ${(100 * de / cells).toFixed(1)}%`);
  console.log(`  laberintos: ${(100 * de / cells).toFixed(1)}% de celdas son callejones sin salida`);
}

console.log('powers.test: OK');
