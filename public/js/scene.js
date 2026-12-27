// Todo lo visual: escena, cámara, laberinto, tanques low-poly, balas y explosiones.
// Las coordenadas del servidor son 2D (x, y); en 3D las ponemos en (x, z).

import * as THREE from 'three';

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

  // tanks: [{id, x, y, a, alive}], bullets: [{id, x, y}]
  updateState(tanks, bullets, dt) {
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
    }
    const seen = new Set();
    for (const b of bullets) {
      seen.add(b.id);
      let m = this.bullets.get(b.id);
      if (!m) {
        m = new THREE.Mesh(this.bulletGeo, this.bulletMat);
        m.castShadow = true;
        this.scene.add(m);
        this.bullets.set(b.id, m);
      }
      m.position.set(b.x, 0.5, b.y);
    }
    for (const [id, m] of this.bullets) {
      if (!seen.has(id)) { this.scene.remove(m); this.bullets.delete(id); }
    }
    this.updateParticles(dt);
  }

  recoil(x, y) {
    let best = null, bd = 2;
    for (const t of this.tanks.values()) {
      const d = Math.hypot(t.group.position.x - x, t.group.position.z - y);
      if (d < bd) { bd = d; best = t; }
    }
    if (best) best.recoil = 1;
  }

  explode(x, y, color) {
    const mats = [
      new THREE.MeshStandardMaterial({ color, roughness: 0.6, transparent: true }),
      new THREE.MeshStandardMaterial({ color: '#ffb347', emissive: '#ff7a00', emissiveIntensity: 1, transparent: true }),
      new THREE.MeshStandardMaterial({ color: '#333', transparent: true }),
    ];
    for (let i = 0; i < 36; i++) {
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
