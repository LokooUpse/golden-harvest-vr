// Система подключения геймпада/джойстика для VR (v6.0.0)
// Поддерживает Bluetooth Xbox / PlayStation / Android / VR-контроллеры через Gamepad API:
// - Левый стик: плавное движение относительно взгляда
// - Правый стик: 3D-управление рукой и косой (X/Y) + вращение предмета в 360° (при удержании LB)
// - Крестовина ↑/↓: вытянуть / приблизить 3D-руку по глубине (Z-ось 6DoF!)
// - Крестовина ←/→: резкий поворот на 30° (Snap-Turn)
// - RB: захват / бросок любого 3D-предмета (удержание или короткий тап)
// - RT: использовать предмет / силовой взмах косой / удержание триммера
// - LB: короткое нажатие — смена инструмента; удержание + правый стик — осмотр предмета в 360°
// - LT: прицеливание и телепорт по отпусканию
// - A: действие / захват по взгляду | B: 3D-меню | X: быстрый апгрейд | Y: центр камеры | Start: Телепорт/Пешком

const STICK_DEADZONE = 0.14;
const SWING_SPEED_TRIGGER = 2.35; // скорость правого стика (ед/с), при которой засчитывается реальный взмах косой
const SWING_COOLDOWN_SEC = 0.24;

function applyRadialDeadzone(x, y, dz = STICK_DEADZONE) {
  const len = Math.hypot(x, y);
  if (len <= dz) return { x: 0, y: 0, mag: 0 };
  const scaled = Math.min(1, (len - dz) / (1 - dz));
  return { x: (x / len) * scaled, y: (y / len) * scaled, mag: scaled };
}

function isBtnPressed(buttons, idx) {
  const b = buttons?.[idx];
  if (!b) return false;
  return typeof b === 'object' ? Boolean(b.pressed || (b.value ?? 0) > 0.45) : Boolean(b);
}

function getBtnValue(buttons, idx) {
  const b = buttons?.[idx];
  if (!b) return 0;
  return typeof b === 'object' ? (b.value ?? (b.pressed ? 1 : 0)) : (b ? 1 : 0);
}

/**
 * Чистая функция опроса состояния геймпада (легко тестируется в Node).
 * Вычисляет движение, положение 6DoF-руки/косы, вытягивание по Z, скорость взмаха и нажатия кнопок.
 */
export function sampleGamepadSnapshot(gp, prev = {}, dt = 0.016) {
  const safeDt = Math.max(0.004, Math.min(0.10, dt || 0.016));
  const axes = gp?.axes || [];
  const buttons = gp?.buttons || [];

  const left = applyRadialDeadzone(axes[0] || 0, axes[1] || 0, STICK_DEADZONE);
  const right = applyRadialDeadzone(axes[2] || 0, axes[3] || 0, 0.10);

  // Плавное отслеживание скорости взмаха правого стика (реальное кошение косой и сила броска!)
  const prevRX = prev.rightX ?? 0;
  const prevRY = prev.rightY ?? 0;
  const vx = (right.x - prevRX) / safeDt;
  const vy = (right.y - prevRY) / safeDt;
  const rawSwingSpeed = Math.hypot(vx, vy * 0.65);
  const swingSpeed = (prev.swingSpeed ?? 0) * 0.45 + rawSwingSpeed * 0.55;

  let swingCooldown = Math.max(0, (prev.swingCooldown ?? 0) - safeDt);
  let swingTriggered = false;
  let swingDir = prev.swingDir ?? 1;

  if (Math.abs(vx) > 0.35) {
    swingDir = vx > 0 ? 1 : -1;
  }
  if (swingSpeed >= SWING_SPEED_TRIGGER && swingCooldown <= 0 && Math.abs(right.x - prevRX) > 0.04) {
    swingTriggered = true;
    swingCooldown = SWING_COOLDOWN_SEC;
  }

  const curBtns = {
    a: isBtnPressed(buttons, 0),
    b: isBtnPressed(buttons, 1),
    x: isBtnPressed(buttons, 2),
    y: isBtnPressed(buttons, 3),
    lb: isBtnPressed(buttons, 4),
    rb: isBtnPressed(buttons, 5),
    lt: getBtnValue(buttons, 6) > 0.35,
    rt: getBtnValue(buttons, 7) > 0.35,
    start: isBtnPressed(buttons, 9),
    r3: isBtnPressed(buttons, 11),
    dpadUp: isBtnPressed(buttons, 12),
    dpadDown: isBtnPressed(buttons, 13),
    dpadLeft: isBtnPressed(buttons, 14),
    dpadRight: isBtnPressed(buttons, 15)
  };
  const prevBtns = prev.buttons || {};

  const justPressed = {};
  const justReleased = {};
  for (const k of Object.keys(curBtns)) {
    justPressed[k] = Boolean(curBtns[k] && !prevBtns[k]);
    justReleased[k] = Boolean(!curBtns[k] && prevBtns[k]);
  }

  // Длительность удержания LB и RB (для различения короткого тапа и удержания)
  const lbHoldSec = curBtns.lb ? (prev.lbHoldSec ?? 0) + safeDt : 0;
  const rbHoldSec = curBtns.rb ? (prev.rbHoldSec ?? 0) + safeDt : 0;
  const prevLbHoldSec = prev.lbHoldSec ?? 0;
  const prevRbHoldSec = prev.rbHoldSec ?? 0;

  // Ось вытягивания руки вперёд/назад (+1 вперёд, -1 к себе)
  const reachAxis = (curBtns.dpadUp ? 1 : 0) - (curBtns.dpadDown ? 1 : 0);

  return {
    connected: true,
    id: gp?.id || 'Gamepad',
    moveRight: left.x,
    moveForward: -left.y || 0, // стик вверх (-1) = вперёд (+1)
    handX: right.x,
    handY: -right.y || 0,
    reachAxis,
    handActive: right.mag > 0.05 || swingSpeed > 0.6 || curBtns.rt || curBtns.rb || reachAxis !== 0,
    swingSpeed,
    swingDir,
    swingTriggered,
    buttons: curBtns,
    justPressed,
    justReleased,
    lbHoldSec,
    rbHoldSec,
    prevLbHoldSec,
    prevRbHoldSec,
    nextState: {
      rightX: right.x,
      rightY: right.y,
      swingSpeed,
      swingDir,
      swingCooldown,
      lbHoldSec,
      rbHoldSec,
      buttons: curBtns
    }
  };
}

export class VRGamepadSystem {
  constructor({ onConnect = null, onDisconnect = null } = {}) {
    this.onConnect = onConnect;
    this.onDisconnect = onDisconnect;
    this.connected = false;
    this.gamepadIndex = -1;
    this.gamepadName = '';
    this._prevState = {};
    this._bound = false;
    this._lastRumbleAt = 0;

    this._onConnected = (e) => {
      if (!e?.gamepad) return;
      this.gamepadIndex = e.gamepad.index;
      this.gamepadName = String(e.gamepad.id || 'Геймпад').slice(0, 32);
      this.connected = true;
      this._prevState = {};
      this.onConnect?.(this.gamepadName);
    };
    this._onDisconnected = (e) => {
      if (e?.gamepad && e.gamepad.index === this.gamepadIndex) {
        const oldName = this.gamepadName;
        this.connected = false;
        this.gamepadIndex = -1;
        this.gamepadName = '';
        this._prevState = {};
        this.onDisconnect?.(oldName);
      }
    };
  }

  attach() {
    if (this._bound || typeof window === 'undefined') return;
    window.addEventListener('gamepadconnected', this._onConnected);
    window.addEventListener('gamepaddisconnected', this._onDisconnected);
    this._bound = true;
  }

  detach() {
    if (!this._bound || typeof window === 'undefined') return;
    window.removeEventListener('gamepadconnected', this._onConnected);
    window.removeEventListener('gamepaddisconnected', this._onDisconnected);
    this._bound = false;
  }

  _findActiveGamepad() {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return null;
    const pads = navigator.getGamepads();
    if (!pads) return null;
    if (this.gamepadIndex >= 0 && pads[this.gamepadIndex]?.connected) {
      return pads[this.gamepadIndex];
    }
    for (let i = 0; i < pads.length; i++) {
      if (pads[i] && pads[i].connected) {
        if (!this.connected) {
          this.gamepadIndex = i;
          this.gamepadName = String(pads[i].id || 'Геймпад').slice(0, 32);
          this.connected = true;
          this.onConnect?.(this.gamepadName);
        }
        return pads[i];
      }
    }
    if (this.connected) {
      this.connected = false;
      this.gamepadIndex = -1;
      this._prevState = {};
    }
    return null;
  }

  poll(dt = 0.016) {
    const gp = this._findActiveGamepad();
    if (!gp) return null;
    const snap = sampleGamepadSnapshot(gp, this._prevState, dt);
    this._prevState = snap.nextState;
    return snap;
  }

  /**
   * Тактильная отдача (вибрация геймпада dual-rumble + резервная вибрация телефона)
   */
  rumble(intensity = 0.5, durationMs = 75) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - this._lastRumbleAt < 45) return;
    this._lastRumbleAt = now;
    const mag = Math.max(0.08, Math.min(1.0, intensity));
    const dur = Math.max(25, Math.min(260, Math.round(durationMs)));
    const gp = this._findActiveGamepad();
    try {
      const act = gp?.vibrationActuator;
      if (act && typeof act.playEffect === 'function') {
        act.playEffect(act.type || 'dual-rumble', {
          startDelay: 0,
          duration: dur,
          weakMagnitude: mag,
          strongMagnitude: mag * 0.78
        }).catch?.(() => {});
        return;
      }
    } catch (_) {}
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(Math.round(dur * (0.45 + mag * 0.55)));
      }
    } catch (_) {}
  }
}
