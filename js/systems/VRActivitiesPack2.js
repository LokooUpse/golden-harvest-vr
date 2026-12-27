// Пакет 2 (v6.2.0): Уникальный VR-геймплей для Рыбалки на озере и Ярмарочного Тира!
// - 3D-удочка в руке с гнущимся хлыстом, крутящейся катушкой и живой леской к поплавку
// - 3D-поплавок на воде + мировая 3D-шкала вываживания Stardew прямо над водой
// - 3D-рыбы (карась, окунь, щука, золотой карп), трепыхающиеся прямо в руке при поимке
// - VR-тир со свободным гироскопом, 3D-прицеливанием по мушке ружья «ЯРМАРКА-72»,
//   лазерным лучом и ярмарочным 3D-табло счёта/таймера прямо над прилавком!

import * as THREE from 'three';

const FISH_PALETTES = {
  crucian: { body: 0xcfd6dc, fin: 0x8d99a6, belly: 0xf1f5f9, scale: 0.92 },
  perch: { body: 0x6ba353, fin: 0xd9532f, belly: 0xe9e3b4, scale: 1.0 },
  pike: { body: 0x4d7c4f, fin: 0x7a8c58, belly: 0xdce4c6, scale: 1.24 },
  golden_carp: { body: 0xffc636, fin: 0xff8c1a, belly: 0xfff0a8, scale: 1.15 }
};

/**
 * Чистая функция: вычисляет угол сгиба верхнего хлыста 3D-удочки от фазы рыбалки и удержания катушки.
 */
export function computeRodBendAngle(phase, isHolding = false, t = 0) {
  if (phase === 'reeling') {
    const base = isHolding ? 0.62 : 0.34;
    return base + Math.sin(t * 18) * (isHolding ? 0.11 : 0.06);
  }
  if (phase === 'bite') {
    return 0.42 + Math.sin(t * 28) * 0.14;
  }
  if (phase === 'waiting') {
    return 0.12 + Math.sin(t * 2.4) * 0.02;
  }
  return 0.04;
}

/**
 * Чистая функция: вычисляет позицию 3D-поплавка на воде (нырок при поклёвке и рывки при вываживании).
 */
export function computeBobberPos(anchor, phase, t = 0, fishPos = 0.5) {
  const bx = anchor?.x || 0;
  const bz = anchor?.z || 0;
  const waterY = anchor?.y ?? 0.06;
  if (phase === 'bite') {
    return {
      x: bx + Math.sin(t * 22) * 0.08,
      y: waterY - 0.14 + Math.sin(t * 32) * 0.05,
      z: bz + Math.cos(t * 20) * 0.08
    };
  }
  if (phase === 'reeling') {
    const sway = (fishPos - 0.5) * 1.15;
    return {
      x: bx + sway + Math.sin(t * 11) * 0.14,
      y: waterY - 0.04 + Math.sin(t * 16) * 0.04,
      z: bz + Math.cos(t * 9) * 0.18
    };
  }
  return {
    x: bx + Math.sin(t * 1.8) * 0.04,
    y: waterY + Math.sin(t * 3.2) * 0.025,
    z: bz + Math.cos(t * 1.5) * 0.04
  };
}

/**
 * Чистая функция: анимация трепыхания пойманной 3D-рыбы в руке.
 */
export function computeVRFishFlop(timer, t = 0) {
  const active = timer > 0;
  const energy = Math.min(1, timer / 1.5);
  return {
    active,
    tailWag: active ? Math.sin(t * 26) * 0.52 * energy : 0,
    bodyRoll: active ? Math.sin(t * 19) * 0.24 * energy : 0
  };
}

/**
 * Чистая функция: вычисляет NDC-смещение прицела VR-ружья от правого стика геймпада.
 */
export function computeVRGalleryAimRayNdc(handX = 0, handY = 0) {
  const x = Math.max(-0.42, Math.min(0.42, (Number(handX) || 0) * 0.32));
  const y = Math.max(-0.34, Math.min(0.34, (Number(handY) || 0) * 0.26));
  return { x, y };
}

/**
 * Создаёт детализированную 3D-рыбку для показа прямо в руке игрока в VR!
 */
export function build3DFishMesh(speciesId = 'crucian') {
  const pal = FISH_PALETTES[speciesId] || FISH_PALETTES.crucian;
  const root = new THREE.Group();

  const bodyMat = new THREE.MeshLambertMaterial({ color: pal.body });
  const bellyMat = new THREE.MeshLambertMaterial({ color: pal.belly });
  const finMat = new THREE.MeshLambertMaterial({ color: pal.fin });
  const eyeWhiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const eyePupilMat = new THREE.MeshBasicMaterial({ color: 0x111111 });

  // Объёмное тело рыбы
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), bodyMat);
  body.scale.set(0.52, 0.85, 1.85);
  root.add(body);

  // Светлое брюшко
  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.095, 10, 8), bellyMat);
  belly.scale.set(0.48, 0.45, 1.55);
  belly.position.y = -0.042;
  root.add(belly);

  // Спинной плавник
  const dorsal = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.11, 4), finMat);
  dorsal.rotation.x = -0.45;
  dorsal.scale.set(0.35, 1.0, 1.35);
  dorsal.position.set(0, 0.105, -0.01);
  root.add(dorsal);

  // Боковые плавники
  for (const sx of [-1, 1]) {
    const pFin = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.012, 0.055), finMat);
    pFin.position.set(sx * 0.06, -0.025, 0.04);
    pFin.rotation.z = sx * -0.45;
    pFin.rotation.y = sx * 0.35;
    root.add(pFin);

    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.017, 8, 6), eyeWhiteMat);
    eye.position.set(sx * 0.044, 0.026, 0.135);
    root.add(eye);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.009, 6, 6), eyePupilMat);
    pupil.position.set(sx * 0.054, 0.026, 0.143);
    root.add(pupil);
  }

  // Подвижный хвостовой плавник (трепыхается!)
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0, -0.185);
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.13, 4), finMat);
  tail.rotation.x = Math.PI * 0.5;
  tail.scale.set(0.28, 1.0, 1.0);
  tail.position.z = -0.055;
  tailPivot.add(tail);
  root.add(tailPivot);

  root.scale.setScalar(pal.scale);
  root.userData.tailPivot = tailPivot;
  root.traverse((o) => {
    if (o.isMesh) {
      o.userData.noOutline = true;
      o.userData.noShadow = true;
    }
  });
  return root;
}

/**
 * 1. VR-СИСТЕМА РЫБАЛКИ (3D-удочка в руке + 3D-поплавок + мировая шкала + 3D-рыба в руке)
 */
export class VRFishingRig {
  constructor(scene, camera) {
    this.scene = scene;
    this.camera = camera;
    this.active = false;
    this._time = 0;
    this._fishDisplayTimer = 0;
    this._fishMesh = null;
    this._lastGaugeKey = '';
    this._vTipWorld = new THREE.Vector3();

    // 1. Скульптурная 3D-удочка (прикреплена к камере справа-внизу)
    this.rodRoot = new THREE.Group();
    this.rodRoot.position.set(0.32, -0.28, -0.45);
    this.rodRoot.visible = false;

    const corkMat = new THREE.MeshLambertMaterial({ color: 0xc48f56 });
    const brassMat = new THREE.MeshLambertMaterial({ color: 0xdca840 });
    const rodLowerMat = new THREE.MeshLambertMaterial({ color: 0x6e4320 });
    const rodTipMat = new THREE.MeshLambertMaterial({ color: 0xd6b068 });
    const reelMat = new THREE.MeshLambertMaterial({ color: 0x3b444f });

    // Пробковая рукоять
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.025, 0.34, 8), corkMat);
    grip.rotation.x = Math.PI * 0.5;
    this.rodRoot.add(grip);

    // Латунные ободки
    for (const gz of [-0.14, 0.12]) {
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.022, 8), brassMat);
      ring.rotation.x = Math.PI * 0.5;
      ring.position.z = gz;
      this.rodRoot.add(ring);
    }

    // Безынерционная катушка с вращающейся ручкой
    const reelBody = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.055, 10), reelMat);
    reelBody.rotation.z = Math.PI * 0.5;
    reelBody.position.set(0, -0.048, -0.06);
    this.rodRoot.add(reelBody);

    this._reelHandlePivot = new THREE.Group();
    this._reelHandlePivot.position.set(0.038, -0.048, -0.06);
    const crankArm = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.052, 0.012), brassMat);
    crankArm.position.y = 0.022;
    const crankKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.028, 6), corkMat);
    crankKnob.rotation.z = Math.PI * 0.5;
    crankKnob.position.set(0.014, 0.044, 0);
    this._reelHandlePivot.add(crankArm, crankKnob);
    this.rodRoot.add(this._reelHandlePivot);

    // Нижнее колено удилища
    const lowerBlank = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.018, 1.15, 8), rodLowerMat);
    lowerBlank.rotation.x = Math.PI * 0.5;
    lowerBlank.position.set(0, 0.02, -0.74);
    this.rodRoot.add(lowerBlank);

    // Гибкий верхний хлыст (реально гнётся при вываживании!)
    this._tipPivot = new THREE.Group();
    this._tipPivot.position.set(0, 0.02, -1.30);
    const upperBlank = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.010, 0.95, 6), rodTipMat);
    upperBlank.rotation.x = Math.PI * 0.5;
    upperBlank.position.z = -0.47;
    this._tipPivot.add(upperBlank);

    this._tipEnd = new THREE.Object3D();
    this._tipEnd.position.set(0, 0, -0.95);
    this._tipPivot.add(this._tipEnd);
    this.rodRoot.add(this._tipPivot);

    // Слот для пойманной 3D-рыбы прямо перед глазами
    this._fishHolder = new THREE.Group();
    this._fishHolder.position.set(-0.18, 0.14, -0.14);
    this.rodRoot.add(this._fishHolder);

    this.rodRoot.traverse((o) => {
      if (o.isMesh) {
        o.userData.noOutline = true;
        o.userData.noShadow = true;
      }
    });
    if (this.camera?.add) this.camera.add(this.rodRoot);

    // 2. 3D-поплавок на воде + живая леска + мировая 3D-шкала вываживания Stardew
    if (this.scene?.add) {
      this._bobber = new THREE.Group();
      const bTop = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), new THREE.MeshLambertMaterial({ color: 0xe6392e }));
      bTop.position.y = 0.04;
      const bBot = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), new THREE.MeshLambertMaterial({ color: 0xf7f5eb }));
      bBot.position.y = -0.02;
      const quill = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, 0.22, 6), new THREE.MeshBasicMaterial({ color: 0xffe066 }));
      quill.position.y = 0.15;
      this._bobber.add(bTop, bBot, quill);
      this._bobber.visible = false;
      this._bobber.traverse((o) => { if (o.isMesh) { o.userData.noOutline = true; o.userData.noShadow = true; } });
      this.scene.add(this._bobber);

      // Живая 3D-леска
      const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
      this._line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0xeef6ff, transparent: true, opacity: 0.78 }));
      this._line.frustumCulled = false;
      this._line.visible = false;
      this.scene.add(this._line);

      // Мировая 3D-шкала вываживания прямо над поплавком!
      if (typeof document !== 'undefined') {
        this._gaugeCanvas = document.createElement('canvas');
        this._gaugeCanvas.width = 256;
        this._gaugeCanvas.height = 512;
        this._gaugeCtx = this._gaugeCanvas.getContext('2d');
        this._gaugeTex = new THREE.CanvasTexture(this._gaugeCanvas);
        this._gaugeTex.colorSpace = THREE.SRGBColorSpace;
        this._gaugeTex.generateMipmaps = false;

        this._gaugeMesh = new THREE.Mesh(
          new THREE.PlaneGeometry(0.75, 1.50),
          new THREE.MeshBasicMaterial({ map: this._gaugeTex, transparent: true, depthTest: false, depthWrite: false })
        );
        this._gaugeMesh.renderOrder = 985;
        this._gaugeMesh.visible = false;
        this._gaugeMesh.userData.noOutline = true;
        this.scene.add(this._gaugeMesh);
      }
    }
  }

  setActive(active) {
    this.active = Boolean(active);
    this.rodRoot.visible = this.active;
    if (!this.active) {
      if (this._bobber) this._bobber.visible = false;
      if (this._line) this._line.visible = false;
      if (this._gaugeMesh) this._gaugeMesh.visible = false;
      this._clearCaughtFish();
    }
  }

  showCaughtFish(speciesId = 'crucian') {
    this._clearCaughtFish();
    this._fishMesh = build3DFishMesh(speciesId);
    this._fishMesh.rotation.y = Math.PI * 0.5;
    this._fishHolder.add(this._fishMesh);
    this._fishDisplayTimer = 3.6;
  }

  _clearCaughtFish() {
    if (this._fishMesh && this._fishMesh.parent) {
      this._fishMesh.parent.remove(this._fishMesh);
    }
    this._fishMesh = null;
    this._fishDisplayTimer = 0;
  }

  _drawWorldGauge(snap) {
    if (!this._gaugeCtx || !this._gaugeTex || !snap) return;
    const key = `${snap.phase}|${Math.round((snap.fishPos || 0) * 40)}|${Math.round((snap.barPos || 0) * 40)}|${Math.round((snap.progress || 0) * 40)}`;
    if (key === this._lastGaugeKey) return;
    this._lastGaugeKey = key;

    const ctx = this._gaugeCtx;
    ctx.clearRect(0, 0, 256, 512);

    // Корпус шкалы
    ctx.fillStyle = 'rgba(12, 18, 28, 0.90)';
    ctx.beginPath();
    ctx.roundRect(14, 14, 228, 484, 24);
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#ffd54f';
    ctx.stroke();

    if (snap.phase === 'bite') {
      ctx.fillStyle = '#ff6b35';
      ctx.font = '900 54px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('КЛЮЁТ!', 128, 220);
      ctx.fillStyle = '#fff4c2';
      ctx.font = '800 32px system-ui, sans-serif';
      ctx.fillText('ЖМИ RT / A', 128, 290);
      ctx.fillText('ИЛИ ВЗМАХ ↑', 128, 336);
      this._gaugeTex.needsUpdate = true;
      return;
    }

    // Вертикальный трек воды (слева) и прогресс поимки (справа)
    const tx = 44, ty = 52, tw = 96, th = 390;
    ctx.fillStyle = '#184b7a';
    ctx.beginPath();
    ctx.roundRect(tx, ty, tw, th, 16);
    ctx.fill();

    // Зелёный ползунок игрока
    const barH = Math.max(40, (snap.barHeight || 0.26) * th);
    const barY = ty + th - ((snap.barPos || 0) * th) - barH;
    ctx.fillStyle = snap.isCatching ? '#52e37a' : '#a8e05f';
    ctx.beginPath();
    ctx.roundRect(tx + 6, barY, tw - 12, barH, 12);
    ctx.fill();

    // Иконка рыбки
    const fishY = ty + th - ((snap.fishPos || 0.5) * th);
    ctx.fillStyle = '#ffcb3d';
    ctx.beginPath();
    ctx.arc(tx + tw * 0.5, fishY, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#3b2108';
    ctx.lineWidth = 4;
    ctx.stroke();

    // Полоса прогресса поимки справа
    const px = 166, pw = 42;
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.beginPath();
    ctx.roundRect(px, ty, pw, th, 12);
    ctx.fill();
    const progH = Math.max(8, Math.min(1, snap.progress || 0) * th);
    ctx.fillStyle = '#ffca3a';
    ctx.beginPath();
    ctx.roundRect(px, ty + th - progH, pw, progH, 12);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 24px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('ДЕРЖИ RT / A', 128, 476);

    this._gaugeTex.needsUpdate = true;
  }

  update(dt, { fishingSnap = null, isHolding = false, lakeAnchor = null, handX = 0, handY = 0 } = {}) {
    if (!this.active) return;
    const safeDt = Math.max(0.004, Math.min(0.05, dt || 0.016));
    this._time += safeDt;

    const phase = fishingSnap?.phase || 'seated';
    // Плавное движение удочки в руке от стика
    this.rodRoot.rotation.y = -handX * 0.34;
    this.rodRoot.rotation.x = handY * 0.28 + (phase === 'reeling' && isHolding ? 0.16 : 0);

    // Гнущийся кончик хлыста
    this._tipPivot.rotation.x = -computeRodBendAngle(phase, isHolding, this._time);

    // Вращение ручки катушки при подмотке
    if (phase === 'reeling' && isHolding) {
      this._reelHandlePivot.rotation.x -= safeDt * 14.0;
    }

    // Трепыхание пойманной 3D-рыбы в руке
    if (this._fishDisplayTimer > 0 && this._fishMesh) {
      this._fishDisplayTimer = Math.max(0, this._fishDisplayTimer - safeDt);
      const flop = computeVRFishFlop(this._fishDisplayTimer, this._time);
      if (this._fishMesh.userData?.tailPivot) {
        this._fishMesh.userData.tailPivot.rotation.y = flop.tailWag;
      }
      this._fishMesh.rotation.z = flop.bodyRoll;
      if (this._fishDisplayTimer <= 0) this._clearCaughtFish();
    }

    // Поплавок, леска и 3D-шкала на воде
    const castOut = phase === 'waiting' || phase === 'bite' || phase === 'reeling';
    if (this._bobber && lakeAnchor) {
      this._bobber.visible = castOut;
      if (castOut) {
        const bp = computeBobberPos(lakeAnchor, phase, this._time, fishingSnap?.fishPos ?? 0.5);
        this._bobber.position.set(bp.x, bp.y, bp.z);

        if (this._line) {
          this._line.visible = true;
          this._tipEnd.getWorldPosition(this._vTipWorld);
          const attr = this._line.geometry.attributes.position;
          attr.setXYZ(0, this._vTipWorld.x, this._vTipWorld.y, this._vTipWorld.z);
          attr.setXYZ(1, bp.x, bp.y + 0.12, bp.z);
          attr.needsUpdate = true;
        }

        if (this._gaugeMesh) {
          const showGauge = phase === 'bite' || phase === 'reeling';
          this._gaugeMesh.visible = showGauge;
          if (showGauge) {
            this._drawWorldGauge(fishingSnap);
            this._gaugeMesh.position.set(bp.x, bp.y + 1.35, bp.z);
            this._gaugeMesh.lookAt(this.camera.position);
          }
        }
      } else {
        if (this._line) this._line.visible = false;
        if (this._gaugeMesh) this._gaugeMesh.visible = false;
      }
    }
  }
}

/**
 * 2. VR-ТИР (лазерный прицельный луч от ружья «ЯРМАРКА-72» + ярмарочное 3D-табло над прилавком)
 */
export class VRShootingGalleryRig {
  constructor(scene, camera) {
    this.scene = scene;
    this.camera = camera;
    this.active = false;
    this._lastBoardKey = '';
    this._flashText = '';
    this._flashTimer = 0;
    this._vOrigin = new THREE.Vector3();
    this._vDir = new THREE.Vector3();

    if (this.scene?.add) {
      // Тонкий золотисто-красный прицельный луч
      const lGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -10)]);
      this._laser = new THREE.Line(
        lGeo,
        new THREE.LineBasicMaterial({ color: 0xff5e4d, transparent: true, opacity: 0.72, depthWrite: false })
      );
      this._laser.frustumCulled = false;
      this._laser.visible = false;
      this.scene.add(this._laser);

      // Ярмарочное 3D-табло тира прямо над прилавком!
      if (typeof document !== 'undefined') {
        this._canvas = document.createElement('canvas');
        this._canvas.width = 768;
        this._canvas.height = 192;
        this._ctx = this._canvas.getContext('2d');
        this._tex = new THREE.CanvasTexture(this._canvas);
        this._tex.colorSpace = THREE.SRGBColorSpace;
        this._tex.generateMipmaps = false;

        this._board = new THREE.Mesh(
          new THREE.PlaneGeometry(2.4, 0.60),
          new THREE.MeshBasicMaterial({ map: this._tex, transparent: true })
        );
        this._board.visible = false;
        this._board.userData.noOutline = true;
        this.scene.add(this._board);
      }
    }
  }

  setActive(active, anchorPos = null) {
    this.active = Boolean(active);
    if (this._laser) this._laser.visible = this.active;
    if (this._board) {
      this._board.visible = this.active;
      if (this.active && anchorPos) {
        this._board.position.set(anchorPos.x, (anchorPos.y || 1.6) + 1.45, anchorPos.z - 4.2);
      }
    }
    if (!this.active) {
      this._flashText = '';
      this._flashTimer = 0;
    }
  }

  flashHit(text = '') {
    this._flashText = String(text || '');
    this._flashTimer = 0.85;
  }

  _drawBoard({ timeLeft = 30, score = 0, streak = 0, rushMode = false }) {
    if (!this._ctx || !this._tex) return;
    const key = `${Math.ceil(timeLeft)}|${score}|${streak}|${rushMode ? 1 : 0}|${this._flashTimer > 0 ? this._flashText : ''}`;
    if (key === this._lastBoardKey) return;
    this._lastBoardKey = key;

    const ctx = this._ctx;
    ctx.clearRect(0, 0, 768, 192);
    ctx.fillStyle = rushMode ? 'rgba(65, 16, 12, 0.92)' : 'rgba(24, 16, 10, 0.92)';
    ctx.beginPath();
    ctx.roundRect(8, 8, 752, 176, 26);
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = rushMode ? '#ff6b4a' : '#ffcf48';
    ctx.stroke();

    ctx.textBaseline = 'middle';
    ctx.font = '900 56px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffe066';
    ctx.fillText(`🎯 ${score}`, 36, 72);

    ctx.textAlign = 'center';
    ctx.fillStyle = rushMode ? '#ff8a75' : '#9ef5a8';
    ctx.fillText(`${Math.max(0, Math.ceil(timeLeft))}с`, 384, 72);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffb347';
    ctx.fillText(streak >= 2 ? `🔥 ×${streak}` : 'ТИР VR', 732, 72);

    ctx.textAlign = 'center';
    ctx.font = '800 34px system-ui, sans-serif';
    ctx.fillStyle = this._flashTimer > 0 ? '#7ef7b2' : '#f4e6c6';
    const sub = this._flashTimer > 0 ? this._flashText : 'RT / A — ВЫСТРЕЛ · B — ВЫЙТИ';
    ctx.fillText(sub, 384, 144);
    this._tex.needsUpdate = true;
  }

  update(dt, { timeLeft = 30, score = 0, streak = 0, rushMode = false, rifleWorldPos = null } = {}) {
    if (!this.active) return;
    if (this._flashTimer > 0) this._flashTimer = Math.max(0, this._flashTimer - dt);

    if (this._laser && this.camera) {
      if (rifleWorldPos) this._vOrigin.copy(rifleWorldPos);
      else this.camera.getWorldPosition(this._vOrigin);
      this.camera.getWorldDirection(this._vDir);
      const attr = this._laser.geometry.attributes.position;
      attr.setXYZ(0, this._vOrigin.x, this._vOrigin.y, this._vOrigin.z);
      attr.setXYZ(1, this._vOrigin.x + this._vDir.x * 14, this._vOrigin.y + this._vDir.y * 14, this._vOrigin.z + this._vDir.z * 14);
      attr.needsUpdate = true;
    }

    if (this._board && this.camera) {
      this._drawBoard({ timeLeft, score, streak, rushMode });
      this._board.lookAt(this.camera.position);
    }
  }
}
