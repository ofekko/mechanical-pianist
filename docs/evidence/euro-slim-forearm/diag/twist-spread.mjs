// the wrist bone's share of the skin along the arm (mean per 1 cm ring, vertices with z in the forearm): node twist-spread.mjs <glb>
// the skin's twist at a ring = share x (palm twist relative to the forearm), so the drop of the share per cm is the twist per cm
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const d = await io.read(process.argv[2]);
const names = d.getRoot().listSkins()[0].listJoints().map((j) => j.getName());
const wi = names.indexOf('L_Wrist_02'), prim = d.getRoot().listMeshes()[0].listPrimitives()[0];
const P = prim.getAttribute('POSITION'), J = prim.getAttribute('JOINTS_0'), W = prim.getAttribute('WEIGHTS_0');
const bins = [];
for (let i = 0; i < P.getCount(); i++) { const z = P.getElement(i, [])[2]; if (z < -0.01) continue; const b = Math.floor((z + 0.01) / 0.01); const j = J.getElement(i, []), w = W.getElement(i, []); let s = 0; for (let k = 0; k < 4; k++) if (j[k] === wi) s += w[k]; (bins[b] ??= []).push(s); }
const mean = bins.map((v) => (v ? v.reduce((a, b) => a + b, 0) / v.length : NaN));
let maxDrop = 0, at = 0;
for (let b = 1; b < mean.length; b++) if (mean[b - 1] - mean[b] > maxDrop) { maxDrop = mean[b - 1] - mean[b]; at = b; }
const half = mean.findIndex((m, b) => b > 1 && m < 0.5 * Math.max(...mean.slice(0, 4).filter(Number.isFinite)));
console.log('wrist share per cm (z from -1 cm):', mean.map((m) => (Number.isFinite(m) ? m.toFixed(2) : '-')).join(' '));
console.log('largest drop per cm', maxDrop.toFixed(3), 'at z', ((at - 1) * 0.01 - 0.0).toFixed(2), 'm; ring where the share first falls below half of its wrist value: z', ((half - 1) * 0.01).toFixed(2), 'm');
