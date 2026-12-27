// Poderes que aparecen en el laberinto. Cada tanque puede llevar uno solo a la vez,
// tiene usos limitados y se pierde al morir, al terminar la ronda o si pasan
// POWER_HOLD segundos sin usarlo. Mientras lo llevás, el botón de disparo usa el poder.

export const POWER_HOLD = 20; // segundos máximo que podés guardar un poder

export const POWERS = {
  laser:   { code: 1, label: 'Láser',         ammo: 1 },  // rayo instantáneo que rebota
  misil:   { code: 2, label: 'Teledirigido',  ammo: 1 },  // persigue al rival más cercano por el laberinto
  metra:   { code: 3, label: 'Ametralladora', ammo: 25 }, // ráfaga mientras mantenés apretado
  granada: { code: 4, label: 'Granada',       ammo: 1 },  // la tirás y volvés a apretar para que estalle en esquirlas
  minas:   { code: 5, label: 'Minas',         ammo: 3 },  // las dejás atrás; se arman y explotan si alguien pasa
};
export const POWER_TYPES = Object.keys(POWERS);

export const P = {
  // Láser
  LASER_LENGTH: 70,     // largo total del rayo, sumando rebotes
  LASER_BOUNCES: 8,
  LASER_COOLDOWN: 0.4,
  // Teledirigido
  MISSILE_SPEED: 6,
  MISSILE_R: 0.2,
  MISSILE_LIFE: 12,
  MISSILE_GRACE: 1.2,   // segundos en que no te puede pegar a vos
  MISSILE_HOMING_AFTER: 0.4,
  MISSILE_TURN: 5,      // radianes por segundo
  // Ametralladora
  MG_SPEED: 11,
  MG_R: 0.08,
  MG_LIFE: 2.2,
  MG_RATE: 0.07,        // segundos entre balas
  MG_SPREAD: 0.09,      // radianes de desvío al azar
  // Granada
  GRENADE_SPEED: 6,
  GRENADE_R: 0.22,
  GRENADE_FUSE: 3.5,    // estalla sola después de este tiempo
  GRENADE_MIN: 0.25,    // tiempo mínimo antes de poder detonarla
  FRAGS: 18,
  FRAG_SPEED: 10,
  FRAG_R: 0.07,
  FRAG_LIFE: 0.8,
  // Minas
  MINE_ARM: 1.2,        // segundos hasta que se arma
  MINE_TRIGGER: 1.0,    // distancia que la activa
  MINE_BLAST: 1.8,      // radio de la explosión
  // Cajas de poder en el mapa
  ITEM_R: 0.45,
  ITEM_EVERY_MIN: 3,
  ITEM_EVERY_MAX: 6,
};

export function maxItemsFor(players) {
  return Math.min(4, 1 + Math.ceil(players / 3));
}

// Rayo contra rectángulo (método de las franjas). Devuelve la distancia al primer
// choque y en qué eje está la cara chocada, o null.
export function rayRect(ox, oy, dx, dy, w) {
  let tmin = -Infinity, tmax = Infinity, axis = null;
  if (Math.abs(dx) < 1e-9) {
    if (ox < w.x || ox > w.x + w.w) return null;
  } else {
    let t1 = (w.x - ox) / dx, t2 = (w.x + w.w - ox) / dx;
    if (t1 > t2) [t1, t2] = [t2, t1];
    if (t1 > tmin) { tmin = t1; axis = 'x'; }
    tmax = Math.min(tmax, t2);
  }
  if (Math.abs(dy) < 1e-9) {
    if (oy < w.y || oy > w.y + w.h) return null;
  } else {
    let t1 = (w.y - oy) / dy, t2 = (w.y + w.h - oy) / dy;
    if (t1 > t2) [t1, t2] = [t2, t1];
    if (t1 > tmin) { tmin = t1; axis = 'y'; }
    tmax = Math.min(tmax, t2);
  }
  if (tmax < tmin || tmin < 1e-6) return null;
  return { t: tmin, axis };
}

// Rayo contra círculo: distancia al primer contacto o null
export function rayCircle(ox, oy, dx, dy, cx, cy, r) {
  const fx = ox - cx, fy = oy - cy;
  const b = fx * dx + fy * dy;
  const c = fx * fx + fy * fy - r * r;
  const disc = b * b - c;
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  return t >= 0 ? t : null;
}

// Traza el láser. tanks: [{id, x, y, alive}]. El que dispara no se puede pegar
// en el primer tramo (sale de adentro suyo), pero sí después de un rebote.
export function traceLaser(x, y, a, walls, tanks, shooterId, tankR) {
  let dx = Math.cos(a), dy = Math.sin(a);
  let left = P.LASER_LENGTH;
  const pts = [[x, y]];
  for (let seg = 0; seg <= P.LASER_BOUNCES && left > 0; seg++) {
    let wall = null;
    for (const w of walls) {
      const hit = rayRect(x, y, dx, dy, w);
      if (hit && (!wall || hit.t < wall.t)) wall = hit;
    }
    const reach = Math.min(left, wall ? wall.t : left);
    let victim = null, vt = Infinity;
    for (const t of tanks) {
      if (!t.alive || (seg === 0 && t.id === shooterId)) continue;
      const ht = rayCircle(x, y, dx, dy, t.x, t.y, tankR);
      if (ht !== null && ht <= reach && ht < vt) { vt = ht; victim = t; }
    }
    if (victim) {
      pts.push([x + dx * vt, y + dy * vt]);
      return { pts, victim };
    }
    x += dx * reach; y += dy * reach;
    pts.push([x, y]);
    left -= reach;
    if (!wall || reach < wall.t) break;
    if (wall.axis === 'x') dx = -dx; else dy = -dy;
    // correrse un pelito para no volver a chocar la misma cara
    x += dx * 1e-4; y += dy * 1e-4;
  }
  return { pts, victim: null };
}
