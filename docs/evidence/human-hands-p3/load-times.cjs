// load + parse times of every human-hand variant: fresh page each, robot first, then setHandKind
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:5191/';
const REPS = +(process.argv[3] || 3);
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const rows = [];
  for (const kind of ['human', 'human2'])
    for (const tier of ['high', 'low'])
      for (const webp of [false, true])
        for (let r = 0; r < REPS; r++) {
          const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
          const logs = [];
          page.on('console', (m) => logs.push(m.text()));
          await page.goto(base + '?demo=nocturne&ui=0&quality=low&hands=robot');
          await page.waitForFunction('window.__ready === true', null, { timeout: 300000 });
          const res = await page.evaluate(async ([kind, tier, webp]) => {
            const v = window.app.view;
            if (webp) v.ktx2Loader = null;
            const t0 = performance.now();
            await v.setHandKind(kind, tier);
            const total = performance.now() - t0;
            const k = v.ktx2Loader;
            return { ...v.humanLoadInfo[kind], total, cfg: k ? k.workerConfig : null };
          }, [kind, tier, webp]);
          rows.push({ kind, tier, webp, ...res });
          console.log(JSON.stringify({ kind, tier, webp, file: res.file, kb: Math.round(res.bytes / 1024), fetchMs: Math.round(res.fetchMs), parseMs: Math.round(res.parseMs), totalMs: Math.round(res.total), cfg: r === 0 && !webp ? res.cfg : undefined }));
          const errs = logs.filter((l) => /error|warn/i.test(l));
          if (errs.length) console.log(errs.slice(0, 5).join('\n'));
          await page.close();
        }
  await browser.close();
})();
