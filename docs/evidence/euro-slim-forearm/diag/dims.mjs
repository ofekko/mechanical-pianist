// hand / forearm dimensions of a baked asset (canonical left hand, metres): node dims.mjs <glb>
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const d = await io.read(process.argv[2]);
const skin = d.getRoot().listSkins()[0], names = skin.listJoints().map((j) => j.getName());
const prim = d.getRoot().listMeshes()[0].listPrimitives()[0];
const P = prim.getAttribute('POSITION'), J = prim.getAttribute('JOINTS_0'), W = prim.getAttribute('WEIGHTS_0'), I = prim.getIndices().getArray();
const n = P.getCount(), pos = Array.from({ length: n }, (_, i) => P.getElement(i, []));
const ext = (f, ax) => { const v = pos.filter(f).map((p) => p[ax]); return (Math.max(...v) - Math.min(...v)) * 1000; };
// volume (divergence theorem) of the whole mesh, of the hand part (z <= 0.0) by clipping triangles by centroid
const vol = (sel) => { let v = 0; for (let t = 0; t < I.length; t += 3) { const a = pos[I[t]], b = pos[I[t + 1]], c = pos[I[t + 2]]; if (!sel((a[2] + b[2] + c[2]) / 3)) continue; v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6; } return v * 1e6; };
const wsum = (i, re) => { const j = J.getElement(i, []), w = W.getElement(i, []); let s = 0; for (let k = 0; k < 4; k++) if (re.test(names[j[k]])) s += w[k]; return s; };
const mid = pos.map((_, i) => i).filter((i) => wsum(i, /Middle_B/) > 0.9);
const out = {
  'bbox x (mm) hand z<-0.01': ext((p) => p[2] < -0.01, 0).toFixed(1), 'bbox y (mm) hand': ext((p) => p[2] < -0.01, 1).toFixed(1),
  'palm width at knuckles z -0.09..-0.07 (mm)': ext((p) => p[2] > -0.09 && p[2] < -0.07 && p[1] > -0.03, 0).toFixed(1),
  'palm thickness at z -0.05..-0.04 (mm)': ext((p) => p[2] > -0.05 && p[2] < -0.04 && Math.abs(p[0]) < 0.03, 1).toFixed(1),
  'middle finger B-segment width (mm)': ((Math.max(...mid.map((i) => pos[i][0])) - Math.min(...mid.map((i) => pos[i][0]))) * 1000).toFixed(1),
  'wrist width at z=0 +-5 mm (mm)': ext((p) => Math.abs(p[2]) < 0.005, 0).toFixed(1), 'wrist thickness (mm)': ext((p) => Math.abs(p[2]) < 0.005, 1).toFixed(1),
  'forearm width at z 0.20..0.22 (mm)': ext((p) => p[2] > 0.2 && p[2] < 0.22, 0).toFixed(1), 'forearm height at z 0.20..0.22 (mm)': ext((p) => p[2] > 0.2 && p[2] < 0.22, 1).toFixed(1),
  'hand volume z<0 (cm3)': vol((z) => z < 0).toFixed(1), 'forearm volume per cm of length z 0.05..0.2 (cm3/cm)': (vol((z) => z > 0.05 && z < 0.2) / 15).toFixed(2),
  'mesh z max (mm)': (Math.max(...pos.map((p) => p[2])) * 1000).toFixed(1),
};
console.log(JSON.stringify(out, null, 1));
