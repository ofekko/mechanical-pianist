import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(process.argv[2] || 'public/assets/human_hand_euro.glb');
const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
const P = prim.getAttribute('POSITION').getArray(), N = prim.getAttribute('NORMAL').getArray(), I = prim.getIndices().getArray();
const nv = P.length / 3;
// weld by position for adjacency
const key = (i) => [0,1,2].map(k => Math.round(P[3*i+k] * 1e5)).join(',');
const acc = new Map(); // key -> sum of area-weighted face normals
const fn = [];
for (let t = 0; t < I.length; t += 3) {
  const [a,b,c] = [I[t],I[t+1],I[t+2]];
  const e1 = [0,1,2].map(k => P[3*b+k]-P[3*a+k]), e2 = [0,1,2].map(k => P[3*c+k]-P[3*a+k]);
  const f = [e1[1]*e2[2]-e1[2]*e2[1], e1[2]*e2[0]-e1[0]*e2[2], e1[0]*e2[1]-e1[1]*e2[0]];
  fn.push(f);
  for (const i of [a,b,c]) { const k = key(i); const s = acc.get(k) || [0,0,0]; for (let q=0;q<3;q++) s[q]+=f[q]; acc.set(k, s); }
}
const bad = [];
for (let i = 0; i < nv; i++) {
  const s = acc.get(key(i)); const l = Math.hypot(...s) || 1; const n = [N[3*i],N[3*i+1],N[3*i+2]];
  const d = (s[0]*n[0]+s[1]*n[1]+s[2]*n[2]) / l; // cos between stored normal and welded face-normal mean
  if (d < Math.cos(50 * Math.PI/180)) bad.push({ i, deg: +(Math.acos(Math.max(-1,Math.min(1,d)))*180/Math.PI).toFixed(0), p: [0,1,2].map(k=>+(P[3*i+k]*1000).toFixed(0)) });
}
console.log('verts', nv, 'stored normal >50deg from welded face-normal mean:', bad.length);
const bb=[[1e9,-1e9],[1e9,-1e9],[1e9,-1e9]]; for(const b of bad) b.p.forEach((v,a)=>{bb[a][0]=Math.min(bb[a][0],v);bb[a][1]=Math.max(bb[a][1],v)}); console.log('bbox mm (x,y,z)', JSON.stringify(bb));
console.log(JSON.stringify(bad.slice(0,25)));
