import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import { DOLLY_STEP, FLY_SPEED, FLY_TAU, FOV_MAX, FOV_MIN, FreeCamera, MAX_PITCH, NEAR, NO_INPUT, ROOM_BOX, fovOf, type FreeInput } from '../src/presentation/FreeCamera';
import { ROOM } from '../src/presentation/Environment';
import { HAMMER_X, STRIKE_Y } from '../src/presentation/ActionLayout';
import type { CameraState } from '../src/presentation/CinematicCamera';
import { FLY_KEYS, FREE_TOGGLE_CODES, FreeCamInput, freeKeyAction, isFreeToggleRepeat } from '../src/ui/FreeCamInput';
import { CAMS, LIVE_CAMERA_KEYS } from '../src/ui/LivePanel';

/** a shot as the director might give it: off to the treble side, looking down at the keys, rolled a little */
const ENTRY: CameraState = {
  position: new THREE.Vector3(0.6, 0.35, 0.9),
  target: new THREE.Vector3(0.1, 0.02, -0.05),
  focalLength: 52,
  fstop: 5.6,
  focus: 1.05,
  roll: -0.012,
};

const fresh = () => {
  const c = new FreeCamera();
  c.enter(ENTRY);
  return c;
};
const input = (o: Partial<FreeInput>): FreeInput => ({ ...NO_INPUT, move: { x: 0, y: 0, z: 0 }, ...o });
const W = input({ move: { x: 0, y: 0, z: 1 } });
const run = (c: FreeCamera, seconds: number, fps: number, inp: FreeInput) => {
  const n = Math.round(seconds * fps);
  for (let i = 0; i < n; i++) c.update(1 / fps, inp);
};
const dir = (s: CameraState) => s.target.clone().sub(s.position).normalize();

describe('free camera', () => {
  test('entering takes over the camera exactly: position, direction, lens, focus, stop and roll', () => {
    const s = fresh().state();
    expect(s.position.distanceTo(ENTRY.position)).toBeLessThan(1e-9);
    expect(dir(s).distanceTo(dir(ENTRY))).toBeLessThan(1e-9);
    expect(s.focalLength).toBe(ENTRY.focalLength);
    expect(s.fstop).toBe(ENTRY.fstop);
    expect(s.focus).toBe(ENTRY.focus);
    expect(s.roll).toBe(ENTRY.roll);
    // the target sits at the focus distance (focus = |target - position|)
    expect(s.target.distanceTo(s.position)).toBeCloseTo(ENTRY.focus, 9);
  });

  test('a frame with no input leaves the pose exactly where it is', () => {
    const c = fresh();
    const before = c.state();
    expect(c.update(1 / 60, NO_INPUT)).toBe(false);
    expect(c.state()).toEqual(before);
  });

  test('flying eases in and out (tau 0.10 s, 0.6 m/s, Shift x3) with no overshoot', () => {
    const c = fresh();
    run(c, FLY_TAU, 240, W);
    // one time constant: about 63% of the speed asked for
    expect(c.velocity.length()).toBeCloseTo(FLY_SPEED * (1 - Math.exp(-1)), 3);
    run(c, 1, 240, W);
    expect(c.velocity.length()).toBeCloseTo(FLY_SPEED, 3);
    // let go: the speed falls away smoothly and never reverses
    const fwd = dir(c.state());
    let last = c.velocity.length();
    for (let i = 0; i < 240; i++) {
      c.update(1 / 240, NO_INPUT);
      expect(c.velocity.length()).toBeLessThanOrEqual(last + 1e-12);
      expect(c.velocity.dot(fwd)).toBeGreaterThanOrEqual(0);
      last = c.velocity.length();
    }
    expect(last).toBeLessThan(1e-3);
    const fast = fresh();
    run(fast, 0.7, 120, input({ move: { x: 0, y: 0, z: 1 }, fast: true }));
    expect(fast.velocity.length()).toBeCloseTo(FLY_SPEED * 3 * (1 - Math.exp(-0.7 / FLY_TAU)), 6);
  });

  test('frame-rate independent: 30 and 144 fps cover the same ground, starting and stopping', () => {
    const a = fresh();
    const b = fresh();
    run(a, 1, 30, W);
    run(b, 1, 144, W);
    expect(a.position.distanceTo(b.position)).toBeLessThan(1e-6);
    run(a, 0.5, 30, NO_INPUT);
    run(b, 0.5, 144, NO_INPUT);
    expect(a.position.distanceTo(b.position)).toBeLessThan(1e-6);
  });

  test('A D Q E: right, left, world down and up', () => {
    const c = fresh();
    const p0 = c.position;
    run(c, 1, 60, input({ move: { x: 0, y: 1, z: 0 } }));
    expect(c.position.y - p0.y).toBeGreaterThan(0.4);
    expect(Math.abs(c.position.x - p0.x) + Math.abs(c.position.z - p0.z)).toBeLessThan(1e-9);
    const d = fresh();
    run(d, 1, 60, input({ move: { x: 1, y: 0, z: 0 } }));
    const right = d.position.sub(p0);
    // to the right of the view, level
    expect(right.y).toBeCloseTo(0, 9);
    expect(right.clone().cross(dir(ENTRY)).y).toBeGreaterThan(0);
  });

  test('look is 1:1 and pitch stops at +-89 degrees without overshoot', () => {
    const c = fresh();
    const yaw0 = c.yaw;
    c.update(1 / 60, input({ yaw: 0.1 }));
    expect(c.yaw - yaw0).toBeCloseTo(0.1, 12);
    c.update(1 / 60, input({ pitch: 10 }));
    expect(c.pitch).toBe(MAX_PITCH);
    c.update(1 / 60, input({ pitch: -20 }));
    expect(c.pitch).toBe(-MAX_PITCH);
    expect(Number.isFinite(c.state().target.x)).toBe(true);
  });

  test('wheel and pinch: a notch moves about 8 cm along the view, eased over 0.12 s', () => {
    const c = fresh();
    const p0 = c.position;
    c.update(1 / 60, input({ dolly: DOLLY_STEP }));
    const first = c.position.distanceTo(p0);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(DOLLY_STEP * 0.3);
    run(c, 2, 60, NO_INPUT);
    expect(c.position.distanceTo(p0)).toBeCloseTo(DOLLY_STEP, 6);
    expect(c.position.sub(p0).normalize().distanceTo(dir(ENTRY))).toBeLessThan(1e-9);
    expect(c.moving).toBe(false);
  });

  test('pan moves in the view plane, 1:1', () => {
    const c = fresh();
    const p0 = c.position;
    c.update(1 / 60, input({ panX: 0.05, panY: 0.02 }));
    const d = c.position.sub(p0);
    expect(d.length()).toBeCloseTo(Math.hypot(0.05, 0.02), 9);
    expect(Math.abs(d.dot(dir(ENTRY)))).toBeLessThan(1e-9);
  });

  test('stays in the room (inset by the near plane), but flies inside the piano', () => {
    expect(ROOM_BOX.min.y).toBeCloseTo(ROOM.minY + NEAR, 9);
    expect(ROOM_BOX.min.z).toBeCloseTo(ROOM.minZ + NEAR, 9);
    for (const m of [
      { x: 0, y: 0, z: 1 },
      { x: 0, y: 0, z: -1 },
      { x: 1, y: 0, z: 0 },
      { x: -1, y: 0, z: 0 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: -1, z: 0 },
    ]) {
      const c = fresh();
      run(c, 20, 60, input({ move: m, fast: true }));
      const p = c.position;
      const b = c.bounds;
      expect(p.x).toBeGreaterThanOrEqual(b.min.x);
      expect(p.y).toBeGreaterThanOrEqual(b.min.y);
      expect(p.z).toBeGreaterThanOrEqual(b.min.z);
      expect(p.x).toBeLessThanOrEqual(b.max.x);
      expect(p.y).toBeLessThanOrEqual(b.max.y);
      expect(p.z).toBeLessThanOrEqual(b.max.z);
      // reaching a wall stops the flight into it
      expect(c.velocity.length()).toBeLessThan(FLY_SPEED * 3);
    }
    // in among the hammers, a few centimetres in front of the strings
    const c = new FreeCamera();
    const inside = new THREE.Vector3(HAMMER_X[44], STRIKE_Y, -0.29);
    c.enter({ ...ENTRY, position: inside, target: inside.clone().add(new THREE.Vector3(0, 0, -1)) });
    c.update(1 / 60, NO_INPUT);
    expect(c.position.distanceTo(inside)).toBe(0);
  });

  test('stop() zeros residual flight velocity and dolly, and leaves the pose where it is', () => {
    const c = fresh();
    run(c, 0.4, 60, input({ move: { x: 0, y: 0, z: 1 }, dolly: 0.08, fast: true }));
    expect(c.moving).toBe(true);
    const before = c.state();
    c.stop();
    expect(c.moving).toBe(false);
    expect(c.velocity.length()).toBe(0);
    expect(c.state()).toEqual(before);
  });

  test('R resets to the entry pose, wherever it has flown', () => {
    const c = fresh();
    run(c, 1, 60, input({ move: { x: 1, y: 1, z: 1 }, yaw: 0.01, pitch: 0.01, dolly: 0.01 }));
    c.zoom(1, 16 / 9);
    c.reset();
    expect(c.state()).toEqual(fresh().state());
    expect(c.moving).toBe(false);
  });

  test('- and = narrow and widen the lens within 15-75 degrees', () => {
    const c = fresh();
    for (let i = 0; i < 30; i++) c.zoom(1, 16 / 9);
    expect(fovOf(c.state().focalLength, 16 / 9)).toBeCloseTo(FOV_MAX, 6);
    for (let i = 0; i < 30; i++) c.zoom(-1, 16 / 9);
    expect(fovOf(c.state().focalLength, 16 / 9)).toBeCloseTo(FOV_MIN, 6);
  });

  test('previous() is the pose the last update started from (for motion blur); bad input never poisons the pose', () => {
    const c = fresh();
    const before = c.state();
    c.update(1 / 60, input({ yaw: 0.2 }));
    expect(c.previous()).toEqual(before);
    const now = c.state();
    c.update(NaN, input({ yaw: NaN, pitch: Infinity, panX: NaN, dolly: -Infinity, move: { x: NaN, y: 0, z: 0 } }));
    expect(c.state()).toEqual(now);
  });
});

describe('free camera input', () => {
  test('keys are matched by physical key (code), so any layout flies', () => {
    for (const code of Object.keys(FLY_KEYS)) expect(freeKeyAction(code)).toBe('fly');
    expect(freeKeyAction('KeyR')).toBe('reset');
    expect(freeKeyAction('KeyF')).toBe('exit');
    expect(freeKeyAction('Minus')).toBe('narrow');
    expect(freeKeyAction('Equal')).toBe('widen');
    // characters (Latin or Hebrew) are not codes: the same keys on a Hebrew layout still send KeyW etc.
    for (const key of ['w', 'W', '\u05e9', '\u05d3', 'r', 'f']) expect(freeKeyAction(key)).toBeNull();
    // everything else is left to the usual shortcuts
    for (const code of ['Space', 'ArrowLeft', 'Digit1', 'KeyO', 'KeyI', 'KeyM', 'KeyK', 'BracketLeft', 'Escape']) expect(freeKeyAction(code)).toBeNull();
  });

  test('held keys fly; Shift is fast; nothing is captured while the free camera is off', () => {
    const inp = new FreeCamInput();
    expect(inp.keyDown('KeyW', false)).toBeNull();
    inp.active = true;
    expect(inp.keyDown('KeyW', false)).toBe('fly');
    expect(inp.keyDown('KeyD', true)).toBe('fly');
    const f = inp.consume();
    expect(f.move).toEqual({ x: 1, y: 0, z: 1 });
    expect(f.fast).toBe(true);
    inp.keyUp('KeyW', true);
    expect(inp.consume().move).toEqual({ x: 1, y: 0, z: 0 });
    inp.keyUp('ShiftLeft');
    expect(inp.consume().fast).toBe(false);
    inp.keyUp('KeyD');
    expect(inp.consume().move).toEqual({ x: 0, y: 0, z: 0 });
  });

  test('held keys are let go on window blur and when the tab is hidden', () => {
    const g = globalThis as unknown as Record<string, unknown>;
    const saved = { window: g.window, document: g.document };
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    g.window = win;
    g.document = doc;
    try {
      const inp = new FreeCamInput();
      inp.attach(new EventTarget() as unknown as HTMLElement);
      inp.active = true;
      const hold = () => {
        inp.keyDown('KeyW', false);
        inp.keyDown('KeyQ', false);
        expect(inp.heldKeys.length).toBe(2);
      };
      hold();
      win.dispatchEvent(new Event('blur'));
      expect(inp.heldKeys).toEqual([]);
      expect(inp.consume().move).toEqual({ x: 0, y: 0, z: 0 });
      hold();
      doc.visibilityState = 'hidden';
      doc.dispatchEvent(new Event('visibilitychange'));
      expect(inp.heldKeys).toEqual([]);
      // keyup by physical key
      doc.visibilityState = 'visible';
      hold();
      win.dispatchEvent(Object.assign(new Event('keyup'), { code: 'KeyW', shiftKey: false }));
      expect(inp.heldKeys).toEqual(['KeyQ']);
    } finally {
      g.window = saved.window;
      g.document = saved.document;
    }
  });

  test('playing live (deferred in v1): no Free button and no 5 key', () => {
    expect(CAMS.map(([m]) => m as string)).not.toContain('free');
    expect(LIVE_CAMERA_KEYS.Digit5).toBeUndefined();
    expect(Object.values(LIVE_CAMERA_KEYS)).not.toContain('free');
  });

  test('fly keys still down when free mode ends are swallowed until keyup (A, D, S must not fire shortcuts)', () => {
    const inp = new FreeCamInput();
    inp.active = true;
    expect(inp.keyDown('KeyS', false)).toBe('fly');
    expect(inp.keyDown('KeyA', false)).toBe('fly');
    inp.suppressHeld();
    expect(inp.heldKeys).toEqual([]);
    expect(inp.consume().move).toEqual({ x: 0, y: 0, z: 0 });
    expect(inp.isSuppressed('KeyS')).toBe(true);
    expect(inp.isSuppressed('KeyA')).toBe(true);
    expect(inp.isSuppressed('KeyD')).toBe(false);
    // after leaving, input is inactive: a repeat of S is not a fly and stays suppressed
    inp.active = false;
    expect(inp.keyDown('KeyS', false)).toBeNull();
    expect(inp.isSuppressed('KeyS')).toBe(true);
    inp.keyUp('KeyS');
    expect(inp.isSuppressed('KeyS')).toBe(false);
    expect(inp.isSuppressed('KeyA')).toBe(true);
    inp.keyUp('KeyA');
    expect(inp.suppressedKeys).toEqual([]);
    // a fresh S after keyup is a normal key again
    expect(inp.isSuppressed('KeyS')).toBe(false);
  });

  test('a held F or 5 auto-repeats and must not toggle; WASD repeats as usual', () => {
    expect([...FREE_TOGGLE_CODES].sort()).toEqual(['Digit5', 'KeyF', 'Numpad5']);
    for (const code of FREE_TOGGLE_CODES) {
      expect(isFreeToggleRepeat({ code, repeat: true })).toBe(true);
      expect(isFreeToggleRepeat({ code, repeat: false })).toBe(false);
    }
    // movement, reset, lens, and 1–4: a held key is not a free-mode flicker
    for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyR', 'Digit1', 'Digit2', 'Digit3', 'Digit4']) {
      expect(isFreeToggleRepeat({ code, repeat: true })).toBe(false);
    }
    const inp = new FreeCamInput();
    inp.active = true;
    expect(inp.keyDown('KeyW', false)).toBe('fly');
    expect(inp.keyDown('KeyW', false)).toBe('fly'); // a repeat of W stays a fly, not ignored
    expect(inp.consume().move.z).toBe(1);
  });
});
