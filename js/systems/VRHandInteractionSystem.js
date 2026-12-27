// Система полноценных VR-рук (WebXR 6DoF + виртуальная 6DoF-рука) и физического мира VRGrabbable (v6.0.0)
// Позволяет в VR тянуть руку вперёд/назад (Z-глубина), притягивать предметы с дистанции (Gravity-Grab),
// крутить любой предмет в руках на 360°, физически бросать с отскоком и использовать объекты мира:
// тюки сена, баскетбольный мяч (забивает в кольцо и ТВ «Колос-310»), каравай, артефакт, письмо, тыкву, ведро и барабаны!

import * as THREE from 'three';
import { buildAll8VRArtifactSpecs, buildReadable3DLetterMesh, VRBakeryPullLever } from './VRDiegeticPack1.js';

export const VR_HAND_LIMITS = {
  minReachZ: 0.36,       // минимальная дистанция от глаз (поближе для осмотра)
  maxReachZ: 1.18,       // максимальное вытягивание руки вперёд
  defaultReachZ: 0.62,   // комфортное положение руки
  maxOffsetX: 0.44,      // размах по горизонтали
  maxOffsetY: 0.34,      // размах по вертикали
  directGrabRange: 1.15, // прямой захват рукой (м)
  gravityGrabRange: 5.5, // притягивание Gravity-Grab по лучу (м)
  throwSpeedMin: 4.5,    // минимальная скорость броска (м/с)
  throwSpeedMax: 16.5,   // максимальная скорость броска (м/с)
  gravity: 14.2,         // гравитация для VR-предметов (м/с²)
  airDrag: 0.04          // сопротивление воздуха
};

const FARM_LETTERS_VR = [
  '«Привет с соседней фермы! Говорят, если закинуть мяч или тюк в кольцо — на телике „Колос-310“ зажжётся рекорд!»',
  '«Пекарь просит свежее зерно: чем быстрее косишь в комбо, тем золотистее каравай!»',
  '«Подсказка: зажми LB и покрути правым стиком, чтобы рассмотреть любой предмет со всех сторон!»',
  '«В амбаре стоит ударная установка — подойди поближе и взмахни рукой прямо по барабанам!»'
];

/**
 * Создаёт дескриптор физического VR-предмета (VRGrabbable).
 */
export function createGrabbableProp(spec = {}) {
  const home = spec.homePos || { x: 0, y: 0.5, z: 0 };
  const radius = Math.max(0.12, Number(spec.radius) || 0.24);
  return {
    id: String(spec.id || `prop_${Math.random().toString(36).slice(2, 7)}`),
    kind: String(spec.kind || 'prop'),
    label: String(spec.label || 'Предмет'),
    mesh: spec.mesh || null,
    radius,
    mass: Math.max(0.2, Number(spec.mass) || 0.8),
    restitution: Math.max(0.1, Math.min(0.88, Number(spec.restitution) || 0.42)),
    grabbable: spec.grabbable !== false,
    throwable: spec.throwable !== false,
    usable: Boolean(spec.usable),
    homePos: { x: home.x, y: Math.max(radius, home.y), z: home.z },
    x: home.x,
    y: Math.max(radius, home.y),
    z: home.z,
    vx: 0,
    vy: 0,
    vz: 0,
    wx: 0,
    wy: 0,
    wz: 0,
    rotX: 0,
    rotY: spec.rotY || 0,
    rotZ: 0,
    held: false,
    sleeping: true,
    pullProgress: 1,
    pullStart: { x: 0, y: 0, z: 0 },
    bounces: 0,
    throwOriginX: home.x,
    throwOriginZ: home.z,
    _prevY: Math.max(radius, home.y),
    _hoopScored: false,
    _baleRef: spec.baleRef || null,
    onUse: typeof spec.onUse === 'function' ? spec.onUse : null
  };
}

/**
 * Вычисляет сглаженную 3D-скорость и вращение броска по кольцевому буферу позиций руки.
 * @param {Array<{x:number, y:number, z:number, t:number}>} history
 */
export function computeHandVelocity(history = []) {
  if (!Array.isArray(history) || history.length < 2) {
    return { vx: 0, vy: 0, vz: 0, speed: 0 };
  }
  const first = history[0];
  const last = history[history.length - 1];
  const dt = Math.max(0.012, (last.t - first.t));
  let vx = (last.x - first.x) / dt;
  let vy = (last.y - first.y) / dt;
  let vz = (last.z - first.z) / dt;
  const speed = Math.hypot(vx, vy, vz);
  if (speed > VR_HAND_LIMITS.throwSpeedMax) {
    const scale = VR_HAND_LIMITS.throwSpeedMax / speed;
    vx *= scale;
    vy *= scale;
    vz *= scale;
  }
  return { vx, vy, vz, speed: Math.hypot(vx, vy, vz) };
}

/**
 * Обновляет виртуальную 6DoF-позу руки (X, Y, Z-глубина и углы осмотра предмета в 360°).
 * Чистая функция — используется и в рантайме, и в юнит-тестах.
 */
export function computeVirtual6DoFHandPose(input = {}, prev = {}, dt = 0.016) {
  const safeDt = Math.max(0.004, Math.min(0.10, dt || 0.016));
  const inspectMode = Boolean(input.inspectMode);
  const handXIn = Number(input.handX) || 0;
  const handYIn = Number(input.handY) || 0;
  const reachAxis = Number(input.reachAxis) || 0;

  let reachZ = Number.isFinite(prev.reachZ) ? prev.reachZ : VR_HAND_LIMITS.defaultReachZ;
  reachZ = Math.max(
    VR_HAND_LIMITS.minReachZ,
    Math.min(VR_HAND_LIMITS.maxReachZ, reachZ + reachAxis * 0.85 * safeDt)
  );

  // В режиме осмотра (удержание LB) стик крутит предмет на 360°, а рука держится удобно перед глазами
  const targetX = inspectMode ? 0.06 : 0.24 + handXIn * VR_HAND_LIMITS.maxOffsetX;
  const targetY = inspectMode ? -0.10 : -0.22 + handYIn * VR_HAND_LIMITS.maxOffsetY;
  const targetZ = inspectMode ? -Math.min(0.52, reachZ) : -reachZ;

  const alpha = 1 - Math.exp(-16 * safeDt);
  const x = (prev.x ?? 0.24) + (targetX - (prev.x ?? 0.24)) * alpha;
  const y = (prev.y ?? -0.22) + (targetY - (prev.y ?? -0.22)) * alpha;
  const z = (prev.z ?? -VR_HAND_LIMITS.defaultReachZ) + (targetZ - (prev.z ?? -VR_HAND_LIMITS.defaultReachZ)) * alpha;

  let inspectYaw = prev.inspectYaw ?? 0;
  let inspectPitch = prev.inspectPitch ?? 0;
  if (inspectMode) {
    inspectYaw += handXIn * 3.2 * safeDt;
    inspectPitch = Math.max(-1.35, Math.min(1.35, inspectPitch + handYIn * 2.6 * safeDt));
  } else if (input.resetInspect) {
    inspectYaw = 0;
    inspectPitch = 0;
  }

  return {
    x,
    y,
    z,
    reachZ,
    inspectYaw,
    inspectPitch,
    inspectMode
  };
}

/**
 * Шаг 3D-физики свободного VR-предмета (гравитация, отскок, трение, препятствия, возврат из-за границы).
 */
export function stepGrabbablePhysics(prop, dt = 1 / 60, obstacles = null, worldBound = 58) {
  const res = { bounced: false, impactSpeed: 0, obstacleHit: false, respawned: false };
  if (!prop || prop.held || prop.sleeping) return res;

  const safeDt = Math.max(0.002, Math.min(0.05, dt || 1 / 60));
  const r = prop.radius || 0.24;
  const mass = prop.mass || 0.8;

  prop._prevY = prop.y;

  // 1. Гравитация + сопротивление воздуха
  const spd = Math.hypot(prop.vx, prop.vy, prop.vz);
  const drag = (VR_HAND_LIMITS.airDrag * spd) / mass;
  prop.vx += (-prop.vx * drag) * safeDt;
  prop.vy += (-VR_HAND_LIMITS.gravity - prop.vy * drag) * safeDt;
  prop.vz += (-prop.vz * drag) * safeDt;

  prop.x += prop.vx * safeDt;
  prop.y += prop.vy * safeDt;
  prop.z += prop.vz * safeDt;

  // Вращение в полёте
  prop.rotX += prop.wx * safeDt;
  prop.rotY += prop.wy * safeDt;
  prop.rotZ += prop.wz * safeDt;

  // 2. Столкновение с землёй
  if (prop.y <= r) {
    prop.y = r;
    const impact = -prop.vy;
    if (impact > 1.1) {
      prop.vy = impact * (prop.restitution || 0.42);
      const damp = Math.max(0.45, 1 - 0.34 * Math.min(1, impact / 10));
      prop.vx *= damp;
      prop.vz *= damp;
      prop.wx = prop.vz / Math.max(0.18, r);
      prop.wz = -prop.vx / Math.max(0.18, r);
      prop.wy *= 0.65;
      prop.bounces = (prop.bounces || 0) + 1;
      res.bounced = true;
      res.impactSpeed = impact;
    } else {
      prop.vy = 0;
      const rollDecay = Math.exp(-3.4 * safeDt);
      prop.vx *= rollDecay;
      prop.vz *= rollDecay;
      prop.wx = prop.vz / Math.max(0.18, r);
      prop.wz = -prop.vx / Math.max(0.18, r);
      prop.wy *= rollDecay;
      if (prop.vx * prop.vx + prop.vz * prop.vz < 0.025) {
        prop.vx = 0;
        prop.vy = 0;
        prop.vz = 0;
        prop.wx = 0;
        prop.wy = 0;
        prop.wz = 0;
        prop.sleeping = true;
      }
    }
  }

  // 3. Простые круглые препятствия мира
  if (obstacles && obstacles.length > 0 && prop.y < 3.2) {
    for (let i = 0; i < obstacles.length; i++) {
      const ob = obstacles[i];
      const obR = (ob.baleR !== undefined ? ob.baleR : (ob.r || 1.0)) + r;
      const dx = prop.x - ob.x;
      const dz = prop.z - ob.z;
      const dSq = dx * dx + dz * dz;
      if (dSq > 1e-6 && dSq < obR * obR) {
        const d = Math.sqrt(dSq);
        const nx = dx / d;
        const nz = dz / d;
        prop.x = ob.x + nx * obR;
        prop.z = ob.z + nz * obR;
        const vn = prop.vx * nx + prop.vz * nz;
        if (vn < 0) {
          prop.vx -= (1 + (prop.restitution || 0.42)) * vn * nx;
          prop.vz -= (1 + (prop.restitution || 0.42)) * vn * nz;
          prop.vx *= 0.78;
          prop.vz *= 0.78;
          res.obstacleHit = true;
        }
      }
    }
  }

  // 4. Если предмет улетел за край карты — мягко возвращаем домой
  if (Math.abs(prop.x) > worldBound || Math.abs(prop.z) > worldBound || prop.y < -4) {
    prop.x = prop.homePos.x;
    prop.y = prop.homePos.y + 0.35;
    prop.z = prop.homePos.z;
    prop.vx = 0;
    prop.vy = 0;
    prop.vz = 0;
    prop.wx = 0;
    prop.wy = 0;
    prop.wz = 0;
    prop.sleeping = false;
    res.respawned = true;
  }

  return res;
}

/**
 * Создаёт 3D-перчатку фермера для виртуальной и WebXR 6DoF руки (минимум draw calls).
 */
function buildStylizedVRHandMesh(isLeft = false) {
  const root = new THREE.Group();
  const sx = isLeft ? -1 : 1;

  const leatherMat = new THREE.MeshLambertMaterial({ color: 0xd99b52 });
  const darkLeatherMat = new THREE.MeshLambertMaterial({ color: 0x9c652c });
  const cuffMat = new THREE.MeshLambertMaterial({ color: 0x3b6ea5 });

  // Манжета рукава
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.050, 0.09, 8), cuffMat);
  cuff.rotation.x = Math.PI * 0.5;
  cuff.position.set(0, 0, 0.08);
  root.add(cuff);

  // Ладонь
  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.036, 0.096), leatherMat);
  palm.position.set(0, 0, -0.005);
  root.add(palm);

  // Большой палец
  const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.026, 0.062), darkLeatherMat);
  thumb.position.set(-0.048 * sx, -0.006, -0.022);
  thumb.rotation.y = 0.42 * sx;
  root.add(thumb);

  // Пальцы (единый шарнирный блок, который плавно сжимается при захвате!)
  const fingersPivot = new THREE.Group();
  fingersPivot.position.set(0, 0.002, -0.050);
  const fingers = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.028, 0.068), darkLeatherMat);
  fingers.position.set(0, 0, -0.032);
  fingersPivot.add(fingers);
  root.add(fingersPivot);

  root.userData.fingersPivot = fingersPivot;
  root.traverse((o) => {
    if (o.isMesh) {
      o.userData.noOutline = true;
      o.userData.noShadow = true;
    }
  });
  return root;
}

/**
 * Создаёт набор лёгких мультяшных 3D-пропов для физического взаимодействия в VR.
 */
function buildFarmVRPropMeshes() {
  const noOut = (grp) => {
    grp.traverse((c) => {
      if (c.isMesh) {
        c.userData.noOutline = true;
        c.userData.noShadow = true;
      }
    });
    return grp;
  };

  // 1. Баскетбольный мяч
  const ballGrp = new THREE.Group();
  const ballMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 14, 12),
    new THREE.MeshLambertMaterial({ color: 0xee6c29 })
  );
  ballGrp.add(ballMesh);
  const stripeMat = new THREE.MeshBasicMaterial({ color: 0x241812 });
  const ring1 = new THREE.Mesh(new THREE.TorusGeometry(0.221, 0.009, 6, 20), stripeMat);
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.221, 0.009, 6, 20), stripeMat);
  ring2.rotation.y = Math.PI * 0.5;
  ballGrp.add(ring1, ring2);
  noOut(ballGrp);

  // 2. Свежий золотой каравай
  const loafGrp = new THREE.Group();
  const loafBody = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 12, 10),
    new THREE.MeshLambertMaterial({ color: 0xd98a2b })
  );
  loafBody.scale.set(1.15, 0.68, 0.95);
  loafGrp.add(loafBody);
  const crustTop = new THREE.Mesh(
    new THREE.SphereGeometry(0.18, 10, 8),
    new THREE.MeshLambertMaterial({ color: 0xf6c96b })
  );
  crustTop.scale.set(1.05, 0.35, 0.85);
  crustTop.position.y = 0.09;
  loafGrp.add(crustTop);
  noOut(loafGrp);

  // 3. Артефакт «Золотая подкова»
  const artGrp = new THREE.Group();
  const shoe = new THREE.Mesh(
    new THREE.TorusGeometry(0.16, 0.036, 8, 18, Math.PI * 1.45),
    new THREE.MeshLambertMaterial({ color: 0xffcf40, emissive: 0x4a3200 })
  );
  shoe.rotation.z = -Math.PI * 0.22;
  artGrp.add(shoe);
  const gem = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.048, 0),
    new THREE.MeshBasicMaterial({ color: 0x3be898 })
  );
  gem.position.set(0, -0.15, 0.02);
  artGrp.add(gem);
  noOut(artGrp);

  // 4. Письмо фермера (конверт с сургучной печатью)
  const letterGrp = new THREE.Group();
  const env = new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 0.028, 0.22),
    new THREE.MeshLambertMaterial({ color: 0xf8edd1 })
  );
  letterGrp.add(env);
  const seal = new THREE.Mesh(
    new THREE.CylinderGeometry(0.036, 0.036, 0.036, 10),
    new THREE.MeshLambertMaterial({ color: 0xc93131 })
  );
  seal.position.set(0, 0.008, 0.01);
  letterGrp.add(seal);
  noOut(letterGrp);

  // 5. Фермерская тыква
  const pumpGrp = new THREE.Group();
  const pBody = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 12, 10),
    new THREE.MeshLambertMaterial({ color: 0xe66d1f })
  );
  pBody.scale.set(1.12, 0.86, 1.12);
  pumpGrp.add(pBody);
  const stem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.025, 0.04, 0.11, 6),
    new THREE.MeshLambertMaterial({ color: 0x3f6a2e })
  );
  stem.position.y = 0.22;
  stem.rotation.z = 0.18;
  pumpGrp.add(stem);
  noOut(pumpGrp);

  // 6. Деревянное ведро
  const bucketGrp = new THREE.Group();
  const bucketBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.21, 0.16, 0.32, 10),
    new THREE.MeshLambertMaterial({ color: 0x9b6b3f })
  );
  bucketGrp.add(bucketBody);
  const hoop = new THREE.Mesh(
    new THREE.TorusGeometry(0.195, 0.014, 6, 14),
    new THREE.MeshLambertMaterial({ color: 0x454d58 })
  );
  hoop.rotation.x = Math.PI * 0.5;
  hoop.position.y = 0.07;
  bucketGrp.add(hoop);
  noOut(bucketGrp);

  // 7. Прокси-тюк для держания в 3D-руке (когда выхватываем реальный тюк из combineBales)
  const heldBaleGrp = new THREE.Group();
  const baleCyl = new THREE.Mesh(
    new THREE.CylinderGeometry(0.26, 0.26, 0.42, 10),
    new THREE.MeshLambertMaterial({ color: 0xe5b94c })
  );
  baleCyl.rotation.z = Math.PI * 0.5;
  heldBaleGrp.add(baleCyl);
  const twineMat = new THREE.MeshBasicMaterial({ color: 0x8b4a1e });
  for (const bx of [-0.11, 0.11]) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.265, 0.014, 6, 12), twineMat);
    band.rotation.y = Math.PI * 0.5;
    band.position.x = bx;
    heldBaleGrp.add(band);
  }
  noOut(heldBaleGrp);

  return { ballGrp, loafGrp, artGrp, letterGrp, pumpGrp, bucketGrp, heldBaleGrp };
}

export class VRHandInteractionSystem {
  constructor({ scene, camera, rendererCtx, farmWorld, sound, particles, callbacks = {} }) {
    this.scene = scene;
    this.camera = camera;
    this.rendererCtx = rendererCtx;
    this.farmWorld = farmWorld;
    this.sound = sound;
    this.particles = particles;
    this.cb = callbacks;

    this.active = false;
    this.webxrSupported = false;
    this.webxrPresenting = false;

    this.props = [];
    this.heldProp = null;
    this.hoveredTarget = null; // { type: 'prop' | 'bale', prop?, bale?, label, dist, worldPos }
    this._propsBuilt = false;
    this._letterIndex = 0;
    this._drumHitCooldown = 0;

    // Виртуальная 6DoF-рука (прикреплена к камере для Cardboard + Геймпад / Тач)
    this._handPose = {
      x: 0.24,
      y: -0.22,
      z: -VR_HAND_LIMITS.defaultReachZ,
      reachZ: VR_HAND_LIMITS.defaultReachZ,
      inspectYaw: 0,
      inspectPitch: 0,
      inspectMode: false
    };
    this._gripVisual = 0;
    this._handHistory = [];
    this._toggleGrabMode = false;

    this._handRoot = new THREE.Group();
    this._handRoot.visible = false;
    this._handMesh = buildStylizedVRHandMesh(false);
    this._handRoot.add(this._handMesh);

    this._holdAnchor = new THREE.Group();
    this._holdAnchor.position.set(0, 0.03, -0.14);
    this._handRoot.add(this._holdAnchor);

    if (this.camera?.add) {
      this.camera.add(this._handRoot);
    }

    // 3D-луч Gravity-Grab и кольцо подсветки цели
    this._buildAimVisuals();

    // Нативные WebXR 6DoF контроллеры (Quest / Pico / PCVR)
    this._xrControllers = [];
    this._xrLeftHandMesh = null;
    this._xrRightHandMesh = null;
    this._xrBound = false;

    // Scratch-векторы (zero GC)
    this._vHandWorld = new THREE.Vector3();
    this._vCamPos = new THREE.Vector3();
    this._vCamDir = new THREE.Vector3();
    this._vTargetPos = new THREE.Vector3();
    this._vTmp = new THREE.Vector3();
    this._qHandWorld = new THREE.Quaternion();
    this._eInspect = new THREE.Euler(0, 0, 0, 'YXZ');

    this._detectWebXR();
  }

  _buildAimVisuals() {
    if (!this.scene?.add) return;
    // Тонкий золотистый луч Gravity-Grab от руки к предмету
    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, -1)
    ]);
    const lineMat = new THREE.LineBasicMaterial({
      color: 0xffdc64,
      transparent: true,
      opacity: 0.72,
      depthWrite: false
    });
    this._grabBeam = new THREE.Line(lineGeo, lineMat);
    this._grabBeam.visible = false;
    this._grabBeam.frustumCulled = false;
    this._grabBeam.userData.noOutline = true;
    this.scene.add(this._grabBeam);

    // Кольцо-ореол вокруг наведённого предмета
    const haloGeo = new THREE.RingGeometry(0.28, 0.36, 20);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xffe066,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthTest: false
    });
    this._targetHalo = new THREE.Mesh(haloGeo, haloMat);
    this._targetHalo.visible = false;
    this._targetHalo.renderOrder = 995;
    this._targetHalo.userData.noOutline = true;
    this.scene.add(this._targetHalo);

    // 3D-бирка с названием предмета (рисуется на маленьком 2D-canvas только при смене текста)
    if (typeof document !== 'undefined') {
      this._badgeCanvas = document.createElement('canvas');
      this._badgeCanvas.width = 512;
      this._badgeCanvas.height = 128;
      this._badgeCtx = this._badgeCanvas.getContext('2d');
      this._badgeTex = new THREE.CanvasTexture(this._badgeCanvas);
      this._badgeTex.colorSpace = THREE.SRGBColorSpace;
      this._badgeTex.generateMipmaps = false;
      this._badgeMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(1.15, 0.29),
        new THREE.MeshBasicMaterial({
          map: this._badgeTex,
          transparent: true,
          depthTest: false,
          depthWrite: false
        })
      );
      this._badgeMesh.visible = false;
      this._badgeMesh.renderOrder = 997;
      this._badgeMesh.userData.noOutline = true;
      this._lastBadgeKey = '';
      this.scene.add(this._badgeMesh);
    }
  }

  _drawBadge(title, hint) {
    if (!this._badgeCtx || !this._badgeTex) return;
    const key = `${title}|${hint}`;
    if (key === this._lastBadgeKey) return;
    this._lastBadgeKey = key;

    const ctx = this._badgeCtx;
    ctx.clearRect(0, 0, 512, 128);
    ctx.fillStyle = 'rgba(18, 12, 8, 0.88)';
    ctx.beginPath();
    ctx.roundRect(10, 10, 492, 108, 22);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#ffcf48';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff8e2';
    ctx.font = '800 38px system-ui, sans-serif';
    ctx.fillText(title, 256, 58);

    ctx.fillStyle = '#ffd36b';
    ctx.font = '700 24px system-ui, sans-serif';
    ctx.fillText(hint, 256, 98);
    this._badgeTex.needsUpdate = true;
  }

  _detectWebXR() {
    if (typeof navigator === 'undefined' || !navigator.xr || typeof navigator.xr.isSessionSupported !== 'function') {
      this.webxrSupported = false;
      return;
    }
    navigator.xr.isSessionSupported('immersive-vr')
      .then((ok) => {
        this.webxrSupported = Boolean(ok);
        this.cb.onWebXRSupportChange?.(this.webxrSupported);
      })
      .catch(() => {
        this.webxrSupported = false;
      });
  }

  /**
   * Запускает или останавливает нативную WebXR 6DoF сессию (Quest / Pico / PCVR).
   */
  async toggleWebXRSession() {
    const renderer = this.rendererCtx?.renderer;
    if (!renderer?.xr || !navigator?.xr) {
      this.cb.onToast?.('WebXR 6DoF не поддерживается этим браузером — работает виртуальная 6DoF-рука', 'info');
      return false;
    }
    try {
      if (this.webxrPresenting) {
        const sess = renderer.xr.getSession?.();
        if (sess) await sess.end();
        this.webxrPresenting = false;
        return false;
      }
      const supported = await navigator.xr.isSessionSupported('immersive-vr');
      if (!supported) {
        this.cb.onToast?.('Шлем WebXR 6DoF не найден — используй виртуальную 6DoF-руку (геймпад/тап)', 'info');
        return false;
      }
      const session = await navigator.xr.requestSession('immersive-vr', {
        optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking']
      });
      renderer.xr.enabled = true;
      await renderer.xr.setSession(session);
      this.webxrPresenting = true;
      this._bindWebXRControllers(renderer);
      session.addEventListener('end', () => {
        this.webxrPresenting = false;
        this.cb.onToast?.('WebXR 6DoF сессия завершена', 'info');
      });
      this.cb.onToast?.('WebXR 6DoF контроллеры активны!', 'gold');
      return true;
    } catch (err) {
      this.cb.onToast?.(`WebXR недоступен: ${err?.message || 'отменено'}`, 'info');
      return false;
    }
  }

  _bindWebXRControllers(renderer) {
    if (this._xrBound || !renderer?.xr || !this.scene?.add) return;
    this._xrBound = true;
    for (let i = 0; i < 2; i++) {
      const ctrl = renderer.xr.getController(i);
      const handMesh = buildStylizedVRHandMesh(i === 0);
      ctrl.add(handMesh);
      ctrl.addEventListener('squeezestart', () => this.tryGrabHovered(true));
      ctrl.addEventListener('squeezeend', () => this.releaseHeldProp(true));
      ctrl.addEventListener('selectstart', () => {
        if (this.heldProp) this.useHeldProp();
        else this.cb.onPowerAction?.();
      });
      this.scene.add(ctrl);
      this._xrControllers.push(ctrl);
    }
  }

  _ensurePropsBuilt() {
    if (this._propsBuilt || !this.scene?.add) return;
    this._propsBuilt = true;
    const meshes = buildFarmVRPropMeshes();
    this._heldBaleProxyMesh = meshes.heldBaleGrp;

    const specs = [
      {
        id: 'vr_basketball',
        kind: 'basketball',
        label: 'Баскетбольный мяч',
        mesh: meshes.ballGrp,
        radius: 0.22,
        mass: 0.62,
        restitution: 0.74,
        homePos: { x: 2.5, y: 0.25, z: 13.7 },
        usable: true,
        onUse: () => {
          this.cb.onToast?.('🏀 Метни мяч в кольцо — счёт на ТВ «Колос-310»!', 'gold');
          this.releaseHeldProp(true, 1.15);
        }
      },
      {
        id: 'vr_loaf',
        kind: 'loaf',
        label: 'Золотой каравай',
        mesh: meshes.loafGrp,
        radius: 0.22,
        mass: 0.55,
        restitution: 0.30,
        homePos: { x: -4.2, y: 0.32, z: -2.5 },
        usable: true,
        onUse: () => {
          this.sound?.play?.('harvest_pop', { volume: 0.75, pitch: 1.12 });
          this.particles?.spawnStarBurst?.(this._vHandWorld.x, this._vHandWorld.y, this._vHandWorld.z, 16);
          this.cb.onToast?.('🥖 Вкуснятина! Бодрость фермера +100%', 'gold');
          this.cb.onRumble?.(0.45, 70);
        }
      },
      {
        id: 'vr_letter',
        kind: 'letter',
        label: 'Письмо с хутора (читаемое)',
        mesh: buildReadable3DLetterMesh(0),
        radius: 0.20,
        mass: 0.25,
        restitution: 0.22,
        homePos: { x: -1.6, y: 0.30, z: 3.4 },
        usable: true,
        onUse: () => {
          this._letterIndex++;
          const letter = this.heldProp?.mesh?.userData?.renderLetter?.(this._letterIndex);
          this.sound?.play?.('ui_wood_click', { volume: 0.65, pitch: 1.1 });
          this.cb.onRumble?.(0.25, 45);
          if (letter?.subject) {
            this.cb.onToast?.(`✉️ ${letter.sender || 'Хутор'}: «${letter.subject}»`, 'info');
          }
        }
      },
      {
        id: 'vr_pumpkin',
        kind: 'pumpkin',
        label: 'Фермерская тыква',
        mesh: meshes.pumpGrp,
        radius: 0.25,
        mass: 1.15,
        restitution: 0.35,
        homePos: { x: 4.8, y: 0.28, z: -2.6 },
        usable: false
      },
      {
        id: 'vr_bucket',
        kind: 'bucket',
        label: 'Деревянное ведро',
        mesh: meshes.bucketGrp,
        radius: 0.22,
        mass: 0.75,
        restitution: 0.45,
        homePos: { x: -2.1, y: 0.26, z: 2.3 },
        usable: false
      }
    ];

    // Добавляем все 8 настоящих музейных статуэток из Artifacts300!
    const artSpecs = buildAll8VRArtifactSpecs(this.farmWorld);
    for (const a of artSpecs) {
      specs.push({
        ...a,
        usable: true,
        onUse: () => {
          this.sound?.play?.('order_complete', { volume: 0.72, pitch: a.fxPitch || 1.2 });
          this.particles?.spawnStarBurst?.(this._vHandWorld.x, this._vHandWorld.y, this._vHandWorld.z, 22);
          this.cb.onToast?.(a.fxText || `✨ ${a.label}!`, 'gold');
          this.cb.onRumble?.(0.55, 90);
        }
      });
    }

    for (const s of specs) {
      const prop = createGrabbableProp(s);
      prop.mesh.position.set(prop.x, prop.y, prop.z);
      prop.mesh.visible = this.active;
      this.scene.add(prop.mesh);
      this.props.push(prop);
    }

    // Физический 3D-рычаг пекарни-мельницы
    this.bakeryLever = new VRBakeryPullLever(this.scene, { x: -2.9, z: -2.5 });
    this.bakeryLever.setActive(this.active);
  }

  setActive(active) {
    const next = Boolean(active);
    this.active = next;
    if (next) {
      this._ensurePropsBuilt();
    }
    this._handRoot.visible = next && !this.webxrPresenting;
    if (this._grabBeam) this._grabBeam.visible = false;
    if (this._targetHalo) this._targetHalo.visible = false;
    if (this._badgeMesh) this._badgeMesh.visible = false;
    for (let i = 0; i < this.props.length; i++) {
      if (this.props[i].mesh) this.props[i].mesh.visible = next;
    }
    if (this.bakeryLever) this.bakeryLever.setActive(next);
    if (!next && this.heldProp) {
      this.releaseHeldProp(false);
    }
  }

  isHoldingObject() {
    return Boolean(this.heldProp);
  }

  getHeldLabel() {
    return this.heldProp ? this.heldProp.label : '';
  }

  /**
   * Находит лучший предмет или тюк для захвата (прямо у руки или по лучу взгляда до 5.5м).
   */
  _findBestTarget() {
    if (!this.camera) return null;
    this.camera.getWorldPosition(this._vCamPos);
    this.camera.getWorldDirection(this._vCamDir);
    this._handRoot.getWorldPosition(this._vHandWorld);

    let best = null;
    let bestScore = Infinity;

    const consider = (candidatePos, radius, meta) => {
      const distHand = this._vHandWorld.distanceTo(candidatePos);
      const distCam = this._vCamPos.distanceTo(candidatePos);
      if (distCam > VR_HAND_LIMITS.gravityGrabRange && distHand > VR_HAND_LIMITS.directGrabRange) return;

      // Прямой захват в пределах вытянутой руки имеет максимальный приоритет
      if (distHand <= VR_HAND_LIMITS.directGrabRange + radius) {
        const score = distHand * 0.5;
        if (score < bestScore) {
          bestScore = score;
          best = { ...meta, dist: distHand, worldPos: candidatePos.clone() };
        }
        return;
      }

      // Gravity-Grab по направлению взгляда (конус ~19°)
      this._vTmp.subVectors(candidatePos, this._vCamPos).normalize();
      const dot = this._vTmp.dot(this._vCamDir);
      if (dot > 0.945) {
        const score = distCam * (1.2 - dot);
        if (score < bestScore) {
          bestScore = score;
          best = { ...meta, dist: distCam, worldPos: candidatePos.clone() };
        }
      }
    };

    // 1. Все физические VR-пропы
    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      if (!p.grabbable || p.held || !p.mesh?.visible) continue;
      this._vTargetPos.set(p.x, p.y, p.z);
      consider(this._vTargetPos, p.radius, { type: 'prop', prop: p, label: p.label });
    }

    // 2. Все активные тюки сена мира (farmWorld.combineBales)
    const bales = this.farmWorld?.combineBales;
    if (Array.isArray(bales)) {
      for (let i = 0; i < bales.length; i++) {
        const b = bales[i];
        if (!b || !b.active || !b.group?.visible) continue;
        this._vTargetPos.set(b.x, b.y, b.z);
        consider(this._vTargetPos, b.radius || 0.48, {
          type: 'bale',
          bale: b,
          label: b.isHeavy ? 'Тяжёлый тюк сена' : 'Тюк сена'
        });
      }
    }

    // 3. Физический рычаг пекарни-мельницы
    if (this.bakeryLever?.active) {
      this.bakeryLever.getHandleWorldPos(this._vTargetPos);
      consider(this._vTargetPos, 0.45, {
        type: 'lever',
        lever: this.bakeryLever,
        label: 'Рычаг пекарни (дёрнуть)'
      });
    }

    return best;
  }

  /**
   * Захватить наведённый предмет или тюк в 3D-руку (с плавным Gravity-притягиванием).
   */
  tryGrabHovered(fromHold = false) {
    if (!this.active || this.heldProp) return false;
    const target = this.hoveredTarget || this._findBestTarget();
    if (!target) return false;

    this._toggleGrabMode = !fromHold;
    this._handPose.inspectYaw = 0;
    this._handPose.inspectPitch = 0;

    if (target.type === 'lever' && target.lever) {
      if (target.lever.pull()) {
        const hp = target.lever.getHandleWorldPos(this._vTargetPos);
        this.sound?.play?.('ui_wood_click', { volume: 0.85, pitch: 0.78 });
        this.particles?.spawnSteamPuff?.(hp.x, hp.y + 0.15, hp.z);
        this.particles?.spawnStarBurst?.(hp.x, hp.y + 0.15, hp.z, 14);
        this.cb.onRumble?.(0.75, 120);
        this.cb.onPullBakeryLever?.();
      }
      return true;
    }

    if (target.type === 'prop' && target.prop) {
      const prop = target.prop;
      prop.held = true;
      prop.sleeping = true;
      prop.vx = prop.vy = prop.vz = 0;
      prop.wx = prop.wy = prop.wz = 0;
      prop.pullProgress = target.dist > 1.0 ? 0 : 1;
      prop.pullStart.x = prop.x;
      prop.pullStart.y = prop.y;
      prop.pullStart.z = prop.z;
      this.heldProp = prop;
      if (prop.mesh && prop.mesh.parent !== this._holdAnchor) {
        this._holdAnchor.add(prop.mesh);
        prop.mesh.position.set(0, 0, 0);
        prop.mesh.rotation.set(0, 0, 0);
      }
    } else if (target.type === 'bale' && target.bale) {
      const b = target.bale;
      // Скрываем мировой слот тюка и переносим в 3D-руку
      b.active = false;
      b.landed = true;
      if (b.group) b.group.visible = false;
      if (b.shadowMesh) b.shadowMesh.visible = false;

      const baleProp = createGrabbableProp({
        id: b.baleId || `bale_${Date.now()}`,
        kind: 'bale',
        label: b.isHeavy ? 'Тяжёлый тюк сена' : 'Тюк сена',
        mesh: this._heldBaleProxyMesh,
        radius: b.radius || 0.48,
        mass: b.mass || 1.0,
        restitution: 0.34,
        homePos: { x: b.x, y: b.y, z: b.z },
        usable: true,
        baleRef: {
          baleId: b.baleId,
          wheatValue: b.wheatValue || 45,
          isHeavy: Boolean(b.isHeavy)
        },
        onUse: () => this.releaseHeldProp(true, 1.2)
      });
      baleProp.held = true;
      baleProp.pullProgress = 1;
      this.heldProp = baleProp;
      this._holdAnchor.add(this._heldBaleProxyMesh);
      this._heldBaleProxyMesh.position.set(0, 0, 0);
      this._heldBaleProxyMesh.rotation.set(0, 0, 0);
      this._heldBaleProxyMesh.visible = true;
    }

    if (this.heldProp) {
      this.sound?.play?.('ui_wood_click', { volume: 0.72, pitch: 1.15 });
      this.cb.onRumble?.(0.35, 55);
      this.cb.onToast?.(`✋ В руке: ${this.heldProp.label}`, 'good');
      return true;
    }
    return false;
  }

  /**
   * Использовать предмет в руке (RT / кнопка A).
   */
  useHeldProp() {
    if (!this.heldProp) return false;
    if (typeof this.heldProp.onUse === 'function') {
      this.heldProp.onUse();
      return true;
    }
    // Если специального действия нет — делаем энергичный бросок!
    this.releaseHeldProp(true, 1.1);
    return true;
  }

  /**
   * Отпустить или физически бросить предмет из руки с реальной 3D-скоростью руки!
   */
  releaseHeldProp(asThrow = true, powerMult = 1.0) {
    if (!this.heldProp) return false;
    const prop = this.heldProp;
    this.heldProp = null;
    this._toggleGrabMode = false;

    this._holdAnchor.getWorldPosition(this._vHandWorld);
    this._holdAnchor.getWorldQuaternion(this._qHandWorld);
    this.camera?.getWorldDirection(this._vCamDir);

    // Считаем реальную скорость взмаха руки + естественный импульс вперёд при броске
    const handVel = computeHandVelocity(this._handHistory);
    let vx = handVel.vx;
    let vy = handVel.vy;
    let vz = handVel.vz;

    if (asThrow) {
      const baseThrow = Math.max(VR_HAND_LIMITS.throwSpeedMin, Math.min(12.2, 7.6 + handVel.speed * 0.7)) * powerMult;
      vx = vx * 0.65 + this._vCamDir.x * baseThrow;
      vy = Math.max(2.6, vy * 0.65 + (this._vCamDir.y + 0.24) * baseThrow);
      vz = vz * 0.65 + this._vCamDir.z * baseThrow;
    }

    const wx = (Math.random() - 0.5) * 4.5 + vz * 0.4;
    const wy = (Math.random() - 0.5) * 3.0;
    const wz = (Math.random() - 0.5) * 4.5 - vx * 0.4;

    if (prop.kind === 'bale' && prop._baleRef && this.farmWorld?.launchThrownBale) {
      if (this._heldBaleProxyMesh?.parent) {
        this._heldBaleProxyMesh.parent.remove(this._heldBaleProxyMesh);
      }
      this.farmWorld.launchThrownBale({
        baleId: prop._baleRef.baleId,
        x: this._vHandWorld.x,
        y: Math.max(0.55, this._vHandWorld.y),
        z: this._vHandWorld.z,
        vx,
        vy,
        vz,
        wx,
        wy,
        wz,
        wheatValue: prop._baleRef.wheatValue,
        isHeavy: prop._baleRef.isHeavy,
        throwerId: 'local'
      });
    } else if (prop.mesh) {
      if (prop.mesh.parent !== this.scene) {
        this.scene.add(prop.mesh);
      }
      prop.held = false;
      prop.sleeping = false;
      prop.x = this._vHandWorld.x;
      prop.y = Math.max(prop.radius + 0.05, this._vHandWorld.y);
      prop.z = this._vHandWorld.z;
      prop.throwOriginX = prop.x;
      prop.throwOriginZ = prop.z;
      prop._prevY = prop.y;
      prop._hoopScored = false;
      prop.vx = vx;
      prop.vy = vy;
      prop.vz = vz;
      prop.wx = wx;
      prop.wy = wy;
      prop.wz = wz;
      prop.bounces = 0;
      prop.mesh.position.set(prop.x, prop.y, prop.z);
      prop.mesh.quaternion.copy(this._qHandWorld);
    }

    this.sound?.play?.('mow_swing', { volume: 0.42, pitch: 1.25 });
    this.cb.onRumble?.(asThrow ? 0.5 : 0.2, 60);
    return true;
  }

  /**
   * Обработка ввода с геймпада/тача и обновление физики всех VR-предметов каждый кадр.
   */
  update(dt, { gpSnap = null, menuOpen = false, playerPos = null, drumKitPos = null } = {}) {
    if (!this.active) return;
    const safeDt = Math.max(0.004, Math.min(0.05, dt || 0.016));
    if (this._drumHitCooldown > 0) this._drumHitCooldown = Math.max(0, this._drumHitCooldown - safeDt);
    if (this.bakeryLever) this.bakeryLever.update(safeDt);

    // Куллинг 8 детальных статуэток Artifacts300, когда игрок далеко в поле (>16м) -> 0 лишних draw calls!
    if (playerPos) {
      for (let i = 0; i < this.props.length; i++) {
        const p = this.props[i];
        if (p.kind !== 'artifact' || !p.mesh) continue;
        if (p.held) { p.mesh.visible = true; continue; }
        const dx = p.x - playerPos.x;
        const dz = p.z - playerPos.z;
        p.mesh.visible = (dx * dx + dz * dz) <= 256; // 16м²
      }
    }

    // 1. Обновляем позу виртуальной 6DoF-руки
    const inspectMode = Boolean(this.heldProp && gpSnap?.buttons?.lb);
    this._handPose = computeVirtual6DoFHandPose(
      {
        handX: gpSnap?.handX || 0,
        handY: gpSnap?.handY || 0,
        reachAxis: gpSnap?.reachAxis || 0,
        inspectMode
      },
      this._handPose,
      safeDt
    );

    // Показываем руку, когда она активна, держит предмет или целится в предмет
    this._handRoot.position.set(this._handPose.x, this._handPose.y, this._handPose.z);
    this._handRoot.rotation.set(
      (gpSnap?.handY || 0) * 0.28,
      -(gpSnap?.handX || 0) * 0.32,
      -(gpSnap?.handX || 0) * 0.22
    );

    // Плавное сжатие пальцев перчатки
    const targetGrip = this.heldProp ? 1 : (gpSnap?.buttons?.rb ? 0.85 : 0.12);
    this._gripVisual += (targetGrip - this._gripVisual) * Math.min(1, safeDt * 18);
    if (this._handMesh?.userData?.fingersPivot) {
      this._handMesh.userData.fingersPivot.rotation.x = -this._gripVisual * 1.15;
    }

    // Если держим предмет — применяем 360° углы осмотра и плавное притягивание Gravity-Grab
    if (this.heldProp && this.heldProp.mesh) {
      if (this.heldProp.pullProgress < 1) {
        this.heldProp.pullProgress = Math.min(1, this.heldProp.pullProgress + safeDt * 5.8);
      }
      this._eInspect.set(this._handPose.inspectPitch, this._handPose.inspectYaw, 0);
      this.heldProp.mesh.quaternion.setFromEuler(this._eInspect);
    }

    // Кольцевой буфер мировых координат руки для реальной скорости броска (последние 6 кадров)
    const nowSec = (typeof performance !== 'undefined' ? performance.now() : Date.now()) * 0.001;
    this._holdAnchor.getWorldPosition(this._vHandWorld);
    this._handHistory.push({ x: this._vHandWorld.x, y: this._vHandWorld.y, z: this._vHandWorld.z, t: nowSec });
    if (this._handHistory.length > 6) this._handHistory.shift();

    // 2. Обработка кнопок захвата/броска/использования на геймпаде
    if (gpSnap && !menuOpen) {
      if (gpSnap.justPressed.rb) {
        if (!this.heldProp) {
          this.tryGrabHovered(true);
        } else if (this._toggleGrabMode) {
          this.releaseHeldProp(true);
        }
      }
      if (gpSnap.justReleased.rb && this.heldProp) {
        // Короткий тап (<0.22с) включает режим фиксации в руке (удобно осматривать предмет),
        // а отпускание после удержания (>=0.22с) сразу бросает предмет!
        if ((gpSnap.prevRbHoldSec || 0) < 0.22 && !this._toggleGrabMode) {
          this._toggleGrabMode = true;
        } else if (!this._toggleGrabMode) {
          this.releaseHeldProp(true);
        }
      }
      if (gpSnap.justPressed.rt && this.heldProp) {
        this.useHeldProp();
      }
    }

    // 3. Поиск цели под прицелом (когда рука свободна и меню закрыто)
    if (!this.heldProp && !menuOpen) {
      this.hoveredTarget = this._findBestTarget();
    } else {
      this.hoveredTarget = null;
    }

    // Показываем 3D-руку всегда, когда держим предмет, наведены на предмет, вытягиваем руку или в пустом режиме
    this._handRoot.visible = !this.webxrPresenting && (
      Boolean(this.heldProp) ||
      Boolean(this.hoveredTarget) ||
      Math.abs(this._handPose.reachZ - VR_HAND_LIMITS.defaultReachZ) > 0.04
    );

    // 4. Визуал луча Gravity-Grab + ореола + 3D-бирки
    const showAim = Boolean(this.hoveredTarget && !this.heldProp && !menuOpen);
    if (this._grabBeam) {
      this._grabBeam.visible = showAim;
      if (showAim) {
        const posAttr = this._grabBeam.geometry.attributes.position;
        posAttr.setXYZ(0, this._vHandWorld.x, this._vHandWorld.y, this._vHandWorld.z);
        posAttr.setXYZ(1, this.hoveredTarget.worldPos.x, this.hoveredTarget.worldPos.y, this.hoveredTarget.worldPos.z);
        posAttr.needsUpdate = true;
      }
    }
    if (this._targetHalo) {
      this._targetHalo.visible = showAim;
      if (showAim) {
        this._targetHalo.position.copy(this.hoveredTarget.worldPos);
        this._targetHalo.lookAt(this._vCamPos);
      }
    }
    if (this._badgeMesh) {
      this._badgeMesh.visible = showAim;
      if (showAim) {
        const hint = gpSnap ? 'RB — ВЗЯТЬ · ↑↓ — РУКА' : 'ТАП / A — ВЗЯТЬ';
        this._drawBadge(this.hoveredTarget.label, hint);
        this._badgeMesh.position.set(
          this.hoveredTarget.worldPos.x,
          this.hoveredTarget.worldPos.y + 0.56,
          this.hoveredTarget.worldPos.z
        );
        this._badgeMesh.lookAt(this._vCamPos);
      }
    }

    // 5. Физический удар рукой по барабанной установке в амбаре!
    if (drumKitPos && this._drumHitCooldown <= 0 && !menuOpen) {
      const distDrum = this._vHandWorld.distanceTo(drumKitPos);
      const handVel = computeHandVelocity(this._handHistory);
      if (distDrum < 2.2 && handVel.speed > 2.2) {
        this._drumHitCooldown = 0.22;
        this.sound?.play?.('harvest_pop', { volume: 0.72, pitch: 0.75 + Math.random() * 0.5 });
        this.particles?.spawnStarBurst?.(drumKitPos.x, drumKitPos.y + 0.9, drumKitPos.z, 10);
        this.cb.onRumble?.(0.65, 80);
        this.cb.onDrumHit?.();
      }
    }

    // 6. Шаг физики всех свободных VR-предметов + проверка попадания мяча в баскетбольное кольцо!
    const obstacles = this.farmWorld?.obstacles || null;
    const hoop = this.farmWorld?.basketballHoop || null;
    const rimPos = hoop?.rimWorldPos || null;

    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      if (p.held || p.sleeping) continue;
      const stepRes = stepGrabbablePhysics(p, safeDt, obstacles, 58);
      if (p.mesh) {
        p.mesh.position.set(p.x, p.y, p.z);
        p.mesh.rotation.set(p.rotX, p.rotY, p.rotZ);
      }
      if (stepRes.bounced && stepRes.impactSpeed > 1.8) {
        const pitch = p.kind === 'basketball' ? 0.92 : p.kind === 'bucket' ? 1.25 : 1.05;
        this.sound?.play?.('ui_wood_click', { volume: Math.min(0.65, stepRes.impactSpeed * 0.08), pitch });
      }

      // Проверка заброса в баскетбольное кольцо для мяча (и любых мелких предметов!)
      if (rimPos && !p._hoopScored && p.vy < 0 && p._prevY >= rimPos.y && p.y <= rimPos.y) {
        const dRim = Math.hypot(p.x - rimPos.x, p.z - rimPos.z);
        if (dRim <= (hoop.rimRadius || 0.44) + 0.16) {
          p._hoopScored = true;
          if (typeof hoop.triggerSwish === 'function') hoop.triggerSwish();
          if (this.farmWorld?.tvScoreboard?.incrementScore) {
            const nextScore = this.farmWorld.tvScoreboard.incrementScore();
            this.farmWorld.onBaleBasketballScore?.(
              { throwOriginX: p.throwOriginX, throwOriginZ: p.throwOriginZ, thrownBy: 'local' },
              nextScore,
              rimPos
            );
          } else {
            this.cb.onToast?.('🏀 ТОЧНО В КОЛЬЦО!', 'gold');
          }
          this.cb.onRumble?.(0.85, 140);
        }
      }
    }
  }
}
