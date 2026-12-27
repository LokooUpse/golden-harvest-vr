// Cardboard VR System v1.2.0 для «Золотой Жатвы 3D»
// Оптически правильный стерео-рендер под дешёвые VR-очки (VR Box / Google Cardboard) без кнопок:
// - Квадратные вьюпорты глаз, сдвинутые к центру экрана под реальное межзрачковое расстояние (58–68 мм),
//   чтобы картинка на вытянутых 20:9 экранах сводилась в ОДНО цельное 3D-изображение без двоения!
// - Высокая чёткость (DPR до 1.75–2.0 + крупные шрифты на 1024px 3D-HUD/меню)
// - Мягкая глубина стерео (focus = 4.0м, eyeSep = 35мм по умолчанию + выбор 0 / 35 / 55 мм)
// - Управление без кнопок: гироскоп + взгляд вниз (ходьба) + взгляд вверх (3D-меню) + автокосьба

import * as THREE from 'three';
import { attachSculpted3DMenuFrame } from './VRDiegeticPack1.js';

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

export const GYRO_SMOOTH_PRESETS = [
  { id: 'smooth', label: 'ГИРО: ПЛАВНО', deadzone: 0.008, minRate: 4.2, maxRate: 14.5 },
  { id: 'fast',   label: 'ГИРО: БЫСТРО', deadzone: 0.004, minRate: 7.8, maxRate: 19.0 },
  { id: 'max',    label: 'ГИРО: МАКС',   deadzone: 0.013, minRate: 2.6, maxRate: 10.5 }
];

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

const _fwdVec = new THREE.Vector3();

/**
 * Извлекает yaw и pitch напрямую из кватерниона камеры (без скачков gimbal lock).
 */
export function extractYawPitchFromQuaternion(q, out = { yaw: 0, pitch: 0, roll: 0 }) {
  _fwdVec.set(0, 0, -1).applyQuaternion(q);
  const horizLen = Math.hypot(_fwdVec.x, _fwdVec.z);
  if (horizLen > 0.04) {
    out.yaw = Math.atan2(-_fwdVec.x, -_fwdVec.z);
  }
  out.pitch = Math.max(-1.28, Math.min(1.22, Math.asin(Math.max(-1, Math.min(1, _fwdVec.y)))));
  out.roll = 0;
  return out;
}

/**
 * Преобразует сырой кватернион [x, y, z, w] из аппаратного RelativeOrientationSensor (без магнитометра!)
 * в кватернион камеры Three.js.
 */
export function computeRelativeSensorEuler(qArr, out = { yaw: 0, pitch: 0, roll: 0 }) {
  if (!qArr || qArr.length < 4) return out;
  // Sensor frame: +Z из экрана, +Y вверх по экрану -> преобразуем в камеру (-Z вперёд) поворотом на -90° по X
  _gyroQuat.set(qArr[0], qArr[1], qArr[2], qArr[3]);
  _gyroQuat.premultiply(_q1);
  return extractYawPitchFromQuaternion(_gyroQuat, out);
}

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

  return extractYawPitchFromQuaternion(_gyroQuat, out);
}

export function normalizeAngleDelta(delta) {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Анти-тряска гироскопа (One-Euro адаптивный фильтр + мёртвая зона):
 * - Игнорирует микродрожание датчика < 0.008 рад (~0.46°)
 * - При медленном прицеливании сильно сглаживает (rate ~4.2), чтобы прицел стоял как вкопанный
 * - При быстром повороте головы мгновенно ускоряется (до rate ~14.5) без задержки
 * - Обнуляет roll (горизонт никогда не трясётся)
 */
export function stabilizeGyroStep(raw, smoothed, dt, preset = GYRO_SMOOTH_PRESETS[0]) {
  const safeDt = Math.max(0.004, Math.min(0.08, dt || 0.016));
  const dy = normalizeAngleDelta(raw.yaw - smoothed.yaw);
  const dp = raw.pitch - smoothed.pitch;
  const mag = Math.hypot(dy, dp);

  const deadzone = preset?.deadzone ?? 0.008;
  if (mag < deadzone) {
    smoothed.roll = 0;
    return smoothed;
  }

  const minRate = preset?.minRate ?? 4.2;
  const maxRate = preset?.maxRate ?? 14.5;
  const speed = mag / safeDt;
  const tSpeed = Math.max(0, Math.min(1, (speed - 0.22) / 1.15));
  const rate = minRate + tSpeed * (maxRate - minRate);
  const alpha = Math.min(1, 1 - Math.exp(-rate * safeDt));

  // Вычитаем границу мёртвой зоны плавно (без рывка)
  const scale = (mag - deadzone) / mag;
  smoothed.yaw += dy * scale * alpha;
  smoothed.pitch += dp * scale * alpha;
  smoothed.roll = 0;
  return smoothed;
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
    this.moveMode = 'teleport'; // 'teleport' | 'walk' (по умолчанию удобный телепорт!)
    this.autoWalk = false;
    this.autoMow = true;
    this.menuOpen = false;
    this.lensFitIndex = 0; // 0 = Узко (60мм) — лучше всего сводится на 20:9 смартфонах
    this.ipdIndex = 0;     // 0 = 35мм (мягкое 3D без двоения)
    this.gyroPresetIndex = 0;
    this.comfortVignetteEnabled = true;
    this._vignetteOpacity = 0;
    this._vignetteFlash = 0;
    this.sharpnessHigh = false; // false = Баланс 30 FPS (1.15..1.55), true = Макс (до 1.95)
    this._vrAdaptiveDpr = 1.35;
    this._vrDprState = { lowAccum: 0, highAccum: 0 };
    this._gazeGraceTimer = 0;
    this._tpAnchor = new THREE.Vector3();
    this._tpHasAnchor = false;
    this._tpTimer = 0;
    this._tpDash = null;

    this.stereoCamera = new THREE.StereoCamera();
    this.stereoCamera.aspect = 1.0; // Квадратные вьюпорты 1:1
    this.stereoCamera.eyeSep = IPD_PRESETS_MM[this.ipdIndex] / 1000;

    // Гироскоп
    this.gyroAvailable = false;
    this._gyroBound = false;
    this._relSensor = null;
    this._usingRelSensor = false;
    this._gpTeleportHeld = false;
    this._gamepadConnected = false;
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
    const cap = this.sharpnessHigh ? 1.95 : 1.55;
    const target = this.sharpnessHigh ? Math.max(this._vrAdaptiveDpr, 1.65) : this._vrAdaptiveDpr;
    return Math.min(devPr, cap, Math.max(1.15, target));
  }

  getGyroPreset() {
    return GYRO_SMOOTH_PRESETS[this.gyroPresetIndex] || GYRO_SMOOTH_PRESETS[0];
  }

  cycleGyroPreset() {
    this.gyroPresetIndex = (this.gyroPresetIndex + 1) % GYRO_SMOOTH_PRESETS.length;
    const p = this.getGyroPreset();
    this.showToast(p.label, 'gold');
    this._redrawMenuAtlas();
    return p.label;
  }

  toggleComfortVignette() {
    this.comfortVignetteEnabled = !this.comfortVignetteEnabled;
    if (!this.comfortVignetteEnabled && this._vignetteMesh) {
      this._vignetteOpacity = 0;
      this._vignetteMesh.visible = false;
    }
    this.showToast(this.comfortVignetteEnabled ? 'Виньетка комфорта: ВКЛ' : 'Виньетка комфорта: ВЫКЛ', 'gold');
    this._redrawMenuAtlas();
    return this.comfortVignetteEnabled;
  }

  toggleSharpness() {
    this.sharpnessHigh = !this.sharpnessHigh;
    this.cb.onDprChanged?.(this.getTargetDpr());
    this.showToast(this.sharpnessHigh ? 'Чёткость VR: МАКС' : 'Чёткость VR: АВТО 30 FPS', 'gold');
    this._redrawMenuAtlas();
    return this.sharpnessHigh;
  }

  applySnapTurn(deltaRad) {
    this._yawOffset = normalizeAngleDelta(this._yawOffset + deltaRad);
    if (this.playerCtrl) {
      this.playerCtrl.yaw = normalizeAngleDelta(this.playerCtrl.yaw + deltaRad);
    }
    if (this.comfortVignetteEnabled) {
      this._vignetteFlash = Math.max(this._vignetteFlash, 0.55);
    }
    this.sound?.play?.('slot_tick', { volume: 0.45 });
  }

  setGamepadConnected(isConnected) {
    if (this._gamepadConnected !== Boolean(isConnected)) {
      this._gamepadConnected = Boolean(isConnected);
      this._lastHudKey = '';
    }
  }

  setGamepadTeleportHold(held) {
    const next = Boolean(held);
    if (this._gpTeleportHeld && !next && this._tpHasAnchor && this.playerCtrl && !this.menuOpen) {
      // Отпустили L2 — мгновенный плавный рывок к маркеру!
      this._tpTimer = 0;
      this._tpHasAnchor = false;
      this._gazeCooldown = 0.25;
      if (this._tpMarkerGroup) this._tpMarkerGroup.visible = false;
      this._tpDash = {
        sx: this.playerCtrl.position.x,
        sz: this.playerCtrl.position.z,
        tx: this._tpAnchor.x,
        tz: this._tpAnchor.z,
        t: 0
      };
      this.sound?.play?.('slot_tick', { volume: 0.75 });
    }
    this._gpTeleportHeld = next;
  }

  triggerHoveredMenuOrAction() {
    if (this.menuOpen && this._gazeTargetId && this._gazeTargetId !== 'context_interact') {
      const btn = this._menuButtons.find((x) => x.id === this._gazeTargetId);
      if (btn) {
        this._gazeProgress = 0;
        this._gazeTargetId = null;
        this._gazeCooldown = 0.35;
        this.sound?.play?.('ui_btn', { volume: 0.7 });
        btn.onTrigger?.();
        return true;
      }
    }
    if (!this.menuOpen && this._nearStation) {
      this.sound?.play?.('ui_btn', { volume: 0.7 });
      this.cb.onTriggerInteract?.();
      return true;
    }
    return false;
  }

  cycleMoveMode() {
    this.moveMode = this.moveMode === 'teleport' ? 'walk' : 'teleport';
    this.autoWalk = false;
    this._tpTimer = 0;
    this._tpHasAnchor = false;
    if (this._tpMarkerGroup) this._tpMarkerGroup.visible = false;
    const label = this.moveMode === 'teleport' ? 'Телепорт' : 'Пешком';
    this.showToast(`Ходьба: ${label}`, 'gold');
    this._setDebugPill(`Ходьба: ${label} · Линзы: ${this.getLensPreset().label}`, 3000);
    if (typeof document !== 'undefined') {
      const btn = document.getElementById('btn-vr-move');
      if (btn) btn.textContent = `Ходьба: ${label}`;
    }
    this._redrawMenuAtlas();
    this._lastHudKey = '';
    return label;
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

    // 1. Крупный сверхчитаемый 3D-HUD (1024x336, крупный 2.70x0.88м на z=-2.75м)
    this._hudCanvas = document.createElement('canvas');
    this._hudCanvas.width = 1024;
    this._hudCanvas.height = 336;
    this._hudCtx = this._hudCanvas.getContext('2d');
    this._hudTex = new THREE.CanvasTexture(this._hudCanvas);
    this._hudTex.colorSpace = THREE.SRGBColorSpace;
    this._hudTex.minFilter = THREE.LinearFilter;
    this._hudTex.magFilter = THREE.LinearFilter;
    this._hudTex.generateMipmaps = false;

    this._hudMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.70, 0.88),
      new THREE.MeshBasicMaterial({
        map: this._hudTex,
        transparent: true,
        depthTest: false,
        depthWrite: false
      })
    );
    this._hudMesh.position.set(0, 0.82, -2.75);
    this._hudMesh.rotation.x = 0.16;
    this._hudMesh.renderOrder = 950;
    this._vrRigGroup.add(this._hudMesh);

    // 1a. Комфорт-виньетка против укачивания (0 draw calls в покое, мягкое затемнение краёв при движении)
    const vigCanvas = document.createElement('canvas');
    vigCanvas.width = 256;
    vigCanvas.height = 256;
    const vCtx = vigCanvas.getContext('2d');
    const grad = vCtx.createRadialGradient(128, 128, 52, 128, 128, 128);
    grad.addColorStop(0.0, 'rgba(0, 0, 0, 0.0)');
    grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.0)');
    grad.addColorStop(0.82, 'rgba(0, 0, 0, 0.72)');
    grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.98)');
    vCtx.fillStyle = grad;
    vCtx.fillRect(0, 0, 256, 256);
    const vigTex = new THREE.CanvasTexture(vigCanvas);
    vigTex.generateMipmaps = false;
    vigTex.minFilter = THREE.LinearFilter;
    this._vignetteMat = new THREE.MeshBasicMaterial({
      map: vigTex,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false
    });
    this._vignetteMesh = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 4.8), this._vignetteMat);
    this._vignetteMesh.position.set(0, 0, -1.6);
    this._vignetteMesh.renderOrder = 940;
    this._vignetteMesh.visible = false;
    this._vrRigGroup.add(this._vignetteMesh);

    // 1b. 3D-маркер телепортации (яркое кольцо + заполняемый диск + луч на земле)
    this._tpMarkerGroup = new THREE.Group();
    this._tpMarkerGroup.visible = false;
    const outerRing = new THREE.Mesh(
      new THREE.RingGeometry(0.46, 0.64, 28),
      new THREE.MeshBasicMaterial({ color: 0x4df3ff, side: THREE.DoubleSide, transparent: true, opacity: 0.95, depthWrite: false })
    );
    outerRing.rotation.x = -Math.PI * 0.5;
    outerRing.position.y = 0.08;
    const fillDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.45, 24),
      new THREE.MeshBasicMaterial({ color: 0xffe066, side: THREE.DoubleSide, transparent: true, opacity: 0.72, depthWrite: false })
    );
    fillDisc.rotation.x = -Math.PI * 0.5;
    fillDisc.position.y = 0.09;
    fillDisc.scale.set(0.05, 0.05, 1);
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.24, 2.2, 12, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x4df3ff, side: THREE.DoubleSide, transparent: true, opacity: 0.28, depthWrite: false })
    );
    beam.position.y = 1.15;
    this._tpMarkerGroup.add(outerRing, fillDisc, beam);
    this._tpFillDisc = fillDisc;
    this.scene.add(this._tpMarkerGroup);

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
      new THREE.PlaneGeometry(1.80, 0.48),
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
    this._menuCanvas.height = 720;
    this._menuCtx = this._menuCanvas.getContext('2d');
    this._menuTex = new THREE.CanvasTexture(this._menuCanvas);
    this._menuTex.colorSpace = THREE.SRGBColorSpace;
    this._menuTex.minFilter = THREE.LinearFilter;
    this._menuTex.magFilter = THREE.LinearFilter;
    this._menuTex.generateMipmaps = false;

    const menuW = 3.25;
    const menuH = 2.28;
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
    attachSculpted3DMenuFrame(this._menuGroup, 3.25, 2.28);

    const defs = [
      {
        id: 'walk',
        getLabel: () => (this.moveMode === 'teleport' ? 'ТЕЛЕПОРТ' : 'ПЕШКОМ'),
        getSub: () => 'Режим ходьбы',
        getAccent: () => (this.moveMode === 'teleport' ? '#26c6da' : '#4caf50'),
        onTrigger: () => {
          this.cycleMoveMode();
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
        id: 'gyro',
        getLabel: () => this.getGyroPreset().label,
        getSub: () => 'Стабилизация',
        getAccent: () => '#ff9800',
        onTrigger: () => {
          this.cycleGyroPreset();
        }
      },
      {
        id: 'vignette',
        getLabel: () => (this.comfortVignetteEnabled ? 'ВИНЬЕТКА: ВКЛ' : 'ВИНЬЕТКА: ВЫКЛ'),
        getSub: () => 'Комфорт в движ.',
        getAccent: () => (this.comfortVignetteEnabled ? '#43a047' : '#757575'),
        onTrigger: () => {
          this.toggleComfortVignette();
        }
      },
      {
        id: 'sharp',
        getLabel: () => (this.sharpnessHigh ? 'ЧЁТКОСТЬ: МАКС' : 'ЧЁТКОСТЬ: АВТО'),
        getSub: () => 'Баланс FPS / HD',
        getAccent: () => (this.sharpnessHigh ? '#ab47bc' : '#5c6bc0'),
        onTrigger: () => {
          this.toggleSharpness();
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
        id: 'close',
        getLabel: () => 'ЗАКРЫТЬ',
        getSub: () => 'Вернуться в игру',
        getAccent: () => '#2e7d32',
        onTrigger: () => {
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
    const cellH = menuH / 3;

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
    const ch = h / 3;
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

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 40px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(b.getLabel(), x + bw * 0.5, y + bh * 0.46, bw - 20);

      ctx.fillStyle = '#f2e6cc';
      ctx.font = 'bold 26px sans-serif';
      ctx.fillText(b.getSub(), x + bw * 0.5, y + bh * 0.77, bw - 20);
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

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 46px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label || 'Действие', w * 0.5, h * 0.42, w - 28);

    ctx.fillStyle = '#ffe066';
    ctx.font = 'bold 28px sans-serif';
    ctx.fillText('Удержи взгляд', w * 0.5, h * 0.78, w - 28);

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
      snap.bakeryDist,
      snap.fps ?? '',
      this.moveMode,
      this.autoWalk ? 1 : 0,
      this._gamepadConnected ? 1 : 0,
      this._toastTimer > 0 ? this._toastText : '',
      this._gazeLabel
    ].join('|');
    if (key === this._lastHudKey) return;
    this._lastHudKey = key;

    const ctx = this._hudCtx;
    const w = this._hudCanvas.width;
    const h = this._hudCanvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(12, 10, 8, 0.90)';
    this._roundRect(ctx, 10, 10, w - 20, h - 20, 34);
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(255, 218, 110, 0.88)';
    this._roundRect(ctx, 10, 10, w - 20, h - 20, 34);
    ctx.stroke();

    // Верхняя строка: ГИГАНТСКИЙ высококонтрастный шрифт (62px)
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = 'bold 62px sans-serif';
    ctx.fillStyle = '#ffe066';
    ctx.fillText(`${snap.coins} М`, 36, 98, 290);

    // Большая полоса рюкзака
    const barX = 345;
    const barY = 58;
    const barW = 340;
    const barH = 80;
    ctx.fillStyle = 'rgba(255,255,255,0.20)';
    this._roundRect(ctx, barX, barY, barW, barH, 22);
    ctx.fill();
    const fillRatio = Math.max(0, Math.min(1, snap.cap > 0 ? snap.wheat / snap.cap : 0));
    ctx.fillStyle = fillRatio >= 0.99 ? '#ff6b3d' : '#f5be41';
    if (fillRatio > 0.01) {
      this._roundRect(ctx, barX, barY, Math.max(28, barW * fillRatio), barH, 22);
      ctx.fill();
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 46px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${snap.wheat}/${snap.cap}`, barX + barW * 0.5, barY + barH * 0.5 + 2);

    // FPS справа
    ctx.textAlign = 'right';
    ctx.font = 'bold 58px sans-serif';
    const fpsVal = Number.isFinite(snap.fps) ? snap.fps : null;
    ctx.fillStyle = fpsVal !== null && fpsVal < 24 ? '#ff8a80' : '#9ef5a8';
    ctx.fillText(fpsVal !== null ? `${fpsVal} FPS` : 'VR', w - 36, 98);

    // Нижняя строка: режим ходьбы + короткая крупная подсказка
    const isTp = this.moveMode === 'teleport';
    ctx.fillStyle = isTp ? '#00838f' : (this.autoWalk ? '#2e7d32' : '#5d4037');
    this._roundRect(ctx, 36, 184, 290, 104, 26);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 44px sans-serif';
    ctx.textAlign = 'center';
    const gpPrefix = this._gamepadConnected ? '🎮 ' : '';
    ctx.fillText(gpPrefix + (isTp ? 'ТЕЛЕПОРТ' : (this.autoWalk ? 'ИДУ' : 'СТОП')), 181, 238, 270);

    ctx.textAlign = 'left';
    ctx.font = 'bold 46px sans-serif';
    if (this._toastTimer > 0 && this._toastText) {
      ctx.fillStyle = this._toastColor;
      ctx.fillText(this._toastText, 355, 238, w - 390);
    } else if (this._gazeLabel) {
      ctx.fillStyle = '#ffe066';
      ctx.fillText(this._gazeLabel, 355, 238, w - 390);
    } else {
      ctx.fillStyle = '#f5ebd6';
      ctx.fillText(`Пекарня: ${snap.bakeryDist}м`, 355, 238, w - 390);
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
      this._vrAdaptiveDpr = 1.35;
      this._vrDprState = { lowAccum: 0, highAccum: 0 };
      this._tpTimer = 0;
      this._tpHasAnchor = false;
      this._tpDash = null;
      this._gazeGraceTimer = 0;

      // Оптимальные параметры камеры для квадратных Cardboard-линз (far=360 сохраняет купол неба r=320м!)
      this.camera.fov = 76;
      this.camera.focus = 4.0;
      this.camera.aspect = 1.0;
      this.camera.far = 360;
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
        // 1) Пробуем аппаратный RelativeOrientationSensor (60 Гц, гироскоп+акселерометр БЕЗ трясущегося магнитометра!)
        if (!this._relSensor && typeof window !== 'undefined' && typeof window.RelativeOrientationSensor === 'function') {
          try {
            const sensor = new window.RelativeOrientationSensor({ frequency: 60, referenceFrame: 'screen' });
            sensor.addEventListener('reading', () => {
              if (!this.active || !sensor.quaternion) return;
              this._usingRelSensor = true;
              this.gyroAvailable = true;
              computeRelativeSensorEuler(sensor.quaternion, this._rawGyro);
              if (!this._gyroInitialized) {
                this._gyroInitialized = true;
                this._smoothedGyro.yaw = this._rawGyro.yaw;
                this._smoothedGyro.pitch = this._rawGyro.pitch;
                this._smoothedGyro.roll = 0;
                if (this._needsYawSync && this.playerCtrl) {
                  this._yawOffset = this.playerCtrl.yaw - this._rawGyro.yaw;
                  this._needsYawSync = false;
                }
                this._setDebugPill(`VR · Аппаратный гироскоп 60Гц · ${this.getLensPreset().label}`, 2600);
              }
            });
            sensor.addEventListener('error', () => {
              this._usingRelSensor = false;
            });
            sensor.start();
            this._relSensor = sensor;
          } catch (_) {
            this._usingRelSensor = false;
          }
        }
        // 2) Всегда держим fallback на deviceorientation (игнорируется, если работает RelativeOrientationSensor)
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

    if (this._relSensor) {
      try { this._relSensor.stop(); } catch (_) {}
      this._relSensor = null;
      this._usingRelSensor = false;
    }
    this._gpTeleportHeld = false;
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
    if (this._tpMarkerGroup) this._tpMarkerGroup.visible = false;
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
    if (!this.active || this._usingRelSensor) return;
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

  update(dt, { screenState, nearStation, hudSnapshot, isMoving = false } = {}) {
    if (!this.active) return;

    if (this._toastTimer > 0) {
      this._toastTimer = Math.max(0, this._toastTimer - dt);
      if (this._toastTimer === 0) this._lastHudKey = '';
    }
    if (this._gazeCooldown > 0) {
      this._gazeCooldown = Math.max(0, this._gazeCooldown - dt);
    }

    if (this.gyroAvailable && this._gyroInitialized && this.playerCtrl) {
      stabilizeGyroStep(this._rawGyro, this._smoothedGyro, dt, this.getGyroPreset());
      this.playerCtrl.yaw = this._smoothedGyro.yaw + this._yawOffset;
      this.playerCtrl.pitch = this._smoothedGyro.pitch;
      this.playerCtrl.vrRoll = 0;
    }

    // Плавная комфорт-виньетка при ходьбе, телепорте или Snap-Turn (0 draw calls в покое!)
    if (this._vignetteMesh && this._vignetteMat) {
      if (this._vignetteFlash > 0) this._vignetteFlash = Math.max(0, this._vignetteFlash - dt * 2.8);
      const targetVig = this.comfortVignetteEnabled
        ? Math.max(this._vignetteFlash, this._tpDash ? 0.62 : (isMoving && !this.menuOpen ? 0.44 : 0))
        : 0;
      const vBlend = Math.min(1, dt * (targetVig > this._vignetteOpacity ? 10 : 6));
      this._vignetteOpacity += (targetVig - this._vignetteOpacity) * vBlend;
      if (this._vignetteOpacity > 0.015) {
        this._vignetteMesh.visible = true;
        this._vignetteMat.opacity = this._vignetteOpacity;
      } else {
        this._vignetteOpacity = 0;
        this._vignetteMesh.visible = false;
      }
    }

    // Плавный короткий рывок телепортации (0.14с — без резкого «прыжка» и без укачивания)
    if (this._tpDash && this.playerCtrl) {
      this._tpDash.t = Math.min(1, this._tpDash.t + dt / 0.14);
      const ease = 1 - (1 - this._tpDash.t) * (1 - this._tpDash.t);
      const nx = this._tpDash.sx + (this._tpDash.tx - this._tpDash.sx) * ease;
      const nz = this._tpDash.sz + (this._tpDash.tz - this._tpDash.sz) * ease;
      this.cb.onTeleportTo?.(nx, nz);
      if (this._tpDash.t >= 1) {
        this._tpDash = null;
      }
    }

    if (this.playerCtrl) {
      this.playerCtrl.vrWalkForward = this.moveMode === 'walk' && this.autoWalk && !this.menuOpen && screenState === 'playing';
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
      this._tpTimer = 0;
      this._tpHasAnchor = false;
      if (this._tpMarkerGroup) this._tpMarkerGroup.visible = false;
      this._gazeGraceTimer = 0.22;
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
        this._gazeGraceTimer = 0;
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
    } else if (this._gazeTargetId && this._gazeGraceTimer > 0) {
      // «Прилипание» прицела: краткий микросдвиг головы не сбрасывает прогресс кнопки
      this._gazeGraceTimer = Math.max(0, this._gazeGraceTimer - dt);
      activeProgress = this._gazeProgress;
      activeLabel = this._gazeTargetId === 'context_interact' ? this._nearLabel : 'Выбор...';
    } else {
      if (this._gazeTargetId === 'context_interact') {
        this._drawActionButton(this._nearLabel, false);
      }
      this._gazeTargetId = null;
      this._gazeProgress = 0;

      const wantTeleportAim = (this._gpTeleportHeld || this.moveMode === 'teleport') && !this.menuOpen && screenState === 'playing' && !this._tpDash && this._gazeCooldown <= 0 && pitch < -0.14 && pitch > -1.08 && this.playerCtrl;
      if (wantTeleportAim) {
        // Режим ТЕЛЕПОРТА: точка на земле по взгляду (2.2м..15м)
        const eyeH = Math.max(1.2, this.camera.position.y);
        const rawDist = eyeH / Math.max(0.16, Math.tan(-pitch));
        const dist = Math.max(2.2, Math.min(15.0, rawDist));
        const yaw = this.playerCtrl.yaw;
        const gx = this.playerCtrl.position.x - Math.sin(yaw) * dist;
        const gz = this.playerCtrl.position.z - Math.cos(yaw) * dist;

        if (!this._tpHasAnchor || Math.hypot(gx - this._tpAnchor.x, gz - this._tpAnchor.z) > 1.45) {
          this._tpAnchor.set(gx, 0, gz);
          this._tpHasAnchor = true;
          this._tpTimer = 0;
        } else {
          this._tpTimer += dt;
        }

        const tpProg = this._gpTeleportHeld ? 0.92 : Math.min(1, this._tpTimer / 0.80);
        if (this._tpMarkerGroup) {
          this._tpMarkerGroup.visible = true;
          this._tpMarkerGroup.position.set(this._tpAnchor.x, 0.04, this._tpAnchor.z);
          if (this._tpFillDisc) {
            const s = 0.08 + tpProg * 0.92;
            this._tpFillDisc.scale.set(s, s, 1);
          }
        }
        activeProgress = tpProg;
        activeLabel = 'Телепорт...';

        if (!this._gpTeleportHeld && this._tpTimer >= 0.80) {
          this._tpTimer = 0;
          this._tpHasAnchor = false;
          this._gazeCooldown = 0.45;
          if (this._tpMarkerGroup) this._tpMarkerGroup.visible = false;
          this._tpDash = {
            sx: this.playerCtrl.position.x,
            sz: this.playerCtrl.position.z,
            tx: this._tpAnchor.x,
            tz: this._tpAnchor.z,
            t: 0
          };
          this.sound?.play?.('slot_tick', { volume: 0.75 });
        }
      } else {
        this._tpTimer = 0;
        this._tpHasAnchor = false;
        if (this._tpMarkerGroup) this._tpMarkerGroup.visible = false;

        if (this.moveMode === 'walk' && !this.menuOpen && screenState === 'playing' && pitch < -0.56 && this._gazeCooldown <= 0) {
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
        minDpr: 1.15,
        maxDpr: this.sharpnessHigh ? 1.95 : 1.55,
        lowThresh: 28,
        highThresh: 35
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
