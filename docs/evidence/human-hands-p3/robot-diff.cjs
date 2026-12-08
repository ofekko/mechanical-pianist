// piano + robot pixels, new vs main 4e0c9ce, human hands off (?hands=robot): FNV hash of the full 8-bit frame
const { chromium } = require('playwright');
const [a, b] = process.argv.slice(2);
const PRESETS = ['golden', 'studio', 'faded', 'moonlight', 'noir', 'noir-cyan'];
const CAMS = ['follow', 'overhead', 'macro', 'cinematic'];
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const run = async (base) => {
    const out = {};
    for (const cam of CAMS) {
      const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
      await page.goto(`${base}?demo=etudes&t=10.25&camera=${cam}&settings=default&quality=medium&ui=0&hands=robot`);
      await page.waitForFunction('window.__ready === true', null, { timeout: 300000 });
      for (const p of PRESETS)
        out[`${cam}/${p}`] = await page.evaluate(([p]) => {
          const app = window.app, gl = app.view.renderer.getContext();
          app.setStyle(p);
          app.renderAt(10.25);
          const buf = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
          gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, buf);
          let x = 2166136261 >>> 0;
          for (let i = 0; i < buf.length; i++) x = Math.imul(x ^ buf[i], 16777619) >>> 0;
          return x.toString(16) + ' ' + app.view.handKind;
        }, [p]);
      await page.close();
    }
    return out;
  };
  const A = await run(a), B = await run(b);
  let same = 0, n = 0;
  for (const k of Object.keys(A)) {
    n++;
    const ok = A[k] === B[k];
    if (ok) same++;
    console.log(`${k.padEnd(20)} new ${A[k]}  main ${B[k]}  ${ok ? 'identical' : 'DIFFERENT'}`);
  }
  console.log(`${same}/${n} identical`);
  await browser.close();
  process.exit(same === n ? 0 : 1);
})();
