// Prueba rápida de la escena sin navegador: usa Three.js en Node con un renderer falso
// y un canvas falso, para detectar errores de lógica al armar laberinto, tanques y efectos.
import assert from 'node:assert/strict';
const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => ((t[k] = v), true) });
globalThis.window = { innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1, addEventListener() {} };
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
const { GameScene } = await import('../public/js/scene.js');
const { generateMaze } = await import('../server/maze.js');

let renders = 0;
const renderer = { setPixelRatio() {}, setSize() {}, render() { renders++; }, shadowMap: {} };
const s = new GameScene(null, { renderer });
s.setMaze(generateMaze(9, 6, 4, 42));
const players = Array.from({ length: 10 }, (_, i) => ({ id: 'p' + i, name: 'P' + i, color: '#ff0000', score: 0, alive: true }));
s.syncTanks(players);
assert.equal(s.tanks.size, 10);
for (let f = 0; f < 120; f++) {
  s.updateState(players.map((p, i) => ({ id: p.id, x: 2 + i * 2, y: 4, a: f * 0.05, alive: f < 60 || i % 2 })),
    [{ id: 1, x: 3, y: 3 }, { id: f, x: f * 0.1, y: 5 }], 1 / 60);
  if (f === 30) { s.explode(4, 4, '#00ff00'); s.recoil(2, 4); }
  s.render();
}
assert.equal(s.particles.length, 0, 'las explosiones se limpian solas');
s.setMaze(generateMaze(13, 9, 4, 7));
s.syncTanks(players.slice(0, 3));
assert.equal(s.tanks.size, 3);
console.log('scene.smoke: OK', renders, 'cuadros');
