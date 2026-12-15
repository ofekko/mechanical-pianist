// the farthest vertex skinned (>= 50%) to each C bone, along the bone's +Y (m): the basis of HUMAN_2.tipLocal
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const inv = (m) => { // rigid inverse of a column-major matrix with unit scale
  const o = new Array(16).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[c * 4 + r] = m[r * 4 + c];
  for (let r = 0; r < 3; r++) o[12 + r] = -(o[r] * m[12] + o[4 + r] * m[13] + o[8 + r] * m[14]);
  o[15] = 1; return o; };
const d = await io.read(process.argv[2]);
const skin = d.getRoot().listSkins()[0], joints = skin.listJoints();
const prim = d.getRoot().listMeshes()[0].listPrimitives()[0];
const P = prim.getAttribute('POSITION'), J = prim.getAttribute('JOINTS_0'), W = prim.getAttribute('WEIGHTS_0');
for (const [ji, j] of joints.entries()) {
  if (!/_C_/.test(j.getName())) continue;
  const m = inv(j.getWorldMatrix());
  let best = -Infinity, thick = 0;
  const ys = [];
  for (let i = 0; i < P.getCount(); i++) {
    const jj = J.getElement(i, []), ww = W.getElement(i, []);
    let w = 0; for (let k = 0; k < 4; k++) if (jj[k] === ji) w += ww[k];
    if (w < 0.5) continue;
    const p = P.getElement(i, []); const l = [0, 1, 2].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
    ys.push(l); best = Math.max(best, l[1]);
  }
  // pad thickness at the tip: extent (x,z) of vertices within 3 mm of the farthest
  const near = ys.filter((l) => l[1] > best - 0.003); const ext = [0, 2].map((a) => Math.max(...near.map((l) => l[a])) - Math.min(...near.map((l) => l[a])));
  console.log(j.getName(), 'farthest', (best * 1000).toFixed(2), 'mm; width/depth within 3 mm of the apex', ext.map((e) => (e * 1000).toFixed(1)).join(' x '));
}
