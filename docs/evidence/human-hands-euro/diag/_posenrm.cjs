const { chromium } = require('playwright');
const [base, side] = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(base + '?demo=etudes&t=10.25&camera=follow&hands=human2&handtier=high&settings=default&quality=medium&ui=0');
  await page.waitForFunction('window.__ready === true', null, { timeout: 300000 });
  await page.waitForFunction((h) => window.app.view.handKind === h, 'human2', { timeout: 120000 });
  const out = await page.evaluate(async (side) => {
    const THREE = await import('/node_modules/three/build/three.module.js');
    const app = window.app, v = app.view; app.renderAt(10.25);
    let mesh; v.hands[side].root.traverse((o) => { if (o.isSkinnedMesh) mesh = o; });
    mesh.updateWorldMatrix(true, true); mesh.skeleton.update();
    const g = mesh.geometry, pos = g.attributes.position, nor = g.attributes.normal, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    const sk = mesh.skeleton, bm = sk.boneMatrices;
    const n = pos.count; const P = new Float32Array(n*3), N = new Float32Array(n*3);
    const m = new THREE.Matrix4(), tmp = new THREE.Matrix4(), full = new THREE.Matrix4(), p = new THREE.Vector3(), nn = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      m.elements.fill(0);
      for (let k = 0; k < 4; k++) { const w = sw.getComponent(i,k); if (!w) continue; tmp.fromArray(bm, si.getComponent(i,k)*16); for (let e = 0; e < 16; e++) m.elements[e] += w * tmp.elements[e]; }
      full.copy(mesh.bindMatrixInverse).multiply(m).multiply(mesh.bindMatrix);
      p.fromBufferAttribute(pos, i).applyMatrix4(full); nn.fromBufferAttribute(nor, i).transformDirection(full);
      P[i*3]=p.x; P[i*3+1]=p.y; P[i*3+2]=p.z; N[i*3]=nn.x; N[i*3+1]=nn.y; N[i*3+2]=nn.z;
    }
    const I = g.index.array; const acc = new Map(); const key = (i) => [0,1,2].map(k => Math.round(P[3*i+k]*1e5)).join(',');
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), f = new THREE.Vector3();
    for (let t = 0; t < I.length; t += 3) { a.fromArray(P,3*I[t]); b.fromArray(P,3*I[t+1]); c.fromArray(P,3*I[t+2]); f.subVectors(b,a).cross(c.sub(a)); for (let q=0;q<3;q++){ const k=key(I[t+q]); const s=acc.get(k)||[0,0,0]; s[0]+=f.x;s[1]+=f.y;s[2]+=f.z; acc.set(k,s);} }
    const bad = [];
    for (let i = 0; i < n; i++) { const s = acc.get(key(i)); const l = Math.hypot(...s)||1; const d = (s[0]*N[3*i]+s[1]*N[3*i+1]+s[2]*N[3*i+2])/l; if (d < Math.cos(50*Math.PI/180)) { const top = []; for (let k=0;k<4;k++) if (sw.getComponent(i,k)>0.05) top.push(sk.bones[si.getComponent(i,k)].name+':'+sw.getComponent(i,k).toFixed(2)); bad.push({ i, deg: Math.round(Math.acos(Math.max(-1,Math.min(1,d)))*180/Math.PI), world: [P[3*i],P[3*i+1],P[3*i+2]].map(x=>+(x*1000).toFixed(0)), top }); } }
    return { n, bad: bad.length, sample: bad.slice(0,60) , bones: sk.bones.map(b=>b.name+' s='+b.scale.toArray().map(x=>x.toFixed(3)).join('/')) };
  }, side);
  console.log(JSON.stringify(out));
  await browser.close();
})();
