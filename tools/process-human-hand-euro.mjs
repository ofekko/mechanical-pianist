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

await writeVariants(io, prepare, OUT, 'human_hand_euro', { quality: Number(process.env.EURO_WEBP_QUALITY ?? 82) });
