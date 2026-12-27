import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// Загружаем реальный vendor/three/three.core.js как ESM (без изменения package.json)
const root = process.cwd();
const coreSrc = readFileSync(path.join(root, 'vendor/three/three.core.js'), 'utf8');
const coreDataUrl = `data:text/javascript;base64,${Buffer.from(coreSrc).toString('base64')}`;

const vrSrc = readFileSync(path.join(root, 'js/systems/CardboardVRSystem.js'), 'utf8')
  .replace(/from\s+['"]three['"]/g, `from '${coreDataUrl}'`);
const vrMod = await import(`data:text/javascript;base64,${Buffer.from(vrSrc).toString('base64')}`);

const { computeGyroEuler, normalizeAngleDelta, computeEyeViewports, computeNextVrDpr, stabilizeGyroStep, CardboardVRSystem, IPD_PRESETS_MM, LENS_FIT_PRESETS, VR_STATION_LABELS } = vrMod;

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

console.log('ALL VR UNIT TESTS PASSED (10/10)!');
