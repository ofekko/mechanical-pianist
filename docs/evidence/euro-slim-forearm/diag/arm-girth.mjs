// forearm cross-section extent at fixed z windows (below the stretch zone, z < 0.05, the arm is unstretched): node arm-girth.mjs <glb>
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const d = await io.read(process.argv[2]);
const P = d.getRoot().listMeshes()[0].listPrimitives()[0].getAttribute('POSITION');
const pts = Array.from({ length: P.getCount() }, (_, i) => P.getElement(i, []));
for (const [a, b] of [[0.02, 0.04], [0.045, 0.05]]) { const s = pts.filter((p) => p[2] > a && p[2] < b); const e = (k) => ((Math.max(...s.map((p) => p[k])) - Math.min(...s.map((p) => p[k]))) * 1000).toFixed(1); console.log('z ' + a + '..' + b + ' m: width ' + e(0) + ' mm, height ' + e(1) + ' mm'); }
// forearm end cross-section (the last 2 cm): the end now sits where the mesh's old z=0.14..0.15 section was
const zm = Math.max(...pts.map((p) => p[2])); const s = pts.filter((p) => p[2] > zm - 0.02 && p[2] < zm - 0.005); const e = (k) => ((Math.max(...s.map((p) => p[k])) - Math.min(...s.map((p) => p[k]))) * 1000).toFixed(1);
console.log('arm end (last 2 cm, z max ' + (zm * 1000).toFixed(1) + ' mm): width ' + e(0) + ' mm, height ' + e(1) + ' mm');
