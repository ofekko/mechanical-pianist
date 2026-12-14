import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { writeFileSync } from 'node:fs';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const d = await io.read(process.argv[2]);
const prim = d.getRoot().listMeshes()[0].listPrimitives()[0];
const P = prim.getAttribute('POSITION'), U = prim.getAttribute('TEXCOORD_0'), I = prim.getIndices().getArray();
const n = P.getCount();
// z bins
const bins = {};
for (let i = 0; i < n; i++) { const p = P.getElement(i, []), u = U.getElement(i, []); const b = Math.floor(p[2] * 100); if (p[2] < -0.0) continue; (bins[b] ??= []).push([...p, ...u]); }
for (const b of Object.keys(bins).sort((a, c) => a - c)) { const v = bins[b]; const f = (k) => [Math.min(...v.map(x => x[k])), Math.max(...v.map(x => x[k]))].map(x => x.toFixed(3)).join('..'); console.log('z', (b/100).toFixed(2), 'n', v.length, 'x', f(0), 'y', f(1), 'u', f(3), 'v', f(4)); }
const tex = d.getRoot().listTextures()[0];
writeFileSync('/tmp/euro_albedo.webp', tex.getImage());
