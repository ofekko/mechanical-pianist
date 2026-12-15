// node compare.cjs label=sweep.json ... [--regions a,b] [--step 1]: per demo, hand and region, a markdown table of the sweep metrics
// over the frames all files share (times on the coarsest grid): flipped normals mean/max per frame, crease (dihedral growth over
// the bind, deg) p95/max and edges > 40 deg summed, spike (Laplacian growth) max; and the frames where each maximum happens.
const fs = require('fs');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d; };
const regionsArg = opt('--regions', null);
const sets = args.map((a) => { const [l, f] = a.split('='); return [l, JSON.parse(fs.readFileSync(f, 'utf8'))]; });
const q = (x, p) => { const s = [...x].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
for (const demo of Object.keys(sets[0][1])) {
  const common = new Set(sets[0][1][demo].frames.map((f) => f.t));
  for (const [, J] of sets) { const ts = new Set(J[demo].frames.map((f) => f.t)); for (const t of [...common]) if (!ts.has(t)) common.delete(t); }
  const regions = regionsArg ? regionsArg.split(',') : Object.keys(sets[0][1][demo].frames[0].R);
  console.log('\n### ' + demo + ' (' + common.size + ' frames per hand)\n');
  console.log('| hand | region | ' + sets.map(([l]) => l + ' flips mean/max | ' + l + ' crease p95/max (n>40) | ' + l + ' spike max').join(' | ') + ' |');
  console.log('|' + ' --- |'.repeat(2 + 3 * sets.length));
  for (const s of ['L', 'R']) for (const r of regions) {
    const cells = sets.map(([, J]) => {
      const F = J[demo].frames.filter((f) => f.s === s && common.has(f.t));
      const fl = F.map((f) => f.R[r].flip), cr = F.map((f) => f.R[r].crease), sp = F.map((f) => f.R[r].spike), cn = F.reduce((a, f) => a + f.R[r].creaseN, 0);
      const at = (x) => F[x.indexOf(Math.max(...x))].t;
      return (fl.reduce((a, b) => a + b, 0) / F.length).toFixed(1) + ' / ' + Math.max(...fl) + ' @' + at(fl) + ' | ' + q(cr, 0.95).toFixed(0) + ' / ' + Math.max(...cr).toFixed(0) + ' @' + at(cr) + ' (' + cn + ') | ' + Math.max(...sp).toFixed(3);
    });
    console.log('| ' + s + ' | ' + r + ' | ' + cells.join(' | ') + ' |');
  }
}
