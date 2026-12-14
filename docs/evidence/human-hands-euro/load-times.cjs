// load + parse times of every human-hand variant: fresh page each, robot first, then setHandKind
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:5191/';
const REPS = +(process.argv[3] || 3);
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const rows = [];
  for (const kind of (process.env.KINDS || 'human2').split(','))
    for (const tier of ['high', 'low'])
        for (let r = 0; r < REPS; r++) {
          const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
          const logs = [];
          page.on('console', (m) => logs.push(m.text()));
          await page.goto(base + '?demo=nocturne&ui=0&quality=low&hands=robot', { timeout: 240000 });
          await page.waitForFunction('window.__ready === true', null, { timeout: 300000 });
          const res = await page.evaluate(async ([kind, tier]) => {
            const v = window.app.view;
            const t0 = performance.now();
            await v.setHandKind(kind, tier);
            const total = performance.now() - t0;
            return { ...v.humanLoadInfo[kind], total };
          }, [kind, tier]);
          rows.push({ kind, tier, ...res });
          console.log(JSON.stringify({ kind, tier, file: res.file, kb: Math.round(res.bytes / 1024), fetchMs: Math.round(res.fetchMs), parseMs: Math.round(res.parseMs), totalMs: Math.round(res.total) }));
          const errs = logs.filter((l) => /error|warn/i.test(l));
          if (errs.length) console.log(errs.slice(0, 5).join('\n'));
          await page.close();
        }
  await browser.close();
})();
