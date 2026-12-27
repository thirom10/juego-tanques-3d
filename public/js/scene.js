// Todo lo visual: escena, cámara, laberinto, tanques low-poly, balas y explosiones.
// Las coordenadas del servidor son 2D (x, y); en 3D las ponemos en (x, z).

import * as THREE from 'three';

// Colores de cada poder (mismo número que manda el servidor)
export const POWER_COLORS = { 1: '#ff3b3b', 2: '#ff9f1a', 3: '#ffe14d', 4: '#59d65c', 5: '#b06bff' };
const POWER_LETTERS = { 1: 'L', 2: 'T', 3: 'A', 4: 'G', 5: 'M' };

export class GameScene {
  constructor(canvas, opts = {}) {
    this.renderer = opts.renderer || new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#1b1f24');
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 500);

    const hemi = new THREE.HemisphereLight('#dfe9f3', '#3a3226', 0.9);
    this.scene.add(hemi);
    this.sun = new THREE.DirectionalLight('#ffffff', 1.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.scene.add(this.sun, this.sun.target);

    this.mazeGroup = new THREE.Group();
    this.scene.add(this.mazeGroup);
    this.tanks = new Map();     // id -> { group, turret, label, color }
    this.bullets = new Map();   // id -> mesh
    this.particles = [];
    this.mazeSize = { w: 20, h: 20 };

    this.bulletGeo = new THREE.SphereGeometry(0.13, 10, 8);
    this.bulletMat = new THREE.MeshStandardMaterial({ color: '#222', roughness: 0.4, metalness: 0.3 });
    this.debrisGeo = new THREE.BoxGeometry(0.18, 0.18, 0.18);

    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.fitCamera();
  }

  // Cámara de arriba, un poco inclinada, que entra todo el laberinto
  fitCamera() {
    const { w, h } = this.mazeSize;
    const cx = w / 2, cz = h / 2;
    const tilt = 0.32; // cuánto se inclina (0 = cenital)
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const needH = (h * 1.12) / (2 * Math.tan(vfov / 2));
    const needW = (w * 1.08) / (2 * Math.tan(vfov / 2) * this.camera.aspect);
    const dist = Math.max(needH, needW) + 2;
    this.camera.position.set(cx, dist * Math.cos(tilt), cz + dist * Math.sin(tilt));
    this.camera.lookAt(cx, 0, cz);

    const d = Math.max(w, h);
    this.sun.position.set(cx - d * 0.4, d * 1.2, cz - d * 0.6);
    this.sun.target.position.set(cx, 0, cz);
    const cam = this.sun.shadow.camera;
    cam.left = -d; cam.right = d; cam.top = d; cam.bottom = -d; cam.near = 1; cam.far = d * 4;
    cam.updateProjectionMatrix();
  }

  setMaze(maze) {
    for (const child of [...this.mazeGroup.children]) {
      this.mazeGroup.remove(child);
      child.geometry && child.geometry.dispose();
    }
    this.mazeSize = { w: maze.width, h: maze.height };

    // Piso con dos tonos tipo tablero
    const floorTex = makeFloorTexture(maze.cols, maze.rows);
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(maze.width, maze.height),
      new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.95 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(maze.width / 2, 0, maze.height / 2);
    floor.receiveShadow = true;
    this.mazeGroup.add(floor);

    // Base más grande alrededor
    const base = new THREE.Mesh(
      new THREE.PlaneGeometry(maze.width * 3, maze.height * 3),
      new THREE.MeshStandardMaterial({ color: '#23292f', roughness: 1 }),
    );
    base.rotation.x = -Math.PI / 2;
    base.position.set(maze.width / 2, -0.02, maze.height / 2);
    base.receiveShadow = true;
    this.mazeGroup.add(base);

    const wallMat = new THREE.MeshStandardMaterial({ color: '#c9cfd6', roughness: 0.7 });
    const capMat = new THREE.MeshStandardMaterial({ color: '#eef1f4', roughness: 0.6 });
    const H = 0.9;
    for (const w of maze.walls) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w.w, H, w.h), wallMat);
      m.position.set(w.x + w.w / 2, H / 2, w.y + w.h / 2);
      m.castShadow = true; m.receiveShadow = true;
      this.mazeGroup.add(m);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(w.w + 0.02, 0.06, w.h + 0.02), capMat);
      cap.position.set(w.x + w.w / 2, H + 0.03, w.y + w.h / 2);
      this.mazeGroup.add(cap);
    }

    for (const m of this.bullets.values()) this.scene.remove(m);
    this.bullets.clear();
    for (const map of [this.mineMeshes, this.itemMeshes]) {
      if (!map) continue;
      for (const m of map.values()) this.scene.remove(m);
      map.clear();
    }
    this.fitCamera();
  }

  // Tanque low-poly armado con primitivas: casco, orugas, torreta y cañón.
  makeTank(color, name) {
    const g = new THREE.Group();
    const body = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.15, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: '#2a2d31', roughness: 0.9, flatShading: true });
    const metal = new THREE.MeshStandardMaterial({ color: '#555b62', roughness: 0.4, metalness: 0.6 });

    // Orugas (a los costados, a lo largo del eje X local = adelante)
    for (const side of [-1, 1]) {
      const track = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.32, 0.32), dark);
      track.position.set(0, 0.16, side * 0.5);
      track.castShadow = true;
      g.add(track);
      for (let i = -2; i <= 2; i++) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.34, 8), metal);
        wheel.rotation.x = Math.PI / 2;
        wheel.position.set(i * 0.28, 0.13, side * 0.5);
        g.add(wheel);
      }
    }
    // Casco con frente inclinado
    const hull = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.3, 0.72), body);
    hull.position.y = 0.38;
    hull.castShadow = true;
    g.add(hull);
    const nose = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.3, 3, 1), body);
    nose.rotation.set(0, 0, 0);
    nose.scale.set(0.5, 1, 1);
    nose.position.set(0.62, 0.38, 0);
    g.add(nose);

    // Torreta y cañón
    const turret = new THREE.Group();
    turret.position.y = 0.53;
    const dome = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.36, 0.24, 8), body);
    dome.position.y = 0.12;
    dome.castShadow = true;
    turret.add(dome);
    const hatch = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.05, 8), dark);
    hatch.position.set(-0.08, 0.26, 0);
    turret.add(hatch);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.75, 8), metal);
    barrel.rotation.z = -Math.PI / 2;
    barrel.position.set(0.55, 0.13, 0);
    barrel.castShadow = true;
    turret.add(barrel);
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.12, 8), dark);
    tip.rotation.z = -Math.PI / 2;
    tip.position.set(0.92, 0.13, 0);
    turret.add(tip);
    g.add(turret);

    const label = makeLabel(name, color);
    label.position.set(0, 1.5, 0);
    g.add(label);

    this.scene.add(g);
    return { group: g, turret, label, color, recoil: 0 };
  }

  syncTanks(players) {
    const ids = new Set(players.map((p) => p.id));
    for (const [id, t] of this.tanks) {
      if (!ids.has(id)) { this.scene.remove(t.group); this.tanks.delete(id); }
    }
    for (const p of players) {
      const t = this.tanks.get(p.id);
      if (!t || t.color !== p.color || t.name !== p.name) {
        if (t) this.scene.remove(t.group);
        const nt = this.makeTank(p.color, p.name);
        nt.name = p.name;
        this.tanks.set(p.id, nt);
      }
    }
  }

  // tanks: [{id, x, y, a, alive, pw}], bullets: [{id, x, y, kind, dir}],
  // mines: [{id, x, y, owner, armed}], items: [{id, x, y, type}]
  updateState(tanks, bullets, dt, mines = [], items = [], myId = null) {
    this.clock = (this.clock || 0) + dt;
    for (const s of tanks) {
      const t = this.tanks.get(s.id);
      if (!t) continue;
      t.group.visible = !!s.alive;
      t.group.position.set(s.x, 0, s.y);
      t.group.rotation.y = -s.a;
      // La etiqueta siempre mira a la cámara, sin girar con el tanque
      t.label.quaternion.copy(t.group.quaternion).invert().multiply(this.camera.quaternion);
      if (t.recoil > 0) {
        t.recoil = Math.max(0, t.recoil - dt * 5);
        t.turret.position.x = -t.recoil * 0.15;
      }
      // Lucecita arriba de la torreta con el color del poder que lleva
      if (s.pw) {
        if (!t.orb) {
          t.orb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8), new THREE.MeshStandardMaterial({ emissiveIntensity: 1.4 }));
          t.orb.position.set(-0.05, 1.05, 0);
          t.group.add(t.orb);
        }
        const c = POWER_COLORS[s.pw] || '#ffffff';
        t.orb.material.color.set(c); t.orb.material.emissive.set(c);
        t.orb.visible = true;
        t.orb.position.y = 1.0 + Math.sin(this.clock * 6) * 0.06;
      } else if (t.orb) t.orb.visible = false;
    }

    // Balas, misiles, granadas y esquirlas
    const seen = new Set();
    for (const b of bullets) {
      seen.add(b.id);
      let m = this.bullets.get(b.id);
      if (!m) {
        m = this.makeProjectile(b.kind || 0);
        this.scene.add(m);
        this.bullets.set(b.id, m);
      }
      m.position.set(b.x, b.kind === 2 ? 0.55 : 0.5, b.y);
      if (b.kind === 2) m.rotation.y = -b.dir;
    }
    for (const [id, m] of this.bullets) {
      if (!seen.has(id)) { this.scene.remove(m); this.bullets.delete(id); }
    }

    // Minas: las tuyas se ven siempre; las de los demás casi no se ven una vez armadas
    this.mineMeshes ||= new Map();
    const seenM = new Set();
    for (const mi of mines) {
      seenM.add(mi.id);
      let m = this.mineMeshes.get(mi.id);
      if (!m) {
        m = new THREE.Group();
        const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.38, 0.1, 12),
          new THREE.MeshStandardMaterial({ color: '#2b2f33', roughness: 0.6, transparent: true }));
        disc.position.y = 0.05;
        const led = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6),
          new THREE.MeshStandardMaterial({ color: '#ff2a2a', emissive: '#ff2a2a', emissiveIntensity: 1.5, transparent: true }));
        led.position.y = 0.13;
        m.add(disc, led);
        m.userData = { disc, led };
        this.scene.add(m);
        this.mineMeshes.set(mi.id, m);
      }
      m.position.set(mi.x, 0, mi.y);
      const mine = mi.owner === myId;
      const op = !mi.armed ? 0.9 : mine ? 0.8 : 0.1;
      m.userData.disc.material.opacity = op;
      m.userData.led.material.opacity = mi.armed ? (mine ? 0.9 : 0.08) : (Math.sin(this.clock * 14) > 0 ? 1 : 0.2);
    }
    for (const [id, m] of this.mineMeshes) {
      if (!seenM.has(id)) { this.scene.remove(m); this.mineMeshes.delete(id); }
    }

    // Cajas de poder: giran y flotan
    this.itemMeshes ||= new Map();
    const seenI = new Set();
    for (const it of items) {
      seenI.add(it.id);
      let m = this.itemMeshes.get(it.id);
      if (!m) {
        m = makeItem(it.type);
        this.scene.add(m);
        this.itemMeshes.set(it.id, m);
      }
      m.position.set(it.x, 0.55 + Math.sin(this.clock * 3 + it.id) * 0.1, it.y);
      m.rotation.y += dt * 1.5;
    }
    for (const [id, m] of this.itemMeshes) {
      if (!seenI.has(id)) { this.scene.remove(m); this.itemMeshes.delete(id); }
    }

    this.updateParticles(dt);
  }

  makeProjectile(kind) {
    if (kind === 1) return new THREE.Mesh(this.mgGeo ||= new THREE.SphereGeometry(0.08, 8, 6),
      this.mgMat ||= new THREE.MeshStandardMaterial({ color: '#ffe14d', emissive: '#a88a00', emissiveIntensity: 0.8 }));
    if (kind === 2) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.45, 8), new THREE.MeshStandardMaterial({ color: '#e8e8e8', metalness: 0.3 }));
      body.rotation.z = -Math.PI / 2;
      const nose = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.22, 8), new THREE.MeshStandardMaterial({ color: '#ff9f1a', emissive: '#ff5a00', emissiveIntensity: 0.6 }));
      nose.rotation.z = -Math.PI / 2;
      nose.position.x = 0.33;
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.25, 8), new THREE.MeshBasicMaterial({ color: '#ffcc55' }));
      flame.rotation.z = Math.PI / 2;
      flame.position.x = -0.34;
      g.add(body, nose, flame);
      g.traverse((o) => { o.castShadow = true; });
      return g;
    }
    if (kind === 3) return new THREE.Mesh(this.grGeo ||= new THREE.SphereGeometry(0.22, 12, 10),
      this.grMat ||= new THREE.MeshStandardMaterial({ color: '#3f6b2f', roughness: 0.5, emissive: '#59d65c', emissiveIntensity: 0.25 }));
    if (kind === 4) return new THREE.Mesh(this.frGeo ||= new THREE.SphereGeometry(0.07, 6, 4),
      this.frMat ||= new THREE.MeshBasicMaterial({ color: '#ffb347' }));
    const m = new THREE.Mesh(this.bulletGeo, this.bulletMat);
    m.castShadow = true;
    return m;
  }

  // Rayo láser: cilindros finitos entre los puntos del recorrido, que se apagan solos
  laser(pts, color) {
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 });
    const core = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.95 });
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
      const len = Math.hypot(x2 - x1, y2 - y1);
      if (len < 0.01) continue;
      for (const [r, m] of [[0.09, mat], [0.035, core]]) {
        const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 6), m);
        c.rotation.z = Math.PI / 2;
        c.rotation.y = -Math.atan2(y2 - y1, x2 - x1);
        c.rotation.order = 'YZX';
        c.position.set((x1 + x2) / 2, 0.55, (y1 + y2) / 2);
        g.add(c);
      }
    }
    g.userData = { life: 0.45, beam: [mat, core] };
    this.scene.add(g);
    this.particles.push(g);
  }

  blast(x, y, color) {
    this.explode(x, y, color, 22);
  }

  recoil(x, y) {
    let best = null, bd = 2;
    for (const t of this.tanks.values()) {
      const d = Math.hypot(t.group.position.x - x, t.group.position.z - y);
      if (d < bd) { bd = d; best = t; }
    }
    if (best) best.recoil = 1;
  }

  explode(x, y, color, count = 36) {
    const mats = [
      new THREE.MeshStandardMaterial({ color, roughness: 0.6, transparent: true }),
      new THREE.MeshStandardMaterial({ color: '#ffb347', emissive: '#ff7a00', emissiveIntensity: 1, transparent: true }),
      new THREE.MeshStandardMaterial({ color: '#333', transparent: true }),
    ];
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(this.debrisGeo, mats[i % 3]);
      m.position.set(x, 0.5, y);
      const ang = Math.random() * Math.PI * 2, sp = 2 + Math.random() * 5;
      m.userData = { vx: Math.cos(ang) * sp, vy: 3 + Math.random() * 5, vz: Math.sin(ang) * sp, life: 1.1, spin: Math.random() * 10 };
      m.scale.setScalar(0.6 + Math.random() * 1.2);
      this.scene.add(m);
      this.particles.push(m);
    }
    const flash = new THREE.PointLight('#ffaa55', 30, 8);
    flash.position.set(x, 1, y);
    flash.userData = { life: 0.35, light: true };
    this.scene.add(flash);
    this.particles.push(flash);
  }

  updateParticles(dt) {
    const keep = [];
    for (const p of this.particles) {
      const u = p.userData;
      u.life -= dt;
      if (u.light) {
        p.intensity = Math.max(0, u.life / 0.35) * 30;
      } else if (u.beam) {
        for (const m of u.beam) m.opacity = Math.max(0, u.life / 0.45);
      } else {
        u.vy -= 14 * dt;
        p.position.x += u.vx * dt; p.position.y += u.vy * dt; p.position.z += u.vz * dt;
        if (p.position.y < 0.09) { p.position.y = 0.09; u.vy *= -0.3; u.vx *= 0.7; u.vz *= 0.7; }
        p.rotation.x += u.spin * dt; p.rotation.y += u.spin * dt;
        p.material.opacity = Math.min(1, u.life * 2);
      }
      if (u.life > 0) keep.push(p); else this.scene.remove(p);
    }
    this.particles = keep;
  }

  render() { this.renderer.render(this.scene, this.camera); }
}

function makeFloorTexture(cols, rows) {
  const px = 32;
  const c = document.createElement('canvas');
  c.width = cols * px; c.height = rows * px;
  const ctx = c.getContext('2d');
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < cols; k++) {
      ctx.fillStyle = (r + k) % 2 ? '#5b6b55' : '#617359';
      ctx.fillRect(k * px, r * px, px, px);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  return tex;
}

function makeLabel(text, color) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.font = 'bold 34px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(0,0,0,.75)';
  ctx.strokeText(text, 128, 32);
  ctx.fillStyle = color;
  ctx.fillText(text, 128, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2.4, 0.6),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }),
  );
  mesh.renderOrder = 10;
  return mesh;
}

// Caja de poder: cubo con la letra del poder en cada cara
function makeItem(type) {
  const color = POWER_COLORS[type] || '#ffffff';
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#1d2228'; ctx.fillRect(0, 0, 64, 64);
  ctx.strokeStyle = color; ctx.lineWidth = 6; ctx.strokeRect(4, 4, 56, 56);
  ctx.fillStyle = color; ctx.font = 'bold 40px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(POWER_LETTERS[type] || '?', 32, 35);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(
    new THREE.BoxGeometry(0.7, 0.7, 0.7),
    new THREE.MeshStandardMaterial({ map: tex, emissive: color, emissiveIntensity: 0.25, roughness: 0.5 }),
  );
  m.castShadow = true;
  return m;
}
