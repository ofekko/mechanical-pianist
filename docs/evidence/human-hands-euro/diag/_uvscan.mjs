import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import sharp from 'sharp';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read('public/assets/human_hand_euro.glb');
const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
const pos = prim.getAttribute('POSITION').getArray(), uv = prim.getAttribute('TEXCOORD_0').getArray(), idx = prim.getIndices().getArray();
const img = await sharp('/workspace/human-hands-3/textures/Euro_Albedo.jpg').raw().toBuffer({ resolveWithObject: true });
const W = img.info.width, H = img.info.height, ch = img.info.channels, d = img.data;
const px = (u, v) => { const x = Math.min(W - 1, Math.max(0, Math.floor(u * W))), y = Math.min(H - 1, Math.max(0, Math.floor(v * H))); const o = (y * W + x) * ch; return [d[o], d[o + 1], d[o + 2]]; };
const bg = px(0.99, 0.01); console.log('bg', bg, 'W', W);
let bad = [], n = idx.length / 3;
for (let t = 0; t < n; t++) {
  const i = [idx[3*t], idx[3*t+1], idx[3*t+2]];
  let worst = 0;
  const pts = [];
  for (const k of i) pts.push([uv[2*k], uv[2*k+1]]);
  const cu = (pts[0][0]+pts[1][0]+pts[2][0])/3, cv = (pts[0][1]+pts[1][1]+pts[2][1])/3;
  const samples = [...pts, [cu, cv]].map(p => px(p[0], p[1]));
  let close = 0;
  for (const s of samples) { const dd = Math.hypot(s[0]-bg[0], s[1]-bg[1], s[2]-bg[2]); if (dd < 22) close++; }
  if (close >= 1) { const c = i.reduce((a,k)=>[a[0]+pos[3*k]/3,a[1]+pos[3*k+1]/3,a[2]+pos[3*k+2]/3],[0,0,0]); bad.push({t, close, c: c.map(x=>+(x*1000).toFixed(1)), uv:[+cu.toFixed(3),+cv.toFixed(3)]}); }
}
console.log('tris', n, 'near-bg', bad.length);
console.log(JSON.stringify(bad.slice(0, 40)));
const bb=[[1e9,-1e9],[1e9,-1e9],[1e9,-1e9]]; for(const b of bad) b.c.forEach((v,a)=>{bb[a][0]=Math.min(bb[a][0],v);bb[a][1]=Math.max(bb[a][1],v)}); console.log('bbox mm',JSON.stringify(bb));
