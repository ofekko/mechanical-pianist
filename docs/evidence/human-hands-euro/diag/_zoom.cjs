const { chromium } = require('playwright');
const [base, q, out, cx, cy, cw, ch] = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 3 });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(base + '?' + q + '&settings=default&quality=medium&ui=0');
  await page.waitForFunction('window.__ready === true', null, { timeout: 300000 });
  const h = new URLSearchParams(q).get('hands');
  await page.waitForFunction((h) => window.app.view.handKind === h, h, { timeout: 120000 });
  if (process.env.TERMS) await page.evaluate(() => { const v = window.app.view; for (const s of ['L','R']) v.hands[s].root.traverse((o) => { if (o.isMesh) { const m = o.material; const orig = m.onBeforeCompile; m.onBeforeCompile = (sh) => { orig(sh); sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', 'float tw = max( 0.0, ( dot( normal, normalize( vec3( -0.4, 0.5, 0.75 ) ) ) + 0.3 ) / 1.3 ); float tr = pow( 1.0 - max( dot( normal, normalize( vViewPosition ) ), 0.0 ), 3.0 ); gl_FragColor = vec4(tw, tr, 0.5*(1.0-tw-tr), 1.0);'); }; m.customProgramCacheKey = () => 'dbg2'; m.needsUpdate = true; } }); });
  if (process.env.FACING) await page.evaluate(() => { const v = window.app.view; for (const s of ['L','R']) v.hands[s].root.traverse((o) => { if (o.isMesh) { const m = o.material; m.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', 'vec3 gN = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition))); float ag = dot(normalize(vNormal), gN); gl_FragColor = vec4(gl_FrontFacing ? 0.0 : 1.0, ag > 0.0 ? 0.6 : 0.0, ag > 0.0 ? 0.0 : 0.6, 1.0);'); }; m.customProgramCacheKey = () => 'dbg'; m.needsUpdate = true; } }); });
  if (process.env.NORMALS) await page.evaluate(async (flat) => { const THREE = await import('/node_modules/three/build/three.module.js'); const v = window.app.view; for (const s of ['L','R']) v.hands[s].root.traverse((o) => { if (o.isMesh) { o.material = new THREE.MeshNormalMaterial({ flatShading: flat === 'flat' }); } }); }, process.env.NORMALS);
  await page.evaluate((t) => window.app.renderAt(t), Number(new URLSearchParams(q).get('t')));
  await page.screenshot({ path: out, type: 'png', clip: { x: +cx, y: +cy, width: +cw, height: +ch } });
  await browser.close();
})();
