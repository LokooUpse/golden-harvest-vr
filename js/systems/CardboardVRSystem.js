// Cardboard VR System v1.2.0 для «Золотой Жатвы 3D»
// Оптически правильный стерео-рендер под дешёвые VR-очки (VR Box / Google Cardboard) без кнопок:
// - Квадратные вьюпорты глаз, сдвинутые к центру экрана под реальное межзрачковое расстояние (58–68 мм),
//   чтобы картинка на вытянутых 20:9 экранах сводилась в ОДНО цельное 3D-изображение без двоения!
// - Высокая чёткость (DPR до 1.75–2.0 + крупные шрифты на 1024px 3D-HUD/меню)
// - Мягкая глубина стерео (focus = 4.0м, eyeSep = 35мм по умолчанию + выбор 0 / 35 / 55 мм)
// - Управление без кнопок: гироскоп + взгляд вниз (ходьба) + взгляд вверх (3D-меню) + автокосьба

import * as THREE from 'three';

const DEG2RAD = Math.PI / 180;
const _zee = new THREE.Vector3(0, 0, 1);
const _euler = new THREE.Euler();
const _q0 = new THREE.Quaternion();
const _q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
const _gyroQuat = new THREE.Quaternion();
const _gyroEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _rayCenter = new THREE.Vector2(0, 0);
const _tmpFwd = new THREE.Vector3();
const _tmpSize = new THREE.Vector2();

// Пресеты сведения линз (размер квадратного окна каждого глаза относительно высоты экрана).
// На телефоне 20:9 (~155×70 мм) 0.86 даёт ~60 мм между центрами глаз (идеально для слияния!).
export const LENS_FIT_PRESETS = [
  { id: 'narrow', label: 'Узко (60мм)', scale: 0.84 },
  { id: 'medium', label: 'Норма (64мм)', scale: 0.92 },
  { id: 'wide', label: 'Широко (68мм)', scale: 1.00 }
];

// Пресеты глубины 3D-параллакса (eyeSep в мм). 0 = плоское стерео без двоения, 35 = мягкое 3D, 55 = глубокое 3D
export const IPD_PRESETS_MM = [35, 55, 0];

export const VR_STATION_LABELS = {
  bakery: 'Пекарня: сдать / продать',
  shop: 'Магазин: купить апгрейд',
  achievements: 'Дневник фермера',
  artifacts: 'Коллекция артефактов',
  barn: 'Амбар',
  barn_workbench: 'Верстак',
  field_bale: 'Поднять тюк',
  field_treasure: 'Открыть клад',
  parked_tractor: 'Сесть в трактор',
  parked_combine: 'Сесть в комбайн',
  vehicle_trailer: 'Загрузить прицеп',
  radio: 'Радио (переключить)',
  mailbox: 'Почтовый ящик',
  hub_clock: 'Часы хаба',
  observatory: 'Обсерватория',
  apiary: 'Пасека',
  fishing_chair_1: 'Рыбалка',
  fishing_chair_2: 'Рыбалка',
  sandcastle_intact: 'Песочный замок',
  sandcastle_ruined: 'Восстановить замок'
};

export function computeGyroEuler(alphaDeg, betaDeg, gammaDeg, screenOrientDeg = 0, out = { yaw: 0, pitch: 0, roll: 0 }) {
  const alpha = (Number(alphaDeg) || 0) * DEG2RAD;
  const beta = (Number(betaDeg) || 0) * DEG2RAD;
  const gamma = (Number(gammaDeg) || 0) * DEG2RAD;
  const orient = (Number(screenOrientDeg) || 0) * DEG2RAD;

  _euler.set(beta, alpha, -gamma, 'YXZ');
  _gyroQuat.setFromEuler(_euler);
  _gyroQuat.multiply(_q1);
  _q0.setFromAxisAngle(_zee, -orient);
  _gyroQuat.multiply(_q0);

  _gyroEuler.setFromQuaternion(_gyroQuat, 'YXZ');
  out.yaw = _gyroEuler.y;
  out.pitch = Math.max(-1.28, Math.min(1.22, _gyroEuler.x));
  out.roll = Math.max(-0.65, Math.min(0.65, _gyroEuler.z));
  return out;
}

export function normalizeAngleDelta(delta) {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Вычисляет квадратные вьюпорты левого и правого глаза, сдвинутые к центру экрана
 * так, чтобы их центры совпадали с линзами дешёвых VR-очков на широких экранах 20:9.
 */
/**
 * Адаптивный подбор DPR в VR для удержания стабильных 30+ FPS без мыльной картинки.
 * Стартует с 1.25 (на 43% меньше пикселей, чем 1.65, но на 116% чётче, чем 0.85),
 * мягко подстраивается в диапазоне [minDpr..maxDpr] с гистерезисом.
 */
export function computeNextVrDpr(currentDpr, fpsSmooth, dt, state = { lowAccum: 0, highAccum: 0 }, opts = {}) {
  const minDpr = opts.minDpr ?? 1.05;
  const maxDpr = opts.maxDpr ?? 1.48;
  const lowThresh = opts.lowThresh ?? 28;
  const highThresh = opts.highThresh ?? 35;
  const lowWait = opts.lowWait ?? 1.4;
  const highWait = opts.highWait ?? 3.0;
  let dpr = Math.max(minDpr, Math.min(maxDpr, currentDpr));
  let lowAccum = state.lowAccum || 0;
  let highAccum = state.highAccum || 0;
  let changed = false;

  if (fpsSmooth > 1 && fpsSmooth < lowThresh) {
    lowAccum += dt;
    highAccum = 0;
    if (lowAccum >= lowWait && dpr > minDpr + 0.001) {
      dpr = Math.max(minDpr, +(dpr - 0.08).toFixed(2));
      lowAccum = 0;
      changed = true;
    }
  } else if (fpsSmooth > highThresh && dpr < maxDpr - 0.001) {
    highAccum += dt;
    lowAccum = 0;
    if (highAccum >= highWait) {
      dpr = Math.min(maxDpr, +(dpr + 0.06).toFixed(2));
      highAccum = 0;
      changed = true;
    }
  } else {
    lowAccum = Math.max(0, lowAccum - dt * 0.5);
    highAccum = Math.max(0, highAccum - dt * 0.5);
  }
  return { dpr, lowAccum, highAccum, changed };
}

export function computeEyeViewports(width, height, lensScale = 0.84) {
  const w = Math.max(4, Math.floor(width));
  const h = Math.max(4, Math.floor(height));
  const halfW = Math.floor(w * 0.5);
  const eyeSize = Math.max(2, Math.min(halfW, Math.round(h * lensScale)));
  const eyeY = Math.floor((h - eyeSize) * 0.5);
  return {
    w,
    h,
    eyeSize,
    left: { x: halfW - eyeSize, y: eyeY, w: eyeSize, h: eyeSize },
    right: { x: halfW, y: eyeY, w: eyeSize, h: eyeSize }
  };
}

function getScreenOrientationDeg() {
  if (typeof window === 'undefined') return 90;
  if (window.screen?.orientation && typeof window.screen.orientation.angle === 'number') {
    return window.screen.orientation.angle;
  }
  if (typeof window.orientation === 'number') {
    return window.orientation;
  }
  return window.innerWidth >= window.innerHeight ? 90 : 0;
}

export class CardboardVRSystem {
  constructor({
    scene,
    camera,
    rendererCtx,
    postFx,
    playerCtrl,
    sound,
    callbacks = {}
  }) {
    this.scene = scene;
    this.camera = camera;
    this.rendererCtx = rendererCtx;
    this.postFx = postFx;
    this.playerCtrl = playerCtrl;
    this.sound = sound;
    this.cb = callbacks;

    this.active = false;
    this.autoWalk = false;
    this.autoMow = true;
    this.menuOpen = false;
    this.lensFitIndex = 0; // 0 = Узко (60мм) — лучше всего сводится на 20:9 смартфонах
    this.ipdIndex = 0;     // 0 = 35мм (мягкое 3D без двоения)
    this.sharpnessHigh = false; // false = Авто 30 FPS (1.05..1.48), true = Макс (до 1.75)
    this._vrAdaptiveDpr = 1.25;
    this._vrDprState = { lowAccum: 0, highAccum: 0 };

    this.stereoCamera = new THREE.StereoCamera();
    this.stereoCamera.aspect = 1.0; // Квадратные вьюпорты 1:1
    this.stereoCamera.eyeSep = IPD_PRESETS_MM[this.ipdIndex] / 1000;

    // Гироскоп
    this.gyroAvailable = false;
    this._gyroBound = false;
    this._needsYawSync = false;
    this._rawGyro = { yaw: 0, pitch: 0, roll: 0 };
    this._smoothedGyro = { yaw: 0, pitch: 0, roll: 0 };
    this._gyroInitialized = false;
    this._yawOffset = 0;

    // Сохранённые параметры камеры/рендера
    this._savedPostFxEnabled = false;
    this._savedFov = 72;
    this._savedFocus = 10;
    this._savedAspect = 1.77;
    this._savedFar = 420;
    this._wakeLock = null;
    this._stereoErrLogged = false;

    // Gaze-прицел и таймеры
    this._raycaster = new THREE.Raycaster();
    this._gazeTargetId = null;
    this._gazeProgress = 0;
    this._gazeCooldown = 0;
    this._gazeLabel = '';

    this._lookDownTimer = 0;
    this._lookDownLocked = false;
    this._lookUpTimer = 0;
    this._lookUpLocked = false;

    this._toastText = '';
    this._toastColor = '#ffe58a';
    this._toastTimer = 0;

    this._hudAccum = 0;
    this._lastHudKey = '';
    this._lastReticleKey = '';
    this._nearStation = null;
    this._nearLabel = '';

    // 3D-объекты VR (высокое разрешение текстур для чёткости в линзах)
    this._vrRigGroup = null;
    this._hudCanvas = null;
    this._hudCtx = null;
    this._hudTex = null;
    this._hudMesh = null;

    this._reticleCanvas = null;
    this._reticleCtx = null;
    this._reticleTex = null;
    this._reticleMesh = null;

    this._actionBtnGroup = null;
    this._actionBtnMesh = null;
    this._actionBtnCanvas = null;
    this._actionBtnCtx = null;
    this._actionBtnTex = null;

    this._menuGroup = null;
    this._menuCanvas = null;
    this._menuCtx = null;
    this._menuTex = null;
    this._menuButtons = [];

    this._onDeviceOrientation = this._handleDeviceOrientation.bind(this);
  }

  getIpdMm() {
    return IPD_PRESETS_MM[this.ipdIndex] ?? 35;
  }

  getLensPreset() {
    return LENS_FIT_PRESETS[this.lensFitIndex] || LENS_FIT_PRESETS[0];
  }

  getTargetDpr() {
    const devPr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
    const cap = this.sharpnessHigh ? 1.75 : 1.48;
    const target = this.sharpnessHigh ? Math.max(this._vrAdaptiveDpr, 1.45) : this._vrAdaptiveDpr;
    return Math.min(devPr, cap, Math.max(1.05, target));
  }

  cycleLensFit() {
    this.lensFitIndex = (this.lensFitIndex + 1) % LENS_FIT_PRESETS.length;
    const p = this.getLensPreset();
    this.showToast(`Сведение линз: ${p.label}`, 'gold');
    this._setDebugPill(`Линзы: ${p.label} · 3D: ${this.getIpdMm()}мм`, 3000);
    this._redrawMenuAtlas();
    return p.label;
  }

  cycleStereoDepth() {
    this.ipdIndex = (this.ipdIndex + 1) % IPD_PRESETS_MM.length;
    const mm = this.getIpdMm();
    this.stereoCamera.eyeSep = mm / 1000;
    const label = mm === 0 ? 'Плоское (0мм)' : `${mm}мм`;
    this.showToast(`Глубина 3D: ${label}`, 'gold');
    this._setDebugPill(`Линзы: ${this.getLensPreset().label} · 3D: ${label}`, 3000);
    this._redrawMenuAtlas();
    return label;
  }

  _setDebugPill(text, autoHideMs = 4500, isError = false) {
    if (typeof document === 'undefined') return;
    const el = document.getElementById('vr-debug-pill');
    if (!el) return;
    el.textContent = String(text || '');
    el.classList.remove('hidden');
    el.classList.toggle('vr-debug-err', Boolean(isError));
    if (this._dbgTimer) clearTimeout(this._dbgTimer);
    if (autoHideMs > 0 && !isError) {
      this._dbgTimer = setTimeout(() => { el.classList.add('hidden'); }, autoHideMs);
    }
  }

  showToast(text, tone = 'info') {
    this._toastText = String(text || '').slice(0, 48);
    this._toastColor = tone === 'gold' ? '#ffe066' : tone === 'warn' ? '#ff9977' : tone === 'good' ? '#9ef5a8' : '#ffffff';
    this._toastTimer = 3.2;
    this._lastHudKey = '';
  }

  _ensure3DAssets() {
    if (this._vrRigGroup) return;

    this._vrRigGroup = new THREE.Group();
    this._vrRigGroup.name = 'CardboardVRRig';
    this._vrRigGroup.visible = false;
    this.camera.add(this._vrRigGroup);

    // 1. Чёткий 3D-HUD (1024x256, на комфортной глубине z=-3.4м — без двоения!)
    this._hudCanvas = document.createElement('canvas');
    this._hudCanvas.width = 1024;
    this._hudCanvas.height = 256;
    this._hudCtx = this._hudCanvas.getContext('2d');
    this._hudTex = new THREE.CanvasTexture(this._hudCanvas);
    this._hudTex.colorSpace = THREE.SRGBColorSpace;
    this._hudTex.minFilter = THREE.LinearFilter;
    this._hudTex.magFilter = THREE.LinearFilter;
    this._hudTex.generateMipmaps = false;

    this._hudMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.15, 0.54),
      new THREE.MeshBasicMaterial({
        map: this._hudTex,
        transparent: true,
        depthTest: false,
        depthWrite: false
      })
    );
    this._hudMesh.position.set(0, 0.92, -3.4);
    this._hudMesh.rotation.x = 0.14;
    this._hudMesh.renderOrder = 950;
    this._vrRigGroup.add(this._hudMesh);

    // 2. Чёткий Gaze-прицел (128x128 на глубине z=-3.2м — идеально в фокусе!)
    this._reticleCanvas = document.createElement('canvas');
    this._reticleCanvas.width = 128;
    this._reticleCanvas.height = 128;
    this._reticleCtx = this._reticleCanvas.getContext('2d');
    this._reticleTex = new THREE.CanvasTexture(this._reticleCanvas);
    this._reticleTex.colorSpace = THREE.SRGBColorSpace;
    this._reticleTex.generateMipmaps = false;

    this._reticleMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.16, 0.16),
      new THREE.MeshBasicMaterial({
        map: this._reticleTex,
        transparent: true,
        depthTest: false,
        depthWrite: false
      })
    );
    this._reticleMesh.position.set(0, 0, -3.2);
    this._reticleMesh.renderOrder = 999;
    this._vrRigGroup.add(this._reticleMesh);

    // 3. Контекстная 3D-кнопка действия (512x128)
    this._actionBtnGroup = new THREE.Group();
    this._actionBtnGroup.visible = false;
    this.scene.add(this._actionBtnGroup);

    this._actionBtnCanvas = document.createElement('canvas');
    this._actionBtnCanvas.width = 512;
    this._actionBtnCanvas.height = 128;
    this._actionBtnCtx = this._actionBtnCanvas.getContext('2d');
    this._actionBtnTex = new THREE.CanvasTexture(this._actionBtnCanvas);
    this._actionBtnTex.colorSpace = THREE.SRGBColorSpace;
    this._actionBtnTex.generateMipmaps = false;

    this._actionBtnMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.15, 0.29),
      new THREE.MeshBasicMaterial({
        map: this._actionBtnTex,
        transparent: true,
        depthTest: false,
        depthWrite: false
      })
    );
    this._actionBtnMesh.renderOrder = 960;
    this._actionBtnMesh.userData.vrButtonId = 'context_interact';
    this._actionBtnGroup.add(this._actionBtnMesh);

    // 4. Чёткий единый атлас 3D-меню VR (1024x512, на глубине 3.0м перед игроком)
    this._menuGroup = new THREE.Group();
    this._menuGroup.name = 'CardboardVRMenu';
    this._menuGroup.visible = false;
    this.scene.add(this._menuGroup);

    this._menuCanvas = document.createElement('canvas');
    this._menuCanvas.width = 1024;
    this._menuCanvas.height = 512;
    this._menuCtx = this._menuCanvas.getContext('2d');
    this._menuTex = new THREE.CanvasTexture(this._menuCanvas);
    this._menuTex.colorSpace = THREE.SRGBColorSpace;
    this._menuTex.minFilter = THREE.LinearFilter;
    this._menuTex.magFilter = THREE.LinearFilter;
    this._menuTex.generateMipmaps = false;

    const menuW = 2.65;
    const menuH = 1.32;
    const menuPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(menuW, menuH),
      new THREE.MeshBasicMaterial({
        map: this._menuTex,
        transparent: true,
        depthTest: false,
        depthWrite: false
      })
    );
    menuPlane.renderOrder = 968;
    this._menuGroup.add(menuPlane);

    const defs = [
      {
        id: 'walk',
        getLabel: () => (this.autoWalk ? 'ХОДЬБА: ВКЛ' : 'ХОДЬБА: СТОП'),
        getSub: () => 'Идти вперёд',
        getAccent: () => (this.autoWalk ? '#4caf50' : '#d99b38'),
        onTrigger: () => {
          this.autoWalk = !this.autoWalk;
          this.showToast(this.autoWalk ? 'Автоходьба включена' : 'Остановка', this.autoWalk ? 'good' : 'info');
          this.setMenuOpen(false);
        }
      },
      {
        id: 'automow',
        getLabel: () => (this.autoMow ? 'КОСЬБА: АВТО' : 'КОСЬБА: ВЫКЛ'),
        getSub: () => 'Косить в поле',
        getAccent: () => (this.autoMow ? '#e6a825' : '#777777'),
        onTrigger: () => {
          this.autoMow = !this.autoMow;
          this.showToast(this.autoMow ? 'Автокосьба включена' : 'Автокосьба выключена', 'gold');
          this._redrawMenuAtlas();
        }
      },
      {
        id: 'tool',
        getLabel: () => 'ИНСТРУМЕНТ',
        getSub: () => this.cb.getEquippedToolName?.() || 'Сменить',
        getAccent: () => '#4ea1d3',
        onTrigger: () => {
          const name = this.cb.onCycleTool?.();
          this.showToast(name ? `Инструмент: ${name}` : 'Инструмент переключён', 'gold');
          this._redrawMenuAtlas();
        }
      },
      {
        id: 'upgrade',
        getLabel: () => 'АПГРЕЙД',
        getSub: () => this.cb.getQuickUpgradeHint?.() || 'Купить',
        getAccent: () => '#8bc34a',
        onTrigger: () => {
          const msg = this.cb.onQuickBuyUpgrade?.();
          if (msg) this.showToast(msg, 'gold');
          this._redrawMenuAtlas();
        }
      },
      {
        id: 'lens',
        getLabel: () => this.getLensPreset().label,
        getSub: () => 'Сведение глаз',
        getAccent: () => '#7e57c2',
        onTrigger: () => {
          this.cycleLensFit();
        }
      },
      {
        id: 'ipd',
        getLabel: () => (this.getIpdMm() === 0 ? '3D: ПЛОСКО' : `3D: ${this.getIpdMm()}мм`),
        getSub: () => 'Глубина стерео',
        getAccent: () => '#26a69a',
        onTrigger: () => {
          this.cycleStereoDepth();
        }
      },
      {
        id: 'recenter',
        getLabel: () => 'ЦЕНТР',
        getSub: () => 'Выровнять вид',
        getAccent: () => '#607d8b',
        onTrigger: () => {
          this.recenter();
          this.showToast('Камера отцентрирована', 'good');
          this.setMenuOpen(false);
        }
      },
      {
        id: 'exit',
        getLabel: () => 'ВЫЙТИ ИЗ VR',
        getSub: () => 'Обычный экран',
        getAccent: () => '#d9534f',
        onTrigger: () => {
          this.exit();
        }
      }
    ];

    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const cellW = menuW / 4;
    const cellH = menuH / 2;

    this._menuButtons = defs.map((def, i) => {
      const col = i % 4;
      const row = Math.floor(i / 4);
      const hitMesh = new THREE.Mesh(new THREE.PlaneGeometry(cellW * 0.92, cellH * 0.88), hitMat);
      hitMesh.position.set(
        -menuW * 0.5 + (col + 0.5) * cellW,
        menuH * 0.5 - (row + 0.5) * cellH,
        0.01
      );
      hitMesh.userData.vrButtonId = def.id;
      this._menuGroup.add(hitMesh);
      return { ...def, col, row, mesh: hitMesh, hovered: false };
    });

    this._redrawMenuAtlas();
    this._drawReticle(0, '');
  }

  _redrawMenuAtlas() {
    if (!this._menuCtx || !this._menuButtons.length) return;
    const ctx = this._menuCtx;
    const w = this._menuCanvas.width;
    const h = this._menuCanvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(18, 14, 10, 0.92)';
    this._roundRect(ctx, 4, 4, w - 8, h - 8, 28);
    ctx.fill();

    const cw = w / 4;
    const ch = h / 2;
    for (const b of this._menuButtons) {
      const x = b.col * cw + 12;
      const y = b.row * ch + 12;
      const bw = cw - 24;
      const bh = ch - 24;
      const accent = b.getAccent();

      ctx.fillStyle = b.hovered ? '#47341d' : '#261d13';
      this._roundRect(ctx, x, y, bw, bh, 22);
      ctx.fill();

      ctx.lineWidth = b.hovered ? 8 : 5;
      ctx.strokeStyle = b.hovered ? '#ffe066' : accent;
      this._roundRect(ctx, x, y, bw, bh, 22);
      ctx.stroke();

      ctx.fillStyle = accent;
      this._roundRect(ctx, x + 20, y + 18, bw - 40, 12, 6);
      ctx.fill();

      ctx.fillStyle = '#fff9eb';
      ctx.font = 'bold 28px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(b.getLabel(), x + bw * 0.5, y + bh * 0.48, bw - 26);

      ctx.fillStyle = '#dfd2b8';
      ctx.font = '21px sans-serif';
      ctx.fillText(b.getSub(), x + bw * 0.5, y + bh * 0.75, bw - 26);
    }

    this._menuTex.needsUpdate = true;
  }

  _drawActionButton(label, hovered = false) {
    if (!this._actionBtnCtx) return;
    const ctx = this._actionBtnCtx;
    const w = this._actionBtnCanvas.width;
    const h = this._actionBtnCanvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = hovered ? 'rgba(72, 52, 22, 0.96)' : 'rgba(24, 19, 12, 0.90)';
    this._roundRect(ctx, 8, 8, w - 16, h - 16, 26);
    ctx.fill();

    ctx.lineWidth = hovered ? 8 : 5;
    ctx.strokeStyle = hovered ? '#ffe066' : '#f2b84b';
    this._roundRect(ctx, 8, 8, w - 16, h - 16, 26);
    ctx.stroke();

    ctx.fillStyle = '#fff9eb';
    ctx.font = 'bold 30px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label || 'Взаимодействие', w * 0.5, h * 0.42, w - 40);

    ctx.fillStyle = '#ffd573';
    ctx.font = '21px sans-serif';
    ctx.fillText('Смотри сюда для действия', w * 0.5, h * 0.76, w - 40);

    this._actionBtnTex.needsUpdate = true;
  }

  _drawReticle(progress, label = '') {
    if (!this._reticleCtx) return;
    const key = `${Math.round(progress * 32)}|${label}`;
    if (key === this._lastReticleKey) return;
    this._lastReticleKey = key;

    const ctx = this._reticleCtx;
    const cx = 64;
    const cy = 64;
    ctx.clearRect(0, 0, 128, 128);

    ctx.beginPath();
    ctx.arc(cx, cy, 9, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.75)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = progress > 0.02 ? '#ffe066' : '#ffffff';
    ctx.fill();

    if (progress > 0.01) {
      ctx.beginPath();
      ctx.arc(cx, cy, 34, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.32)';
      ctx.lineWidth = 10;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, 34, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * Math.min(1, progress));
      ctx.strokeStyle = '#ffd54f';
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    this._reticleTex.needsUpdate = true;
  }

  _drawHud(snap) {
    if (!this._hudCtx || !snap) return;
    const key = [
      snap.coins,
      snap.wheat,
      snap.cap,
      snap.clearedText,
      snap.bakeryDist,
      snap.fps ?? '',
      this.autoWalk ? 1 : 0,
      this.autoMow ? 1 : 0,
      this._toastTimer > 0 ? this._toastText : '',
      this._gazeLabel
    ].join('|');
    if (key === this._lastHudKey) return;
    this._lastHudKey = key;

    const ctx = this._hudCtx;
    const w = this._hudCanvas.width;
    const h = this._hudCanvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(18, 14, 10, 0.84)';
    this._roundRect(ctx, 10, 10, w - 20, h - 20, 28);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(244, 198, 92, 0.75)';
    this._roundRect(ctx, 10, 10, w - 20, h - 20, 28);
    ctx.stroke();

    // Крупная верхняя строка — легко читается даже в дешёвых линзах
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = 'bold 38px sans-serif';
    ctx.fillStyle = '#ffe066';
    ctx.fillText(`Монеты: ${snap.coins}`, 34, 70);

    // Полоса рюкзака
    const barX = 340;
    const barY = 48;
    const barW = 240;
    const barH = 44;
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    this._roundRect(ctx, barX, barY, barW, barH, 14);
    ctx.fill();
    const fillRatio = Math.max(0, Math.min(1, snap.cap > 0 ? snap.wheat / snap.cap : 0));
    ctx.fillStyle = fillRatio >= 0.99 ? '#ff7043' : '#f5be41';
    if (fillRatio > 0.01) {
      this._roundRect(ctx, barX, barY, Math.max(20, barW * fillRatio), barH, 14);
      ctx.fill();
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 28px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${snap.wheat} / ${snap.cap}`, barX + barW * 0.5, barY + barH * 0.5 + 1);

    ctx.textAlign = 'right';
    ctx.font = 'bold 32px sans-serif';
    const fpsVal = Number.isFinite(snap.fps) ? snap.fps : null;
    const fpsStr = fpsVal !== null ? ` · ${fpsVal} FPS` : '';
    ctx.fillStyle = fpsVal !== null && fpsVal < 24 ? '#ff8a80' : '#b9f6ca';
    ctx.fillText(`Поле ${snap.clearedText} · ${snap.bakeryDist}м${fpsStr}`, w - 34, 70);

    // Вторая строка: статусы и уведомление
    ctx.fillStyle = this.autoWalk ? '#2e7d32' : '#5d4037';
    this._roundRect(ctx, 34, 142, 168, 66, 18);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 30px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(this.autoWalk ? 'ИДУ' : 'СТОП', 118, 175);

    ctx.fillStyle = this.autoMow ? '#b27b14' : '#4a4a4a';
    this._roundRect(ctx, 218, 142, 198, 66, 18);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText(this.autoMow ? 'АВТОКОСЬБА' : 'КОСЬБА ВЫКЛ', 317, 175);

    ctx.textAlign = 'left';
    ctx.font = 'bold 28px sans-serif';
    if (this._toastTimer > 0 && this._toastText) {
      ctx.fillStyle = this._toastColor;
      ctx.fillText(this._toastText, 438, 175, w - 472);
    } else if (this._gazeLabel) {
      ctx.fillStyle = '#ffe066';
      ctx.fillText(this._gazeLabel, 438, 175, w - 472);
    } else {
      ctx.fillStyle = '#e0d3ba';
      ctx.font = '26px sans-serif';
      ctx.fillText('Вниз: идти · Вверх: 3D-меню', 438, 175, w - 472);
    }

    this._hudTex.needsUpdate = true;
  }

  _roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  enter() {
    if (this.active) return true;
    try {
      this._ensure3DAssets();

      this._savedPostFxEnabled = Boolean(this.postFx?.enabled);
      if (this.postFx) this.postFx.setEnabled(false);

      this._savedFov = this.camera.fov;
      this._savedFocus = this.camera.focus || 10;
      this._savedAspect = this.camera.aspect || 1.77;
      this._savedFar = this.camera.far || 420;
      this._vrAdaptiveDpr = 1.25;
      this._vrDprState = { lowAccum: 0, highAccum: 0 };

      // Оптимальные параметры камеры для квадратных Cardboard-линз + дальность 155м под туман
      this.camera.fov = 76;
      this.camera.focus = 4.0;
      this.camera.aspect = 1.0;
      this.camera.far = 155;
      this.camera.updateProjectionMatrix();

      this.active = true;
      this.autoWalk = false;
      this.menuOpen = false;
      this._needsYawSync = true;
      this._gyroInitialized = false;
      this._stereoErrLogged = false;
      this._lookDownTimer = 0;
      this._lookUpTimer = 0;
      this._gazeProgress = 0;
      this._gazeTargetId = null;

      if (this.playerCtrl) {
        this.playerCtrl.vrActive = true;
        this.playerCtrl.vrWalkForward = false;
        this.playerCtrl.vrRoll = 0;
      }

      this._vrRigGroup.visible = true;
      this._menuGroup.visible = false;
      this._actionBtnGroup.visible = false;
      document.body?.classList?.add('vr-active');

      const bindGyro = () => {
        if (!this._gyroBound && typeof window !== 'undefined') {
          window.addEventListener('deviceorientation', this._onDeviceOrientation, true);
          this._gyroBound = true;
        }
      };
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        DeviceOrientationEvent.requestPermission()
          .then((perm) => {
            if (perm === 'granted') bindGyro();
            else this.showToast('Нет доступа к гироскопу', 'warn');
          })
          .catch(() => bindGyro());
      } else {
        bindGyro();
      }

      try {
        const docEl = document.documentElement;
        if (!document.fullscreenElement && !document.webkitFullscreenElement) {
          if (docEl.requestFullscreen) Promise.resolve(docEl.requestFullscreen()).catch(() => {});
          else if (docEl.webkitRequestFullscreen) docEl.webkitRequestFullscreen();
        }
      } catch (_) {}
      try {
        if (screen.orientation?.lock) Promise.resolve(screen.orientation.lock('landscape')).catch(() => {});
      } catch (_) {}
      try {
        if (navigator.wakeLock?.request) {
          Promise.resolve(navigator.wakeLock.request('screen'))
            .then((wl) => { this._wakeLock = wl; })
            .catch(() => {});
        }
      } catch (_) {}

      this.sound?.play?.('ui_confirm', { volume: 0.7 });
      this.showToast('VR активен! Вниз = идти · Вверх = меню', 'gold');
      this._setDebugPill(`Линзы: ${this.getLensPreset().label} · 3D: ${this.getIpdMm()}мм`, 4500);
      this.cb.onStateChanged?.(true);
      return true;
    } catch (err) {
      console.error('[CardboardVR] Ошибка входа в VR:', err);
      this.cb.onWarning?.(`Ошибка VR: ${err?.message || err}`);
      this.exit();
      return false;
    }
  }

  exit() {
    if (!this.active) return;
    this.active = false;
    this.autoWalk = false;
    this.menuOpen = false;

    if (this._gyroBound && typeof window !== 'undefined') {
      window.removeEventListener('deviceorientation', this._onDeviceOrientation, true);
      this._gyroBound = false;
    }

    if (this._wakeLock) {
      try { this._wakeLock.release?.(); } catch (_) {}
      this._wakeLock = null;
    }

    const renderer = this.rendererCtx?.renderer;
    if (renderer) {
      try {
        renderer.setScissorTest?.(false);
        renderer.getSize?.(_tmpSize);
        if (_tmpSize.x > 0 && _tmpSize.y > 0) {
          renderer.setViewport?.(0, 0, _tmpSize.x, _tmpSize.y);
        }
      } catch (_) {}
    }
    if (this.postFx && this._savedPostFxEnabled) {
      this.postFx.setEnabled(true);
    }

    this.camera.fov = this._savedFov || 72;
    this.camera.focus = this._savedFocus || 10;
    this.camera.aspect = this._savedAspect || (window.innerWidth / Math.max(1, window.innerHeight));
    this.camera.far = this._savedFar || 420;
    this.camera.updateProjectionMatrix();

    if (this.playerCtrl) {
      this.playerCtrl.vrActive = false;
      this.playerCtrl.vrWalkForward = false;
      this.playerCtrl.vrRoll = 0;
    }

    if (this._vrRigGroup) this._vrRigGroup.visible = false;
    if (this._menuGroup) this._menuGroup.visible = false;
    if (this._actionBtnGroup) this._actionBtnGroup.visible = false;
    document.body?.classList?.remove('vr-active');

    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        Promise.resolve(document.exitFullscreen()).catch(() => {});
      }
    } catch (_) {}

    this.sound?.play?.('ui_menu_close', { volume: 0.6 });
    this.cb.onStateChanged?.(false);
  }

  recenter() {
    if (!this.playerCtrl) return;
    if (this.gyroAvailable) {
      this._yawOffset = this.playerCtrl.yaw - this._smoothedGyro.yaw;
    }
  }

  setMenuOpen(open) {
    const next = Boolean(open);
    if (this.menuOpen === next) return;
    this.menuOpen = next;
    if (this._menuGroup) {
      this._menuGroup.visible = next;
      if (next && this.playerCtrl) {
        const yaw = this.playerCtrl.yaw;
        _tmpFwd.set(-Math.sin(yaw), 0, -Math.cos(yaw)).normalize();
        // Ставим 3D-меню на 3.0м (близко к фокусу 4.0м — ноль двоения!)
        this._menuGroup.position.set(
          this.camera.position.x + _tmpFwd.x * 3.0,
          this.camera.position.y - 0.05,
          this.camera.position.z + _tmpFwd.z * 3.0
        );
        this._menuGroup.lookAt(this.camera.position.x, this.camera.position.y - 0.05, this.camera.position.z);
        this._redrawMenuAtlas();
      }
    }
    if (next) {
      this.autoWalk = false;
      this.sound?.play?.('ui_menu_open', { volume: 0.65 });
    } else {
      this.sound?.play?.('ui_menu_close', { volume: 0.55 });
    }
    this._gazeProgress = 0;
    this._gazeTargetId = null;
    this._lastHudKey = '';
  }

  _handleDeviceOrientation(ev) {
    if (!this.active) return;
    if (ev.alpha === null && ev.beta === null && ev.gamma === null) return;
    this.gyroAvailable = true;
    const screenOrient = getScreenOrientationDeg();
    computeGyroEuler(ev.alpha, ev.beta, ev.gamma, screenOrient, this._rawGyro);

    if (!this._gyroInitialized) {
      this._gyroInitialized = true;
      this._smoothedGyro.yaw = this._rawGyro.yaw;
      this._smoothedGyro.pitch = this._rawGyro.pitch;
      this._smoothedGyro.roll = this._rawGyro.roll;
      if (this._needsYawSync && this.playerCtrl) {
        this._yawOffset = this.playerCtrl.yaw - this._rawGyro.yaw;
        this._needsYawSync = false;
      }
      this._setDebugPill(`VR · Гироскоп OK · ${this.getLensPreset().label}`, 2500);
    }
  }

  update(dt, { screenState, nearStation, hudSnapshot } = {}) {
    if (!this.active) return;

    if (this._toastTimer > 0) {
      this._toastTimer = Math.max(0, this._toastTimer - dt);
      if (this._toastTimer === 0) this._lastHudKey = '';
    }
    if (this._gazeCooldown > 0) {
      this._gazeCooldown = Math.max(0, this._gazeCooldown - dt);
    }

    if (this.gyroAvailable && this._gyroInitialized && this.playerCtrl) {
      const alpha = Math.min(1, dt * 18);
      this._smoothedGyro.yaw += normalizeAngleDelta(this._rawGyro.yaw - this._smoothedGyro.yaw) * alpha;
      this._smoothedGyro.pitch += (this._rawGyro.pitch - this._smoothedGyro.pitch) * alpha;
      this._smoothedGyro.roll += (this._rawGyro.roll - this._smoothedGyro.roll) * alpha;

      this.playerCtrl.yaw = this._smoothedGyro.yaw + this._yawOffset;
      this.playerCtrl.pitch = this._smoothedGyro.pitch;
      this.playerCtrl.vrRoll = this._smoothedGyro.roll * 0.65;
    }

    if (this.playerCtrl) {
      this.playerCtrl.vrWalkForward = this.autoWalk && !this.menuOpen && screenState === 'playing';
    }

    const pitch = this.playerCtrl ? this.playerCtrl.pitch : 0;

    const stationChanged = nearStation !== this._nearStation;
    this._nearStation = nearStation || null;
    this._nearLabel = nearStation ? (VR_STATION_LABELS[nearStation] || 'Взаимодействие') : '';

    if (this._actionBtnGroup) {
      const showAction = Boolean(nearStation && !this.menuOpen && screenState === 'playing');
      this._actionBtnGroup.visible = showAction;
      if (showAction && stationChanged) {
        this._drawActionButton(this._nearLabel, false);
        const yaw = this.playerCtrl.yaw;
        _tmpFwd.set(-Math.sin(yaw), 0, -Math.cos(yaw)).normalize();
        this._actionBtnGroup.position.set(
          this.camera.position.x + _tmpFwd.x * 2.8,
          this.camera.position.y - 0.55,
          this.camera.position.z + _tmpFwd.z * 2.8
        );
        this._actionBtnGroup.lookAt(this.camera.position.x, this.camera.position.y - 0.4, this.camera.position.z);
      }
    }

    let activeProgress = 0;
    let activeLabel = '';
    let hitBtnId = null;

    if (this._gazeCooldown <= 0) {
      const targets = [];
      if (this.menuOpen && this._menuGroup?.visible) {
        for (const b of this._menuButtons) targets.push(b.mesh);
      } else if (this._actionBtnGroup?.visible) {
        targets.push(this._actionBtnMesh);
      }

      if (targets.length > 0) {
        this.camera.updateMatrixWorld();
        this._raycaster.setFromCamera(_rayCenter, this.camera);
        const hits = this._raycaster.intersectObjects(targets, false);
        if (hits.length > 0) {
          hitBtnId = hits[0].object.userData.vrButtonId || null;
        }
      }
    }

    let menuDirty = false;
    for (const b of this._menuButtons) {
      const hov = b.id === hitBtnId;
      if (b.hovered !== hov) {
        b.hovered = hov;
        menuDirty = true;
      }
    }
    if (menuDirty) this._redrawMenuAtlas();

    if (hitBtnId) {
      this._lookDownTimer = 0;
      this._lookUpTimer = 0;
      if (this._gazeTargetId !== hitBtnId) {
        this._gazeTargetId = hitBtnId;
        this._gazeProgress = 0;
        if (hitBtnId === 'context_interact') this._drawActionButton(this._nearLabel, true);
      }
      const dwell = hitBtnId === 'context_interact' ? 0.90 : 0.85;
      this._gazeProgress = Math.min(1, this._gazeProgress + dt / dwell);
      activeProgress = this._gazeProgress;
      activeLabel = hitBtnId === 'context_interact' ? this._nearLabel : 'Выбор...';

      if (this._gazeProgress >= 1) {
        this._gazeProgress = 0;
        this._gazeTargetId = null;
        this._gazeCooldown = 0.55;
        this.sound?.play?.('ui_btn', { volume: 0.7 });
        if (hitBtnId === 'context_interact') {
          this._drawActionButton(this._nearLabel, false);
          this.cb.onTriggerInteract?.();
        } else {
          const btn = this._menuButtons.find((x) => x.id === hitBtnId);
          btn?.onTrigger?.();
        }
      }
    } else {
      if (this._gazeTargetId === 'context_interact') {
        this._drawActionButton(this._nearLabel, false);
      }
      this._gazeTargetId = null;
      this._gazeProgress = 0;

      if (!this.menuOpen && screenState === 'playing' && pitch < -0.56 && this._gazeCooldown <= 0) {
        if (!this._lookDownLocked) {
          this._lookDownTimer += dt;
          activeProgress = Math.min(1, this._lookDownTimer / 0.65);
          activeLabel = this.autoWalk ? 'Остановка...' : 'Начать ходьбу...';
          if (this._lookDownTimer >= 0.65) {
            this._lookDownTimer = 0;
            this._lookDownLocked = true;
            this._gazeCooldown = 0.45;
            this.autoWalk = !this.autoWalk;
            this.sound?.play?.('slot_tick', { volume: 0.8 });
            this.showToast(this.autoWalk ? 'Ходьба: ВКЛ' : 'Ходьба: СТОП', this.autoWalk ? 'good' : 'info');
          }
        }
      } else {
        this._lookDownTimer = 0;
        if (pitch > -0.42) this._lookDownLocked = false;
      }

      if (screenState === 'playing' && pitch > 0.66 && this._gazeCooldown <= 0) {
        if (!this._lookUpLocked) {
          this._lookUpTimer += dt;
          activeProgress = Math.min(1, this._lookUpTimer / 0.75);
          activeLabel = this.menuOpen ? 'Закрыть 3D-меню...' : 'Открыть 3D-меню...';
          if (this._lookUpTimer >= 0.75) {
            this._lookUpTimer = 0;
            this._lookUpLocked = true;
            this._gazeCooldown = 0.5;
            this.setMenuOpen(!this.menuOpen);
          }
        }
      } else {
        this._lookUpTimer = 0;
        if (pitch < 0.50) this._lookUpLocked = false;
      }
    }

    this._gazeLabel = activeLabel;
    this._drawReticle(activeProgress, activeLabel);

    if (hudSnapshot && Number.isFinite(hudSnapshot.fps)) {
      const next = computeNextVrDpr(this._vrAdaptiveDpr, hudSnapshot.fps, dt, this._vrDprState, {
        minDpr: 1.05,
        maxDpr: this.sharpnessHigh ? 1.75 : 1.48
      });
      this._vrAdaptiveDpr = next.dpr;
      this._vrDprState.lowAccum = next.lowAccum;
      this._vrDprState.highAccum = next.highAccum;
      if (next.changed) {
        this.cb.onDprChanged?.(this.getTargetDpr());
      }
    }

    this._hudAccum += dt;
    if (this._hudAccum >= 0.14 && hudSnapshot) {
      this._hudAccum = 0;
      this._drawHud(hudSnapshot);
    }
  }

  renderStereo(onError = null) {
    const renderer = this.rendererCtx?.renderer;
    if (!renderer) return false;
    const prevAutoClear = renderer.autoClear;
    const prevSceneAutoUpdate = this.scene.matrixWorldAutoUpdate;
    try {
      renderer.getSize(_tmpSize);
      const vp = computeEyeViewports(
        _tmpSize.x || window.innerWidth || 640,
        _tmpSize.y || window.innerHeight || 360,
        this.getLensPreset().scale
      );

      // Квадратные вьюпорты 1:1 -> camera.aspect = 1.0, stereoCamera.aspect = 1.0 (ноль искажений!)
      if (Math.abs(this.camera.aspect - 1.0) > 0.001) {
        this.camera.aspect = 1.0;
        this.camera.updateProjectionMatrix();
      }
      this.stereoCamera.aspect = 1.0;
      this.stereoCamera.eyeSep = this.getIpdMm() / 1000;

      // Обновляем граф матриц мира ОДИН раз и отключаем повторный обход сцены на обоих глазах!
      if (prevSceneAutoUpdate !== false) this.scene.updateMatrixWorld();
      this.camera.updateMatrixWorld();
      this.stereoCamera.update(this.camera);
      this.stereoCamera.cameraL.updateMatrixWorld(true);
      this.stereoCamera.cameraR.updateMatrixWorld(true);
      this.scene.matrixWorldAutoUpdate = false;

      // Заливаем весь экран чёрным (чёрные поля по краям 20:9 экрана убирают двоение!)
      renderer.autoClear = false;
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, vp.w, vp.h);
      renderer.setClearColor?.(0x000000, 1);
      renderer.clear(true, true, true);

      renderer.setScissorTest(true);

      // Левый глаз (сдвинут к центру экрана под левую линзу)
      renderer.setScissor(vp.left.x, vp.left.y, vp.left.w, vp.left.h);
      renderer.setViewport(vp.left.x, vp.left.y, vp.left.w, vp.left.h);
      renderer.render(this.scene, this.stereoCamera.cameraL);

      // Правый глаз (сдвинут к центру экрана под правую линзу)
      renderer.setScissor(vp.right.x, vp.right.y, vp.right.w, vp.right.h);
      renderer.setViewport(vp.right.x, vp.right.y, vp.right.w, vp.right.h);
      renderer.render(this.scene, this.stereoCamera.cameraR);

      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, vp.w, vp.h);
      return true;
    } catch (err) {
      try { renderer.setScissorTest?.(false); } catch (_) {}
      if (!this._stereoErrLogged) {
        this._stereoErrLogged = true;
        console.error('[CardboardVR] Ошибка стерео-рендера:', err);
        onError?.(err);
      }
      return false;
    } finally {
      this.scene.matrixWorldAutoUpdate = prevSceneAutoUpdate;
      renderer.autoClear = prevAutoClear;
    }
  }
}
