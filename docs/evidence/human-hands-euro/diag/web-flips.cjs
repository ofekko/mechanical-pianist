// node web-flips.cjs <base> <demos> : per frame, how many skinned vertices have a skinned normal > 50 deg off the (welded) skinned face normals,
// in the thumb-web band (a weight on Thumb_A and on a non-thumb bone) and in total. SwiftShader not needed for the numbers (CPU skinning as three does it).
const { chromium } = require('playwright');
const [base, demos = 'nocturne,etudes'] = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (const demo of demos.split(',')) {
    const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
    page.on('pageerror', (e) => console.error('page error:', e.message));
    await page.goto(base + '?demo=' + demo + '&t=1&camera=follow&hands=human2&handtier=high&settings=default&quality=low&ui=0');
    await page.waitForFunction('window.__ready === true', null, { timeout: 300000 });
    await page.waitForFunction((h) => window.app.view.handKind === h, 'human2', { timeout: 120000 });
    const res = await page.evaluate(async () => {
      const THREE = await import('/node_modules/three/build/three.module.js');
      const app = window.app, v = app.view;
      const dur = app.piece.timeline.duration ?? 60;
      const meshes = {};
      for (const s of ['L', 'R']) v.hands[s].root.traverse((o) => { if (o.isSkinnedMesh) meshes[s] = o; });
      const m0 = meshes.R, g = m0.geometry; let pos = g.attributes.position, nor = g.attributes.normal, si = g.attributes.skinIndex, sw = g.attributes.skinWeight; const n = pos.count;
      const names = m0.skeleton.bones.map((b) => b.name);
      /* band is computed on the right-hand template's geometry; the left hand's own geometry is its mirror, vertex for vertex */ const isThumb = names.map((x) => /Thumb_[ABC]_/.test(x)), isA = names.map((x) => /Thumb_A_/.test(x));
      const band = new Uint8Array(n);
      { const ia = names.indexOf('L_Finger_Thumb_A_00'), bw = m0.skeleton.boneInverses[ia].clone().invert(), c = new THREE.Vector3().setFromMatrixPosition(bw), q = new THREE.Vector3();
        for (let i = 0; i < n; i++) { q.fromBufferAttribute(pos, i); if (q.distanceTo(c) > 0.045) continue; let th = 0, fg = 0; for (let k = 0; k < 4; k++) { const b = si.getComponent(i, k), w = sw.getComponent(i, k); if (isThumb[b]) th += w; else if (/Finger_(Index|Middle|Ring|Pinky)_/.test(names[b])) fg += w; } if (th < 0.99 && fg <= 0.5) band[i] = 1; } }
      let I = g.index.array; const key = new Int32Array(n), mp = new Map();
      { const P0 = pos; for (let i = 0; i < n; i++) { const k = [0, 1, 2].map((c) => Math.round(P0.getComponent(i, c) * 1e5)).join(','); if (!mp.has(k)) mp.set(k, mp.size); key[i] = mp.get(k); } }
      const ng = mp.size;
      const out = [], union = new Set();
      const m = new THREE.Matrix4(), tmp = new THREE.Matrix4(), full = new THREE.Matrix4(), p = new THREE.Vector3(), nn = new THREE.Vector3();
      const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), f = new THREE.Vector3();
      for (let t = 0.5; t < Math.min(dur, 80); t += 2) {
        app.renderAt(t);
        for (const s of ['L', 'R']) {
          const mesh = meshes[s]; mesh.skeleton.update(); { const gg = mesh.geometry; pos = gg.attributes.position; nor = gg.attributes.normal; si = gg.attributes.skinIndex; sw = gg.attributes.skinWeight; I = gg.index.array; }
          const bm = mesh.skeleton.boneMatrices;
          const P = new Float32Array(n * 3), N = new Float32Array(n * 3);
          for (let i = 0; i < n; i++) {
            m.elements.fill(0);
            for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (!w) continue; tmp.fromArray(bm, si.getComponent(i, k) * 16); for (let e = 0; e < 16; e++) m.elements[e] += w * tmp.elements[e]; }
            full.copy(mesh.bindMatrixInverse).multiply(m).multiply(mesh.bindMatrix);
            p.fromBufferAttribute(pos, i).applyMatrix4(full); nn.fromBufferAttribute(nor, i).transformDirection(full);
            P[i * 3] = p.x; P[i * 3 + 1] = p.y; P[i * 3 + 2] = p.z; N[i * 3] = nn.x; N[i * 3 + 1] = nn.y; N[i * 3 + 2] = nn.z;
          }
          const acc = new Float64Array(ng * 3);
          for (let q = 0; q < I.length; q += 3) { a.fromArray(P, 3 * I[q]); b.fromArray(P, 3 * I[q + 1]); c.fromArray(P, 3 * I[q + 2]); f.subVectors(b, a).cross(c.sub(a)); for (let r = 0; r < 3; r++) { const gk = key[I[q + r]]; acc[gk * 3] += f.x; acc[gk * 3 + 1] += f.y; acc[gk * 3 + 2] += f.z; } }
          let web = 0, tot = 0;
          for (let i = 0; i < n; i++) {
            const gk = key[i] * 3, l = Math.hypot(acc[gk], acc[gk + 1], acc[gk + 2]) || 1;
            const d = (acc[gk] * N[3 * i] + acc[gk + 1] * N[3 * i + 1] + acc[gk + 2] * N[3 * i + 2]) / l;
            if (d < Math.cos(50 * Math.PI / 180)) { tot++; if (band[i]) { web++; union.add(i); } }
          }
          out.push([t, s, web, tot]);
        }
      }
      return { out, union: union.size, band: band.reduce((x, y) => x + y, 0) };
    });
    const web = res.out.map((r) => r[2]), tot = res.out.map((r) => r[3]);
    const mean = (x) => (x.reduce((s, y) => s + y, 0) / x.length).toFixed(1);
    console.log(demo, 'frames', res.out.length, '| web-band verts', res.band, '| flipped in web per frame: mean', mean(web), 'max', Math.max(...web), '| distinct web verts ever flipped', res.union, '| flipped total per frame: mean', mean(tot), 'max', Math.max(...tot));
    for (const s of ['L', 'R']) { const r = res.out.filter((o) => o[1] === s); console.log('  hand ' + s + ': web flipped mean ' + mean(r.map((o) => o[2])) + ' max ' + Math.max(...r.map((o) => o[2])) + ' | total mean ' + mean(r.map((o) => o[3]))); }
    await page.close();
  }
  await browser.close();
})();
