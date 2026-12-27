import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// Загружаем реальный vendor/three/three.core.js как ESM (без изменения package.json)
const root = process.cwd();
const coreSrc = readFileSync(path.join(root, 'vendor/three/three.core.js'), 'utf8');
const coreDataUrl = `data:text/javascript;base64,${Buffer.from(coreSrc).toString('base64')}`;

const artStubUrl = `data:text/javascript;base64,${Buffer.from('export function buildArtifact300(){ return { scale:{ multiplyScalar(){} }, traverse(){} }; }').toString('base64')}`;
const lettersSrc = readFileSync(path.join(root, 'js/config/mailboxLetters.js'), 'utf8');
const lettersDataUrl = `data:text/javascript;base64,${Buffer.from(lettersSrc).toString('base64')}`;
const pack1Src = readFileSync(path.join(root, 'js/systems/VRDiegeticPack1.js'), 'utf8')
  .replace(/from\s+['"]three['"]/g, `from '${coreDataUrl}'`)
  .replace(/from\s+['"]\.\.\/world\/Artifacts300\.js['"]/g, `from '${artStubUrl}'`)
  .replace(/from\s+['"]\.\.\/config\/mailboxLetters\.js['"]/g, `from '${lettersDataUrl}'`);
const pack1DataUrl = `data:text/javascript;base64,${Buffer.from(pack1Src).toString('base64')}`;

const vrSrc = readFileSync(path.join(root, 'js/systems/CardboardVRSystem.js'), 'utf8')
  .replace(/from\s+['"]three['"]/g, `from '${coreDataUrl}'`)
  .replace(/from\s+['"]\.\/VRDiegeticPack1\.js['"]/g, `from '${pack1DataUrl}'`);
const vrMod = await import(`data:text/javascript;base64,${Buffer.from(vrSrc).toString('base64')}`);

const { computeGyroEuler, computeRelativeSensorEuler, normalizeAngleDelta, computeEyeViewports, computeNextVrDpr, stabilizeGyroStep, CardboardVRSystem, IPD_PRESETS_MM, LENS_FIT_PRESETS, GYRO_SMOOTH_PRESETS, VR_STATION_LABELS } = vrMod;

// 1. Проверка констант
assert.deepEqual(IPD_PRESETS_MM, [35, 55, 0], 'IPD presets should be 35/55/0 mm');
assert.equal(LENS_FIT_PRESETS.length, 3);
const vp = computeEyeViewports(800, 360, 0.84);
assert.equal(vp.left.w, vp.left.h, 'Eye viewport must be square 1:1');
assert.equal(vp.left.x + vp.left.w, 400, 'Left eye must sit flush against center divider');
assert.equal(vp.right.x, 400, 'Right eye must start at center divider');
assert.ok(VR_STATION_LABELS.bakery && VR_STATION_LABELS.shop, 'Station labels should include bakery and shop');

// 2. Проверка normalizeAngleDelta
assert.ok(Math.abs(normalizeAngleDelta(Math.PI * 1.5) - (-Math.PI * 0.5)) < 1e-6);
assert.ok(Math.abs(normalizeAngleDelta(-Math.PI * 1.5) - (Math.PI * 0.5)) < 1e-6);
assert.ok(Math.abs(normalizeAngleDelta(0.25) - 0.25) < 1e-6);

// 3. Проверка гироскопа: телефон вертикально в альбомной ориентации (90°) смотрит строго в горизонт
const level = computeGyroEuler(0, 0, -90, 90);
assert.ok(Math.abs(level.pitch) < 0.05, `Expected near-0 pitch looking straight ahead, got ${level.pitch}`);
assert.ok(Math.abs(level.roll) < 0.05, `Expected near-0 roll looking straight ahead, got ${level.roll}`);

// 4. Наклон головы вниз (смотреть под ноги) -> отрицательный pitch (< -0.55 рад)
const lookDown = computeGyroEuler(0, 0, -50, 90);
assert.ok(lookDown.pitch < -0.55, `Expected pitch < -0.55 looking down, got ${lookDown.pitch}`);

// 5. Наклон головы вверх (смотреть в небо для 3D-меню) -> положительный pitch (> +0.55 рад)
const lookUp = computeGyroEuler(0, 180, 50, 90);
assert.ok(lookUp.pitch > 0.55, `Expected pitch > 0.55 looking up, got ${lookUp.pitch}`);

// 6. Поворот головы по горизонтали (alpha) изменяет yaw без NaN
const turned = computeGyroEuler(90, 0, -90, 90);
assert.ok(Number.isFinite(turned.yaw) && Math.abs(normalizeAngleDelta(turned.yaw - level.yaw)) > 1.2);

// 7. Адаптивный DPR в VR: плавно снижается при <28 FPS, но не опускается ниже 1.05, и повышается при >35 FPS
let dprState = { lowAccum: 0, highAccum: 0 };
let curDpr = 1.25;
for (let i = 0; i < 20; i++) {
  const res = computeNextVrDpr(curDpr, 22, 0.1, dprState);
  curDpr = res.dpr;
  dprState = { lowAccum: res.lowAccum, highAccum: res.highAccum };
}
assert.ok(curDpr < 1.25 && curDpr >= 1.05, `Expected adaptive DPR to step down within [1.05..1.25), got ${curDpr}`);

for (let i = 0; i < 60; i++) {
  const res = computeNextVrDpr(curDpr, 20, 0.1, dprState);
  curDpr = res.dpr;
  dprState = { lowAccum: res.lowAccum, highAccum: res.highAccum };
}
assert.equal(curDpr, 1.05, 'VR DPR must not drop below 1.05 floor');

for (let i = 0; i < 40; i++) {
  const res = computeNextVrDpr(curDpr, 40, 0.1, dprState);
  curDpr = res.dpr;
  dprState = { lowAccum: res.lowAccum, highAccum: res.highAccum };
}
assert.ok(curDpr > 1.05 && curDpr <= 1.48, `Expected adaptive DPR to recover above 1.05, got ${curDpr}`);

// 8. renderStereo отключает matrixWorldAutoUpdate на обоих глазах и восстанавливает после рендера
const seenAutoUpdate = [];
const mockScene = {
  matrixWorldAutoUpdate: true,
  updateMatrixWorldCalls: 0,
  updateMatrixWorld() { this.updateMatrixWorldCalls++; }
};
const mockCam = {
  aspect: 1.0,
  fov: 76,
  far: 155,
  matrixWorld: { elements: new Float32Array(16) },
  updateProjectionMatrix() {},
  updateMatrixWorld() {}
};
const mockRenderer = {
  autoClear: true,
  getSize(v) { v.x = 800; v.y = 360; return v; },
  setScissorTest() {},
  setScissor() {},
  setViewport() {},
  setClearColor() {},
  clear() {},
  render(sc) { seenAutoUpdate.push(sc.matrixWorldAutoUpdate); }
};
const vrSys = new CardboardVRSystem({
  scene: mockScene,
  camera: mockCam,
  rendererCtx: { renderer: mockRenderer }
});
vrSys.stereoCamera.update = () => {};
vrSys.stereoCamera.cameraL.updateMatrixWorld = () => {};
vrSys.stereoCamera.cameraR.updateMatrixWorld = () => {};
const okRender = vrSys.renderStereo();
assert.equal(okRender, true, 'renderStereo should succeed');
assert.equal(mockScene.updateMatrixWorldCalls, 1, 'scene.updateMatrixWorld should run once per frame');
assert.deepEqual(seenAutoUpdate, [false, false], 'matrixWorldAutoUpdate must be false during both eye renders');
assert.equal(mockScene.matrixWorldAutoUpdate, true, 'matrixWorldAutoUpdate must be restored after renderStereo');

// 9. Анти-тряска гироскопа: мёртвая зона гасит мелкий шум (<0.008 рад), обнуляет roll, но быстро реагирует на крупный поворот
const sm = { yaw: 0, pitch: 0, roll: 0.4 };
stabilizeGyroStep({ yaw: 0.004, pitch: -0.003, roll: 0.25 }, sm, 0.033);
assert.equal(sm.yaw, 0, 'Tiny gyro tremor inside deadzone must be ignored');
assert.equal(sm.pitch, 0, 'Tiny pitch tremor inside deadzone must be ignored');
assert.equal(sm.roll, 0, 'VR roll must be locked to 0 to eliminate horizon shake');

stabilizeGyroStep({ yaw: 0.6, pitch: 0.0, roll: 0.1 }, sm, 0.033);
assert.ok(sm.yaw > 0.15, `Large intentional head turn should move smoothly and responsively, got ${sm.yaw}`);

// 10. Переключение режима ходьбы (телепорт по умолчанию <-> пешком)
assert.equal(vrSys.moveMode, 'teleport', 'Default VR moveMode should be teleport');
assert.equal(vrSys.cycleMoveMode(), 'Пешком');
assert.equal(vrSys.moveMode, 'walk');
assert.equal(vrSys.cycleMoveMode(), 'Телепорт');
assert.equal(vrSys.moveMode, 'teleport');

// 11. RelativeOrientationSensor кватернион [0,0,0,1] (телефон вертикально) -> валидный yaw/pitch без NaN и roll=0
const rel = computeRelativeSensorEuler([0.7071068, 0, 0, 0.7071068]);
assert.ok(Number.isFinite(rel.yaw) && Number.isFinite(rel.pitch) && rel.roll === 0, 'RelativeOrientationSensor euler must be finite with roll=0');

// 12. Snap-Turn изменяет yawOffset на заданный угол
const prevOff = vrSys._yawOffset;
vrSys.applySnapTurn(Math.PI / 6);
assert.ok(Math.abs(normalizeAngleDelta(vrSys._yawOffset - (prevOff + Math.PI / 6))) < 1e-6, 'applySnapTurn must shift yawOffset by +30 deg');

// 13. VRGamepadSystem: мёртвая зона, взмах правым стиком для реального кошения и кнопки
const gpSrc = readFileSync(path.join(root, 'js/systems/VRGamepadSystem.js'), 'utf8');
const gpMod = await import(`data:text/javascript;base64,${Buffer.from(gpSrc).toString('base64')}`);
const { sampleGamepadSnapshot } = gpMod;

// Внутри мёртвой зоны — движения нет
const idle = sampleGamepadSnapshot({ id: 'TestPad', axes: [0.05, -0.04, 0.02, 0.01], buttons: [] }, {}, 0.016);
assert.equal(idle.moveForward, 0);
assert.equal(idle.moveRight, 0);
assert.equal(idle.swingTriggered, false);

// Резкий взмах правым стиком влево -> вправо вызывает swingTriggered = true!
const s1 = sampleGamepadSnapshot({ id: 'TestPad', axes: [0, -0.8, -0.85, 0], buttons: [{ pressed: true }] }, idle.nextState, 0.016);
assert.ok(s1.moveForward > 0.7, 'Left stick up must move forward');
assert.equal(s1.justPressed.a, true, 'Button A rising edge detected');
assert.equal(s1.swingTriggered, true, 'Fast leftward whip must trigger real scythe swing!');
assert.equal(s1.swingDir, -1, 'Leftward whip must report swingDir = -1');
let st = s1.nextState;
for (let k = 0; k < 5; k++) st = sampleGamepadSnapshot({ id: 'TestPad', axes: [0, -0.8, -0.85, 0], buttons: [{ pressed: false }] }, st, 0.06).nextState;
const s2 = sampleGamepadSnapshot({ id: 'TestPad', axes: [0, -0.8, 0.85, 0], buttons: [{ pressed: false }] }, st, 0.016);
assert.equal(s2.swingTriggered, true, 'Fast rightward return whip must trigger real scythe swing!');
assert.equal(s2.swingDir, 1, 'Rightward whip must report swingDir = +1');

// 14. Пресеты стабилизации гироскопа (Плавно -> Быстро -> Макс)
assert.equal(GYRO_SMOOTH_PRESETS.length, 3);
assert.equal(vrSys.getGyroPreset().id, 'smooth');
vrSys.cycleGyroPreset();
assert.equal(vrSys.getGyroPreset().id, 'fast');
vrSys.cycleGyroPreset();
assert.equal(vrSys.getGyroPreset().id, 'max');
vrSys.cycleGyroPreset();
assert.equal(vrSys.getGyroPreset().id, 'smooth');

// 15. Комфорт-виньетка и переключение чёткости VR
assert.equal(vrSys.comfortVignetteEnabled, true);
assert.equal(vrSys.toggleComfortVignette(), false);
assert.equal(vrSys.toggleComfortVignette(), true);
assert.equal(vrSys.sharpnessHigh, false);
assert.equal(vrSys.toggleSharpness(), true);
assert.equal(vrSys.toggleSharpness(), false);

// 16. VRGamepadSystem: крестовина ↑/↓ вытягивает/приближает 6DoF-руку (reachAxis) и считает удержание LB/RB
const btnsUp = [];
btnsUp[4] = { pressed: true };
btnsUp[5] = { pressed: true };
btnsUp[12] = { pressed: true }; // dpadUp
const sReach = sampleGamepadSnapshot({ id: 'TestPad', axes: [0, 0, 0, 0], buttons: btnsUp }, {}, 0.05);
assert.equal(sReach.reachAxis, 1, 'D-Pad Up must report reachAxis = +1');
assert.ok(sReach.lbHoldSec >= 0.049 && sReach.rbHoldSec >= 0.049, 'LB/RB hold timers must accumulate');

// Загружаем VRHandInteractionSystem.js с подменой 'three' -> vendor/three/three.core.js
const handsSrc = readFileSync(path.join(root, 'js/systems/VRHandInteractionSystem.js'), 'utf8')
  .replace(/from\s+['"]three['"]/g, `from '${coreDataUrl}'`)
  .replace(/from\s+['"]\.\/VRDiegeticPack1\.js['"]/g, `from '${pack1DataUrl}'`);
const handsMod = await import(`data:text/javascript;base64,${Buffer.from(handsSrc).toString('base64')}`);
const { VR_HAND_LIMITS, createGrabbableProp, computeHandVelocity, computeVirtual6DoFHandPose, stepGrabbablePhysics } = handsMod;

// 17. Виртуальная 6DoF-рука: вытягивание вперёд по Z в пределах лимитов и вращение в 360° при осмотре
let hPose = { reachZ: VR_HAND_LIMITS.defaultReachZ, inspectYaw: 0, inspectPitch: 0 };
for (let i = 0; i < 30; i++) {
  hPose = computeVirtual6DoFHandPose({ handX: 0, handY: 0, reachAxis: 1, inspectMode: false }, hPose, 0.05);
}
assert.equal(hPose.reachZ, VR_HAND_LIMITS.maxReachZ, 'Hand Z reach must clamp at maxReachZ');
const hInsp = computeVirtual6DoFHandPose({ handX: 1, handY: 0.5, reachAxis: 0, inspectMode: true }, hPose, 0.1);
assert.ok(hInsp.inspectYaw > 0.25 && hInsp.inspectPitch > 0.1, 'Inspect mode must rotate held object in 360°');

// 18. Вычисление скорости броска руки и ограничение максимума
const vel = computeHandVelocity([
  { x: 0, y: 1, z: 0, t: 1.0 },
  { x: 0, y: 1.2, z: -0.4, t: 1.05 }
]);
assert.ok(vel.vz < -7 && vel.vy > 3, `Expected forward-upward throw velocity, got ${JSON.stringify(vel)}`);
const clampedVel = computeHandVelocity([
  { x: 0, y: 0, z: 0, t: 0 },
  { x: 0, y: 0, z: -10, t: 0.02 }
]);
assert.ok(clampedVel.speed <= VR_HAND_LIMITS.throwSpeedMax + 1e-6, 'Throw speed must clamp at throwSpeedMax');

// 19. Физика VRGrabbable: падение, упругий отскок, остановка и авто-возврат из-за границы
const ball = createGrabbableProp({
  id: 'test_ball',
  kind: 'basketball',
  radius: 0.22,
  restitution: 0.74,
  homePos: { x: 2, y: 2.0, z: 2 }
});
ball.sleeping = false;
ball.vy = -4.0;
let sawBounce = false;
for (let i = 0; i < 120; i++) {
  const r = stepGrabbablePhysics(ball, 1 / 60, null, 50);
  if (r.bounced) sawBounce = true;
}
assert.equal(sawBounce, true, 'Dropped basketball must bounce off ground');

// Улёт за границу карты -> автовозврат домой
ball.sleeping = false;
ball.x = 99;
const oob = stepGrabbablePhysics(ball, 1 / 60, null, 50);
assert.equal(oob.respawned, true, 'Out-of-bounds prop must respawn at homePos');
assert.equal(ball.x, 2, 'Respawned prop x must match homePos.x');

// 20. Состояние сна после полной остановки
ball.x = 2; ball.y = 0.22; ball.z = 2; ball.vx = 0.01; ball.vy = 0; ball.vz = 0.01; ball.sleeping = false;
stepGrabbablePhysics(ball, 1 / 60, null, 50);
assert.equal(ball.sleeping, true, 'Nearly stationary prop on ground must enter sleep state');

// 21..25. Пакет 1 (v6.1.0): 8 артефактов, 3D-компас браслета, Wrist-Peek, перенос строк писем и рычаг пекарни
const pack1Mod = await import(pack1DataUrl);
const { VR_ARTIFACT_CATALOG, computeCompassBearingRad, computeWristHudTransform, wrapLetterLines, stepLeverAnimation } = pack1Mod;

// 21. Каталог содержит все 8 музейных артефактов Artifacts300
assert.equal(VR_ARTIFACT_CATALOG.length, 8, 'Pack 1 must expose all 8 Artifacts300 sculptures');
assert.ok(VR_ARTIFACT_CATALOG.some((a) => a.id === 'harvest_crown') && VR_ARTIFACT_CATALOG.some((a) => a.id === 'golden_horseshoe'));

// 22. 3D-компас наручного браслета точно указывает направление на цель
assert.ok(Math.abs(computeCompassBearingRad({ x: 0, z: 0 }, { x: 0, z: -10 }, 0)) < 1e-6, 'Target ahead (-Z) should be 0 rad');
assert.ok(Math.abs(computeCompassBearingRad({ x: 0, z: 0 }, { x: -10, z: 0 }, 0) - Math.PI * 0.5) < 1e-6, 'Target left (-X) should be +PI/2');

// 23. Wrist-Peek: при взгляде вниз браслет приближается к глазам и увеличивается
const idleWrist = computeWristHudTransform(0.0, 0, 0.1);
let peekVal = 0;
let peekWrist = idleWrist;
for (let i = 0; i < 15; i++) {
  peekWrist = computeWristHudTransform(-0.45, peekVal, 0.05);
  peekVal = peekWrist.peek;
}
assert.ok(peekWrist.scale > idleWrist.scale + 0.15 && peekWrist.z > idleWrist.z + 0.08, 'Looking down must raise and enlarge wrist watch HUD');

// 24. Читаемые 3D-письма: аккуратный перенос строк пергамента
const wrapped = wrapLetterLines('Здорово! Раз ты это читаешь, ящик не развалился, а значит половина дела уже сделана.', 24, 6);
assert.ok(wrapped.length >= 3 && wrapped.every((l) => l.length <= 24), 'Wrapped letter lines must respect maxChars');

// 25. Физический рычаг пекарни: плавный ход вниз, пауза и возврат пружиной
let lv = { pulled: true, angle: 0, holdTimer: 0 };
for (let i = 0; i < 20; i++) lv = stepLeverAnimation(lv, 0.02);
assert.ok(lv.angle >= 0.99, 'Pulled lever must reach full downward angle');
for (let i = 0; i < 40; i++) lv = stepLeverAnimation(lv, 0.03);
assert.equal(lv.pulled, false, 'Lever must release after hold');
assert.ok(lv.angle < 0.2, 'Lever must spring back toward 0');

// 26..30. Пакет 2 (v6.2.0): VR-рыбалка (изгиб удочки, нырок поплавка, трепыхание 3D-рыбы) и VR-тир (микро-доводка ружья)
const pack2Src = readFileSync(path.join(root, 'js/systems/VRActivitiesPack2.js'), 'utf8')
  .replace(/from\s+['"]three['"]/g, `from '${coreDataUrl}'`);
const pack2Mod = await import(`data:text/javascript;base64,${Buffer.from(pack2Src).toString('base64')}`);
const { computeRodBendAngle, computeBobberPos, computeVRFishFlop, computeVRGalleryAimRayNdc, build3DFishMesh } = pack2Mod;

// 26. Изгиб удилища сильнее при вываживании с удержанием, чем в простое
assert.ok(computeRodBendAngle('reeling', true, 0) > computeRodBendAngle('waiting', false, 0) + 0.35, 'Reeling rod bend must exceed idle bend');

// 27. Поплавок ныряет под воду при поклёвке и смещается за рыбой при вываживании
const waitB = computeBobberPos({ x: 10, y: 0.1, z: 10 }, 'waiting', 0, 0.5);
const biteB = computeBobberPos({ x: 10, y: 0.1, z: 10 }, 'bite', 0, 0.5);
assert.ok(biteB.y < waitB.y - 0.08, 'Bobber must dive below surface during bite');
const reelRight = computeBobberPos({ x: 10, y: 0.1, z: 10 }, 'reeling', 0, 0.95);
assert.ok(reelRight.x > 10.4, 'Bobber must track fishPos laterally during reeling');

// 28. Трепыхание пойманной 3D-рыбы активно при timer > 0 и замирает при timer = 0
const flopOn = computeVRFishFlop(2.5, 0.05);
const flopOff = computeVRFishFlop(0, 0.05);
assert.equal(flopOn.active, true);
assert.ok(Math.abs(flopOn.tailWag) > 0.1, 'Caught fish tail must wag');
assert.equal(flopOff.active, false);
assert.equal(flopOff.tailWag, 0);

// 29. Микро-доводка VR-ружья в тире ограничена безопасным NDC-диапазоном
const ndc = computeVRGalleryAimRayNdc(1.0, -1.0);
assert.ok(ndc.x > 0.25 && ndc.x <= 0.42 && ndc.y < -0.2 && ndc.y >= -0.34, 'Gallery VR NDC aim must stay clamped');

// 30. Все 4 вида 3D-рыб создаются с подвижным хвостовым шарниром tailPivot
for (const spId of ['crucian', 'perch', 'pike', 'golden_carp']) {
  const fish = build3DFishMesh(spId);
  assert.ok(fish && fish.userData?.tailPivot, `3D fish mesh for ${spId} must expose tailPivot`);
}

// 31..35. Пакет 3 (v6.3.0): 3D-планетарий Обсерватории и VR-Пасека (дымарь + соты)
const obsCfgSrc = readFileSync(path.join(root, 'js/config/observatoryConfig.js'), 'utf8');
const obsCfgUrl = `data:text/javascript;base64,${Buffer.from(obsCfgSrc).toString('base64')}`;
const pack3Src = readFileSync(path.join(root, 'js/systems/VRWorldPack3.js'), 'utf8')
  .replace(/from\s+['"]three['"]/g, `from '${coreDataUrl}'`)
  .replace(/from\s+['"]\.\.\/config\/observatoryConfig\.js['"]/g, `from '${obsCfgUrl}'`);
const pack3Mod = await import(`data:text/javascript;base64,${Buffer.from(pack3Src).toString('base64')}`);
const { sphericalDegToVec3, findGazedConstellation, stepObservatoryFocus, stepApiarySmokerLogic } = pack3Mod;

// 31. Сферические координаты (0°, 0°) -> строго вдоль -Z, (0°, 90°) -> строго вверх +Y
const north = sphericalDegToVec3(0, 0, 10);
assert.ok(Math.abs(north.x) < 1e-6 && Math.abs(north.y) < 1e-6 && Math.abs(north.z + 10) < 1e-6);
const zenith = sphericalDegToVec3(0, 90, 10);
assert.ok(Math.abs(zenith.y - 10) < 1e-6);

// 32. Наведение взгляда на координаты 'golden_sheaf' (az=28°, el=42°) находит именно его
const dirSheaf = sphericalDegToVec3(28, 42, 1);
const hitConst = findGazedConstellation(dirSheaf);
assert.equal(hitConst?.id, 'golden_sheaf', 'Gazing directly at golden_sheaf must match it');

// 33. Фокусировка в планетарии открывает созвездие быстрее при оптическом зуме
let foc = { targetId: null, progress: 0, justDiscoveredId: null };
const disc = new Set();
for (let i = 0; i < 20; i++) {
  foc = stepObservatoryFocus(foc, 'golden_sheaf', disc, 0.05, true);
  if (foc.justDiscoveredId) break;
}
assert.equal(foc.justDiscoveredId, 'golden_sheaf', 'Steady zoomed gaze must discover constellation');

// 34. Пасека VR: дымарь успокаивает рой и переводит в фазу вытягивания сот
let apSt = { phase: 'smoke', calm: 0, frameLift: 0, completed: false };
for (let i = 0; i < 40; i++) {
  apSt = stepApiarySmokerLogic(apSt, { smoking: true, pullFrame: false, dt: 0.05 });
}
assert.equal(apSt.phase, 'pull', 'Full smoker calm must unlock honeycomb frame pull');

// 35. Пасека VR: вытягивание рамки завершает сбор мёда
for (let i = 0; i < 20; i++) {
  apSt = stepApiarySmokerLogic(apSt, { smoking: false, pullFrame: true, dt: 0.05 });
  if (apSt.completed) break;
}
assert.equal(apSt.completed, true, 'Pulling honeycomb frame to top must complete honey harvest');

// 36..40. Пакет 4 (v6.4.0): VR-барабаны двумя палочками и VR-кабина трактора/комбайна
const pack4Src = readFileSync(path.join(root, 'js/systems/VRVehiclesAndDrumsPack4.js'), 'utf8')
  .replace(/from\s+['"]three['"]/g, `from '${coreDataUrl}'`);
const pack4Mod = await import(`data:text/javascript;base64,${Buffer.from(pack4Src).toString('base64')}`);
const { stepDrumStickRecoil, mapDrumDirectionToPiece, computeSpeedometerNeedleRad, computeThrottleLeverAngle, VRDrumKitRig } = pack4Mod;

// 36. Отскок барабанной палочки: отрицательный pitch при ударе и возврат к 0
const hitMid = stepDrumStickRecoil(0.6, 0.016);
assert.ok(hitMid.pitchRad < -0.5, 'Drumstick strike must swing downward');
let stStick = { t: 1.0, pitchRad: 0 };
for (let i = 0; i < 20; i++) stStick = stepDrumStickRecoil(stStick.t, 0.02);
assert.equal(stStick.t, 0, 'Drumstick must settle back to 0');

// 37. Выбор барабана по направлению взгляда/стика
assert.equal(mapDrumDirectionToPiece(-0.7, true), 'hat');
assert.equal(mapDrumDirectionToPiece(0.7, true), 'crash');
assert.equal(mapDrumDirectionToPiece(0.7, false), 'tom');
assert.equal(mapDrumDirectionToPiece(0.0, false), 'snare');

// 38. Аналоговая стрелка 3D-спидометра вращается по часовой стрелке с ростом скорости
assert.ok(computeSpeedometerNeedleRad(0) > computeSpeedometerNeedleRad(1.0) + 3.0);

// 39. 3D-рычаг газа наклоняется вперёд при газе и в круиз-контроле
assert.ok(computeThrottleLeverAngle(1.0, false) > computeThrottleLeverAngle(0, false) + 0.5);
assert.ok(computeThrottleLeverAngle(0, true) > computeThrottleLeverAngle(0, false) + 0.5);

// 40. VRDrumKitRig активирует левую палочку для snare/hat и правую для crash/tom
const drumRig = new VRDrumKitRig(null);
drumRig.triggerStrike('hat');
assert.equal(drumRig._leftStrike, 1.0);
drumRig.triggerStrike('crash');
assert.equal(drumRig._rightStrike, 1.0);

console.log('ALL VR UNIT TESTS PASSED (40/40)!');
