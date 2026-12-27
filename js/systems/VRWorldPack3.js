// Пакет 3 (v6.3.0): Уникальный VR-геймплей для Обсерватории и Пасеки!
// - 🔭 VR-Обсерватория: 3D-купол планетария вокруг головы со всеми 8 реальными созвездиями
//   из observatoryConfig.js, оптическим зумом по RT, подсветкой линий созвездий и падающими звёздами!
// - 🐝 VR-Пасека: скульптурный медный 3D-дымарь с мехами в руке, объёмный дым, шкала спокойствия пчёл
//   и физическое вытягивание 3D-рамки с янтарными сотами для реального сбора мёда!

import * as THREE from 'three';
import { CONSTELLATIONS } from '../config/observatoryConfig.js';

/**
 * Чистая функция: переводит небесные координаты (азимут 0..360°, высота над горизонтом 0..90°)
 * в 3D-точку на сфере радиуса R.
 */
export function sphericalDegToVec3(azimuthDeg, elevationDeg, radius = 16) {
  const az = ((Number(azimuthDeg) || 0) * Math.PI) / 180;
  const el = ((Number(elevationDeg) || 0) * Math.PI) / 180;
  const cosEl = Math.cos(el);
  return {
    x: Math.sin(az) * cosEl * radius,
    y: Math.sin(el) * radius,
    z: -Math.cos(az) * cosEl * radius
  };
}

/**
 * Чистая функция: находит созвездие, на которое смотрит игрок (в пределах углового радиуса).
 * @param {{x:number,y:number,z:number}} lookDir - нормализованный вектор взгляда камеры
 * @param {Array} constellations
 * @param {number} maxAngleDeg
 */
export function findGazedConstellation(lookDir, constellations = CONSTELLATIONS, maxAngleDeg = 14) {
  if (!lookDir) return null;
  const len = Math.hypot(lookDir.x || 0, lookDir.y || 0, lookDir.z || 0) || 1;
  const lx = (lookDir.x || 0) / len;
  const ly = (lookDir.y || 0) / len;
  const lz = (lookDir.z || 0) / len;
  const minDot = Math.cos((maxAngleDeg * Math.PI) / 180);

  let best = null;
  let bestDot = minDot;
  for (let i = 0; i < constellations.length; i++) {
    const c = constellations[i];
    const p = sphericalDegToVec3(c.azimuthDeg, c.elevationDeg, 1.0);
    const dot = lx * p.x + ly * p.y + lz * p.z;
    if (dot > bestDot) {
      bestDot = dot;
      best = c;
    }
  }
  return best;
}

/**
 * Чистая функция: шаг фокусировки взгляда на созвездии в VR-планетарии.
 */
export function stepObservatoryFocus(state, gazedId, discoveredSet, dt = 0.016, zoomActive = false) {
  const safeDt = Math.max(0.004, Math.min(0.1, dt || 0.016));
  const next = {
    targetId: state?.targetId || null,
    progress: Number(state?.progress) || 0,
    justDiscoveredId: null
  };

  if (!gazedId || discoveredSet?.has?.(gazedId)) {
    next.targetId = null;
    next.progress = Math.max(0, next.progress - safeDt * 1.4);
    return next;
  }

  if (next.targetId !== gazedId) {
    next.targetId = gazedId;
    next.progress = 0;
  }

  const rate = zoomActive ? 1.15 : 0.78;
  next.progress = Math.min(1, next.progress + safeDt * rate);
  if (next.progress >= 1) {
    next.justDiscoveredId = gazedId;
    next.progress = 0;
    next.targetId = null;
  }
  return next;
}

/**
 * Чистая функция: логика VR-пасеки (успокоение роя дымарём -> вытягивание рамки с сотами).
 */
export function stepApiarySmokerLogic(state, { smoking = false, pullFrame = false, dt = 0.016 } = {}) {
  const safeDt = Math.max(0.004, Math.min(0.1, dt || 0.016));
  const next = {
    phase: state?.phase || 'smoke', // 'smoke' | 'pull' | 'done'
    calm: Number(state?.calm) || 0,
    frameLift: Number(state?.frameLift) || 0,
    completed: false
  };

  if (next.phase === 'smoke') {
    if (smoking) {
      next.calm = Math.min(1.0, next.calm + safeDt * 0.58);
    } else {
      next.calm = Math.max(0.0, next.calm - safeDt * 0.14);
    }
    if (next.calm >= 0.99) {
      next.calm = 1.0;
      next.phase = 'pull';
    }
  } else if (next.phase === 'pull') {
    if (pullFrame) {
      next.frameLift = Math.min(1.0, next.frameLift + safeDt * 1.65);
    } else {
      next.frameLift = Math.max(0.0, next.frameLift - safeDt * 0.35);
    }
    if (next.frameLift >= 0.99) {
      next.frameLift = 1.0;
      next.phase = 'done';
      next.completed = true;
    }
  }
  return next;
}

/**
 * 1. 3D-КУПОЛ ПЛАНЕТАРИЯ ВОКРУГ ГОЛОВЫ (VR-Обсерватория)
 */
export class VRObservatoryDome {
  constructor(scene, camera, callbacks = {}) {
    this.scene = scene;
    this.camera = camera;
    this.cb = callbacks;
    this.active = false;
    this._built = false;
    this._discovered = new Set();
    this._focusState = { targetId: null, progress: 0, justDiscoveredId: null };
    this._time = 0;
    this._lastHudKey = '';
    this._savedFov = 76;
    this._vDir = new THREE.Vector3();
    this._constellationVisuals = new Map();

    this.root = new THREE.Group();
    this.root.visible = false;
    if (this.scene?.add) this.scene.add(this.root);
  }

  _ensureBuilt() {
    if (this._built) return;
    this._built = true;

    const R = 16.5;

    // 1. Глубокий звёздный купол (1 draw call)
    const domeMesh = new THREE.Mesh(
      new THREE.SphereGeometry(R + 1.2, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0x070d1e, side: THREE.BackSide })
    );
    domeMesh.userData.noOutline = true;
    this.root.add(domeMesh);

    // 2. 240 мерцающих фоновых звёзд (1 draw call THREE.Points!)
    const starPositions = [];
    let seed = 46031;
    const rng = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; };
    for (let i = 0; i < 240; i++) {
      const p = sphericalDegToVec3(rng() * 360, 6 + rng() * 80, R + 0.4);
      starPositions.push(p.x, p.y, p.z);
    }
    const ptsGeo = new THREE.BufferGeometry();
    ptsGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPositions, 3));
    const starsPts = new THREE.Points(
      ptsGeo,
      new THREE.PointsMaterial({ color: 0xdfeaff, size: 0.22, sizeAttenuation: true })
    );
    this.root.add(starsPts);

    // 3. Все 8 реальных созвездий из observatoryConfig.js!
    const starDotGeo = new THREE.SphereGeometry(0.16, 6, 6);
    for (const c of CONSTELLATIONS) {
      const grp = new THREE.Group();
      const center = sphericalDegToVec3(c.azimuthDeg, c.elevationDeg, R);
      grp.position.set(center.x, center.y, center.z);
      grp.lookAt(0, 0, 0);

      const colHex = new THREE.Color(c.color || '#ffe078');
      const starMat = new THREE.MeshBasicMaterial({ color: colHex });
      const lineMat = new THREE.LineBasicMaterial({ color: colHex, transparent: true, opacity: 0.22 });

      const spread = 2.35;
      const localPts = (c.stars || []).map(([nx, ny]) => new THREE.Vector3(nx * spread, ny * spread, 0));
      for (let i = 0; i < localPts.length; i++) {
        const sMesh = new THREE.Mesh(starDotGeo, starMat);
        sMesh.position.copy(localPts[i]);
        const mag = c.stars[i]?.[2] || 1;
        sMesh.scale.setScalar(0.75 + mag * 0.45);
        sMesh.userData.noOutline = true;
        grp.add(sMesh);
      }

      // Линии рёбер созвездия
      const lineVerts = [];
      for (const [a, b] of (c.edges || [])) {
        if (localPts[a] && localPts[b]) {
          lineVerts.push(localPts[a].x, localPts[a].y, 0, localPts[b].x, localPts[b].y, 0);
        }
      }
      const lGeo = new THREE.BufferGeometry();
      lGeo.setAttribute('position', new THREE.Float32BufferAttribute(lineVerts, 3));
      const lines = new THREE.LineSegments(lGeo, lineMat);
      grp.add(lines);

      this.root.add(grp);
      this._constellationVisuals.set(c.id, { grp, lineMat, starMat, meta: c });
    }

    // 4. Падающая звезда в 3D-небе
    this._meteor = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.12, 2.2, 6),
      new THREE.MeshBasicMaterial({ color: 0xfff3b0 })
    );
    this._meteor.visible = false;
    this.root.add(this._meteor);

    // 5. 3D-прицел окуляра + статус созвездия перед камерой
    if (typeof document !== 'undefined' && this.camera?.add) {
      this._hudCanvas = document.createElement('canvas');
      this._hudCanvas.width = 512;
      this._hudCanvas.height = 160;
      this._hudCtx = this._hudCanvas.getContext('2d');
      this._hudTex = new THREE.CanvasTexture(this._hudCanvas);
      this._hudTex.colorSpace = THREE.SRGBColorSpace;
      this._hudTex.generateMipmaps = false;

      this._hudMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(1.45, 0.45),
        new THREE.MeshBasicMaterial({ map: this._hudTex, transparent: true, depthTest: false, depthWrite: false })
      );
      this._hudMesh.position.set(0, -0.68, -2.2);
      this._hudMesh.renderOrder = 994;
      this._hudMesh.visible = false;
      this._hudMesh.userData.noOutline = true;
      this.camera.add(this._hudMesh);
    }
  }

  open(discoveredIds = []) {
    this._ensureBuilt();
    this._discovered = new Set(Array.isArray(discoveredIds) ? discoveredIds : []);
    this._focusState = { targetId: null, progress: 0, justDiscoveredId: null };
    this.active = true;
    this.root.visible = true;
    if (this._hudMesh) this._hudMesh.visible = true;
    if (this.camera) {
      this._savedFov = this.camera.fov || 76;
      this.root.position.copy(this.camera.position);
    }
    this._syncLineOpacities(null);
  }

  close() {
    if (!this.active) return;
    this.active = false;
    this.root.visible = false;
    if (this._hudMesh) this._hudMesh.visible = false;
    if (this.camera && this._savedFov) {
      this.camera.fov = this._savedFov;
      this.camera.updateProjectionMatrix?.();
    }
  }

  _syncLineOpacities(gazedId) {
    for (const [id, vis] of this._constellationVisuals.entries()) {
      if (this._discovered.has(id)) {
        vis.lineMat.opacity = 0.95;
      } else if (id === gazedId) {
        vis.lineMat.opacity = 0.35 + this._focusState.progress * 0.65;
      } else {
        vis.lineMat.opacity = 0.14;
      }
    }
  }

  _drawHud(gazed, progress, zoomActive) {
    if (!this._hudCtx || !this._hudTex) return;
    const key = `${gazed?.id || ''}|${Math.round(progress * 20)}|${this._discovered.size}|${zoomActive ? 1 : 0}`;
    if (key === this._lastHudKey) return;
    this._lastHudKey = key;

    const ctx = this._hudCtx;
    ctx.clearRect(0, 0, 512, 160);
    ctx.fillStyle = 'rgba(8, 14, 30, 0.88)';
    ctx.beginPath();
    ctx.roundRect(8, 8, 496, 144, 22);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#7cc8ff';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffe58f';
    ctx.font = '800 32px system-ui, sans-serif';
    const title = gazed
      ? (this._discovered.has(gazed.id) ? `★ ${gazed.name} (открыто)` : `🔭 ${gazed.name} (${Math.round(progress * 100)}%)`)
      : `🔭 Планетарий VR · Открыто ${this._discovered.size}/${CONSTELLATIONS.length}`;
    ctx.fillText(title, 256, 58, 460);

    ctx.fillStyle = '#b9dcff';
    ctx.font = '700 24px system-ui, sans-serif';
    ctx.fillText(zoomActive ? 'ЗУМ 2× АКТИВЕН · B — ВЫЙТИ' : 'СМОТРИ НА ЗВЁЗДЫ · RT — ЗУМ · B — ВЫХОД', 256, 114, 460);
    this._hudTex.needsUpdate = true;
  }

  update(dt, { zoomActive = false } = {}) {
    if (!this.active || !this.camera) return;
    const safeDt = Math.max(0.004, Math.min(0.05, dt || 0.016));
    this._time += safeDt;
    this.root.position.copy(this.camera.position);

    // Плавный оптический зум телескопа при удержании RT
    const targetFov = zoomActive ? 46 : this._savedFov;
    if (Math.abs((this.camera.fov || 76) - targetFov) > 0.25) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, safeDt * 9);
      this.camera.updateProjectionMatrix?.();
    }

    // Проверяем взгляд на 8 созвездий
    this.camera.getWorldDirection(this._vDir);
    const gazed = findGazedConstellation(this._vDir, CONSTELLATIONS, zoomActive ? 17 : 13.5);
    this._focusState = stepObservatoryFocus(this._focusState, gazed?.id || null, this._discovered, safeDt, zoomActive);

    if (this._focusState.justDiscoveredId) {
      const id = this._focusState.justDiscoveredId;
      this._discovered.add(id);
      const found = CONSTELLATIONS.find((c) => c.id === id);
      if (found) this.cb.onDiscover?.(found);
    }

    this._syncLineOpacities(gazed?.id || null);
    this._drawHud(gazed, this._focusState.progress, zoomActive);

    // Лёгкая падающая звезда каждые ~6 секунд
    const cycle = this._time % 6.2;
    if (this._meteor) {
      if (cycle < 1.1) {
        this._meteor.visible = true;
        const p = sphericalDegToVec3(45 + cycle * 42, 58 - cycle * 18, 15.2);
        this._meteor.position.set(p.x, p.y, p.z);
        this._meteor.rotation.set(0.4, 0.8, 1.1);
      } else {
        this._meteor.visible = false;
      }
    }
  }
}

/**
 * 2. VR-ПАСЕКА: СКУЛЬПТУРНЫЙ МЕДНЫЙ 3D-ДЫМАРЬ + ВЫТЯГИВАНИЕ 3D-РАМКИ С СОТАМИ
 */
export class VRApiaryRig {
  constructor(scene, camera, callbacks = {}) {
    this.scene = scene;
    this.camera = camera;
    this.cb = callbacks;
    this.active = false;
    this.hiveIndex = -1;
    this.state = { phase: 'smoke', calm: 0, frameLift: 0, completed: false };
    this._time = 0;
    this._smokePuffs = [];
    this._smokeAccum = 0;
    this._lastHudKey = '';

    // 1. Медный 3D-дымарь с мехами в правой руке
    this.smokerRoot = new THREE.Group();
    this.smokerRoot.position.set(0.28, -0.24, -0.52);
    this.smokerRoot.visible = false;

    const copperMat = new THREE.MeshLambertMaterial({ color: 0xc97438 });
    const brassMat = new THREE.MeshLambertMaterial({ color: 0xe3b448 });
    const bellowsMat = new THREE.MeshLambertMaterial({ color: 0x5d3b22 });

    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.072, 0.20, 12), copperMat);
    this.smokerRoot.add(body);
    const spout = new THREE.Mesh(new THREE.ConeGeometry(0.068, 0.14, 12), brassMat);
    spout.position.set(0, 0.15, -0.02);
    spout.rotation.x = -0.35;
    this.smokerRoot.add(spout);

    this._bellows = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.15, 0.09), bellowsMat);
    this._bellows.position.set(0, -0.01, 0.095);
    this.smokerRoot.add(this._bellows);

    this._nozzleTip = new THREE.Object3D();
    this._nozzleTip.position.set(0, 0.22, -0.06);
    this.smokerRoot.add(this._nozzleTip);

    // 2. 3D-рамка с золотыми медовыми сотами (появляется на этапе вытягивания!)
    this.honeyFrame = new THREE.Group();
    this.honeyFrame.position.set(-0.04, -0.42, -0.62);
    this.honeyFrame.visible = false;
    const frameWood = new THREE.MeshLambertMaterial({ color: 0xa66f38 });
    const combMat = new THREE.MeshLambertMaterial({ color: 0xf4b41a, emissive: 0x5c3600 });

    const topBar = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.035, 0.038), frameWood);
    topBar.position.y = 0.15;
    const botBar = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.025, 0.032), frameWood);
    botBar.position.y = -0.15;
    const leftBar = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.30, 0.032), frameWood);
    leftBar.position.x = -0.20;
    const rightBar = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.30, 0.032), frameWood);
    rightBar.position.x = 0.20;
    const comb = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.28, 0.022), combMat);
    this.honeyFrame.add(topBar, botBar, leftBar, rightBar, comb);

    // 3. 3D-индикатор пасеки перед глазами
    if (typeof document !== 'undefined') {
      this._canvas = document.createElement('canvas');
      this._canvas.width = 512;
      this._canvas.height = 160;
      this._ctx = this._canvas.getContext('2d');
      this._tex = new THREE.CanvasTexture(this._canvas);
      this._tex.colorSpace = THREE.SRGBColorSpace;
      this._tex.generateMipmaps = false;

      this._hud = new THREE.Mesh(
        new THREE.PlaneGeometry(1.25, 0.39),
        new THREE.MeshBasicMaterial({ map: this._tex, transparent: true, depthTest: false, depthWrite: false })
      );
      this._hud.position.set(0, 0.38, -1.55);
      this._hud.renderOrder = 994;
      this._hud.visible = false;
      this._hud.userData.noOutline = true;
      if (this.camera?.add) this.camera.add(this._hud);
    }

    for (const grp of [this.smokerRoot, this.honeyFrame]) {
      grp.traverse((o) => { if (o.isMesh) { o.userData.noOutline = true; o.userData.noShadow = true; } });
      if (this.camera?.add) this.camera.add(grp);
    }

    // Пул лёгких клубов дыма (6 сфер)
    if (this.scene?.add) {
      const puffGeo = new THREE.SphereGeometry(0.085, 7, 6);
      const puffMat = new THREE.MeshBasicMaterial({ color: 0xf4f7fa, transparent: true, opacity: 0.65, depthWrite: false });
      for (let i = 0; i < 6; i++) {
        const m = new THREE.Mesh(puffGeo, puffMat.clone());
        m.visible = false;
        m.userData.noOutline = true;
        this.scene.add(m);
        this._smokePuffs.push({ mesh: m, life: 0, vx: 0, vy: 0, vz: 0 });
      }
    }
    this._vNozzle = new THREE.Vector3();
    this._vFwd = new THREE.Vector3();
  }

  open(hiveIndex = 0) {
    this.hiveIndex = hiveIndex;
    this.state = { phase: 'smoke', calm: 0, frameLift: 0, completed: false };
    this.active = true;
    this.smokerRoot.visible = true;
    this.honeyFrame.visible = false;
    if (this._hud) this._hud.visible = true;
  }

  close() {
    this.active = false;
    this.smokerRoot.visible = false;
    this.honeyFrame.visible = false;
    if (this._hud) this._hud.visible = false;
    for (const p of this._smokePuffs) p.mesh.visible = false;
  }

  _spawnSmokePuff() {
    if (!this.camera) return;
    const slot = this._smokePuffs.find((p) => p.life <= 0) || this._smokePuffs[0];
    this._nozzleTip.getWorldPosition(this._vNozzle);
    this.camera.getWorldDirection(this._vFwd);
    slot.mesh.position.copy(this._vNozzle);
    slot.mesh.scale.setScalar(0.55);
    slot.mesh.material.opacity = 0.72;
    slot.mesh.visible = true;
    slot.vx = this._vFwd.x * 1.1 + (Math.random() - 0.5) * 0.25;
    slot.vy = 0.65 + Math.random() * 0.3;
    slot.vz = this._vFwd.z * 1.1 + (Math.random() - 0.5) * 0.25;
    slot.life = 0.75;
  }

  _drawHud() {
    if (!this._ctx || !this._tex) return;
    const pct = this.state.phase === 'smoke' ? Math.round(this.state.calm * 100) : Math.round(this.state.frameLift * 100);
    const key = `${this.state.phase}|${pct}`;
    if (key === this._lastHudKey) return;
    this._lastHudKey = key;

    const ctx = this._ctx;
    ctx.clearRect(0, 0, 512, 160);
    ctx.fillStyle = 'rgba(28, 18, 6, 0.90)';
    ctx.beginPath();
    ctx.roundRect(8, 8, 496, 144, 22);
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#ffbe33';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffe58f';
    ctx.font = '800 32px system-ui, sans-serif';
    ctx.fillText(
      this.state.phase === 'smoke'
        ? `🐝 Успокой пчёл дымарём: ${pct}%`
        : `🍯 Тяни рамку с сотами: ${pct}%`,
      256,
      54
    );

    // Полоса прогресса
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.beginPath();
    ctx.roundRect(42, 84, 428, 28, 12);
    ctx.fill();
    if (pct > 1) {
      ctx.fillStyle = this.state.phase === 'smoke' ? '#7ce8ff' : '#ffbf26';
      ctx.beginPath();
      ctx.roundRect(42, 84, Math.max(20, (428 * pct) / 100), 28, 12);
      ctx.fill();
    }

    ctx.fillStyle = '#fff2d6';
    ctx.font = '700 22px system-ui, sans-serif';
    ctx.fillText(
      this.state.phase === 'smoke'
        ? 'ДЕРЖИ RT / A — ПУСТИТЬ ДЫМ · B — ВЫХОД'
        : 'ДЕРЖИ RB / A ИЛИ СТИК ↑ — ВЫТЯНУТЬ СОТЫ',
      256,
      134
    );
    this._tex.needsUpdate = true;
  }

  update(dt, { smoking = false, pullFrame = false } = {}) {
    if (!this.active) return;
    const safeDt = Math.max(0.004, Math.min(0.05, dt || 0.016));
    this._time += safeDt;

    this.state = stepApiarySmokerLogic(this.state, { smoking, pullFrame, dt: safeDt });

    // Анимация мехов дымаря и дыма
    this.smokerRoot.visible = this.state.phase === 'smoke';
    this.honeyFrame.visible = this.state.phase === 'pull' || this.state.phase === 'done';

    if (this.state.phase === 'smoke') {
      const squeeze = smoking ? (0.65 + Math.sin(this._time * 22) * 0.25) : 1.0;
      this._bellows.scale.z = squeeze;
      if (smoking) {
        this._smokeAccum += safeDt;
        if (this._smokeAccum >= 0.12) {
          this._smokeAccum = 0;
          this._spawnSmokePuff();
        }
      }
    } else if (this.state.phase === 'pull') {
      // Рамка плавно поднимается из улья прямо к глазам!
      this.honeyFrame.position.y = -0.44 + this.state.frameLift * 0.34;
      this.honeyFrame.rotation.y = Math.sin(this._time * 2.5) * 0.14;
    }

    // Обновляем клубы дыма
    for (const p of this._smokePuffs) {
      if (p.life <= 0) continue;
      p.life -= safeDt;
      p.mesh.position.x += p.vx * safeDt;
      p.mesh.position.y += p.vy * safeDt;
      p.mesh.position.z += p.vz * safeDt;
      p.mesh.scale.addScalar(safeDt * 1.4);
      p.mesh.material.opacity = Math.max(0, p.life * 0.85);
      if (p.life <= 0) p.mesh.visible = false;
    }

    this._drawHud();

    if (this.state.completed) {
      const idx = this.hiveIndex;
      this.close();
      this.cb.onHarvestComplete?.(idx);
    }
  }
}
