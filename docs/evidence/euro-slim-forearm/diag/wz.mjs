// skin weights along the forearm axis: mean weight of each influence (by name) per 2 cm z bin
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const d = await io.read(process.argv[2]);
const skin = d.getRoot().listSkins()[0], names = skin.listJoints().map((j) => j.getName());
const prim = d.getRoot().listMeshes()[0].listPrimitives()[0];
const P = prim.getAttribute('POSITION'), J = prim.getAttribute('JOINTS_0'), W = prim.getAttribute('WEIGHTS_0');
const bins = {};
for (let i = 0; i < P.getCount(); i++) { const p = P.getElement(i, []); if (p[2] < -0.01) continue; const b = Math.floor(p[2] / 0.02); const j = J.getElement(i, []), w = W.getElement(i, []); const o = (bins[b] ??= { n: 0, w: {} }); o.n++; for (let k = 0; k < 4; k++) o.w[names[j[k]]] = (o.w[names[j[k]]] ?? 0) + w[k]; }
for (const b of Object.keys(bins).sort((a, c) => a - c)) { const o = bins[b]; console.log('z', (b * 0.02).toFixed(2), 'n', o.n, Object.entries(o.w).filter(([, v]) => v / o.n > 0.02).map(([k, v]) => k.replace('L_', '') + ' ' + (v / o.n).toFixed(2)).join('  ')); }
