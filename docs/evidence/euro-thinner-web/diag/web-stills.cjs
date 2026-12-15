// node web-stills.cjs <base> <outDir> <prefix> <demo> <side L|R> <t1,t2,...>: SwiftShader macro stills (960x540) of one hand's
// thumb-index web: a free camera above the keys on the player's side (offset OFF="x,y,z" m from the web, default 0.03,0.13,0.11),
// aimed at the midpoint of the hand's Thumb_B and Index_A joints at each time. Env FL (focal length, mm, default 55), TARGET
// (a bone-name regex pair "a|b" to aim between instead). Motion blur and depth of field are turned off.
const { chromium } = require('playwright');
const [base, out, prefix, demo, side, ts] = process.argv.slice(2);
const OFF = (process.env.OFF || '0.03,0.13,0.11').split(',').map(Number), FL = Number(process.env.FL || 55);
const [ta, tb] = (process.env.TARGET || 'Thumb_B|Index_A').split('|');
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(base + '?demo=' + demo + '&t=1&camera=follow&hands=human2&handtier=high&settings=default&quality=medium&ui=0');
  await page.waitForFunction('window.__ready === true', null, { timeout: 300000 });
  await page.waitForFunction(() => window.app.view.handKind === 'human2', null, { timeout: 120000 });
  // stills, not motion: no motion blur, no depth of field (both would hide the skin's shape)
  await page.evaluate(() => { const l = window.app.view.look; l.motionBlurOn = false; if ('dof' in l) l.dof = false; });
  for (const t of ts.split(',').map(Number)) {
    const T = await page.evaluate(([t, side, ta, tb]) => {
      const app = window.app; app.renderAt(t);
      let m; app.view.hands[side].root.traverse((o) => { if (o.isSkinnedMesh) m = o; });
      const pick = (re) => { const b = m.skeleton.bones.find((x) => new RegExp(re).test(x.name)); b.updateMatrixWorld(true); const e = b.matrixWorld.elements; return [e[12], e[13], e[14]]; };
      const a = pick(ta), b = pick(tb);
      return [0, 1, 2].map((i) => (a[i] + b[i]) / 2);
    }, [t, side, ta, tb]);
    const off = side === 'L' ? [-OFF[0], OFF[1], OFF[2]] : OFF;
    const P = [T[0] + off[0], T[1] + off[1], T[2] + off[2]];
    await page.evaluate(([P, T, FL]) => {
      const mk = (a) => Object.assign(Object.create(Object.getPrototypeOf(window.app.freeCam.state().position)), { x: a[0], y: a[1], z: a[2] });
      if (window.app.camera?.kind !== 'free') window.app.setCamera('free');
      window.app.freeCam.enter({ position: mk(P), target: mk(T), focalLength: FL, fstop: 16, focus: Math.hypot(P[0] - T[0], P[1] - T[1], P[2] - T[2]), roll: 0 });
    }, [P, T, FL]);
    await page.evaluate((t) => window.app.renderAt(t), t);
    await page.screenshot({ path: out + '/' + prefix + '-' + demo + '-' + side + '-t' + t + '.jpg', type: 'jpeg', quality: 90, timeout: 180000 });
    console.log('wrote', prefix, demo, side, t, 'target', T.map((x) => x.toFixed(3)).join(','));
  }
  await browser.close();
})();
