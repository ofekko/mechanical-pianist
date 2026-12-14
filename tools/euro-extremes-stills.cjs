// node extremes-stills.cjs <base> <outDir> [tiers=high,low]: Euro at the keyboard's ends (A0 / C8).
// No demo piece reaches them, so a tiny synthetic MIDI (one A0 note, one C8 note) is loaded through the app's own openFile.
// SwiftShader renders; not a real GPU.
const { chromium } = require('playwright');
const [base, out, tiersArg = 'high,low'] = process.argv.slice(2);
function smf() {
  const v = (n) => { const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b; };
  const ev = [];
  const note = (tick, dur, key) => { ev.push([tick, [0x90, key, 90]]); ev.push([tick + dur, [0x80, key, 0]]); };
  note(480, 960, 21); // A0 at 0.5 s (480 ticks, 120 bpm, 480 tpq)
  note(2880, 960, 108); // C8 at 3.0 s
  ev.sort((a, b) => a[0] - b[0]);
  const trk = [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20];
  let last = 0;
  for (const [t, d] of ev) { trk.push(...v(t - last), ...d); last = t; }
  trk.push(0, 0xff, 0x2f, 0);
  const hdr = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0];
  const len = trk.length;
  return new Uint8Array([...hdr, 0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 255, (len >>> 16) & 255, (len >>> 8) & 255, len & 255, ...trk]);
}
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (const tier of tiersArg.split(',')) {
    const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
    page.on('pageerror', (e) => console.error('page error:', e.message));
    await page.goto(base + '?demo=etudes&t=1&camera=follow&hands=human2&handtier=' + tier + '&settings=default&quality=medium&ui=0');
    await page.waitForFunction('window.__ready === true', null, { timeout: 300000 });
    await page.waitForFunction((h) => window.app.view.handKind === h, 'human2', { timeout: 120000 });
    await page.evaluate(async (bytes) => {
      const { readMidi } = await import('/src/interpretation/MidiEngine.ts');
      const u8 = new Uint8Array(bytes);
      await window.app.openFile(u8, readMidi(u8, 'extremes.mid'), 'extremes.mid');
    }, Array.from(smf()));
    await page.waitForTimeout(3000);
    for (const [key, t] of [['A0', 0.75], ['C8', 3.25]]) {
      for (const cam of ['follow', 'overhead']) {
        await page.evaluate((cam) => window.app.setCamera(cam), cam);
        await page.evaluate((t) => window.app.renderAt(t), t);
        await page.screenshot({ path: out + '/euro-extreme-' + key + '-' + cam + '-' + tier + '.jpg', type: 'jpeg', quality: 88 });
        console.log('wrote', key, cam, tier);
      }
    }
    await page.close();
  }
  await browser.close();
})();
