// The free camera: the viewer flies it. Unlike every other view it is not a
// function of the performance time: it is state, advanced by the frame's
// wall-clock dt and the viewer's input, and read back as an ordinary
// CameraState (so the post pipeline, the lens and export see nothing new).
// It starts from whatever was on screen, so entering it never cuts.
//
// Feel (Designer, addendum A7): look is 1:1 with the drag, undamped; flying
// eases its velocity in and out (first order, tau 0.10 s, integrated exactly
// so 30 and 144 fps cover the same ground); the wheel and pinch move in
// notches of about 8 cm, eased over 0.12 s. Pitch stops at +-89 degrees.
import * as THREE from 'three';
import { clamp } from '../core/math';
import { ROOM } from './Environment';
import type { CameraState } from './CinematicCamera';

/** base flying speed (m/s); Shift flies FAST times faster */
export const FLY_SPEED = 0.6;
export const FAST = 3;
/** velocity smoothing (s) */
export const FLY_TAU = 0.1;
/** wheel and pinch: one notch (m), eased over DOLLY_TAU (s) */
export const DOLLY_STEP = 0.08;
export const DOLLY_TAU = 0.12;
export const MAX_PITCH = (89 * Math.PI) / 180;
/** the -/= keys keep the vertical field of view within these (degrees) */
export const FOV_MIN = 15;
export const FOV_MAX = 75;
/** the camera's near plane (SceneRenderer): the camera stays this far inside the walls, floor and ceiling, so it never sees through them */
export const NEAR = 0.02;
const WALL_MARGIN = NEAR;
const FILM_GAUGE = 36; // as SceneRenderer's camera

/** one frame's worth of the viewer's input */
export interface FreeInput {
  /** look: yaw right and pitch up (radians), applied as given */
  yaw: number;
  pitch: number;
  /** fly: -1..1 along the view's right, world up, view forward */
  move: { x: number; y: number; z: number };
  fast: boolean;
  /** pan in the view plane (m), applied as given: right, up */
  panX: number;
  panY: number;
  /** dolly along the view (m, forward positive), eased */
  dolly: number;
}

export const NO_INPUT: FreeInput = { yaw: 0, pitch: 0, move: { x: 0, y: 0, z: 0 }, fast: false, panX: 0, panY: 0, dolly: 0 };

export interface Box {
  min: THREE.Vector3;
  max: THREE.Vector3;
}

export const ROOM_BOX: Box = {
  min: new THREE.Vector3(ROOM.minX + WALL_MARGIN, ROOM.minY + WALL_MARGIN, ROOM.minZ + WALL_MARGIN),
  max: new THREE.Vector3(ROOM.maxX - WALL_MARGIN, ROOM.maxY - WALL_MARGIN, ROOM.maxZ - WALL_MARGIN),
};

interface Pose {
  position: THREE.Vector3;
  yaw: number;
  pitch: number;
  focalLength: number;
  fstop: number;
  focus: number;
  roll: number;
}

/** the view direction for a yaw (0 = looking toward -z, positive turns right) and pitch (positive up) */
export function forwardOf(yaw: number, pitch: number, out = new THREE.Vector3()) {
  const c = Math.cos(pitch);
  return out.set(Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c);
}

/** vertical field of view (degrees) of a focal length on a screen of this aspect, as three.js computes it */
export function fovOf(focalLength: number, aspect: number) {
  const filmHeight = FILM_GAUGE / Math.max(aspect, 1);
  return (2 * Math.atan(filmHeight / 2 / focalLength) * 180) / Math.PI;
}

export function focalOf(fovDeg: number, aspect: number) {
  const filmHeight = FILM_GAUGE / Math.max(aspect, 1);
  return filmHeight / 2 / Math.tan((fovDeg * Math.PI) / 360);
}

export class FreeCamera {
  private pose: Pose = { position: new THREE.Vector3(0, 0.4, 1.2), yaw: 0, pitch: -0.3, focalLength: 35, fstop: 5, focus: 1, roll: 0 };
  private entry: Pose = clonePose(this.pose);
  /** the flying velocity (m/s, world) */
  readonly velocity = new THREE.Vector3();
  /** dolly still to travel (m) */
  private pendingDolly = 0;
  /** the box the camera stays in: the room, grown to hold the entry pose if that was outside it */
  private box: Box = { min: ROOM_BOX.min.clone(), max: ROOM_BOX.max.clone() };
  /** the pose committed by the previous update (motion blur's shutter-open camera) */
  private prev: Pose = clonePose(this.pose);

  /** take over from a camera state (what was on screen): the same position, direction, lens and roll */
  enter(s: CameraState) {
    const dir = s.target.clone().sub(s.position);
    if (dir.lengthSq() < 1e-12) dir.set(0, 0, -1);
    dir.normalize();
    this.pose = {
      position: s.position.clone(),
      yaw: Math.atan2(dir.x, -dir.z),
      pitch: clamp(Math.asin(clamp(dir.y, -1, 1)), -MAX_PITCH, MAX_PITCH),
      focalLength: s.focalLength,
      fstop: s.fstop,
      focus: s.focus,
      roll: s.roll,
    };
    this.box = { min: ROOM_BOX.min.clone().min(s.position), max: ROOM_BOX.max.clone().max(s.position) };
    this.entry = clonePose(this.pose);
    this.prev = clonePose(this.pose);
    this.stop();
  }

  /** back to the pose free mode was entered from */
  reset() {
    this.pose = clonePose(this.entry);
    this.prev = clonePose(this.entry);
    this.stop();
  }

  /** no flying or dolly left over */
  stop() {
    this.velocity.set(0, 0, 0);
    this.pendingDolly = 0;
  }

  /** narrow (dir < 0) or widen the field of view by `deg`, within FOV_MIN..FOV_MAX */
  zoom(dir: 1 | -1, aspect: number, deg = 5) {
    const fov = clamp(fovOf(this.pose.focalLength, aspect) + dir * deg, FOV_MIN, FOV_MAX);
    this.pose.focalLength = focalOf(fov, aspect);
  }

  /**
   * Advance by dt (s) with this frame's input. True when the camera moved
   * (or is still easing), so the frame needs drawing.
   */
  update(dt: number, input: FreeInput = NO_INPUT): boolean {
    this.prev = clonePose(this.pose);
    if (!Number.isFinite(dt) || dt < 0) dt = 0;
    input = finiteInput(input);
    const p = this.pose;
    const before = p.position.clone();
    const turned = input.yaw !== 0 || input.pitch !== 0;
    p.yaw = wrap(p.yaw + input.yaw);
    p.pitch = clamp(p.pitch + input.pitch, -MAX_PITCH, MAX_PITCH);
    const fwd = forwardOf(p.yaw, p.pitch);
    const right = new THREE.Vector3(Math.cos(p.yaw), 0, Math.sin(p.yaw));
    const up = new THREE.Vector3().crossVectors(right, fwd).normalize();
    // pan: 1:1 with the drag, in the view plane
    p.position.addScaledVector(right, input.panX).addScaledVector(up, input.panY);
    if (dt > 0) {
      // fly: the velocity eases toward the one asked for; the position follows it exactly over dt
      const m = input.move;
      const len = Math.hypot(m.x, m.y, m.z);
      const k = len > 1 ? 1 / len : 1;
      const speed = FLY_SPEED * (input.fast ? FAST : 1);
      const want = new THREE.Vector3()
        .addScaledVector(right, m.x * k * speed)
        .addScaledVector(new THREE.Vector3(0, 1, 0), m.y * k * speed)
        .addScaledVector(fwd, m.z * k * speed);
      const e = Math.exp(-dt / FLY_TAU);
      // x(dt) = want*dt + (v0 - want) * tau * (1 - e)
      p.position.addScaledVector(want, dt).addScaledVector(this.velocity.clone().sub(want), FLY_TAU * (1 - e));
      this.velocity.lerp(want, 1 - e);
      if (this.velocity.lengthSq() < 1e-10 && want.lengthSq() === 0) this.velocity.set(0, 0, 0);
      // dolly: notches queue up and ease out
      this.pendingDolly += input.dolly;
      const d = Math.abs(this.pendingDolly) < 1e-5 ? this.pendingDolly : this.pendingDolly * (1 - Math.exp(-dt / DOLLY_TAU));
      this.pendingDolly -= d;
      p.position.addScaledVector(fwd, d);
    } else this.pendingDolly += input.dolly;
    this.clampToBox();
    // never a non-finite basis: if anything went wrong, stay where the last frame was
    if (![p.position.x, p.position.y, p.position.z, p.yaw, p.pitch].every(Number.isFinite)) {
      this.pose = clonePose(this.prev);
      this.stop();
      return false;
    }
    // a wall stops the flight into it
    if (p.position.x === this.box.min.x || p.position.x === this.box.max.x) this.velocity.x = 0;
    if (p.position.y === this.box.min.y || p.position.y === this.box.max.y) this.velocity.y = 0;
    if (p.position.z === this.box.min.z || p.position.z === this.box.max.z) this.velocity.z = 0;
    return turned || !before.equals(p.position) || this.moving;
  }

  /** still flying or easing a dolly */
  get moving() {
    return this.velocity.lengthSq() > 0 || this.pendingDolly !== 0;
  }

  private clampToBox() {
    this.pose.position.clamp(this.box.min, this.box.max);
  }

  /** the camera as every other view gives it: the target in front at the focus distance (focus = |target - position|) */
  state(): CameraState {
    return stateOf(this.pose);
  }

  /** the pose before the last update, as a camera state */
  previous(): CameraState {
    return stateOf(this.prev);
  }

  /** for tests and the debug readout */
  get yaw() {
    return this.pose.yaw;
  }
  get pitch() {
    return this.pose.pitch;
  }
  get position(): THREE.Vector3 {
    return this.pose.position.clone();
  }
  get bounds(): Box {
    return { min: this.box.min.clone(), max: this.box.max.clone() };
  }
}

function stateOf(p: Pose): CameraState {
  const fwd = forwardOf(p.yaw, p.pitch);
  const d = Number.isFinite(p.focus) && p.focus > 0.01 ? p.focus : 1;
  return {
    position: p.position.clone(),
    target: p.position.clone().addScaledVector(fwd, d),
    focalLength: p.focalLength,
    fstop: p.fstop,
    focus: p.focus,
    roll: p.roll,
  };
}

/** input with anything non-finite dropped (a bad event never poisons the pose) */
function finiteInput(i: FreeInput): FreeInput {
  const f = (x: number) => (Number.isFinite(x) ? x : 0);
  return { yaw: f(i.yaw), pitch: f(i.pitch), move: { x: f(i.move.x), y: f(i.move.y), z: f(i.move.z) }, fast: i.fast, panX: f(i.panX), panY: f(i.panY), dolly: f(i.dolly) };
}

function clonePose(p: Pose): Pose {
  return { ...p, position: p.position.clone() };
}

function wrap(a: number) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}
