// The P3 lighting spec's target table. For each hands model and style preset:
// render the frame (follow cam by default), read the final 8-bit sRGB pixels,
// then an ID pass (same camera, hands white, keys grey, everything else black,
// no post) to mask hand and keybed pixels; the hand mask is eroded by 1 px.
//   node measure.cjs <base> <out.json> [camera] [t] [stillsDir]
const { chromium } = require('playwright');
const fs = require('fs');
const [base, outFile, camera = 'follow', T = '10.25', stills = ''] = process.argv.slice(2);
const PRESETS = (process.env.PRESETS || 'golden,studio,faded,moonlight,noir,noir-cyan').split(',');
const MODELS = (process.env.MODELS || 'human,human2').split(',');
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const res = {};
  for (const hands of MODELS) {
    const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
    page.on('pageerror', (e) => console.error('page error:', e.message));
    await page.goto(`${base}?demo=etudes&t=${T}&camera=${camera}&settings=default&quality=medium&ui=0&hands=${hands}${process.env.EXTRA || ''}`);
    await page.waitForFunction('window.__ready === true', null, { timeout: 300000 });
    await page.waitForFunction((h) => window.app.view.handKind === h, hands, { timeout: 120000 });
    for (const preset of PRESETS) {
      const r = await page.evaluate(async ([preset, t]) => {
        const THREE = await import('/node_modules/three/build/three.module.js');
        const app = window.app, v = app.view, r = v.renderer, gl = r.getContext();
        app.setStyle(preset);
        app.renderAt(t);
        const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
        const img = new Uint8Array(W * H * 4);
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, img);
        // ID pass
        const white = new THREE.MeshBasicMaterial({ color: 0xffffff });
        const grey = new THREE.MeshBasicMaterial({ color: 0xbbbbbb });
        const black = new THREE.MeshBasicMaterial({ color: 0x000000 });
        const handSet = new Set();
        for (const h of [v.hands.L.root, v.hands.R.root]) h.traverse((o) => handSet.add(o));
        const saved = [];
        v.scene.traverse((o) => {
          if (o.isMesh || o.isPoints || o.isLine || o.isSprite) {
            saved.push([o, o.material, o.visible]);
            if (o.isPoints || o.isLine || o.isSprite) o.visible = false;
            else o.material = handSet.has(o) ? white : /^Key\d+$/.test(o.name) ? grey : black;
          }
        });
        const bg = v.scene.background, fog = v.scene.fog, tm = r.toneMapping, ss = r.shadowMap.autoUpdate;
        v.scene.background = null; v.scene.fog = null; r.toneMapping = THREE.NoToneMapping;
        const rt = new THREE.WebGLRenderTarget(W, H);
        r.setRenderTarget(rt); r.setClearColor(0x000000, 1); r.clear();
        r.render(v.scene, v.camera);
        const id = new Uint8Array(W * H * 4);
        r.readRenderTargetPixels(rt, 0, 0, W, H, id);
        r.setRenderTarget(null); rt.dispose();
        for (const [o, m, vis] of saved) { o.material = m; o.visible = vis; }
        v.scene.background = bg; v.scene.fog = fog; r.toneMapping = tm; r.shadowMap.autoUpdate = ss;
        // the measured frame as a PNG (rows flipped from GL's bottom-up)
        const cv = document.createElement('canvas');
        cv.width = W; cv.height = H;
        const cx = cv.getContext('2d');
        const im = cx.createImageData(W, H);
        for (let y = 0; y < H; y++) im.data.set(img.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);
        for (let i = 3; i < im.data.length; i += 4) im.data[i] = 255;
        cx.putImageData(im, 0, 0);
        const png = cv.toDataURL('image/png');
        const isHand = (i) => id[4 * i] > 200;
        const isKey = (i) => id[4 * i] > 40 && id[4 * i] < 200;
        const stat = (pred) => {
          let n = 0, R = 0, G = 0, B = 0, Y = 0, hot = 0, hotAny = 0;
          for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
            const i = y * W + x;
            if (!pred(i, x, y)) continue;
            const r8 = img[4 * i] / 255, g8 = img[4 * i + 1] / 255, b8 = img[4 * i + 2] / 255;
            const l = 0.2126 * r8 + 0.7152 * g8 + 0.0722 * b8;
            n++; R += r8; G += g8; B += b8; Y += l;
            if (l > 0.95) hot++;
            if (Math.max(r8, g8, b8) > 0.95) hotAny++;
          }
          return { n, R: R / n, G: G / n, B: B / n, luma: Y / n, hotPct: (100 * hot) / n, hotAnyPct: (100 * hotAny) / n };
        };
        const hand = stat((i) => isHand(i) && isHand(i - 1) && isHand(i + 1) && isHand(i - W) && isHand(i + W));
        const keys = stat((i) => isKey(i));
        return { file: Object.values(v.humanLoadInfo || {}).map((x) => x.file).join(","), png, hand, keys, W, H, fill: [...v.handLight?.values?.() ?? []].map((u) => u.uHandFill.value), dist: [v.hands.L, v.hands.R].map((h) => h.wristWorld ? v.camera.position.distanceTo(h.wristWorld(new THREE.Vector3())) : null) };
      }, [preset, +T]);
      const png = r.png;
      delete r.png;
      (res[hands] ||= {})[preset] = r;
      const h = r.hand;
      console.log(`${r.file} ${hands.padEnd(6)} ${preset.padEnd(9)} hand px ${h.n}  luma ${h.luma.toFixed(3)}  R/G ${(h.R / h.G).toFixed(2)}  G/B ${(h.G / h.B).toFixed(2)}  B/G ${(h.B / h.G).toFixed(2)}  >0.95 ${h.hotPct.toFixed(2)}%  keys luma ${r.keys.luma.toFixed(3)} (${r.keys.n} px)  fill ${r.fill.map((f) => f.toFixed(2)).join('/')}  dist ${r.dist.map((d) => (d == null ? '-' : d.toFixed(2))).join('/')}`);
      if (stills) fs.writeFileSync(`${stills}/${hands === 'human' ? 'h1' : 'h2'}-${camera}-${preset}${process.env.TAG || ''}.png`, Buffer.from(png.split(',')[1], 'base64'));
    }
    await page.close();
  }
  fs.writeFileSync(outFile, JSON.stringify(res, null, 1));
  await browser.close();
})();
