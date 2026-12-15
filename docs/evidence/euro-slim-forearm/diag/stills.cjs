// node stills.cjs <base> <outDir> <prefix> [shots-json]: SwiftShader stills (960x540). hands=human2 unless a shot says robot.
// Shots: [name, query, kind?]; kind 'forearm' = free camera on the right forearm, 'forearmL' the left.
const { chromium } = require('playwright');
const [base, out, prefix, shotsArg] = process.argv.slice(2);
const SHOTS = shotsArg ? JSON.parse(shotsArg) : [
  ['follow-high', 'demo=etudes&t=10.25&camera=follow&hands=human2&handtier=high'],
  ['macro-high', 'demo=etudes&t=11.4&camera=macro&hands=human2&handtier=high'],
  ['forearm-high', 'demo=etudes&t=10.25&camera=follow&hands=human2&handtier=high', 'forearm'],
];
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (const [name, q, kind] of SHOTS) {
    const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
    page.on('pageerror', (e) => console.error(name, 'page error:', e.message));
    await page.goto(base + '?' + q + '&settings=default&quality=medium&ui=0');
    await page.waitForFunction('window.__ready === true', null, { timeout: 300000 });
    const params = new URLSearchParams(q);
    await page.waitForFunction((h) => window.app.view.handKind === h, params.get('hands'), { timeout: 120000 });
    const t = Number(params.get('t'));
    if (kind) {
      const info = await page.evaluate(([t, kind]) => {
        const h = kind === 'forearmL' ? 'L' : 'R';
        const fr = window.app.piece.timeline.evaluate(t).hands[h];
        window.app.setCamera('free');
        const w = fr.wrist, f = fr.forearm; // forearm: robot Forearm rotation, +Z toward the elbow (left mirrored in x)
        const dir = [f[2], f[5], f[8]]; if (h === 'L') dir[0] = -dir[0];
        return { w, dir };
      }, [t, kind]);
      const TD = Number(process.env.TD || 0.17);
      const T = [info.w[0] + info.dir[0] * TD, info.w[1] + info.dir[1] * TD, info.w[2] + info.dir[2] * TD];
      const P = [T[0] + (process.env.CX ? Number(process.env.CX) : 0.12), T[1] + (process.env.CY ? Number(process.env.CY) : 0.2), T[2] + (process.env.CZ ? Number(process.env.CZ) : 0.22)];
      await page.evaluate(([P, T, FL]) => {
        const THREE_V = (a) => ({ x: a[0], y: a[1], z: a[2] });
        const mk = (a) => Object.assign(Object.create(Object.getPrototypeOf(window.app.freeCam.state().position)), THREE_V(a));
        window.app.freeCam.enter({ position: mk(P), target: mk(T), focalLength: FL, fstop: 16, focus: Math.hypot(P[0] - T[0], P[1] - T[1], P[2] - T[2]), roll: 0 });
      }, [P, T, Number(process.env.FL || 40)]);
      console.log(name, 'wrist', info.w.map((x) => x.toFixed(3)), 'dir', info.dir.map((x) => x.toFixed(3)));
    }
    await page.evaluate((t) => window.app.renderAt(t), t);
    await page.screenshot({ path: out + '/' + prefix + name + '.jpg', type: 'jpeg', quality: 88 });
    console.log('wrote', prefix + name);
    await page.close();
  }
  await browser.close();
})();
