// Generador de laberintos.
// Usa "recursive backtracking" sobre una grilla de celdas y después abre
// algunas paredes extra para que haya varios caminos (si no, el juego se
// vuelve un pasillo y no hay lugar para esquivar).
// Las paredes salen como rectángulos alineados a los ejes: {x, y, w, h},
// con (x, y) como esquina mínima. Así el servidor calcula colisiones fácil
// y el cliente arma una caja 3D por rectángulo.

export const WALL_T = 0.3; // grosor de pared
export const DEAD_END_KEEP = 0.1; // chance de dejar un callejón sin salida

export function makeRng(seed) {
  // mulberry32: rápido y suficiente para un juego
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateMaze(cols, rows, cell, seed = Date.now()) {
  const rng = makeRng(seed);
  // h[r][c]: pared horizontal arriba de la celda (r, c); r va de 0 a rows
  // v[r][c]: pared vertical a la izquierda de la celda (r, c); c va de 0 a cols
  const h = Array.from({ length: rows + 1 }, () => Array(cols).fill(true));
  const v = Array.from({ length: rows }, () => Array(cols + 1).fill(true));
  const visited = Array.from({ length: rows }, () => Array(cols).fill(false));

  const stack = [[Math.floor(rng() * rows), Math.floor(rng() * cols)]];
  visited[stack[0][0]][stack[0][1]] = true;
  while (stack.length) {
    const [r, c] = stack[stack.length - 1];
    const opts = [];
    if (r > 0 && !visited[r - 1][c]) opts.push([r - 1, c, 'up']);
    if (r < rows - 1 && !visited[r + 1][c]) opts.push([r + 1, c, 'down']);
    if (c > 0 && !visited[r][c - 1]) opts.push([r, c - 1, 'left']);
    if (c < cols - 1 && !visited[r][c + 1]) opts.push([r, c + 1, 'right']);
    if (!opts.length) { stack.pop(); continue; }
    const [nr, nc, dir] = opts[Math.floor(rng() * opts.length)];
    if (dir === 'up') h[r][c] = false;
    if (dir === 'down') h[r + 1][c] = false;
    if (dir === 'left') v[r][c] = false;
    if (dir === 'right') v[r][c + 1] = false;
    visited[nr][nc] = true;
    stack.push([nr, nc]);
  }

  // Sacar casi todos los callejones sin salida: una celda con 3 paredes es
  // una trampa donde te acorralan. Dejamos alguno muy de vez en cuando.
  const wallsAround = (r, c) => (h[r][c] ? 1 : 0) + (h[r + 1][c] ? 1 : 0) + (v[r][c] ? 1 : 0) + (v[r][c + 1] ? 1 : 0);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (wallsAround(r, c) < 3 || rng() < DEAD_END_KEEP) continue;
      const opts = [];
      if (r > 0 && h[r][c]) opts.push(() => { h[r][c] = false; });
      if (r < rows - 1 && h[r + 1][c]) opts.push(() => { h[r + 1][c] = false; });
      if (c > 0 && v[r][c]) opts.push(() => { v[r][c] = false; });
      if (c < cols - 1 && v[r][c + 1]) opts.push(() => { v[r][c + 1] = false; });
      if (opts.length) opts[Math.floor(rng() * opts.length)]();
    }
  }

  // Abrir paredes internas extra (~15% de las celdas) para que haya rodeos
  const extra = Math.floor(cols * rows * 0.15);
  for (let i = 0; i < extra; i++) {
    if (rng() < 0.5) {
      const r = 1 + Math.floor(rng() * (rows - 1));
      const c = Math.floor(rng() * cols);
      if (rows > 1) h[r][c] = false;
    } else {
      const r = Math.floor(rng() * rows);
      const c = 1 + Math.floor(rng() * (cols - 1));
      if (cols > 1) v[r][c] = false;
    }
  }

  // Convertir a rectángulos, uniendo tramos seguidos en una sola pared
  const walls = [];
  const t = WALL_T;
  for (let r = 0; r <= rows; r++) {
    let start = -1;
    for (let c = 0; c <= cols; c++) {
      const on = c < cols && h[r][c];
      if (on && start < 0) start = c;
      if (!on && start >= 0) {
        walls.push({ x: start * cell - t / 2, y: r * cell - t / 2, w: (c - start) * cell + t, h: t });
        start = -1;
      }
    }
  }
  for (let c = 0; c <= cols; c++) {
    let start = -1;
    for (let r = 0; r <= rows; r++) {
      const on = r < rows && v[r][c];
      if (on && start < 0) start = r;
      if (!on && start >= 0) {
        walls.push({ x: c * cell - t / 2, y: start * cell - t / 2, w: t, h: (r - start) * cell + t });
        start = -1;
      }
    }
  }

  // h y v quedan en el laberinto: el misil teledirigido los usa para buscar camino
  return { cols, rows, cell, width: cols * cell, height: rows * cell, walls, seed, h, v };
}

// ¿Se puede pasar de la celda (r, c) a la vecina en esa dirección?
export function canPass(maze, r, c, dr, dc) {
  const nr = r + dr, nc = c + dc;
  if (nr < 0 || nc < 0 || nr >= maze.rows || nc >= maze.cols) return false;
  if (dr === -1) return !maze.h[r][c];
  if (dr === 1) return !maze.h[r + 1][c];
  if (dc === -1) return !maze.v[r][c];
  return !maze.v[r][c + 1];
}

export function cellOf(maze, x, y) {
  return [
    Math.max(0, Math.min(maze.rows - 1, Math.floor(y / maze.cell))),
    Math.max(0, Math.min(maze.cols - 1, Math.floor(x / maze.cell))),
  ];
}

// Distancias en celdas desde (r, c) a todas las demás, recorriendo el laberinto
export function bfs(maze, r0, c0) {
  const dist = Array.from({ length: maze.rows }, () => Array(maze.cols).fill(-1));
  const q = [[r0, c0]];
  dist[r0][c0] = 0;
  for (let i = 0; i < q.length; i++) {
    const [r, c] = q[i];
    for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      if (!canPass(maze, r, c, dr, dc)) continue;
      const nr = r + dr, nc = c + dc;
      if (dist[nr][nc] >= 0) continue;
      dist[nr][nc] = dist[r][c] + 1;
      q.push([nr, nc]);
    }
  }
  return dist;
}

export function deadEnds(maze) {
  let n = 0;
  for (let r = 0; r < maze.rows; r++) {
    for (let c = 0; c < maze.cols; c++) {
      const w = (maze.h[r][c] ? 1 : 0) + (maze.h[r + 1][c] ? 1 : 0) + (maze.v[r][c] ? 1 : 0) + (maze.v[r][c + 1] ? 1 : 0);
      if (w >= 3) n++;
    }
  }
  return n;
}

// Celdas de aparición separadas entre sí lo más posible
export function pickSpawns(maze, n, rng = Math.random) {
  const cells = [];
  for (let r = 0; r < maze.rows; r++) for (let c = 0; c < maze.cols; c++) cells.push([r, c]);
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  const chosen = [];
  for (const minD of [3, 2, 1, 0]) {
    for (const cell of cells) {
      if (chosen.length >= n) break;
      if (chosen.includes(cell)) continue;
      const ok = chosen.every(([r, c]) => Math.abs(r - cell[0]) + Math.abs(c - cell[1]) >= minD);
      if (ok) chosen.push(cell);
    }
    if (chosen.length >= n) break;
  }
  return chosen.map(([r, c]) => ({
    x: (c + 0.5) * maze.cell,
    y: (r + 0.5) * maze.cell,
    a: Math.floor(rng() * 4) * (Math.PI / 2),
  }));
}
