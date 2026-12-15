// The human hands: two models (public/assets/human_hand*.glb, tools/process-human-hand.mjs;
// human_hand_euro*.glb, tools/process-human-hand-euro.mjs; WebP, two tiers), one rig; what differs between
// them is a HandModelProfile (HUMAN_1, the default, and HUMAN_2). Described below for the first:
// the human hand, driven by the same HandPose as the robot (HandRig): the pipeline stays the
// single source of truth (the retarget below only reads it), with no animation mixer.
//
// The model: one right hand, 22 joints (Wrist_00, a meta* bone per digit, then
// Base / Middle / End), bones along +X, centimetres, fingers along +Z, the back
// of the hand +Y. A constant reorientation (half a turn about Y) and a scale
// put it in the robot's canonical wrist frame (-Z to the fingertips, +Y the
// back of the hand, +X toward the little finger).
//
// Each driven bone is bound rigidly to the robot's matching segment frame:
// bone = segment · M, where M (constant) takes the bone's own axis to the
// segment's (-Z) and the joint's flexion axis, measured from the model's
// bind pose (the cross product of consecutive bones), to the segment's flexion
// axis. So MCP / PIP / DIP flexion turns each bone about its measured axis,
// abduction (and the thumb's swing and twist) turn the Base bone as the robot
// turns its F*_0 / T_0, the meta* bones stay at bind (but see the reach below), and the palm takes
// pose.rot. pose.forearm is ignored (the model has no forearm).
//
// The model's fingers are shorter than the robot's, so equal joint angles put
// the tips elsewhere. A calibrated constant per digit (the Base bone moved so
// that the tip lands on the robot's at a typical key-contact pose, CONTACT;
// half of it for the thumb, whose root would otherwise jut toward the other
// hand) places the knuckles; then, every frame, each digit is retargeted onto
// the robot's tip (the robot's forward kinematics of the same pose, so the
// planner and the state hash are untouched): its plane of flexion turned
// toward the tip (within TURN_LIMIT of the robot's), the tip segment held at
// the robot's total flexion, the two inner joints solved in closed form, and,
// for a tip beyond the digit's reach (the robot's thumb is longer), the meta
// bone turned about its origin (thumb opposition, up to META_TURN), then, if
// still short, the knuckle slid toward the tip (up to KNUCKLE_SLIDE). The error
// left is measured in tests/humanhand.test.ts.
//
// The left hand is a mirrored clone baked at load (positions, normals and
// tangents' x negated, tangent.w and triangle winding flipped, bones conjugated
// by the mirror, inverse binds recomputed from that bind pose); both hands are
// driven in the right-hand frame, each rotation conjugated by the mirror for the left.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { FINGERS, REST_FINGER_POSES, REST_THUMB_POSE, REST_TIPS, THUMB, fingerFK, thumbBase, thumbFK, type V3 } from '../core/handGeometry';
import { solveFinger, solveThumb } from '../performance/HandIK';
import type { Hand } from '../core/types';
import type { HandPose } from '../performance/HandPoser';
import type { HandView } from './HandView';

/** index, middle, ring, little: the first model's names, in the robot's FINGERS order */
const DIGITS: readonly (readonly [string, string, string, string])[] = [
  ['metaIndex_013', 'IndexBase_014', 'IndexMiddle_015', 'IndexEnd_016'],
  ['metaMiddle_09', 'MiddleBase_010', 'MiddleMiddle_011', 'MiddleEnd_012'],
  ['metaRing_05', 'RingBase_06', 'RingMiddle_07', 'RingEnd_08'],
  ['metaPinky_01', 'PinkyBase_02', 'PinkyMiddle_03', 'PinkyEnd_04'],
];
const THUMB_BONES = ['MetaThumb_017', 'ThumbBase_018', 'ThumbMiddle_019', 'ThumbEnd_020'] as const;

/**
 * Fingertip centres in each End bone's frame (cm), thumb first: measured from
 * the mesh (the farthest vertex skinned to the End bone, along its axis) less
 * about a pad radius, on the bone's axis.
 */
export const TIP_LOCAL: Record<string, [number, number, number]> = {
  ThumbEnd_020: [3.1, 0, 0],
  IndexEnd_016: [1.55, 0, 0],
  MiddleEnd_012: [1.9, 0, 0],
  RingEnd_08: [1.85, 0, 0],
  PinkyEnd_04: [1.2, 0, 0],
};

/**
 * Where a fingertip is, relative to its rest tip, while it is on a key (hand
 * frame, m; thumb first): the mean over the contact phases of the demo pieces
 * (nocturne, études, phrase), each within about 3 mm of these. The per-digit
 * offset is calibrated at this contact pose rather than at rest, because the
 * contact is what must match: there the human tip is on the key; lifted, it
 * may be a few millimetres off the robot's.
 */
export const CONTACT: V3[] = [
  [-0.019, -0.004, 0.0075],
  [-0.0015, -0.012, 0.007],
  [0.002, -0.012, 0.0065],
  [0.001, -0.014, 0.006],
  [0.0125, -0.013, 0.0065],
];

/** the first model's units to metres before tuning; the tuned scale is HumanCalibration.scale */
export const BASE_SCALE = 0.01;
/** how much of the calibrated per-digit remainder moves the Base (knuckle) bone; the rest is left to the retarget */
export const KNUCKLE_SHIFT = [0.5, 1, 1, 1, 1];

const Y = new THREE.Vector3(0, 1, 0);
const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);
/** the model frame → the canonical frame: half a turn about Y */
const F = new THREE.Quaternion().setFromAxisAngle(Y, Math.PI);

/**
 * What differs between human hand models; the rig itself is the same. The
 * model is a right hand; its bones' rest directions and flexion axes are read
 * from the bind pose (calibrate), so only the axis each bone runs along and a
 * lateral fallback (for a joint straight at bind) are given here.
 */
export interface HandModelProfile {
  readonly id: 'human' | 'human2';
  /** public/assets/<name>.glb per tier (handTier): high = 2048² WebP, full mesh; low = 1024² WebP, the ~50% LOD */
  readonly assets: { readonly high: string; readonly low: string };
  /** the wrist bone (the palm's) */
  readonly wrist: string;
  /** thumb: meta, Base, Middle, End */
  readonly thumb: readonly [string, string, string, string];
  /** index, middle, ring, little: meta, Base, Middle, End */
  readonly digits: readonly (readonly [string, string, string, string])[];
  /** fingertip centres in each End bone's frame (model units) */
  readonly tipLocal: Readonly<Record<string, readonly [number, number, number]>>;
  /** model units to metres, before tuning */
  readonly baseScale: number;
  /** the model frame → the robot's canonical frame (its own mirror in X: the left hand uses it unchanged) */
  readonly turn: THREE.Quaternion;
  /** the axis each bone runs along, in its own frame */
  readonly boneAxis: THREE.Vector3;
  /** model space, the flexion axis of a joint straight at bind (the cross product of the bones' directions as they flex) */
  readonly lateralAxis: THREE.Vector3;
  /** forearm bones (above the wrist), held at bind: they follow the palm rigidly */
  readonly forearm: readonly string[];
  /**
   * a forearm bone, the wrist bone's parent, driven by pose.forearm as the robot's
   * Forearm is (it pivots about the wrist and trails toward the elbow); the wrist
   * bone is counter-turned so the hand still follows the palm exactly
   */
  readonly forearmBone?: string;
  /** the asset is a left hand: mirrored (mirrorModel) into the right-hand template at load */
  readonly leftSource?: boolean;
  /** per digit, how much of the calibrated remainder moves the Base (knuckle) bone (KNUCKLE_SHIFT for the first model) */
  readonly knuckleShift: readonly number[];
}

/** "First Person Hand - VR Ready": centimetres, bones along +X, fingers along +Z, the thumb at +X */
export const HUMAN_1: HandModelProfile = {
  id: 'human',
  assets: { high: 'human_hand', low: 'human_hand_low' },
  wrist: 'Wrist_00',
  thumb: THUMB_BONES,
  digits: DIGITS,
  tipLocal: TIP_LOCAL,
  baseScale: BASE_SCALE,
  turn: F,
  boneAxis: X,
  lateralAxis: X,
  forearm: [],
  knuckleShift: KNUCKLE_SHIFT,
};

/**
 * Human 2: HQ's "Euro" hand and forearm (tools/process-human-hand-euro.mjs): a
 * left hand, mirrored into the right-hand template at load (leftSource), metres,
 * in the canonical frame (fingers -Z, the back of the hand +Y), bones along +Y.
 * Its fingers have no metacarpal bones: the tool adds a weightless meta joint per
 * digit at the wrist's origin; its thumb's A bone is the metacarpal (the Base,
 * driven as the robot's T_0). The forearm bone is driven by pose.forearm. A
 * bending finger's bones turn about model -X.
 */
export const HUMAN_2: HandModelProfile = {
  id: 'human2',
  assets: { high: 'human_hand_euro', low: 'human_hand_euro_low' },
  wrist: 'L_Wrist_02',
  thumb: ['L_Meta_Thumb', 'L_Finger_Thumb_A_00', 'L_Finger_Thumb_B_015', 'L_Finger_Thumb_C_016'],
  digits: [
    ['L_Meta_Index', 'L_Finger_Index_A_03', 'L_Finger_Index_B_04', 'L_Finger_Index_C_05'],
    ['L_Meta_Middle', 'L_Finger_Middle_A_06', 'L_Finger_Middle_B_07', 'L_Finger_Middle_C_08'],
    ['L_Meta_Ring', 'L_Finger_Ring_A_012', 'L_Finger_Ring_B_013', 'L_Finger_Ring_C_014'],
    ['L_Meta_Pinky', 'L_Finger_Pinky_A_09', 'L_Finger_Pinky_B_010', 'L_Finger_Pinky_C_011'],
  ],
  // the farthest vertex skinned (mostly) to each C bone, along +Y (thumb 29.3,
  // index 24.8, middle 27.2, ring 25.1, little 22.1 mm), less the pad's half thickness there
  // (7.0 / 7.0 / 7.0 / 6.0 / 7.5 mm before the bake's girth x0.95: 6.65 / 6.65 / 6.65 / 5.7 / 7.125 mm now)
  tipLocal: {
    L_Finger_Thumb_C_016: [0, 0.0222, 0],
    L_Finger_Index_C_05: [0, 0.0182, 0],
    L_Finger_Middle_C_08: [0, 0.0206, 0],
    L_Finger_Ring_C_014: [0, 0.0185, 0],
    L_Finger_Pinky_C_011: [0, 0.0164, 0],
  },
  baseScale: 1,
  turn: new THREE.Quaternion(),
  boneAxis: Y,
  lateralAxis: new THREE.Vector3(-1, 0, 0),
  forearm: [],
  forearmBone: 'L_Forearm_01',
  leftSource: true,
  // the thumb's share of its remainder: 0.65 keeps the nocturne thumb within 1.6 mm of its key and
  // the Raindrop close-hand clearance at 5.2 mm (0.75: 1.5 mm but 4.0 mm; see tests/humanhand.test.ts)
  knuckleShift: [0.65, 1, 1, 1, 1],
};

export const HAND_MODELS = { human: HUMAN_1, human2: HUMAN_2 } as const;

const T_BASE = (() => {
  const b = thumbBase(THUMB);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().set(b[0], b[1], b[2], 0, b[3], b[4], b[5], 0, b[6], b[7], b[8], 0, 0, 0, 0, 1));
})();

/** a chain's constants: pre (meta and frame), M per bone and its inverse */
interface Chain {
  bones: [string, string, string]; // Base, Middle, End
  meta: string;
  pre: THREE.Quaternion;
  M: THREE.Quaternion[];
  Minv: THREE.Quaternion[];
  /** the Base bone's local position at bind (model units) and with the calibration (right hand) */
  bindPos: THREE.Vector3;
  pos: THREE.Vector3;
  tip: THREE.Vector3;
  /** the Base joint in the canonical hand frame (m, right hand), and the three segment lengths (m) */
  p0: THREE.Vector3;
  len: [number, number, number];
  /** the meta bone: its origin (canonical, m), bind rotation, and K = F · its model-space rotation (and K⁻¹) */
  m0: THREE.Vector3;
  metaBind: THREE.Quaternion;
  K: THREE.Quaternion;
  Kinv: THREE.Quaternion;
}

export interface HumanCalibration {
  /** the model these constants are for */
  profile: HandModelProfile;
  scale: number;
  /** the model's origin in the canonical hand frame (m) */
  offset: THREE.Vector3;
  /** per digit (thumb, index..little): how far the Base bone was moved (m, canonical frame) */
  moved: number[];
  chains: Chain[]; // thumb, index, middle, ring, little
  /** retarget each digit onto the robot's tip (off only while calibrating) */
  retarget: boolean;
}

const v = new THREE.Vector3();
const m4 = new THREE.Matrix4();

function worldQuat(o: THREE.Object3D, upTo: THREE.Object3D) {
  const q = new THREE.Quaternion();
  for (let n: THREE.Object3D | null = o; n && n !== upTo; n = n.parent) q.premultiply(n.quaternion);
  return q;
}

/** M: bone-local → robot segment-local, from the bone's axis (u: +X for the first model) and its joint's flexion axis (model space) */
function bindFrame(boneWorld: THREE.Quaternion, axisModel: THREE.Vector3, u: THREE.Vector3): THREE.Quaternion {
  const a = axisModel.clone().applyQuaternion(boneWorld.clone().invert());
  a.addScaledVector(u, -a.dot(u)).normalize();
  const w = u.clone().cross(a);
  // columns: bone-local frame (u, a, w); target: (-Z, -X, +Y) in the segment frame
  const B = new THREE.Matrix4().makeBasis(u, a, w);
  const T = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0));
  return new THREE.Quaternion().setFromRotationMatrix(T.multiply(B.transpose()));
}

/** read the bind pose of a (right-hand) model and work out the constants; pure (the template is not changed) */
export function calibrate(template: THREE.Object3D, profile: HandModelProfile = HUMAN_1): HumanCalibration {
  const F = profile.turn;
  const U = profile.boneAxis;
  const node = (n: string) => {
    const o = template.getObjectByName(n);
    if (!o) throw new Error(`human hand model is missing bone ${n}`);
    return o;
  };
  template.updateMatrixWorld(true);
  const model = template;
  const dir = (n: string) => U.clone().applyQuaternion(worldQuat(node(n), model.parent ?? model)).normalize();
  const chain = (names: readonly string[]): Chain => {
    const [meta, b0, b1, b2] = names;
    const d = [dir(b0), dir(b1), dir(b2)];
    const ax = (i: number, j: number, fallback: THREE.Vector3) => {
      const c = d[i].clone().cross(d[j]);
      return c.length() > 0.05 ? c.normalize() : fallback;
    };
    // the model's lateral axis (for the first model toward the thumb, model +X), as a fallback for a straight joint
    const lateral = profile.lateralAxis.clone();
    const a1 = ax(0, 1, lateral);
    const a2 = ax(1, 2, a1);
    const axes = [a1, a2, a2];
    const M = [b0, b1, b2].map((n, k) => bindFrame(worldQuat(node(n), model.parent ?? model), axes[k], U));
    const metaWorld = worldQuat(node(meta), model.parent ?? model);
    // local(Base) = metaWorld⁻¹ · F⁻¹ · R0 · M0
    const pre = metaWorld.clone().invert().multiply(F.clone().invert());
    return {
      meta,
      bones: [b0, b1, b2],
      pre,
      M,
      Minv: M.map((q) => q.clone().invert()),
      bindPos: node(b0).position.clone(),
      pos: node(b0).position.clone(),
      tip: new THREE.Vector3(...profile.tipLocal[b2]),
      p0: new THREE.Vector3(),
      m0: new THREE.Vector3(),
      metaBind: node(meta).quaternion.clone(),
      K: F.clone().multiply(metaWorld),
      Kinv: F.clone().multiply(metaWorld).invert(),
      len: [node(b1).position.length(), node(b2).position.length(), new THREE.Vector3(...profile.tipLocal[b2]).length()],
    };
  };
  const cal: HumanCalibration = {
    profile,
    scale: profile.baseScale,
    offset: new THREE.Vector3(),
    moved: [0, 0, 0, 0, 0],
    retarget: false,
    chains: [chain(profile.thumb), ...profile.digits.map((d) => chain(d))],
  };
  // rest tips with the plain model, in the canonical frame (metres)
  const restPose = {
    wrist: [0, 0, 0] as V3,
    rot: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    fingers: REST_FINGER_POSES,
    thumb: REST_THUMB_POSE,
  } as unknown as HandPose;
  const probe = (c: HumanCalibration, pose: HandPose) => {
    const rig = new HumanHandRig(template.clone(true), 'R', c);
    rig.apply(pose);
    return [0, 1, 2, 3, 4].map((i) => rig.tipWorld(i, new THREE.Vector3()));
  };
  // scale: the index-to-little tip spread at rest (REST_FINGER_POSES) equals the robot's (REST_TIPS)
  let tips = probe(cal, restPose);
  const robotSpread = REST_TIPS[5][0] - REST_TIPS[2][0];
  cal.scale = profile.baseScale * (robotSpread / (tips[4].x - tips[1].x));
  // the contact pose: the robot's own IK for each rest tip moved by CONTACT
  const at = (f: number): V3 => [REST_TIPS[f][0] + CONTACT[f - 1][0], REST_TIPS[f][1] + CONTACT[f - 1][1], REST_TIPS[f][2] + CONTACT[f - 1][2]];
  const contactPose = { ...restPose, fingers: FINGERS.map((_, i) => solveFinger(i, at(i + 2))), thumb: solveThumb(at(1)) } as unknown as HandPose;
  tips = probe(cal, contactPose);
  // the hand's offset: the mean tip error of the five digits there; each digit's own remainder moves its Base bone
  const want = [thumbFK(THUMB, contactPose.thumb)[3], ...FINGERS.map((f, i) => fingerFK(f, contactPose.fingers[i])[3])].map((p) => new THREE.Vector3(...p));
  const mean = new THREE.Vector3();
  want.forEach((w, i) => mean.add(w.clone().sub(tips[i])));
  cal.offset.copy(mean.multiplyScalar(1 / 5));
  cal.chains.forEach((c, i) => {
    const delta = want[i].clone().sub(tips[i]).sub(cal.offset); // canonical frame, metres
    cal.moved[i] = delta.length() * profile.knuckleShift[i];
    // into the meta bone's frame, model units: metaWorld⁻¹ · F⁻¹ · delta / scale
    const metaWorld = worldQuat(node(c.meta), model.parent ?? model);
    const local = delta.clone().applyQuaternion(F.clone().invert()).applyQuaternion(metaWorld.invert()).multiplyScalar(1 / cal.scale);
    c.pos.copy(c.bindPos).add(local.multiplyScalar(profile.knuckleShift[i]));
    c.len = [c.len[0] * cal.scale, c.len[1] * cal.scale, c.len[2] * cal.scale];
  });
  // each Base joint in the canonical frame (the meta bones never move)
  const rig = new HumanHandRig(template.clone(true), 'R', cal);
  rig.apply(restPose);
  cal.chains.forEach((c, i) => {
    rig.jointWorld(i, c.p0);
    rig.metaWorld(i, c.m0);
  });
  cal.retarget = true;
  return cal;
}

/** mirror a right-hand skinned model into a left hand, in place (geometry cloned first) */

/** a private copy of each skeleton's inverse binds (SkeletonUtils.clone shares them) */
function uniquifySkeletons(model: THREE.Object3D) {
  const map = new Map<THREE.Skeleton, THREE.Skeleton>();
  model.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    let sk = map.get(mesh.skeleton);
    if (!sk) {
      sk = new THREE.Skeleton(
        mesh.skeleton.bones,
        mesh.skeleton.boneInverses.map((m) => m.clone()),
      );
      map.set(mesh.skeleton, sk);
    }
    mesh.bind(sk, mesh.bindMatrix.clone());
  });
}

/**
 * Bake a left hand from the right-hand model. Positions, normals and tangents
 * are reflected in X, triangle winding is swapped so front faces stay outward,
 * and tangent.w is flipped so the bitangent follows the reflection. Each
 * node's local TRS is conjugated by the same reflection.
 *
 * Inverse bind matrices are then *recomputed* from the mirrored bind pose
 * (`Skeleton.calculateInverses`). They must not be conjugated as S·IBM·S:
 * the glTF IBMs are not the inverse of three.js's bone.matrixWorld (they
 * differ by a translation of the wrist and the bones, on the order of
 * centimetres), so that conjugation leaves the skin bound to the unmirrored
 * rest pose and the mesh everts — a hollow, inside-out left hand (HH-BUG-001).
 */
export function mirrorModel(model: THREE.Object3D) {
  model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const g = mesh.geometry.clone();
    const flipX = (name: string, w = false) => {
      const a = g.getAttribute(name) as THREE.BufferAttribute | undefined;
      if (!a) return;
      for (let i = 0; i < a.count; i++) {
        a.setX(i, -a.getX(i));
        if (w && a.itemSize === 4) a.setW(i, -a.getW(i));
      }
      a.needsUpdate = true;
    };
    flipX('position');
    flipX('normal');
    flipX('tangent', true);
    const idx = g.getIndex();
    if (idx) {
      for (let i = 0; i < idx.count; i += 3) {
        const b = idx.getX(i + 1);
        idx.setX(i + 1, idx.getX(i + 2));
        idx.setX(i + 2, b);
      }
      idx.needsUpdate = true;
    }
    g.computeBoundingBox();
    g.computeBoundingSphere();
    mesh.geometry = g;
  });
  // every node's local transform conjugated by the mirror (the meshes are at identity)
  model.traverse((o) => {
    if (o === model) return;
    o.position.x = -o.position.x;
    o.quaternion.set(o.quaternion.x, -o.quaternion.y, -o.quaternion.z, o.quaternion.w);
  });
  model.updateMatrixWorld(true);
  const done = new Set<THREE.Skeleton>();
  model.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    if (!done.has(mesh.skeleton)) {
      done.add(mesh.skeleton);
      mesh.skeleton.calculateInverses();
    }
    mesh.bindMatrix.copy(mesh.matrixWorld);
    mesh.bindMatrixInverse.copy(mesh.bindMatrix).invert();
  });
}

const qa = new THREE.Quaternion();
const qb = new THREE.Quaternion();
const qc = new THREE.Quaternion();
const qd = new THREE.Quaternion();
const qe = new THREE.Quaternion();
const tipT = new THREE.Vector3();
const qm = new THREE.Quaternion();
const pe = new THREE.Vector3();
const u = new THREE.Vector3();
const dv = new THREE.Vector3();
const seg = new THREE.Vector3();
/** the retargeted [turn (yaw or twist), a0, a1, a2] */
const sol = [0, 0, 0, 0];
const slide = new THREE.Vector3();
const sl = new THREE.Vector3();
/**
 * Phase 3: the most the Base (knuckle) joint slides toward a tip still out of
 * reach after the meta turn, metres (the robot's thumb is ~6–9 mm longer than
 * either model's at full stretch; the slide keeps the tip inside the robot's
 * capsules, the Architect's P2 debt, and costs no close-hand clearance)
 */
export const KNUCKLE_SLIDE = 0.006;
/** the fraction of a digit's length it may stretch to before the meta turns and the knuckle slides (0.97 before phase 3) */
export const REACH = 0.99;
const wrapPi = (x: number) => x - 2 * Math.PI * Math.round(x / (2 * Math.PI));

/** q ← S q S (the mirror x → -x), for the left hand */
const mirrorQ = (q: THREE.Quaternion) => q.set(q.x, -q.y, -q.z, q.w);

export class HumanHandRig implements HandView {
  readonly root = new THREE.Object3D();
  private palm = new THREE.Object3D();
  private frame = new THREE.Object3D();
  private node: Record<string, THREE.Object3D> = {};
  private bones: THREE.Object3D[][] = []; // per chain: Base, Middle, End
  private metas: THREE.Object3D[] = [];
  private materials: THREE.Material[] = [];
  /** the driven forearm (profile.forearmBone), if any: its bone, the wrist bone, their bind locals, and the bind's alignment to the robot's forearm axis (+Z) */
  private arm: { f: THREE.Object3D; w: THREE.Object3D; fq0: THREE.Quaternion; fp0: THREE.Vector3; wq0: THREE.Quaternion; wp0: THREE.Vector3; wm: THREE.Vector3; align: THREE.Quaternion } | null = null;

  /**
   * @param model a clone of the loaded (right-hand) scene, owned by this rig
   * @param cal the constants from calibrate(), shared by both hands
   */
  constructor(model: THREE.Object3D, readonly hand: Hand, private cal: HumanCalibration) {
    this.root.name = hand === 'R' ? 'RightHumanHand' : 'LeftHumanHand';
    // SkeletonUtils.clone reuses the source's boneInverses array and matrices.
    // Give this hand its own copies so the left-hand IBM rebuild cannot evert the right.
    uniquifySkeletons(model);
    if (hand === 'L') mirrorModel(model);
    this.root.add(this.palm);
    this.palm.add(this.frame);
    this.frame.add(model);
    const L = hand === 'L';
    this.frame.position.set(L ? -cal.offset.x : cal.offset.x, cal.offset.y, cal.offset.z);
    // the model's turn into the canonical frame, the same for both hands: it
    // must be its own mirror (the first model's half turn about Y; the second's identity)
    this.frame.quaternion.copy(cal.profile.turn);
    this.frame.scale.setScalar(cal.scale);
    model.traverse((o) => {
      if (o.name) this.node[o.name] = o;
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.frustumCulled = false; // skinned: the bind-pose bounds do not follow the fingers
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) if (!this.materials.includes(m)) this.materials.push(m);
      }
    });
    for (const c of cal.chains) {
      const b = c.bones.map((n) => {
        const o = this.node[n];
        if (!o) throw new Error(`human hand model is missing bone ${n}`);
        return o;
      });
      b[0].position.copy(c.pos);
      if (L) b[0].position.x = -b[0].position.x;
      this.bones.push(b);
      this.metas.push(this.node[c.meta]);
    }
    const fb = cal.profile.forearmBone;
    if (fb) {
      const f = this.node[fb];
      const w = this.node[cal.profile.wrist];
      if (!f || !w || w.parent !== f || f.parent !== model) throw new Error(`human hand model: ${fb} must be the skeleton root and the wrist's parent`);
      const fq0 = f.quaternion.clone();
      const fp0 = f.position.clone();
      const wp0 = w.position.clone();
      // the bind forearm's axis (wrist → elbow end) in the hand's frame, turned onto the robot forearm's +Z
      const dir = wp0.clone().negate().normalize().applyQuaternion(fq0).applyQuaternion(this.frame.quaternion);
      const align = new THREE.Quaternion().setFromUnitVectors(dir, Z);
      this.arm = { f, w, fq0, fp0, wq0: w.quaternion.clone(), wp0, wm: wp0.clone().applyQuaternion(fq0).add(fp0), align };
    }
  }

  /** the forearm bone's axis (wrist → elbow end), world space, unit (null without a driven forearm) */
  forearmAxis(out: THREE.Vector3) {
    if (!this.arm) return null;
    this.arm.f.updateWorldMatrix(true, true);
    const fw = new THREE.Vector3().setFromMatrixPosition(this.arm.f.matrixWorld);
    return out.setFromMatrixPosition(this.arm.w.matrixWorld).negate().add(fw).normalize();
  }

  /** the wrist bone's world position (the forearm's pivot); allocation-free with `out` */
  wristBoneWorld(out: THREE.Vector3) {
    const w = this.node[this.cal.profile.wrist];
    w.updateWorldMatrix(true, false);
    return out.setFromMatrixPosition(w.matrixWorld);
  }

  /**
   * The forearm bone takes pose.forearm (the robot's Forearm: about the wrist,
   * trailing toward the elbow, with half the hand's roll), its bind axis aligned
   * to the robot's; it is moved so the wrist joint stays where the palm puts it,
   * and the wrist bone is counter-turned so the hand keeps the palm's orientation.
   */
  private driveForearm(p: HandPose) {
    const a = this.arm!;
    if (!p.forearm) {
      a.f.quaternion.copy(a.fq0);
      a.f.position.copy(a.fp0);
      a.w.quaternion.copy(a.wq0);
      return;
    }
    const r = p.forearm;
    m4.set(r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, 0, 0, 0, 1);
    qa.setFromRotationMatrix(m4);
    if (this.hand === 'L') mirrorQ(qa);
    // world (rig root) rotation: forearm · align · frame · bind; local: (palm · frame)⁻¹ · that
    qa.multiply(a.align).multiply(this.frame.quaternion).multiply(a.fq0);
    qb.copy(this.palm.quaternion).multiply(this.frame.quaternion).invert();
    a.f.quaternion.copy(qb).multiply(qa);
    a.f.position.copy(a.wp0).applyQuaternion(a.f.quaternion).negate().add(a.wm);
    a.w.quaternion.copy(a.f.quaternion).invert().multiply(a.fq0).multiply(a.wq0);
  }

  /** the model's materials (for the environment map and shadows) */
  get surfaceMaterials(): readonly THREE.Material[] {
    return this.materials;
  }

  /** give this hand its own copies of the materials (both hands share the loaded ones), and return them */
  ownMaterials(): readonly THREE.Material[] {
    const copy = new Map(this.materials.map((m) => [m, m.clone()]));
    this.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.material = Array.isArray(mesh.material) ? mesh.material.map((m) => copy.get(m) ?? m) : (copy.get(mesh.material) ?? mesh.material);
    });
    this.materials = [...copy.values()];
    return this.materials;
  }

  /** the wrist's world position (the palm frame's origin); allocation-free */
  wristWorld(out: THREE.Vector3) {
    return this.palm.getWorldPosition(out);
  }

  get(name: string) {
    return this.node[name];
  }

  setGlow() {
    /* a human hand has no servo rings */
  }

  /** world position of a digit's tip centre (0 thumb, 1..4 index..little); allocation-free with `out` */
  tipWorld(i: number, out: THREE.Vector3) {
    const end = this.bones[i][2];
    end.updateWorldMatrix(true, false);
    const t = this.cal.chains[i].tip;
    out.set(this.hand === 'L' ? -t.x : t.x, t.y, t.z);
    return end.localToWorld(out);
  }

  /** the meta bone's origin of a digit, in world space (allocation-free with `out`) */
  metaWorld(i: number, out: THREE.Vector3) {
    const b = this.metas[i];
    b.updateWorldMatrix(true, false);
    return out.setFromMatrixPosition(b.matrixWorld);
  }

  /** the Base joint of a digit, in world space (allocation-free with `out`) */
  jointWorld(i: number, out: THREE.Vector3) {
    const b = this.bones[i][0];
    b.updateWorldMatrix(true, false);
    return out.setFromMatrixPosition(b.matrixWorld);
  }

  apply(p: HandPose) {
    const L = this.hand === 'L';
    this.root.position.set(p.wrist[0], p.wrist[1], p.wrist[2]);
    const r = p.rot;
    m4.set(r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, 0, 0, 0, 1);
    this.palm.quaternion.setFromRotationMatrix(m4);
    if (L) mirrorQ(this.palm.quaternion);
    if (this.arm) this.driveForearm(p);
    const cs = this.cal.chains;
    for (let i = 0; i < 5; i++) {
      const c = cs[i];
      let a0: number, a1: number, a2: number, turn: number;
      if (i === 0) {
        const t = p.thumb;
        // R0 = rotY(swing) · T_BASE · rotZ(twist) · flex(a0)
        qd.setFromAxisAngle(Y, t.swing).multiply(T_BASE);
        turn = t.twist;
        a0 = t.angles[0];
        a1 = t.angles[1];
        a2 = t.angles[2];
        robotTip(qd, Z, turn, THUMB.cmc, THUMB.segments, a0, a1, a2);
      } else {
        const s = p.fingers[i - 1];
        // R0 = rotY(baseYaw + abduction) · flex(a0)
        qd.identity();
        turn = FINGERS[i - 1].baseYaw + s.abduction;
        a0 = s.angles[0];
        a1 = s.angles[1];
        a2 = s.angles[2];
        robotTip(qd, Y, turn, FINGERS[i - 1].mcp, FINGERS[i - 1].segments, a0, a1, a2);
      }
      qm.identity();
      pe.copy(c.p0);
      slide.set(0, 0, 0);
      if (!this.cal.retarget) {
        this.poseDigit(i, turn, a0, a1, a2);
        continue;
      }
      reachFor(c);
      retarget(qd, i === 0, turn, c, a0 + a1 + a2);
      this.poseDigit(i, sol[0], sol[1], sol[2], sol[3]);
    }
  }

  /** a digit's meta and three bones from the canonical angles (the meta turned by qm) */
  private poseDigit(i: number, turn: number, a0: number, a1: number, a2: number) {
    const L = this.hand === 'L';
    const c = this.cal.chains[i];
    const b = this.bones[i];
    qa.copy(qd).multiply(qb.setFromAxisAngle(i === 0 ? Z : Y, turn));
    // flex(a) = rotX(-a)
    qa.multiply(qb.setFromAxisAngle(X, -a0));
    // the meta bone turned by qm (canonical): its local = bind · K⁻¹ · qm · K; the Base bone's pre then ends in qm⁻¹
    this.metas[i].quaternion.copy(c.metaBind).multiply(qc.copy(c.Kinv).multiply(qm).multiply(c.K));
    if (L) mirrorQ(this.metas[i].quaternion);
    b[0].quaternion.copy(c.pre).multiply(qc.copy(qm).invert()).multiply(qa).multiply(c.M[0]);
    // the slide (canonical) in the turned meta bone's frame (canonical rotation qm · K), model units
    sl.copy(slide).applyQuaternion(qc.copy(qm).multiply(c.K).invert()).multiplyScalar(1 / this.cal.scale);
    b[0].position.copy(c.pos).add(sl);
    if (L) b[0].position.x = -b[0].position.x;
    b[1].quaternion.copy(c.Minv[0]).multiply(qc.setFromAxisAngle(X, -a1)).multiply(c.M[1]);
    b[2].quaternion.copy(c.Minv[1]).multiply(qc.setFromAxisAngle(X, -a2)).multiply(c.M[2]);
    if (L) for (let k = 0; k < 3; k++) mirrorQ(b[k].quaternion);
  }
}


/** the robot's tip (canonical frame) into tipT: base · rot(axis, turn) · flex(a0) · flex(a1) · flex(a2), as fingerFK / thumbFK */
function robotTip(base: THREE.Quaternion, axis: THREE.Vector3, turn: number, origin: readonly number[], segs: readonly number[], a0: number, a1: number, a2: number) {
  qe.copy(base).multiply(qb.setFromAxisAngle(axis, turn));
  tipT.set(origin[0], origin[1], origin[2]);
  for (let k = 0; k < 3; k++) {
    qe.multiply(qb.setFromAxisAngle(X, -(k === 0 ? a0 : k === 1 ? a1 : a2)));
    tipT.add(seg.set(0, 0, -segs[k]).applyQuaternion(qe));
  }
}


/** the most the retarget turns a digit's plane of flexion from the robot's (rad), and the most it bends the middle joint */
export const TURN_LIMIT = 0.3;
export const MAX_FLEX = 1.75;

/** the largest turn of a meta bone (rad) */
export const META_TURN = 0.35;

/**
 * A tip the digit cannot reach from its Base joint (the robot's thumb and
 * little finger are longer) is reached by turning the meta bone about its own
 * origin, as a hand's metacarpals do: the least turn (up to META_TURN) that
 * brings the Base joint within REACH of the digit's length of the tip; then,
 * if still short, the Base joint slides toward the tip by up to
 * KNUCKLE_SLIDE. Sets qm, slide and pe (the moved Base joint).
 */
function reachFor(c: Chain) {
  const full = REACH * (c.len[0] + c.len[1] + c.len[2]);
  if (pe.distanceTo(tipT) <= full) return;
  turnMeta(c, full);
  // still short: the knuckle slides toward the tip, by at most KNUCKLE_SLIDE
  const short = pe.distanceTo(tipT) - full;
  if (short > 0 && KNUCKLE_SLIDE > 0) {
    slide.copy(tipT).sub(pe).setLength(Math.min(KNUCKLE_SLIDE, short));
    pe.add(slide);
  }
}

function turnMeta(c: Chain, full: number) {
  u.copy(c.p0).sub(c.m0);
  dv.copy(tipT).sub(c.m0);
  const a = u.length();
  const D = dv.length();
  const cosNeed = (a * a + D * D - full * full) / (2 * a * D);
  const need = Math.acos(Math.min(1, Math.max(-1, cosNeed)));
  const now = u.angleTo(dv);
  const turn = Math.min(META_TURN, now - need);
  if (turn <= 0) return;
  u.cross(dv).normalize();
  qm.setFromAxisAngle(u, turn);
  pe.copy(c.p0).sub(c.m0).applyQuaternion(qm).add(c.m0);
}

/** how far the inner two joints must reach for the tip segment at angle a */
function reachAt(a: number, fw: number, dn: number, l3: number) {
  return Math.hypot(fw - l3 * Math.cos(a), dn - l3 * Math.sin(a));
}

/**
 * The human digit's own joint angles that put its tip on the robot's (tipT):
 * the plane of flexion turned (finger yaw, thumb twist) to hold the target,
 * the tip segment kept at the robot's total flexion (so the pad meets the key
 * at the same angle), and the two inner joints solved in closed form (two
 * links, law of cosines). Out of reach, the digit points straight at it.
 */
function retarget(base: THREE.Quaternion, thumb: boolean, turn: number, c: Chain, phi: number) {
  // the target from the Base joint, in the digit's base frame (before the turn)
  seg.copy(tipT).sub(pe).applyQuaternion(qe.copy(base).invert());
  // the plane of flexion turned toward the target, by at most TURN_LIMIT from
  // the robot's (a target almost under the joint has no clear direction)
  let t = thumb ? Math.atan2(seg.x, -seg.y) : Math.atan2(-seg.x, -seg.z);
  if (Math.abs(wrapPi(t - turn)) > Math.PI / 2) t = wrapPi(t + Math.PI);
  t = turn + Math.max(-TURN_LIMIT, Math.min(TURN_LIMIT, wrapPi(t - turn)));
  const st = Math.sin(t);
  const ct = Math.cos(t);
  // the target in that plane: forward and down (the off-plane rest is left over)
  // thumb, rotZ(t) · flex(a): down along (sin t, -cos t, 0), forward along -Z
  // finger, rotY(t) · flex(a): forward along (-sin t, 0, -cos t), down along -Y
  const fw = thumb ? -seg.z : -st * seg.x - ct * seg.z;
  const dn = thumb ? st * seg.x - ct * seg.y : -seg.y;
  const l1 = c.len[0];
  const l2 = c.len[1];
  const l3 = c.len[2];
  // out of the two inner links' reach with the robot's tip angle: turn the tip
  // segment toward the target, only as far as it takes (bisection)
  if (reachAt(phi, fw, dn, l3) > l1 + l2) {
    const toward = Math.atan2(dn, fw);
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 14; k++) {
      const m = (lo + hi) / 2;
      if (reachAt(phi + m * wrapPi(toward - phi), fw, dn, l3) > l1 + l2) lo = m;
      else hi = m;
    }
    phi += hi * wrapPi(toward - phi);
  }
  const wf = fw - l3 * Math.cos(phi);
  const wd = dn - l3 * Math.sin(phi);
  const rr = Math.min(l1 + l2 - 1e-7, Math.max(Math.abs(l1 - l2) + 1e-7, Math.hypot(wf, wd)));
  const cb = Math.min(1, Math.max(-1, (rr * rr - l1 * l1 - l2 * l2) / (2 * l1 * l2)));
  const b1 = Math.min(MAX_FLEX, Math.acos(cb));
  const b0 = Math.atan2(wd, wf) - Math.atan2(l2 * Math.sin(b1), l1 + l2 * cb);
  sol[0] = t;
  sol[1] = Math.max(-0.5, b0);
  sol[2] = b1;
  // the tip joint within a natural range (a pad pressed flat bends it back a little)
  sol[3] = Math.max(-0.35, Math.min(1.6, phi - sol[1] - b1));
}

/** both hands from the loaded scene: calibrated once on the right hand, the left a baked mirror */
export function makeHumanHands(scene: THREE.Object3D, profile: HandModelProfile = HUMAN_1): Record<Hand, HumanHandRig> {
  if (profile.leftSource) mirrorModel(scene);
  const cal = calibrate(scene, profile);
  return { R: new HumanHandRig(cloneSkinned(scene), 'R', cal), L: new HumanHandRig(cloneSkinned(scene), 'L', cal) };
}

/**
 * The human hands' skin (Designer spec P3, final revision 8 Dec): both models
 * get the same material values (Human 1's colour matched to Human 2's), plus a
 * camera-attached soft key and rim added to the lit colour (before the grade).
 * The fill is on for the Follow and Macro cameras, off for every other camera
 * (overhead, the director's shots, held shots), and in the free camera fades
 * with the camera's distance to the hand. The robot and the piano never use
 * these materials.
 */
export const HUMAN_EMISSIVE = 0x3a2a24;
export const HUMAN_EMISSIVE_INTENSITY = 0.05;
/** the human hands' env map intensity (humanEnv) */
export const HUMAN_ENV_INTENSITY = 1.8;
/**
 * colour multipliers: Human 2's from the spec; Human 1's = (1.30, 1.18, 1.08) ×
 * (Human 2's mean albedo / Human 1's), per channel, clamped to 0.8–1.6. The
 * means are linear, over the texels the UVs cover, of the 2048² maps
 * (H1 0.3317 0.1595 0.1319, H2 0.2297 0.0823 0.0446; ratio 0.693 0.516 0.338;
 * unclamped 0.900 0.609 0.365).
 */
export const HUMAN_COLOR: Record<'human' | 'human2', readonly [number, number, number]> = {
  human: [0.9, 0.8, 0.8],
  // Euro: Human 1's effective albedo (its colour × its mean), per channel, over Euro's mean
  // (linear, UV-covered texels of the 2048² map: 0.6058 0.3082 0.1892): 0.2985 / 0.6058,
  // 0.1276 / 0.3082, 0.1055 / 0.1892. Below the spec's 0.8–1.6 clamp: Euro's albedo is
  // about twice old Human 2's, so the multiplier darkens it (for the Designer's review)
  human2: [0.493, 0.414, 0.558],
};
/** the key term's gain per model (both hands of a model) */
export const HAND_MODEL_GAIN: Record<'human' | 'human2', number> = { human: 1.0, human2: 1.0 }; // Euro: calibrated (docs/evidence/human-hands-euro/luma-table.md), max |Δ luma| 0.020 vs H1
/** per visual style: the key's colour (linear) and the fill's strength (fill_p) */
export const HAND_LIGHT: Record<string, { readonly key: readonly [number, number, number]; readonly fill: number }> = {
  golden: { key: [0.627, 0.9858, 1.0], fill: 1.884 },
  studio: { key: [0.6735, 1.0, 0.7505], fill: 0.797 },
  faded: { key: [0.8866, 1.0, 0.9114], fill: 1.003 },
  moonlight: { key: [0.9489, 1.0, 0.7472], fill: 0.777 },
  noir: { key: [1.0, 0.6747, 0.7155], fill: 1.886 },
  'noir-cyan': { key: [1.0, 0.6747, 0.7155], fill: 1.687 },
};
/** which camera is active, as far as the hands' fill is concerned */
export type HandFillGate = 'close' | 'free' | 'off';
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
/**
 * uHandFill: fill_p for Follow and Macro ('close'), 0 for every other camera,
 * and fill_p × smoothstep(0.75, 0.55, d) in the free camera (d = camera to the
 * hand's wrist, m: full within 0.55 m, none beyond 0.75 m)
 */
export function handFill(gate: HandFillGate, fill: number, d: number) {
  if (gate === 'close') return fill;
  if (gate === 'free') return fill * smoothstep(0.75, 0.55, d);
  return 0;
}

export interface HandLightUniforms {
  uHandFill: { value: number };
  uHandKey: { value: THREE.Color };
  uModelGain: { value: number };
}

const HAND_LIGHT_GLSL = /* glsl */ `
{
  // camera-attached soft key (view space) and rim, before the grade
  float hAo = 1.0;
  #ifdef USE_AOMAP
    hAo = texture2D( aoMap, vAoMapUv ).r;
  #endif
  float hWrap = max( 0.0, ( dot( normal, normalize( vec3( -0.4, 0.5, 0.75 ) ) ) + 0.3 ) / 1.3 );
  vec3 hDesat = mix( vec3( dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ) ), diffuseColor.rgb, 0.6 );
  outgoingLight += hWrap * hDesat * mix( 1.0, hAo, 0.45 ) * uHandKey * 0.9 * uHandFill * uModelGain;
  outgoingLight += pow( 1.0 - max( dot( normal, normalize( vViewPosition ) ), 0.0 ), 3.0 ) * 0.20 * uHandKey * uHandFill;
}
#include <opaque_fragment>`;

/** the skin spec on one hand's (own) materials; returns the uniforms the renderer sets each frame */
export function applyHumanLook(h: HumanHandRig, kind: 'human' | 'human2'): HandLightUniforms {
  const u: HandLightUniforms = {
    uHandFill: { value: 0 },
    uHandKey: { value: new THREE.Color(1, 1, 1) },
    uModelGain: { value: HAND_MODEL_GAIN[kind] },
  };
  for (const mat of h.ownMaterials()) {
    const m = mat as THREE.MeshPhysicalMaterial;
    m.metalness = 0;
    m.metalnessMap = null;
    m.roughness = 0.6;
    m.color.setRGB(...HUMAN_COLOR[kind]);
    m.aoMapIntensity = 0.45;
    m.normalScale.set(0.8, 0.8);
    m.specularIntensity = 0.5;
    m.ior = 1.4;
    m.sheen = 0;
    m.emissive.set(HUMAN_EMISSIVE);
    m.emissiveIntensity = HUMAN_EMISSIVE_INTENSITY;
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, u);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uHandFill;\nuniform vec3 uHandKey;\nuniform float uModelGain;')
        .replace('#include <opaque_fragment>', HAND_LIGHT_GLSL);
    };
    m.customProgramCacheKey = () => 'human-hand-light';
    m.needsUpdate = true;
  }
  return u;
}
