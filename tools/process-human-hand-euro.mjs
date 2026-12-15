// Turns HQ's "Euro" hand (Euro.glb + textures/*.jpg beside it, not committed;
// the GLB references its 4096² JPEGs by URI) into the app's Human 2 assets, without Blender:
//   public/assets/human_hand_euro*.glb   WebP, high and low tier: see tools/human-hand-variants.mjs
// Kept: only the skinned mesh "Euro" (skin 0, skeleton skel_root_2): a LEFT hand
// and forearm, 17 joints (L_Forearm_01 → L_Wrist_02 → Thumb/Index/Middle/Ring/
// Pinky A/B/C), bones along +Y. Dropped: the AfroAmerican mesh and skin, the two
// static Male_Arm_Left_* meshes (centimetres, unskinned), their materials and the
// unused images.
// The bind pose is baked: vertices and joints are put in the robot's canonical
// frame for a left hand (fingers -Z, the back of the hand +Y, the thumb +X), metres,
// the wrist at the origin, every joint rigid (the skeleton root's 0.98 scale folded
// into the vertices) and the inverse binds the exact inverses of the joints' world
// matrices. The app mirrors it into the right-hand template at load (mirrorModel),
// so the runtime mirror path is the only mirror.
// Added: a virtual meta joint per digit (no vertex weights) at the wrist joint's
// origin, the parent of the digit's first bone, which the rig turns for reach
// (the model has no metacarpal bones for the fingers; its thumb's A bone is the
// metacarpal, driven as the thumb's Base).
// Material: metallicFactor 1 in the source; written as 0 (skin is not metal).
// Usage: node tools/process-human-hand-euro.mjs [Euro.glb]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune } from '@gltf-transform/functions';
import { writeVariants } from './human-hand-variants.mjs';
import sharp from 'sharp';
import { existsSync, readFileSync } from 'node:fs';

const SRC = process.argv[2] || '/workspace/human-hands-3/Euro.glb';
const OUT = new URL('../public/assets/', import.meta.url).pathname;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ sharp });

/** the GLB with its external images (an absent one, the other variant's, gets an empty placeholder and is pruned) */
function readGlb(path) {
  const buf = readFileSync(path);
  const dir = path.replace(/[^/]*$/, '');
  let off = 12;
  let json, bin;
  while (off < buf.length) {
    const len = buf.readUInt32LE(off), type = buf.readUInt32LE(off + 4);
    const chunk = buf.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(chunk.toString('utf8'));
    else if (type === 0x004e4942) bin = new Uint8Array(chunk);
    off += 8 + len;
  }
  const resources = {};
  for (const b of json.buffers) {
    if (b.uri === undefined) { b.uri = '__glb.bin'; resources[b.uri] = bin; }
    else resources[b.uri] = new Uint8Array(readFileSync(dir + b.uri));
  }
  for (const im of json.images ?? []) {
    if (im.uri === undefined) continue;
    const p = dir + decodeURIComponent(im.uri);
    resources[im.uri] = existsSync(p) ? new Uint8Array(readFileSync(p)) : new Uint8Array(0);
  }
  return { json, resources };
}

// 4×4 column-major helpers
const mul = (a, b) => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
function inv(m) {
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m;
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12, b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  const d = 1 / (b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06);
  return [
    (a11 * b11 - a12 * b10 + a13 * b09) * d, (a02 * b10 - a01 * b11 - a03 * b09) * d, (a31 * b05 - a32 * b04 + a33 * b03) * d, (a22 * b04 - a21 * b05 - a23 * b03) * d,
    (a12 * b08 - a10 * b11 - a13 * b07) * d, (a00 * b11 - a02 * b08 + a03 * b07) * d, (a32 * b02 - a30 * b05 - a33 * b01) * d, (a20 * b05 - a22 * b02 + a23 * b01) * d,
    (a10 * b10 - a11 * b08 + a13 * b06) * d, (a01 * b08 - a00 * b10 - a03 * b06) * d, (a30 * b04 - a31 * b02 + a33 * b00) * d, (a21 * b02 - a20 * b04 - a23 * b00) * d,
    (a11 * b07 - a10 * b09 - a12 * b06) * d, (a00 * b09 - a01 * b07 + a02 * b06) * d, (a31 * b01 - a30 * b03 - a32 * b00) * d, (a20 * b03 - a21 * b01 + a22 * b00) * d,
  ];
}
const pt = (m, p) => [0, 1, 2].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
const dirOf = (m, p) => [0, 1, 2].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2]);
const sub = (a, b) => a.map((x, i) => x - b[i]);
const norm = (a) => { const l = Math.hypot(...a); return a.map((x) => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** a matrix's rotation and translation, its (uniform) scale divided out */
function rigid(m) {
  const s = Math.cbrt(m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]));
  const o = m.slice();
  for (let i = 0; i < 12; i++) if (i % 4 !== 3) o[i] /= s;
  return [o, s];
}
function quatOf(m) {
  const [m11, m21, m31, , m12, m22, m32, , m13, m23, m33] = m;
  const tr = m11 + m22 + m33;
  let x, y, z, w;
  if (tr > 0) { const s = 0.5 / Math.sqrt(tr + 1); w = 0.25 / s; x = (m32 - m23) * s; y = (m13 - m31) * s; z = (m21 - m12) * s; }
  else if (m11 > m22 && m11 > m33) { const s = 2 * Math.sqrt(1 + m11 - m22 - m33); w = (m32 - m23) / s; x = 0.25 * s; y = (m12 + m21) / s; z = (m13 + m31) / s; }
  else if (m22 > m33) { const s = 2 * Math.sqrt(1 + m22 - m11 - m33); w = (m13 - m31) / s; x = (m12 + m21) / s; y = 0.25 * s; z = (m23 + m32) / s; }
  else { const s = 2 * Math.sqrt(1 + m33 - m11 - m22); w = (m21 - m12) / s; x = (m13 + m31) / s; y = (m23 + m32) / s; z = 0.25 * s; }
  const l = Math.hypot(x, y, z, w);
  return [x / l, y / l, z / l, w / l];
}

export const META = { Thumb: 'L_Meta_Thumb', Index: 'L_Meta_Index', Middle: 'L_Meta_Middle', Ring: 'L_Meta_Ring', Pinky: 'L_Meta_Pinky' };
let logged = false;
// The thumb re-pose. The model's bind has the thumb wide-splayed; to lie on the keys its metacarpal (Thumb_A) turns
// ~48° (median over the nocturne and the études, both hands; the spread about that is 8° median, 22° p90), and the
// model's skin mixes the wrist / Thumb_A / Index_A over a few mm: in pose the thenar web folded (about 33 vertices per
// frame with skinned normals > 50° off their faces, max 120). The bake turns Thumb_A and its chain by that mean rotation
// (quaternion x y z w, canonical left-hand frame, about the CMC joint = Thumb_A's origin; measured by
// docs/evidence/human-hands-euro/diag/thumb-delta.cjs) and carries the skin along with a smooth, harmonic blend, so the
// bind itself is a clean, unfolded surface and the rotations from it at run time are small.
const REPOSE_Q = [-0.0775, 0.3229, 0.241, 0.912];
// REPOSE_FRACTION (HQ, after PR #12): the full 48.4° turn left the thumb's widest extensions (études, right hand, t = 25.5 s)
// 54° from the bind, where the web's half-Thumb_A / half-wrist vertices collapse (linear blend skinning) into a notch; those
// poses are nearer the model's own splayed bind. Three quarters of the turn (36.3°) splits the run-time turns between the
// adducted and the extended thumb (44° there) and softens the web (docs/evidence/euro-thinner-web/).
const REPOSE_FRACTION = Number(process.env.EURO_REPOSE ?? 0.75);
const REPOSE_RING = Number(process.env.EURO_REPOSE_RING ?? 2), REPOSE_SMOOTH = Number(process.env.EURO_REPOSE_SMOOTH ?? 8);
const REPOSE_WEIGHTS = process.env.EURO_REPOSE_WEIGHTS !== '0';
const REPOSE_FAR = Number(process.env.EURO_REPOSE_FAR ?? 0.05); // m from the CMC: beyond it the skin does not follow the thumb
// The thumb-index web (HQ, after PR #12): at the thumb's full extension the web pinched into a point at the thumb's base.
// Its weights went from the wrist / Index_A to Thumb_A over a few mm. WEB_SMOOTH passes of Laplacian smoothing of the full
// weight vectors (all bones), on the welded web vertices within WEB_RADIUS of the CMC that mix the thumb with other bones
// (and WEB_RING rings around them; the rest of the mesh is the fixed boundary), spread that transition over the web;
// four influences at most, renormalised, the same on every copy of a welded vertex.
const WEB_SMOOTH = Number(process.env.EURO_WEB_SMOOTH ?? 20), WEB_RADIUS = Number(process.env.EURO_WEB_RADIUS ?? 0.045);
const WEB_RING = Number(process.env.EURO_WEB_RING ?? 2), WEB_ALPHA = Number(process.env.EURO_WEB_ALPHA ?? 0.5), WEB_FMAX = Number(process.env.EURO_WEB_FMAX ?? 0.05); // vertices with more finger weight than this (the index knuckle) are left as they are
// WEB_FINGER: the web's share on the index (and any other finger's) first phalanx is kept within WEB_FINGER[0] m of that
// finger's knuckle and handed to the wrist beyond WEB_FINGER[1] m (smoothstep between), so curling the index no longer pulls
// the middle of the web while the thumb pulls it the other way. Off when unset.
const WEB_FINGER = process.env.EURO_WEB_FINGER ? process.env.EURO_WEB_FINGER.split(',').map(Number) : null;
// Slimmer, longer (HQ's design notes after PR #11). GIRTH: the skin's offset from each bone's axis is scaled by it, weighted
// by the skin weights (fingers, palm and forearm alike), so the hand reads ~10% slimmer while the bones, the bone lengths and
// the knuckle / tip geometry the rig is calibrated to stay put. FOREARM_LENGTH: the robot's forearm ends 0.34 m from its
// wrist (tools/blender/build_hand.py, hand_spec.json forearm.length; the mesh's last ring is at z = 0.3400); the Euro's ended
// at 0.226 m. Its length density rises smoothly from STRETCH_FROM (over STRETCH_RAMP) to a constant, so the wrist stays
// untouched and the UV (the forearm panel ends at v = 0.99, no room to extend) stretches evenly (~1.6x along the arm).
// TWIST_SPREAD: the forearm skin is weighted 100% to the forearm bone from 2 cm above the wrist, so the wrist's twist and bend
// were taken up in ~4 cm; the wrist bone's share now fades out smoothly over this length (m).
const GIRTH = Number(process.env.EURO_GIRTH ?? 0.95);
const FOREARM_LENGTH = Number(process.env.EURO_FOREARM ?? 0.34);
const STRETCH_FROM = Number(process.env.EURO_STRETCH_FROM ?? 0.05), STRETCH_RAMP = Number(process.env.EURO_STRETCH_RAMP ?? 0.05);
const TWIST_SPREAD = Number(process.env.EURO_TWIST_SPREAD ?? 0.15), TWIST_WRIST_SHARE = Number(process.env.EURO_TWIST_SHARE ?? 0.45);
const smooth = (t) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
/** z → z' along the forearm axis: unchanged up to `from`, then the length density 1 + (k-1)·smoothstep rising over `ramp`, k chosen so zEnd lands on `to`; also the local density */
function makeStretch(from, ramp, zEnd, to) {
  const g = (z) => { const x = z - from; if (x <= 0) return 0; if (x <= ramp) { const u = x / ramp; return ramp * (u ** 3 - u ** 4 / 2); } return ramp * 0.5 + (x - ramp); };
  const k1 = (to - zEnd) / g(zEnd);
  return { map: (z) => z + k1 * g(z), density: (z) => 1 + k1 * smooth((z - from) / ramp), k: 1 + k1 };
}
function quatSlerpFromIdentity(q, f) {
  const w = Math.min(1, Math.max(-1, q[3])), a = Math.acos(w) * 2 * f, s = Math.hypot(q[0], q[1], q[2]) || 1;
  return [q[0] / s * Math.sin(a / 2), q[1] / s * Math.sin(a / 2), q[2] / s * Math.sin(a / 2), Math.cos(a / 2)];
}
/** column-major 4×4: rotation q about the point p */
function rotAbout(q, p) {
  const [x, y, z, w] = q;
  const r = [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)];
  const m = [r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, 0, 0, 0, 1];
  for (let i = 0; i < 3; i++) m[12 + i] = p[i] - (r[i] * p[0] + r[3 + i] * p[1] + r[6 + i] * p[2]);
  return m;
}

async function prepare() {
  const { json, resources } = readGlb(SRC);
  const doc = await io.readJSON({ json, resources });
  const root = doc.getRoot();
  const scene = root.getDefaultScene() || root.listScenes()[0];
  const meshNode = root.listNodes().find((n) => n.getName() === 'Euro' && n.getMesh() && n.getSkin());
  if (!meshNode) throw new Error('no skinned mesh "Euro"');
  const skin = meshNode.getSkin();
  const joints = skin.listJoints();
  if (joints.length !== 17 || skin.getSkeleton()?.getName() !== 'skel_root_2') throw new Error('unexpected Euro skin');
  const byName = (n) => { const j = joints.find((x) => x.getName() === n); if (!j) throw new Error('missing joint ' + n); return j; };
  const forearm = byName('L_Forearm_01');
  const wrist = byName('L_Wrist_02');
  // the bind pose is the inverse binds' (mesh space, metres); the nodes' own transforms
  // are a posed state (spread: how far that pose is from the bind), not used
  const ibmA = skin.getInverseBindMatrices();
  const ibm = joints.map((_, i) => ibmA.getElement(i, []));
  const bind = new Map(joints.map((j, i) => [j, inv(ibm[i])]));
  const C0 = mul(joints[0].getWorldMatrix(), ibm[0]);
  let spread = 0;
  joints.forEach((j, i) => { const c = mul(j.getWorldMatrix(), ibm[i]); for (let k = 0; k < 16; k++) spread = Math.max(spread, Math.abs(c[k] - C0[k])); });
  // the canonical left-hand frame: fingers -Z (wrist → middle knuckle), thumb side +X (little → index knuckle), back of the hand +Y
  const P = (n) => pt(bind.get(byName(n)), [0, 0, 0]);
  const w0 = P('L_Wrist_02');
  const fing = norm(sub(P('L_Finger_Middle_A_06'), w0));
  let side = sub(P('L_Finger_Index_A_03'), P('L_Finger_Pinky_A_09'));
  side = norm(sub(side, fing.map((x) => x * dot(side, fing))));
  const back = cross(side, fing);
  // G: world → canonical. Rows: side → +X, back → +Y, -fing → +Z
  const zc = fing.map((x) => -x);
  const R = [side[0], back[0], zc[0], 0, side[1], back[1], zc[1], 0, side[2], back[2], zc[2], 0, 0, 0, 0, 1];
  const Rw = pt(R, w0);
  const G = R.slice(); G[12] = -Rw[0]; G[13] = -Rw[1]; G[14] = -Rw[2];
  // joints: rigid world in the canonical frame; then locals
  const W = new Map();
  let scale = 1;
  for (const j of joints) { const [m, s] = rigid(mul(G, bind.get(j))); W.set(j, m); scale = s; }
  // girth axes (bone origin, unit direction to its children, or from its parent for a leaf), in the model's own bind, before the thumb re-pose and the forearm's move
  const kids = new Map(joints.map((j) => [j, joints.filter((c) => c.getParentNode?.() === j)]));
  const origin = (j) => W.get(j).slice(12, 15);
  const girthAxes = joints.map((j) => {
    const o = origin(j);
    let d;
    if (j === wrist || j === forearm) d = sub(origin(forearm), origin(wrist)); // the arm's axis, through the wrist
    else if (kids.get(j).length) { const m = [0, 0, 0]; for (const c of kids.get(j)) { const p = origin(c); for (let i = 0; i < 3; i++) m[i] += p[i] / kids.get(j).length; } d = sub(m, o); }
    else d = sub(o, origin(j.getParentNode()));
    return { o, a: norm(d) };
  });
  // the thumb re-pose: Thumb_A, B and C turned rigidly about the CMC joint
  const thumbChain = ['L_Finger_Thumb_A_00', 'L_Finger_Thumb_B_015', 'L_Finger_Thumb_C_016'].map(byName);
  const cmc = W.get(thumbChain[0]).slice(12, 15);
  const repose = rotAbout(quatSlerpFromIdentity(REPOSE_Q, REPOSE_FRACTION), cmc);
  for (const j of thumbChain) W.set(j, mul(repose, W.get(j)));
  // the forearm's length: the mesh's far end (canonical frame) is brought to the robot's; the bone sits at the elbow end and moves with it
  const stretch = (() => {
    const pos = meshNode.getMesh().listPrimitives()[0].getAttribute('POSITION'), e = [];
    let zEnd = -Infinity;
    for (let i = 0; i < pos.getCount(); i++) zEnd = Math.max(zEnd, pt(G, pos.getElement(i, e))[2]);
    const st = makeStretch(STRETCH_FROM, STRETCH_RAMP, zEnd, FOREARM_LENGTH);
    st.zEnd = zEnd;
    return st;
  })();
  {
    const f = W.get(forearm).slice();
    f[14] = stretch.map(f[14]);
    W.set(forearm, f);
  }
  for (const j of joints) {
    const parent = joints.includes(j.getParentNode?.() ?? null) ? j.getParentNode() : null;
    const local = parent ? mul(inv(W.get(parent)), W.get(j)) : W.get(j);
    j.setTranslation(local.slice(12, 15)).setRotation(quatOf(local)).setScale([1, 1, 1]);
  }
  // vertices and normals: v' = G · v (mesh space is the bind's)
  const GC = G;
  const N = inv(GC); // normals by the inverse transpose
  for (const prim of meshNode.getMesh().listPrimitives()) {
    const pos = prim.getAttribute('POSITION'), nrm = prim.getAttribute('NORMAL');
    const e = [];
    for (let i = 0; i < pos.getCount(); i++) pos.setElement(i, pt(GC, pos.getElement(i, e)));
    if (nrm) for (let i = 0; i < nrm.getCount(); i++) {
      const n = nrm.getElement(i, e);
      nrm.setElement(i, norm([0, 1, 2].map((r) => N[r * 4] * n[0] + N[r * 4 + 1] * n[1] + N[r * 4 + 2] * n[2])));
    }
  }
  // slimmer: each vertex's offset from the axis of every bone it is skinned to is scaled by GIRTH (weighted by the skin weights);
  // normals take the inverse (1/GIRTH across the axis), blended the same way. Done on the model's own bind (axes above), before
  // the thumb re-pose, which then carries the slimmer skin along and relaxes its web as before
  {
    const prim = meshNode.getMesh().listPrimitives()[0];
    const J = prim.getAttribute('JOINTS_0'), WT = prim.getAttribute('WEIGHTS_0'), pp = prim.getAttribute('POSITION'), nn = prim.getAttribute('NORMAL');
    let maxMove = 0;
    for (let i = 0; i < pp.getCount(); i++) {
      const v = pp.getElement(i, []).slice(), n = nn.getElement(i, []);
      const jj = J.getElement(i, []), ww = WT.getElement(i, []);
      const d = [0, 0, 0], nd = [0, 0, 0];
      for (let k = 0; k < 4; k++) {
        if (!(ww[k] > 0)) continue;
        const { o, a } = girthAxes[jj[k]];
        const r = sub(v, o), t = dot(r, a), perp = [r[0] - t * a[0], r[1] - t * a[1], r[2] - t * a[2]];
        const nt = dot(n, a);
        for (let c = 0; c < 3; c++) { d[c] -= (1 - GIRTH) * ww[k] * perp[c]; nd[c] += ww[k] * (n[c] + (1 / GIRTH - 1) * (n[c] - nt * a[c])); }
      }
      maxMove = Math.max(maxMove, Math.hypot(...d));
      pp.setElement(i, [v[0] + d[0], v[1] + d[1], v[2] + d[2]]); nn.setElement(i, norm(nd));
    }
    console.log('Euro: girth x' + GIRTH + ' (max skin move ' + (maxMove * 1000).toFixed(1) + ' mm)');
  }
  // the skin follows the re-posed thumb: v' = v + t (P v - v), t the thumb's share, relaxed (harmonic over the mesh) so
  // the web between the thumb and the palm is stretched smoothly instead of folded; normals turn with it (same t)
  {
    const prim = meshNode.getMesh().listPrimitives()[0];
    const J = prim.getAttribute('JOINTS_0'), WT = prim.getAttribute('WEIGHTS_0'), pp = prim.getAttribute('POSITION'), nn = prim.getAttribute('NORMAL');
    const nv = pp.getCount(), I = prim.getIndices().getArray();
    const idxOf = (n) => joints.indexOf(byName(n));
    const thumbIdx = new Set(thumbChain.map((j) => joints.indexOf(j)));
    const fingerIdx = new Set(joints.map((j, i) => i).filter((i) => /Finger_(Index|Middle|Ring|Pinky)_/.test(joints[i].getName())));
    const t0 = new Float64Array(nv), fing = new Float64Array(nv);
    for (let i = 0; i < nv; i++) { const jj = J.getElement(i, []), ww = WT.getElement(i, []); for (let k = 0; k < 4; k++) { if (thumbIdx.has(jj[k])) t0[i] += ww[k]; if (fingerIdx.has(jj[k])) fing[i] += ww[k]; } }
    const key = (i) => pp.getElement(i, []).map((x) => Math.round(x * 1e5)).join(',');
    const gid = new Int32Array(nv), keyOf = new Map(), members = [];
    for (let i = 0; i < nv; i++) { const k = key(i); if (!keyOf.has(k)) { keyOf.set(k, members.length); members.push([]); } gid[i] = keyOf.get(k); members[gid[i]].push(i); }
    const ng = members.length, nb = Array.from({ length: ng }, () => new Set());
    for (let q = 0; q < I.length; q += 3) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) if (a !== b) nb[gid[I[q + a]]].add(gid[I[q + b]]);
    const tg = new Float64Array(ng), fixed = new Uint8Array(ng);
    for (let g = 0; g < ng; g++) {
      const i = members[g][0], p = pp.getElement(i, []);
      const d = Math.hypot(p[0] - cmc[0], p[1] - cmc[1], p[2] - cmc[2]);
      const tt = Math.max(...members[g].map((m) => t0[m])), ff = Math.max(...members[g].map((m) => fing[m]));
      if (tt > 0.999) { tg[g] = 1; fixed[g] = 1; } else if (d > REPOSE_FAR || ff > 0.5) { tg[g] = 0; fixed[g] = 1; } else tg[g] = tt;
    }
    for (let it = 0; it < 600; it++) for (let g = 0; g < ng; g++) if (!fixed[g] && nb[g].size) { let s = 0; for (const h of nb[g]) s += tg[h]; tg[g] = s / nb[g].size; }
    const P = repose, e = [];
    let moved = 0, partial = 0;
    for (let i = 0; i < nv; i++) {
      const tt = tg[gid[i]];
      if (tt <= 0) continue;
      moved++; if (tt < 1) partial++;
      const v = pp.getElement(i, e), pv = pt(P, v);
      pp.setElement(i, [0, 1, 2].map((c) => v[c] + tt * (pv[c] - v[c])));
      const n = nn.getElement(i, []);
      const pn = [0, 1, 2].map((r) => P[r] * n[0] + P[4 + r] * n[1] + P[8 + r] * n[2]);
      nn.setElement(i, norm([0, 1, 2].map((c) => n[c] + tt * (pn[c] - n[c]))));
    }
    // the web's concave side is compressed by the turn: relax the blended band (Taubin smoothing, which does not shrink) and
    // recompute its normals from the faces, so the surface is unfolded
    {
      const band = new Uint8Array(ng);
      for (let g = 0; g < ng; g++) if (tg[g] > 0 && tg[g] < 1) band[g] = 1;
      for (let ring = 0; ring < REPOSE_RING; ring++) { const add = []; for (let g = 0; g < ng; g++) if (band[g]) for (const h of nb[g]) if (!band[h] && tg[h] > 0 && tg[h] <= 1) add.push(h); for (const h of add) band[h] = 1; }
      const cur = Array.from({ length: ng }, (_, g) => pp.getElement(members[g][0], []));
      const step = (lam) => {
        const nxt = cur.map((p) => p.slice());
        for (let g = 0; g < ng; g++) if (band[g] && nb[g].size) {
          for (let c = 0; c < 3; c++) { let s = 0; for (const h of nb[g]) s += cur[h][c]; nxt[g][c] = cur[g][c] + lam * (s / nb[g].size - cur[g][c]); }
        }
        for (let g = 0; g < ng; g++) cur[g] = nxt[g];
      };
      for (let it = 0; it < REPOSE_SMOOTH; it++) { step(0.5); step(-0.53); }
      for (let i = 0; i < nv; i++) if (band[gid[i]]) pp.setElement(i, cur[gid[i]]);
      // normals of the band: area-weighted welded face normals
      const fnAcc = Array.from({ length: ng }, () => [0, 0, 0]);
      const pos2 = (i) => pp.getElement(i, []);
      for (let q = 0; q < I.length; q += 3) {
        const a = pos2(I[q]), b = pos2(I[q + 1]), c = pos2(I[q + 2]);
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const f = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
        for (let r = 0; r < 3; r++) { const acc = fnAcc[gid[I[q + r]]]; acc[0] += f[0]; acc[1] += f[1]; acc[2] += f[2]; }
      }
      let renormed = 0;
      for (let i = 0; i < nv; i++) if (band[gid[i]]) { const a = fnAcc[gid[i]]; if (Math.hypot(...a) > 0) { nn.setElement(i, norm(a)); renormed++; } }
      console.log('Euro: thumb web relaxed on ' + band.reduce((s, x) => s + x, 0) + ' welded vertices, ' + renormed + ' normals recomputed');
    }
    // the skin's weights follow the same blend (the bind is now unfolded; the run-time turns from it are small): a blended
    // vertex gets the thumb share tg, split over Thumb_A/B/C as it was (all on A when it had none), the rest over the bones
    // it already had (the wrist when it had none), four influences at most
    if (REPOSE_WEIGHTS) {
      const wristI = joints.indexOf(wrist), aI = joints.indexOf(thumbChain[0]);
      let rew = 0;
      for (let i = 0; i < nv; i++) {
        const s = tg[gid[i]];
        if (!(s > 0 && s < 1)) continue;
        const jj = J.getElement(i, []), ww = WT.getElement(i, []);
        const th = new Map(), ot = new Map();
        let tsum = 0, osum = 0;
        for (let k = 0; k < 4; k++) if (ww[k] > 0) { if (thumbIdx.has(jj[k])) { th.set(jj[k], (th.get(jj[k]) ?? 0) + ww[k]); tsum += ww[k]; } else { ot.set(jj[k], (ot.get(jj[k]) ?? 0) + ww[k]); osum += ww[k]; } }
        if (!tsum) th.set(aI, 1), tsum = 1;
        if (!osum) ot.set(wristI, 1), osum = 1;
        const nw = new Map();
        for (const [b, w] of th) nw.set(b, s * w / tsum);
        for (const [b, w] of ot) nw.set(b, (nw.get(b) ?? 0) + (1 - s) * w / osum);
        const top = [...nw.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
        const sum = top.reduce((x, y) => x + y[1], 0);
        while (top.length < 4) top.push([top[0][0], 0]);
        J.setElement(i, top.map((x) => x[0])); WT.setElement(i, top.map((x) => x[1] / sum));
        rew++;
      }
      console.log('Euro: thumb-web skin weights re-blended on ' + rew + ' vertices');
    }
    if (WEB_SMOOTH > 0 || WEB_FINGER) {
      const nj = joints.length, gw = Array.from({ length: ng }, () => new Float64Array(nj)), gthumb = new Float64Array(ng);
      for (let g = 0; g < ng; g++) { for (const i of members[g]) { const jj = J.getElement(i, []), ww = WT.getElement(i, []); for (let k = 0; k < 4; k++) gw[g][jj[k]] += ww[k] / members[g].length; } for (const b of thumbIdx) gthumb[g] += gw[g][b]; }
      const web = new Uint8Array(ng);
      for (let g = 0; g < ng; g++) {
        const q = pp.getElement(members[g][0], []), d = Math.hypot(q[0] - cmc[0], q[1] - cmc[1], q[2] - cmc[2]);
        const ff = [...fingerIdx].reduce((x, b) => x + gw[g][b], 0);
        if (d <= WEB_RADIUS && gthumb[g] > 0.001 && gthumb[g] < 0.999 && ff <= WEB_FMAX) web[g] = 1;
      }
      for (let ring = 0; ring < WEB_RING; ring++) { const add = []; for (let g = 0; g < ng; g++) if (web[g]) for (const h of nb[g]) if (!web[h] && gthumb[h] < 0.999 && [...fingerIdx].reduce((x, bb) => x + gw[h][bb], 0) <= WEB_FMAX) add.push(h); for (const h of add) web[h] = 1; }
      if (WEB_FINGER) {
        const wristI = joints.indexOf(wrist), knuckle = new Map([...fingerIdx].map((b) => [b, W.get(joints[b]).slice(12, 15)]));
        for (let g = 0; g < ng; g++) if (web[g]) {
          const q = pp.getElement(members[g][0], []);
          for (const b of fingerIdx) { if (!(gw[g][b] > 0)) continue; const k = knuckle.get(b), d = Math.hypot(q[0] - k[0], q[1] - k[1], q[2] - k[2]); const keep = 1 - smooth((d - WEB_FINGER[0]) / (WEB_FINGER[1] - WEB_FINGER[0])); gw[g][wristI] += gw[g][b] * (1 - keep); gw[g][b] *= keep; }
        }
      }
      for (let it = 0; it < WEB_SMOOTH; it++) {
        const nxt = gw.map((w) => w.slice());
        for (let g = 0; g < ng; g++) if (web[g] && nb[g].size) for (let b = 0; b < nj; b++) { let sum = 0; for (const h of nb[g]) sum += gw[h][b]; nxt[g][b] = (1 - WEB_ALPHA) * gw[g][b] + WEB_ALPHA * sum / nb[g].size; }
        for (let g = 0; g < ng; g++) gw[g] = nxt[g];
      }
      let sm = 0;
      for (let g = 0; g < ng; g++) if (web[g]) {
        const top = [...gw[g].entries()].filter((x) => x[1] > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4);
        const sum = top.reduce((x, y) => x + y[1], 0);
        while (top.length < 4) top.push([top[0][0], 0]);
        for (const i of members[g]) { J.setElement(i, top.map((x) => x[0])); WT.setElement(i, top.map((x) => x[1] / sum)); }
        sm++;
      }
      console.log('Euro: thumb-web weights smoothed (' + WEB_SMOOTH + ' passes) on ' + sm + ' welded vertices');
    }
    console.log('Euro: thumb re-pose ' + (Math.acos(Math.min(1, REPOSE_Q[3])) * 2 * REPOSE_FRACTION * 180 / Math.PI).toFixed(1) + ' deg about the CMC; skin moved on ' + moved + ' vertices (' + partial + ' blended)');
  }
  // longer: z' = stretch.map(z) (a normal's z share shrinks by the local density), and the wrist bone's share of the forearm skin
  // fades out smoothly over TWIST_SPREAD, so the wrist's twist and bend are spread along the arm
  {
    const prim = meshNode.getMesh().listPrimitives()[0];
    const J = prim.getAttribute('JOINTS_0'), WT = prim.getAttribute('WEIGHTS_0'), pp = prim.getAttribute('POSITION'), nn = prim.getAttribute('NORMAL');
    const wristI = joints.indexOf(wrist);
    let spreadN = 0;
    for (let i = 0; i < pp.getCount(); i++) {
      const p = pp.getElement(i, []).slice(), jj = J.getElement(i, []), ww = WT.getElement(i, []);
      const z2 = stretch.map(p[2]);
      if (z2 !== p[2]) { const n = nn.getElement(i, []); nn.setElement(i, norm([n[0], n[1], n[2] / stretch.density(p[2])])); p[2] = z2; pp.setElement(i, p); }
      if (p[2] > 0 && ww[0] > 0) {
        const wanted = TWIST_WRIST_SHARE * (1 - smooth(p[2] / TWIST_SPREAD));
        let cur = 0; for (let k = 0; k < 4; k++) if (jj[k] === wristI) cur += ww[k];
        const add = wanted - cur;
        if (add > 1e-4) {
          const w2 = Array.from(ww).map((x) => x * (1 - add)), j2 = Array.from(jj);
          let slot = j2.indexOf(wristI);
          if (slot < 0) { slot = w2.indexOf(Math.min(...w2)); j2[slot] = wristI; w2[slot] = 0; }
          w2[slot] += add;
          const sum = w2.reduce((x, y) => x + y, 0);
          J.setElement(i, j2); WT.setElement(i, w2.map((x) => x / sum));
          spreadN++;
        }
      }
    }
    console.log('Euro: forearm end ' + (stretch.zEnd * 1000).toFixed(1) + ' -> ' + (FOREARM_LENGTH * 1000).toFixed(1) + ' mm (x' + stretch.k.toFixed(3) + ' along the arm); wrist share spread on ' + spreadN + ' vertices');
  }
  // the virtual meta joints (identity, at the wrist's origin), appended to the skin: JOINTS_0 indices are unchanged
  const added = [];
  for (const [digit, name] of Object.entries(META)) {
    const a = byName(digit === 'Thumb' ? 'L_Finger_Thumb_A_00' : 'L_Finger_' + digit + '_A_' + { Index: '03', Middle: '06', Ring: '012', Pinky: '09' }[digit]);
    const m = doc.createNode(name);
    wrist.removeChild(a);
    wrist.addChild(m);
    m.addChild(a);
    added.push(m);
  }
  // world matrices after the edit (rigid, canonical): the inverse binds are their inverses
  const all = [...joints, ...added];
  for (const j of added) skin.addJoint(j);
  scene.listChildren().forEach((c) => scene.removeChild(c));
  for (const n of root.listNodes()) for (const c of n.listChildren()) if (c === forearm || c === meshNode) n.removeChild(c);
  meshNode.setTranslation([0, 0, 0]).setRotation([0, 0, 0, 1]).setScale([1, 1, 1]).setName('HumanHandEuroMesh');
  scene.addChild(forearm).addChild(meshNode);
  const ibmOut = new Float32Array(all.length * 16);
  all.forEach((j, i) => ibmOut.set(inv(j.getWorldMatrix()), i * 16));
  ibmA.setArray(ibmOut);
  skin.setSkeleton(forearm);
  // drop everything else: the other variant, the static arms, the wrappers and their materials/images
  const kept = new Set([meshNode, ...all]);
  for (const n of root.listNodes()) if (!kept.has(n)) n.dispose();
  for (const s of root.listSkins()) if (s !== skin) s.dispose();
  const mat = meshNode.getMesh().listPrimitives()[0].getMaterial();
  mat.setMetallicFactor(0).setName('HumanHandEuro');
  for (const m of root.listMaterials()) if (m !== mat) m.dispose();
  for (const t of root.listTextures()) if (!t.getImage()?.byteLength) t.dispose();
  root.getAsset().generator = 'tools/process-human-hand-euro.mjs';
  await doc.transform(prune(), dedup());
  if (!logged) {
    logged = true;
    const bb = meshNode.getMesh().listPrimitives()[0].getAttribute('POSITION');
    console.log('Euro: ' + bb.getCount() + ' vertices; bind spread ' + spread.toExponential(1) + '; skeleton scale folded ' + scale.toFixed(4) + '; bbox ' + bb.getMin([]).map((x) => x.toFixed(3)) + ' / ' + bb.getMax([]).map((x) => x.toFixed(3)) + '; forearm root at ' + forearm.getTranslation().map((x) => x.toFixed(3)) + '; textures ' + root.listTextures().map((t) => t.getURI() + ' ' + t.getSize()).join(', '));
  }
  return doc;
}

await writeVariants(io, prepare, OUT, 'human_hand_euro', { quality: Number(process.env.EURO_WEBP_QUALITY ?? 72) });
