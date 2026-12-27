// Пакет 1 (v6.1.0): Диегетический VR HUD-браслет, объёмная рама 3D-меню,
// все 8 музейных артефактов Artifacts300 в руках, читаемые 3D-письма и физический рычаг пекарни!

import * as THREE from 'three';
import { buildArtifact300 } from '../world/Artifacts300.js';
import { MAILBOX_LETTERS } from '../config/mailboxLetters.js';

export const VR_ARTIFACT_CATALOG = [
  { id: 'golden_horseshoe', label: 'Золотая подкова', fx: '✨ Подкова звенит на удачу!', pitch: 1.24 },
  { id: 'brass_bell', label: 'Латунный колокольчик', fx: '🔔 Динь-дон! Звон разносится по хутору!', pitch: 1.48 },
  { id: 'amber_ear', label: 'Янтарный колос', fx: '🌾 Тёплый солнечный свет янтаря!', pitch: 1.12 },
  { id: 'mini_mill', label: 'Мини-мельница', fx: '⚙️ Крошечные лопасти крутятся от ветра!', pitch: 0.96 },
  { id: 'porcelain_rooster', label: 'Фарфоровый петушок', fx: '🐓 Ку-ка-ре-ку! Хутор просыпается!', pitch: 1.38 },
  { id: 'grandpa_lantern', label: 'Фонарь деда Егора', fx: '🏮 Уютный огонёк деда озаряет руку!', pitch: 0.88 },
  { id: 'toy_tractor', label: 'Игрушечный трактор', fx: '🚜 Др-р-р! Мини-моторчик заводится!', pitch: 0.72 },
  { id: 'harvest_crown', label: 'Корона Жатвы', fx: '👑 Корона сияет золотым вихрем!', pitch: 1.32 }
];

/**
 * Чистая функция: вычисляет угол поворота 3D-стрелки компаса на наручном браслете
 * относительно текущего взгляда игрока (0 = строго впереди, +PI/2 = слева, -PI/2 = справа).
 */
export function computeCompassBearingRad(playerPos, targetPos, playerYaw) {
  if (!playerPos || !targetPos) return 0;
  const dx = (targetPos.x || 0) - (playerPos.x || 0);
  const dz = (targetPos.z || 0) - (playerPos.z || 0);
  if (dx * dx + dz * dz < 1e-4) return 0;
  // В Three.js при yaw = 0 камера смотрит вдоль -Z, forward = (-sin(yaw), -cos(yaw))
  const targetAngle = Math.atan2(-dx, -dz);
  let delta = targetAngle - (playerYaw || 0);
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}

/**
 * Чистая функция: плавная трансформация наручного браслета при взгляде вниз (Wrist-Peek).
 */
export function computeWristHudTransform(cameraPitch = 0, currentPeek = 0, dt = 0.016) {
  const safeDt = Math.max(0.004, Math.min(0.1, dt || 0.016));
  const wantPeek = cameraPitch < -0.24 ? 1 : 0;
  const alpha = 1 - Math.exp(-9.5 * safeDt);
  const peek = currentPeek + (wantPeek - currentPeek) * alpha;
  return {
    peek,
    x: -0.34 + peek * 0.13,
    y: -0.27 + peek * 0.12,
    z: -0.52 + peek * 0.12,
    rotX: -0.32 + peek * 0.22,
    rotY: 0.44 - peek * 0.28,
    rotZ: 0.14 - peek * 0.10,
    scale: 1.0 + peek * 0.24
  };
}

/**
 * Чистая функция: разбивает текст письма на строки заданной максимальной длины символов.
 */
export function wrapLetterLines(text, maxChars = 30, maxLines = 7) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) {
      cur = w;
    } else if ((cur.length + 1 + w.length) <= maxChars) {
      cur += ' ' + w;
    } else {
      lines.push(cur);
      if (lines.length >= maxLines) return lines;
      cur = w;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines;
}

/**
 * Чистая функция: анимация физического рычага пекарни (pull -> hold -> spring return).
 */
export function stepLeverAnimation(state, dt = 0.016) {
  const safeDt = Math.max(0.004, Math.min(0.1, dt || 0.016));
  const next = {
    pulled: Boolean(state?.pulled),
    angle: Number(state?.angle) || 0,
    holdTimer: Number(state?.holdTimer) || 0
  };
  if (next.pulled) {
    next.angle = Math.min(1.0, next.angle + safeDt * 6.5);
    if (next.angle >= 0.99) {
      next.holdTimer += safeDt;
      if (next.holdTimer >= 0.45) {
        next.pulled = false;
        next.holdTimer = 0;
      }
    }
  } else {
    next.angle = Math.max(0.0, next.angle - safeDt * 3.8);
    next.holdTimer = 0;
  }
  return next;
}

/**
 * 1. НАРУЧНЫЙ 3D HUD-БРАСЛЕТ ФЕРМЕРА (Diegetic Wrist Watch)
 * Прикреплён к левой руке/камере, показывает монеты, рюкзак, FPS, комбо, тост и 3D-компас к пекарне!
 */
export class VRWristWatchHUD {
  constructor(camera) {
    this.camera = camera;
    this.enabled = true;
    this.active = false;
    this._peek = 0;
    this._lastKey = '';

    this.root = new THREE.Group();
    this.root.visible = false;

    const leatherMat = new THREE.MeshLambertMaterial({ color: 0x6f4324 });
    const sleeveMat = new THREE.MeshLambertMaterial({ color: 0x366596 });
    const brassMat = new THREE.MeshLambertMaterial({ color: 0xd4a243 });
    const darkMetalMat = new THREE.MeshLambertMaterial({ color: 0x2a241e });

    // Левое предплечье + кожаный ремешок
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, 0.14, 10), sleeveMat);
    sleeve.rotation.z = Math.PI * 0.5;
    sleeve.position.set(-0.075, -0.01, 0.02);
    this.root.add(sleeve);

    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.022, 0.108), leatherMat);
    strap.position.set(0, -0.014, 0);
    this.root.add(strap);

    // Латунный корпус с фаской и 4 заклёпками
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.156, 0.024, 0.112), brassMat);
    bezel.position.set(0.008, 0.0, 0);
    this.root.add(bezel);

    const innerCase = new THREE.Mesh(new THREE.BoxGeometry(0.142, 0.026, 0.098), darkMetalMat);
    innerCase.position.set(0.008, 0.002, 0);
    this.root.add(innerCase);

    for (const [rx, rz] of [[-0.064, -0.044], [0.080, -0.044], [-0.064, 0.044], [0.080, 0.044]]) {
      const rivet = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.008, 6), brassMat);
      rivet.position.set(rx, 0.014, rz);
      this.root.add(rivet);
    }

    // Боковая заводная головка
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.016, 8), brassMat);
    crown.rotation.z = Math.PI * 0.5;
    crown.position.set(0.092, 0.002, 0);
    this.root.add(crown);

    // 3D-компас на верхнем крае корпуса с живой вращающейся золотой стрелкой!
    const compassBase = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.026, 0.010, 14), brassMat);
    compassBase.position.set(0.008, 0.012, -0.068);
    this.root.add(compassBase);

    const compassFace = new THREE.Mesh(
      new THREE.CylinderGeometry(0.020, 0.020, 0.011, 14),
      new THREE.MeshBasicMaterial({ color: 0x16222e })
    );
    compassFace.position.set(0.008, 0.013, -0.068);
    this.root.add(compassFace);

    this._compassPivot = new THREE.Group();
    this._compassPivot.position.set(0.008, 0.021, -0.068);
    const arrowMesh = new THREE.Mesh(
      new THREE.ConeGeometry(0.0075, 0.028, 4),
      new THREE.MeshBasicMaterial({ color: 0xffd54f })
    );
    arrowMesh.rotation.x = -Math.PI * 0.5;
    arrowMesh.position.z = -0.003;
    this._compassPivot.add(arrowMesh);
    this.root.add(this._compassPivot);

    // Чёткий OLED-экран браслета (512×320 CanvasTexture)
    if (typeof document !== 'undefined') {
      this._canvas = document.createElement('canvas');
      this._canvas.width = 512;
      this._canvas.height = 320;
      this._ctx = this._canvas.getContext('2d');
      this._tex = new THREE.CanvasTexture(this._canvas);
      this._tex.colorSpace = THREE.SRGBColorSpace;
      this._tex.generateMipmaps = false;

      const screenMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(0.136, 0.088),
        new THREE.MeshBasicMaterial({ map: this._tex })
      );
      screenMesh.rotation.x = -Math.PI * 0.5;
      screenMesh.position.set(0.008, 0.016, 0);
      this.root.add(screenMesh);
    }

    this.root.traverse((o) => {
      if (o.isMesh) {
        o.userData.noOutline = true;
        o.userData.noShadow = true;
      }
    });

    if (this.camera?.add) {
      this.camera.add(this.root);
    }
  }

  setActive(active) {
    this.active = Boolean(active);
    this.root.visible = this.active && this.enabled;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    this.root.visible = this.active && this.enabled;
  }

  _drawDial(snap) {
    if (!this._ctx || !this._tex || !snap) return;
    const key = [
      snap.coins,
      snap.wheat,
      snap.cap,
      snap.bakeryDist,
      snap.fps,
      snap.combo || 0,
      snap.heldLabel || '',
      snap.toast || ''
    ].join('|');
    if (key === this._lastKey) return;
    this._lastKey = key;

    const ctx = this._ctx;
    ctx.clearRect(0, 0, 512, 320);

    // Глубокий циферблат с тёплой латунной рамкой
    ctx.fillStyle = '#0f1720';
    ctx.beginPath();
    ctx.roundRect(6, 6, 500, 308, 22);
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#e5b84b';
    ctx.stroke();

    // Верхняя строка: Монеты и FPS
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = '800 54px system-ui, sans-serif';
    ctx.fillStyle = '#ffe066';
    ctx.fillText(`${snap.coins} М`, 24, 62);

    ctx.textAlign = 'right';
    ctx.font = '800 40px system-ui, sans-serif';
    ctx.fillStyle = snap.fps < 24 ? '#ff8078' : '#8ef7a3';
    ctx.fillText(`${snap.fps} FPS`, 488, 60);

    // Средняя полоса: Рюкзак с градиентом
    const bx = 24, by = 112, bw = 464, bh = 58;
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 16);
    ctx.fill();
    const fill = Math.max(0, Math.min(1, snap.cap > 0 ? snap.wheat / snap.cap : 0));
    if (fill > 0.01) {
      ctx.fillStyle = fill >= 0.99 ? '#ff6a3c' : '#f4be41';
      ctx.beginPath();
      ctx.roundRect(bx, by, Math.max(24, bw * fill), bh, 16);
      ctx.fill();
    }
    ctx.textAlign = 'center';
    ctx.font = '800 34px system-ui, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`РЮКЗАК: ${snap.wheat}/${snap.cap}`, 256, by + bh * 0.5 + 2);

    // Нижняя строка: предмет в руке / тост / дистанция до пекарни + комбо
    ctx.textAlign = 'left';
    if (snap.heldLabel) {
      ctx.font = '800 32px system-ui, sans-serif';
      ctx.fillStyle = '#7ef2c8';
      ctx.fillText(`✋ ${snap.heldLabel}`, 24, 218, 464);
      ctx.font = '700 24px system-ui, sans-serif';
      ctx.fillStyle = '#ffd670';
      ctx.fillText('LB+СТИК: 360° · RT: ДЕЙСТВИЕ', 24, 268, 464);
    } else if (snap.toast) {
      ctx.font = '700 30px system-ui, sans-serif';
      ctx.fillStyle = '#ffe58f';
      ctx.fillText(snap.toast, 24, 238, 464);
    } else {
      ctx.font = '800 36px system-ui, sans-serif';
      ctx.fillStyle = '#f4ead2';
      ctx.fillText(`🥖 Пекарня: ${snap.bakeryDist}м`, 24, 238);
      if (snap.combo >= 2) {
        ctx.textAlign = 'right';
        ctx.fillStyle = '#ff9f43';
        ctx.fillText(`🔥 ×${snap.combo}`, 488, 238);
      }
    }

    this._tex.needsUpdate = true;
  }

  update(dt, { cameraPitch = 0, playerPos = null, bakeryPos = null, playerYaw = 0, snap = null } = {}) {
    if (!this.active || !this.enabled) return;
    const tr = computeWristHudTransform(cameraPitch, this._peek, dt);
    this._peek = tr.peek;
    this.root.position.set(tr.x, tr.y, tr.z);
    this.root.rotation.set(tr.rotX, tr.rotY, tr.rotZ);
    this.root.scale.setScalar(tr.scale);

    // Вращаем 3D-стрелку компаса строго на пекарню!
    const bearing = computeCompassBearingRad(playerPos, bakeryPos, playerYaw);
    this._compassPivot.rotation.y = bearing;

    if (snap) this._drawDial(snap);
  }
}

/**
 * 2. ОБЪЁМНАЯ ДЕРЕВЯННО-ЛАТУННАЯ 3D-РАМА ДЛЯ VR-МЕНЮ
 */
export function attachSculpted3DMenuFrame(menuGroup, width = 3.25, height = 2.28) {
  if (!menuGroup || menuGroup.userData._sculptedFrameAdded) return null;
  menuGroup.userData._sculptedFrameAdded = true;

  const frameGrp = new THREE.Group();
  const woodMat = new THREE.MeshLambertMaterial({ color: 0x5c381f });
  const brassMat = new THREE.MeshLambertMaterial({ color: 0xdca842 });
  const border = 0.085;
  const depth = 0.07;

  const topBar = new THREE.Mesh(new THREE.BoxGeometry(width + border * 2, border, depth), woodMat);
  topBar.position.set(0, height * 0.5 + border * 0.4, -0.02);
  const botBar = new THREE.Mesh(new THREE.BoxGeometry(width + border * 2, border, depth), woodMat);
  botBar.position.set(0, -height * 0.5 - border * 0.4, -0.02);
  const leftBar = new THREE.Mesh(new THREE.BoxGeometry(border, height, depth), woodMat);
  leftBar.position.set(-width * 0.5 - border * 0.4, 0, -0.02);
  const rightBar = new THREE.Mesh(new THREE.BoxGeometry(border, height, depth), woodMat);
  rightBar.position.set(width * 0.5 + border * 0.4, 0, -0.02);
  frameGrp.add(topBar, botBar, leftBar, rightBar);

  // 4 латунных уголка с заклёпками
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const corner = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, depth + 0.02), brassMat);
      corner.position.set(sx * (width * 0.5 + border * 0.35), sy * (height * 0.5 + border * 0.35), -0.015);
      frameGrp.add(corner);
    }
  }

  frameGrp.traverse((o) => {
    if (o.isMesh) {
      o.userData.noOutline = true;
      o.userData.noShadow = true;
    }
  });
  menuGroup.add(frameGrp);
  return frameGrp;
}

/**
 * 3. ЧИТАЕМОЕ 3D-ПИСЬМО НА ПЕРГАМЕНТЕ (реальные письма из MAILBOX_LETTERS)
 */
export function buildReadable3DLetterMesh(initialIndex = 0) {
  const root = new THREE.Group();
  const paperMatBack = new THREE.MeshLambertMaterial({ color: 0xead8b0 });

  let canvas = null;
  let ctx = null;
  let tex = null;
  let frontMat = new THREE.MeshLambertMaterial({ color: 0xfbf2da });

  if (typeof document !== 'undefined') {
    canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    ctx = canvas.getContext('2d');
    tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = false;
    frontMat = new THREE.MeshBasicMaterial({ map: tex });
  }

  const sheet = new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 0.36, 0.012),
    [paperMatBack, paperMatBack, paperMatBack, paperMatBack, frontMat, paperMatBack]
  );
  root.add(sheet);

  // Сургучная печать внизу справа
  const seal = new THREE.Mesh(
    new THREE.CylinderGeometry(0.028, 0.030, 0.014, 12),
    new THREE.MeshLambertMaterial({ color: 0xc62d2d })
  );
  seal.rotation.x = Math.PI * 0.5;
  seal.position.set(0.105, -0.125, 0.008);
  root.add(seal);

  const renderLetter = (idx = 0) => {
    if (!ctx || !tex) return null;
    const list = Array.isArray(MAILBOX_LETTERS) && MAILBOX_LETTERS.length > 0 ? MAILBOX_LETTERS : [];
    const letter = list[((idx % list.length) + list.length) % list.length] || {
      sender: 'Дед Егор',
      subject: 'Ключи от хутора',
      body: ['Пшеница сама себя не скосит! Закидывай тюки в пекарню.']
    };

    ctx.fillStyle = '#f8ecd0';
    ctx.fillRect(0, 0, 512, 512);

    // Декоративная рамка пергамента
    ctx.strokeStyle = '#9c6e3b';
    ctx.lineWidth = 8;
    ctx.strokeRect(18, 18, 476, 476);
    ctx.strokeStyle = '#d4a85d';
    ctx.lineWidth = 3;
    ctx.strokeRect(30, 30, 452, 452);

    // Заголовок и отправитель
    ctx.fillStyle = '#6b3e18';
    ctx.font = '800 28px Georgia, serif';
    ctx.textAlign = 'left';
    ctx.fillText(letter.subject || 'Письмо с хутора', 46, 78, 420);

    ctx.fillStyle = '#9b5a22';
    ctx.font = 'italic 700 22px Georgia, serif';
    ctx.fillText(`От: ${letter.sender || 'Дед Егор'} (${letter.date || 'Хутор'})`, 46, 114, 420);

    ctx.strokeStyle = 'rgba(130, 82, 36, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(46, 132);
    ctx.lineTo(466, 132);
    ctx.stroke();

    // Основной текст письма с аккуратным переносом строк
    const bodyText = Array.isArray(letter.body) ? letter.body.join(' ') : String(letter.body || '');
    const lines = wrapLetterLines(bodyText, 29, 9);
    ctx.fillStyle = '#2b1b0e';
    ctx.font = '600 24px Georgia, serif';
    let y = 172;
    for (const line of lines) {
      ctx.fillText(line, 46, y, 420);
      y += 32;
    }

    ctx.fillStyle = '#8b4c1b';
    ctx.font = '700 20px system-ui, sans-serif';
    ctx.fillText(`RT — след. письмо (${((idx % list.length) + list.length) % list.length + 1}/${list.length})`, 46, 468);

    tex.needsUpdate = true;
    return letter;
  };

  renderLetter(initialIndex);
  root.userData.renderLetter = renderLetter;
  root.traverse((o) => {
    if (o.isMesh) {
      o.userData.noOutline = true;
      o.userData.noShadow = true;
    }
  });
  return root;
}

/**
 * 4. СОЗДАНИЕ ВСЕХ 8 МУЗЕЙНЫХ АРТЕФАКТОВ ARTIFACTS300 ДЛЯ VR-ЗАХВАТА
 */
export function buildAll8VRArtifactSpecs(farmWorld, showcaseCenter = { x: 7.6, z: -0.6 }) {
  const specs = [];
  if (!farmWorld?.textures300 || typeof farmWorld._mat !== 'function') return specs;

  const makeMat = (opts) => farmWorld._mat(opts);
  for (let i = 0; i < VR_ARTIFACT_CATALOG.length; i++) {
    const meta = VR_ARTIFACT_CATALOG[i];
    const col = i % 4;
    const row = Math.floor(i / 4);
    const mesh = buildArtifact300(meta.id, makeMat, farmWorld.textures300);
    // Удобный масштаб для осмотра прямо в ладони в VR
    mesh.scale.multiplyScalar(0.55);
    mesh.traverse((o) => {
      if (o.isMesh) {
        o.userData.noOutline = true;
        o.userData.noShadow = true;
      }
    });

    specs.push({
      id: `vr_art300_${meta.id}`,
      kind: 'artifact',
      artifactId: meta.id,
      label: meta.label,
      fxText: meta.fx,
      fxPitch: meta.pitch,
      mesh,
      radius: 0.19,
      mass: 0.78,
      restitution: 0.34,
      homePos: {
        x: showcaseCenter.x + (row === 0 ? -0.42 : 0.25),
        y: 0.85,
        z: showcaseCenter.z - 1.35 + col * 0.90
      }
    });
  }
  return specs;
}

/**
 * 5. ФИЗИЧЕСКИЙ 3D-РЫЧАГ ПЕКАРНИ-МЕЛЬНИЦЫ
 */
export class VRBakeryPullLever {
  constructor(scene, worldPos = { x: -2.9, z: -2.5 }) {
    this.scene = scene;
    this.worldPos = new THREE.Vector3(worldPos.x, 0, worldPos.z);
    this.state = { pulled: false, angle: 0, holdTimer: 0 };
    this.active = false;

    this.root = new THREE.Group();
    this.root.position.copy(this.worldPos);
    this.root.visible = false;

    const ironMat = new THREE.MeshLambertMaterial({ color: 0x383e46 });
    const oakMat = new THREE.MeshLambertMaterial({ color: 0x7b4c28 });
    const brassMat = new THREE.MeshLambertMaterial({ color: 0xe6b547 });
    const handleRedMat = new THREE.MeshLambertMaterial({ color: 0xc93b2b });

    // Дубовая тумба + чугунная станина с прорезью
    const pedestal = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.78, 0.36), oakMat);
    pedestal.position.y = 0.39;
    this.root.add(pedestal);

    const basePlate = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.06, 0.40), ironMat);
    basePlate.position.y = 0.80;
    this.root.add(basePlate);

    const arch = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.028, 8, 16, Math.PI), ironMat);
    arch.position.set(0, 0.82, 0);
    arch.rotation.y = Math.PI * 0.5;
    this.root.add(arch);

    // Шарнир самого рычага
    this._pivot = new THREE.Group();
    this._pivot.position.set(0, 0.84, 0);
    this.root.add(this._pivot);

    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.62, 8), ironMat);
    rod.position.y = 0.31;
    this._pivot.add(rod);

    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.038, 0.22, 10), handleRedMat);
    grip.rotation.z = Math.PI * 0.5;
    grip.position.y = 0.62;
    this._pivot.add(grip);

    for (const gx of [-0.11, 0.11]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 8), brassMat);
      cap.position.set(gx, 0.62, 0);
      this._pivot.add(cap);
    }

    // Начальный наклон рычага вверх-назад
    this._pivot.rotation.x = -0.58;

    this.root.traverse((o) => {
      if (o.isMesh) {
        o.userData.noOutline = true;
        o.userData.noShadow = true;
      }
    });

    if (this.scene?.add) {
      this.scene.add(this.root);
    }
  }

  setActive(active) {
    this.active = Boolean(active);
    this.root.visible = this.active;
  }

  getHandleWorldPos(out = new THREE.Vector3()) {
    return out.set(this.worldPos.x, 1.32, this.worldPos.z);
  }

  pull() {
    if (this.state.pulled) return false;
    this.state.pulled = true;
    this.state.holdTimer = 0;
    return true;
  }

  update(dt) {
    if (!this.active) return;
    this.state = stepLeverAnimation(this.state, dt);
    // Угол от -0.58 рад (вверх) до +0.68 рад (вытянут вниз!)
    this._pivot.rotation.x = -0.58 + this.state.angle * 1.26;
  }
}
