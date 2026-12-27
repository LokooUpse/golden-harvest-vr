// Пакет 4 (v6.4.0): Барабанная установка двумя 3D-палочками в VR + VR-кабина трактора и комбайна!
// - 🥁 Две анимированные 3D-палочки из гикори с отскоком, свободный гироскоп за установкой,
//   индивидуальные удары (LT=бочка, RT=малый, LB=хэт, RB=крэш, A=том, X=райд, взмах стиком)
// - 🚜 Живая 3D-приборка кабины трактора/комбайна: аналоговая стрелка спидометра,
//   индикатор бункера зерна, подвижный 3D-рычаг газа и мягкая вибрация дизеля!

import * as THREE from 'three';

/**
 * Чистая функция: анимация удара и упругого отскока 3D-барабанной палочки (0..1).
 */
export function stepDrumStickRecoil(strikeT = 0, dt = 0.016) {
  const safeDt = Math.max(0.004, Math.min(0.1, dt || 0.016));
  if (strikeT <= 0) return { t: 0, pitchRad: 0 };
  const nextT = Math.max(0, strikeT - safeDt * 6.5);
  // Резкий удар вниз в начале, затем упругий отскок вверх
  const pitchRad = -Math.sin(nextT * Math.PI) * 0.82;
  return { t: nextT, pitchRad };
}

/**
 * Чистая функция: выбор барабана по горизонтальному направлению взгляда/стика (-1..+1).
 */
export function mapDrumDirectionToPiece(dirX = 0, isHigh = false) {
  if (dirX < -0.35) return isHigh ? 'hat' : 'snare';
  if (dirX > 0.35) return isHigh ? 'crash' : 'tom';
  return isHigh ? 'ride' : 'snare';
}

/**
 * Чистая функция: угол поворота стрелки аналогового 3D-спидометра (speedRatio 0..1).
 */
export function computeSpeedometerNeedleRad(speedRatio = 0) {
  const clamped = Math.max(0, Math.min(1.15, Number(speedRatio) || 0));
  // От +1.95 рад (слева внизу = 0 км/ч) до -1.95 рад (справа внизу = макс)
  return 1.95 - clamped * 3.4;
}

/**
 * Чистая функция: угол наклона 3D-рычага газа в кабине трактора/комбайна.
 */
export function computeThrottleLeverAngle(throttle = 0, cruise = false) {
  const eff = cruise ? 0.85 : Math.max(-0.5, Math.min(1.0, Number(throttle) || 0));
  return -0.35 + eff * 0.72;
}

function buildDrumstickMesh() {
  const g = new THREE.Group();
  const hickoryMat = new THREE.MeshLambertMaterial({ color: 0xe3be84 });
  const tipMat = new THREE.MeshLambertMaterial({ color: 0xfbf5e6 });
  const gripMat = new THREE.MeshLambertMaterial({ color: 0x3b2a1e });

  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.010, 0.38, 7), hickoryMat);
  shaft.rotation.x = Math.PI * 0.5;
  shaft.position.z = -0.18;
  g.add(shaft);

  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.0105, 0.011, 0.11, 7), gripMat);
  grip.rotation.x = Math.PI * 0.5;
  grip.position.z = -0.04;
  g.add(grip);

  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.009, 6, 6), tipMat);
  tip.position.z = -0.38;
  g.add(tip);

  g.traverse((o) => {
    if (o.isMesh) {
      o.userData.noOutline = true;
      o.userData.noShadow = true;
    }
  });
  return g;
}

/**
 * 1. VR-БАРАБАННАЯ УСТАНОВКА ДВУМЯ 3D-ПАЛОЧКАМИ
 */
export class VRDrumKitRig {
  constructor(camera) {
    this.camera = camera;
    this.active = false;
    this._leftStrike = 0;
    this._rightStrike = 0;
    this._leftYaw = 0.18;
    this._rightYaw = -0.18;

    this.root = new THREE.Group();
    this.root.visible = false;

    this._leftPivot = new THREE.Group();
    this._leftPivot.position.set(-0.22, -0.24, -0.26);
    this._leftPivot.add(buildDrumstickMesh());
    this.root.add(this._leftPivot);

    this._rightPivot = new THREE.Group();
    this._rightPivot.position.set(0.22, -0.24, -0.26);
    this._rightPivot.add(buildDrumstickMesh());
    this.root.add(this._rightPivot);

    // Компактная 3D-подсказка раскладки барабанов
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 112;
      const ctx = c.getContext('2d');
      ctx.fillStyle = 'rgba(20, 14, 10, 0.86)';
      ctx.beginPath();
      ctx.roundRect(6, 6, 500, 100, 18);
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#ffcb47';
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffe58f';
      ctx.font = '800 24px system-ui, sans-serif';
      ctx.fillText('🥁 LT Бочка · RT Малый · LB Хэт · RB Крэш', 256, 40);
      ctx.fillStyle = '#cfdcf0';
      ctx.font = '700 21px system-ui, sans-serif';
      ctx.fillText('A Том · X Райд · Правый стик — взмах · B Выход', 256, 78);

      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.generateMipmaps = false;
      const hint = new THREE.Mesh(
        new THREE.PlaneGeometry(1.15, 0.25),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false })
      );
      hint.position.set(0, -0.52, -1.45);
      hint.renderOrder = 992;
      hint.userData.noOutline = true;
      this.root.add(hint);
    }

    if (this.camera?.add) this.camera.add(this.root);
  }

  setActive(active) {
    this.active = Boolean(active);
    this.root.visible = this.active;
  }

  triggerStrike(piece = 'snare') {
    if (piece === 'hat' || piece === 'snare') {
      this._leftStrike = 1.0;
      this._leftYaw = piece === 'hat' ? 0.38 : 0.10;
    } else if (piece === 'crash' || piece === 'tom' || piece === 'ride') {
      this._rightStrike = 1.0;
      this._rightYaw = piece === 'crash' ? -0.36 : -0.14;
    } else {
      // kick — лёгкий кивок обеих палочек в ритм
      this._leftStrike = 0.45;
      this._rightStrike = 0.45;
    }
  }

  update(dt, { handX = 0 } = {}) {
    if (!this.active) return;
    const l = stepDrumStickRecoil(this._leftStrike, dt);
    const r = stepDrumStickRecoil(this._rightStrike, dt);
    this._leftStrike = l.t;
    this._rightStrike = r.t;

    this._leftPivot.rotation.set(l.pitchRad, this._leftYaw, 0.08);
    this._rightPivot.rotation.set(r.pitchRad, this._rightYaw - handX * 0.28, -0.08);
  }
}

/**
 * 2. VR-КАБИНА МИНИ-ТРАКТОРА И КОМБАЙНА (живая 3D-приборка + спидометр + рычаг газа)
 */
export class VRVehicleCabinRig {
  constructor(camera) {
    this.camera = camera;
    this.active = false;
    this._time = 0;
    this._lastDashKey = '';
    this._engineRumbleAccum = 0;

    this.root = new THREE.Group();
    this.root.position.set(0, -0.44, -0.78);
    this.root.rotation.x = -0.22;
    this.root.visible = false;

    const dashMat = new THREE.MeshLambertMaterial({ color: 0x2a2e35 });
    const brassMat = new THREE.MeshLambertMaterial({ color: 0xdca842 });
    const redMat = new THREE.MeshLambertMaterial({ color: 0xe6392e });
    const steelMat = new THREE.MeshLambertMaterial({ color: 0x6b7480 });

    // Козырёк приборной панели
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.16, 0.14), dashMat);
    this.root.add(panel);

    // 1. Аналоговый 3D-спидометр (слева на приборке)
    const speedRing = new THREE.Mesh(new THREE.TorusGeometry(0.064, 0.008, 6, 18), brassMat);
    speedRing.position.set(-0.20, 0.01, 0.072);
    this.root.add(speedRing);

    const speedFace = new THREE.Mesh(
      new THREE.CircleGeometry(0.060, 16),
      new THREE.MeshBasicMaterial({ color: 0x111924 })
    );
    speedFace.position.set(-0.20, 0.01, 0.071);
    this.root.add(speedFace);

    this._needlePivot = new THREE.Group();
    this._needlePivot.position.set(-0.20, 0.01, 0.076);
    const needle = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.048, 0.004), redMat);
    needle.position.y = 0.020;
    this._needlePivot.add(needle);
    this.root.add(this._needlePivot);

    // 2. Цифровой дисплей бункера и круиза в центре приборки
    if (typeof document !== 'undefined') {
      this._canvas = document.createElement('canvas');
      this._canvas.width = 256;
      this._canvas.height = 128;
      this._ctx = this._canvas.getContext('2d');
      this._tex = new THREE.CanvasTexture(this._canvas);
      this._tex.colorSpace = THREE.SRGBColorSpace;
      this._tex.generateMipmaps = false;

      const disp = new THREE.Mesh(
        new THREE.PlaneGeometry(0.24, 0.115),
        new THREE.MeshBasicMaterial({ map: this._tex })
      );
      disp.position.set(0.02, 0.01, 0.073);
      this.root.add(disp);
    }

    // 3. Подвижный 3D-рычаг газа справа на приборке!
    this._leverPivot = new THREE.Group();
    this._leverPivot.position.set(0.25, 0.03, 0.02);
    const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.009, 0.16, 7), steelMat);
    stalk.position.y = 0.08;
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), redMat);
    knob.position.y = 0.165;
    this._leverPivot.add(stalk, knob);
    this.root.add(this._leverPivot);

    this.root.traverse((o) => {
      if (o.isMesh) {
        o.userData.noOutline = true;
        o.userData.noShadow = true;
      }
    });

    if (this.camera?.add) this.camera.add(this.root);
  }

  setActive(active) {
    this.active = Boolean(active);
    this.root.visible = this.active;
  }

  _drawCenterDisplay({ vehicleName = 'Трактор', fillRatio = 0, cruise = false, speedKmh = 0 }) {
    if (!this._ctx || !this._tex) return;
    const pct = Math.round(Math.max(0, Math.min(1, fillRatio)) * 100);
    const key = `${vehicleName}|${pct}|${cruise ? 1 : 0}|${Math.round(speedKmh)}`;
    if (key === this._lastDashKey) return;
    this._lastDashKey = key;

    const ctx = this._ctx;
    ctx.fillStyle = '#0d151e';
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = '#d9a43d';
    ctx.lineWidth = 4;
    ctx.strokeRect(3, 3, 250, 122);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '800 22px system-ui, sans-serif';
    ctx.fillStyle = '#ffe066';
    ctx.fillText(`${Math.round(speedKmh)} км/ч`, 14, 28);

    ctx.textAlign = 'right';
    ctx.fillStyle = cruise ? '#6eff9f' : '#8094a8';
    ctx.fillText(cruise ? 'КРУИЗ ВКЛ' : 'РУЧНОЙ', 242, 28);

    // Полоса заполнения бункера
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(14, 54, 228, 30);
    if (pct > 1) {
      ctx.fillStyle = pct >= 95 ? '#ff6a3c' : '#f4bf42';
      ctx.fillRect(14, 54, Math.max(10, (228 * pct) / 100), 30);
    }
    ctx.textAlign = 'center';
    ctx.font = '800 20px system-ui, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`БУНКЕР: ${pct}%`, 128, 70);

    ctx.font = '700 18px system-ui, sans-serif';
    ctx.fillStyle = '#b9d1ea';
    ctx.fillText(vehicleName, 128, 108, 232);
    this._tex.needsUpdate = true;
  }

  update(dt, { speedRatio = 0, throttle = 0, fillRatio = 0, cruise = false, vehicleName = 'Трактор', onEngineRumble = null } = {}) {
    if (!this.active) return;
    const safeDt = Math.max(0.004, Math.min(0.05, dt || 0.016));
    this._time += safeDt;

    // Лёгкая живая вибрация дизельной приборки
    const vib = (0.0012 + speedRatio * 0.0022) * Math.sin(this._time * 48);
    this.root.position.y = -0.44 + vib;

    // Стрелка спидометра и рычаг газа
    this._needlePivot.rotation.z = computeSpeedometerNeedleRad(speedRatio);
    this._leverPivot.rotation.x = computeThrottleLeverAngle(throttle, cruise);

    this._drawCenterDisplay({
      vehicleName,
      fillRatio,
      cruise,
      speedKmh: speedRatio * 28
    });

    // Мягкий рокот двигателя в виброотдачу геймпада при езде
    if (speedRatio > 0.2 && typeof onEngineRumble === 'function') {
      this._engineRumbleAccum += safeDt;
      if (this._engineRumbleAccum >= 0.32) {
        this._engineRumbleAccum = 0;
        onEngineRumble(0.14 + speedRatio * 0.14, 65);
      }
    }
  }
}
