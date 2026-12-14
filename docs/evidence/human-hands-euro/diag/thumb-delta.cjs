const { chromium } = require('playwright');
const [base, demos = 'nocturne,etudes'] = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const all = [];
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
      const out = { R: [], L: [] };
      const meshes = {};
      for (const s of ['L', 'R']) v.hands[s].root.traverse((o) => { if (o.isSkinnedMesh) meshes[s] = o; });
      const idxA = meshes.R.skeleton.bones.findIndex((b) => b.name === 'L_Finger_Thumb_A_00');
      const D = new THREE.Matrix4(), tmp = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3();
      for (let t = 0.5; t < Math.min(dur, 80); t += 0.4) {
        app.renderAt(t);
        for (const s of ['L', 'R']) {
          const m = meshes[s]; m.skeleton.update();
          tmp.fromArray(m.skeleton.boneMatrices, idxA * 16);
          D.copy(m.bindMatrixInverse).multiply(tmp).multiply(m.bindMatrix);
          D.decompose(p, q, sc);
          out[s].push([q.x, q.y, q.z, q.w, p.x, p.y, p.z]);
        }
      }
      return out;
    });
    all.push([demo, res]);
    await page.close();
  }
  await browser.close();
  require('fs').writeFileSync('/workspace/euro-work/thumb-deltas.json', JSON.stringify(all));
  console.log('ok');
})();
