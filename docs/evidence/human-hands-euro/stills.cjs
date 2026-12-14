// node stills.cjs <base> <outDir> : Euro stills (SwiftShader). Writes JPEGs.
const { chromium } = require('playwright');
const sharp = require('sharp');
const [base, out] = process.argv.slice(2);
const SHOTS = (process.env.SHOTS ? JSON.parse(process.env.SHOTS) : [
  ['euro-follow-high', 'demo=etudes&t=10.25&camera=follow&hands=human2&handtier=high'],
  ['euro-follow-low', 'demo=etudes&t=10.25&camera=follow&hands=human2&handtier=low'],
  ['euro-overhead-high', 'demo=etudes&t=10.25&camera=overhead&hands=human2&handtier=high'],
  ['euro-overhead-low', 'demo=etudes&t=10.25&camera=overhead&hands=human2&handtier=low'],
  ['euro-macro-high', 'demo=etudes&t=11.4&camera=macro&hands=human2&handtier=high'],
  ['euro-macro-low', 'demo=etudes&t=11.4&camera=macro&hands=human2&handtier=low'],
  ['robot-follow', 'demo=etudes&t=10.25&camera=follow&hands=robot'],
]);
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (const [name, q] of SHOTS) {
    const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
    page.on('pageerror', (e) => console.error(name, 'page error:', e.message));
    await page.goto(base + '?' + q + '&settings=default&quality=medium&ui=0');
    await page.waitForFunction('window.__ready === true', null, { timeout: 300000 });
    const kind = new URLSearchParams(q).get('hands');
    await page.waitForFunction((h) => window.app.view.handKind === h, kind, { timeout: 120000 });
    const t = Number(new URLSearchParams(q).get('t'));
    await page.evaluate((t) => window.app.renderAt(t), t);
    await page.screenshot({ path: out + '/' + name + '.jpg', type: 'jpeg', quality: 88 });
    console.log('wrote', name);
    await page.close();
  }
  await browser.close();
  const fs = require('fs');
  if (fs.existsSync(out + '/robot-follow.jpg') && fs.existsSync(out + '/euro-follow-high.jpg')) {
    await sharp({ create: { width: 1920, height: 540, channels: 3, background: '#000' } })
      .composite([{ input: out + '/robot-follow.jpg', left: 0, top: 0 }, { input: out + '/euro-follow-high.jpg', left: 960, top: 0 }])
      .jpeg({ quality: 88 }).toFile(out + '/robot-vs-euro-follow.jpg');
    console.log('wrote robot-vs-euro-follow');
  }
})();
