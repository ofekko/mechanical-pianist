// The human hand (public/assets/human_hand.glb; see tools/process-human-hand.mjs)
// driven by the same HandPose as the robot (HandRig): the pipeline stays the
// single source of truth, with no second IK and no animation mixer.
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
// turns its F*_0 / T_0, the meta* bones stay at bind, and the palm takes
// pose.rot. pose.forearm is ignored (the model has no forearm).
//
// The model's fingers are shorter than the robot's, so equal joint angles put
// the tips elsewhere; a calibrated constant per digit (the Base bone moved so
// that the tip lands on the robot's at a typical key-contact pose, CONTACT)
// absorbs that, and the remaining error (it grows away from that pose) is
// measured in tests/humanhand.test.ts.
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

/** index, middle, ring, little: the model's names, in the robot's FINGERS order */
const DIGITS = [
  ['metaIndex_013', 'IndexBase_014', 'IndexMiddle_015', 'IndexEnd_016'],
  ['metaMiddle_09', 'MiddleBase_010', 'MiddleMiddle_011', 'MiddleEnd_012'],
  ['metaRing_05', 'RingBase_06', 'RingMiddle_07', 'RingEnd_08'],
  ['metaPinky_01', 'PinkyBase_02', 'PinkyMiddle_03', 'PinkyEnd_04'],
] as const;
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

/** the model's units to metres before tuning; the tuned scale is HumanCalibration.scale */
export const BASE_SCALE = 0.01;

const Y = new THREE.Vector3(0, 1, 0);
const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);
/** the model frame → the canonical frame: half a turn about Y */
const F = new THREE.Quaternion().setFromAxisAngle(Y, Math.PI);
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
}

export interface HumanCalibration {
  scale: number;
  /** the model's origin in the canonical hand frame (m) */
  offset: THREE.Vector3;
  /** per digit (thumb, index..little): how far the Base bone was moved (m, canonical frame) */
  moved: number[];
  chains: Chain[]; // thumb, index, middle, ring, little
}

const v = new THREE.Vector3();
const m4 = new THREE.Matrix4();

function worldQuat(o: THREE.Object3D, upTo: THREE.Object3D) {
  const q = new THREE.Quaternion();
  for (let n: THREE.Object3D | null = o; n && n !== upTo; n = n.parent) q.premultiply(n.quaternion);
  return q;
}

/** M: bone-local → robot segment-local, from the bone's axis (+X) and its joint's flexion axis (model space) */
function bindFrame(boneWorld: THREE.Quaternion, axisModel: THREE.Vector3): THREE.Quaternion {
  const a = axisModel.clone().applyQuaternion(boneWorld.clone().invert());
  a.addScaledVector(X, -a.dot(X)).normalize();
  const w = X.clone().cross(a);
  // columns: bone-local frame (u, a, w); target: (-Z, -X, +Y) in the segment frame
  const B = new THREE.Matrix4().makeBasis(X, a, w);
  const T = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0));
  return new THREE.Quaternion().setFromRotationMatrix(T.multiply(B.transpose()));
}

/** read the bind pose of a (right-hand) model and work out the constants; pure (the template is not changed) */
export function calibrate(template: THREE.Object3D): HumanCalibration {
  const node = (n: string) => {
    const o = template.getObjectByName(n);
    if (!o) throw new Error(`human hand model is missing bone ${n}`);
    return o;
  };
  template.updateMatrixWorld(true);
  const model = template;
  const dir = (n: string) => X.clone().applyQuaternion(worldQuat(node(n), model.parent ?? model)).normalize();
  const chain = (names: readonly string[]): Chain => {
    const [meta, b0, b1, b2] = names;
    const d = [dir(b0), dir(b1), dir(b2)];
    const ax = (i: number, j: number, fallback: THREE.Vector3) => {
      const c = d[i].clone().cross(d[j]);
      return c.length() > 0.05 ? c.normalize() : fallback;
    };
    // the model's lateral axis (toward the thumb, model +X), as a fallback for a straight joint
    const lateral = X.clone();
    const a1 = ax(0, 1, lateral);
    const a2 = ax(1, 2, a1);
    const axes = [a1, a2, a2];
    const M = [b0, b1, b2].map((n, k) => bindFrame(worldQuat(node(n), model.parent ?? model), axes[k]));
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
      tip: new THREE.Vector3(...TIP_LOCAL[b2]),
    };
  };
  const cal: HumanCalibration = {
    scale: BASE_SCALE,
    offset: new THREE.Vector3(),
    moved: [0, 0, 0, 0, 0],
    chains: [chain(THUMB_BONES), ...DIGITS.map((d) => chain(d))],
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
  cal.scale = BASE_SCALE * (robotSpread / (tips[4].x - tips[1].x));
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
    cal.moved[i] = delta.length();
    // into the meta bone's frame, model units: metaWorld⁻¹ · F⁻¹ · delta / scale
    const metaWorld = worldQuat(node(c.meta), model.parent ?? model);
    const local = delta.clone().applyQuaternion(F.clone().invert()).applyQuaternion(metaWorld.invert()).multiplyScalar(1 / cal.scale);
    c.pos.copy(c.bindPos).add(local);
  });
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

/** q ← S q S (the mirror x → -x), for the left hand */
const mirrorQ = (q: THREE.Quaternion) => q.set(q.x, -q.y, -q.z, q.w);

export class HumanHandRig implements HandView {
  readonly root = new THREE.Object3D();
  private palm = new THREE.Object3D();
  private frame = new THREE.Object3D();
  private node: Record<string, THREE.Object3D> = {};
  private bones: THREE.Object3D[][] = []; // per chain: Base, Middle, End
  private materials: THREE.Material[] = [];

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
    this.frame.quaternion.copy(F); // a half turn about Y is its own mirror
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
    }
  }

  /** the model's materials (for the environment map and shadows) */
  get surfaceMaterials(): readonly THREE.Material[] {
    return this.materials;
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

  apply(p: HandPose) {
    const L = this.hand === 'L';
    this.root.position.set(p.wrist[0], p.wrist[1], p.wrist[2]);
    const r = p.rot;
    m4.set(r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, 0, 0, 0, 1);
    this.palm.quaternion.setFromRotationMatrix(m4);
    if (L) mirrorQ(this.palm.quaternion);
    const cs = this.cal.chains;
    for (let i = 0; i < 5; i++) {
      const c = cs[i];
      const b = this.bones[i];
      let a0: number, a1: number, a2: number;
      if (i === 0) {
        const t = p.thumb;
        // R0 = rotY(swing) · T_BASE · rotZ(twist) · flex(a0)
        qa.setFromAxisAngle(Y, t.swing).multiply(T_BASE).multiply(qb.setFromAxisAngle(Z, t.twist));
        a0 = t.angles[0];
        a1 = t.angles[1];
        a2 = t.angles[2];
      } else {
        const s = p.fingers[i - 1];
        // R0 = rotY(baseYaw + abduction) · flex(a0)
        qa.setFromAxisAngle(Y, FINGERS[i - 1].baseYaw + s.abduction);
        a0 = s.angles[0];
        a1 = s.angles[1];
        a2 = s.angles[2];
      }
      // flex(a) = rotX(-a)
      qa.multiply(qb.setFromAxisAngle(X, -a0));
      b[0].quaternion.copy(c.pre).multiply(qa).multiply(c.M[0]);
      b[1].quaternion.copy(c.Minv[0]).multiply(qc.setFromAxisAngle(X, -a1)).multiply(c.M[1]);
      b[2].quaternion.copy(c.Minv[1]).multiply(qc.setFromAxisAngle(X, -a2)).multiply(c.M[2]);
      if (L) for (let k = 0; k < 3; k++) mirrorQ(b[k].quaternion);
    }
  }
}

/** both hands from the loaded scene: calibrated once on the right hand, the left a baked mirror */
export function makeHumanHands(scene: THREE.Object3D): Record<Hand, HumanHandRig> {
  const cal = calibrate(scene);
  return { R: new HumanHandRig(cloneSkinned(scene), 'R', cal), L: new HumanHandRig(cloneSkinned(scene), 'L', cal) };
}
