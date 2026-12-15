// node sweep.cjs <base> <out.json> [demos] [step] [tmax]: per sampled frame and per hand (L, R), CPU-skins the Euro mesh as three
// does and measures, per region of the skin, (a) flipped skinned normals (> 50 deg off the welded face normals), (b) crease:
// the largest increase of an edge's dihedral angle over the bind's (deg) and the count of edges whose dihedral grew > 40 deg,
// (c) spike: the largest growth of a vertex's umbrella-Laplacian length, divided by its mean edge length (scale-free), over the bind's. Also pose descriptors:
// thumb extension (angle Thumb_A dir vs Index_A dir), curl (sum over fingers of angle A dir vs C dir), wrist bend and twist
// (wrist vs forearm bone, relative to bind, swing/twist about the wrist's +Y).
const { chromium } = require('playwright');
const fs = require('fs');
const [base, out, demos = 'etudes,nocturne', step = '1', tmax = '200'] = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const all = {};
  for (const demo of demos.split(',')) {
    const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
    page.on('pageerror', (e) => console.error('page error:', e.message));
    await page.goto(base + '?demo=' + demo + '&t=1&camera=follow&hands=human2&handtier=high&settings=default&quality=low&ui=0');
    await page.waitForFunction('window.__ready === true', null, { timeout: 300000 });
    await page.waitForFunction(() => window.app.view.handKind === 'human2', null, { timeout: 120000 });
    const times = process.env.TIMES ? process.env.TIMES.split(',').map(Number) : null; // TIMES=t1,t2,... samples only those
    const res = await page.evaluate(async ([step, tmax, times]) => {
      const THREE = await import('/node_modules/three/build/three.module.js');
      const app = window.app, v = app.view;
      const dur = app.piece.timeline.duration ?? 60;
      const meshes = {};
      for (const s of ['L', 'R']) v.hands[s].root.traverse((o) => { if (o.isSkinnedMesh) meshes[s] = o; });
      const m0 = meshes.R, g = m0.geometry, n = g.attributes.position.count;
      const names = m0.skeleton.bones.map((b) => b.name), bi = (re) => names.findIndex((x) => re.test(x));
      const iW = bi(/^L_Wrist/), iF = bi(/^L_Forearm/), iTA = bi(/Thumb_A/);
      // regions from the template's weights (both hands share the vertex order)
      const si = g.attributes.skinIndex, sw = g.attributes.skinWeight, pos0 = g.attributes.position;
      const wristW = m0.skeleton.boneInverses[iW].clone().invert(), wristP = new THREE.Vector3().setFromMatrixPosition(wristW);
      const cmc = new THREE.Vector3().setFromMatrixPosition(m0.skeleton.boneInverses[iTA].clone().invert());
      const region = new Array(n);
      const q = new THREE.Vector3();
      for (let i = 0; i < n; i++) {
        const w = {}; for (let k = 0; k < 4; k++) { const b = si.getComponent(i, k), x = sw.getComponent(i, k); if (x > 0) w[names[b]] = (w[names[b]] ?? 0) + x; }
        const get = (re) => Object.entries(w).filter(([k]) => re.test(k)).reduce((s, [, x]) => s + x, 0);
        const th = get(/Thumb_/), fg = get(/Finger_(Index|Middle|Ring|Pinky)_/), wr = get(/^L_Wrist/), fa = get(/^L_Forearm/);
        const fA = get(/Finger_(Index|Middle|Ring|Pinky)_A/), fB = get(/Finger_(Index|Middle|Ring|Pinky)_B/), fC = get(/Finger_(Index|Middle|Ring|Pinky)_C/);
        const tA = get(/Thumb_A/), tB = get(/Thumb_B/), tC = get(/Thumb_C/);
        q.fromBufferAttribute(pos0, i);
        let r = 'other';
        if (q.distanceTo(cmc) <= 0.045 && th < 0.99 && th > 0.01 && fg <= 0.5) r = 'thumbWeb';
        else if (th >= 0.99 && ((tA > 0.1 && tB > 0.1) || (tB > 0.1 && tC > 0.1))) r = 'thumbJoints';
        else if (th >= 0.5) r = 'thumb';
        else if (fA > 0.1 && (wr + fa + th) > 0.1) r = 'knuckles';
        else if ((fA > 0.1 && fB > 0.1) || (fB > 0.1 && fC > 0.1)) r = 'fingerJoints';
        else if (fg >= 0.5) r = 'fingers';
        else if (wr > 0.1 && fa > 0.1) r = q.distanceTo(wristP) < 0.06 ? 'wrist' : 'forearmBlend';
        else if (fa >= 0.9) r = q.distanceTo(wristP) > 0.27 ? 'elbowEnd' : 'forearm';
        else r = 'palm';
        region[i] = r;
      }
      const regions = [...new Set(region)];
      const I = g.index.array; const key = new Int32Array(n), mp = new Map();
      for (let i = 0; i < n; i++) { const k = [0, 1, 2].map((c) => Math.round(pos0.getComponent(i, c) * 1e5)).join(','); if (!mp.has(k)) mp.set(k, mp.size); key[i] = mp.get(k); }
      const ng = mp.size, rep = new Int32Array(ng).fill(-1); for (let i = 0; i < n; i++) if (rep[key[i]] < 0) rep[key[i]] = i;
      const nb = Array.from({ length: ng }, () => new Set());
      const edges = new Map(); // welded edge -> [face, face]
      for (let f = 0; f < I.length / 3; f++) for (let e = 0; e < 3; e++) {
        const a = key[I[3 * f + e]], b = key[I[3 * f + (e + 1) % 3]]; if (a === b) continue; nb[a].add(b); nb[b].add(a);
        const k = a < b ? a * ng + b : b * ng + a; const l = edges.get(k); if (l) l.push(f); else edges.set(k, [f]);
      }
      const E = []; for (const [k, l] of edges) if (l.length === 2) E.push([Math.floor(k / ng), k % ng, l[0], l[1]]);
      const nf = I.length / 3;
      const faceN = (P) => { const F = new Float64Array(nf * 3); for (let f = 0; f < nf; f++) { const a = 3 * I[3 * f], b = 3 * I[3 * f + 1], c = 3 * I[3 * f + 2]; const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]; const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1; F[3 * f] = x / l; F[3 * f + 1] = y / l; F[3 * f + 2] = z / l; } return F; };
      const dihed = (F) => E.map(([, , f1, f2]) => Math.acos(Math.max(-1, Math.min(1, F[3 * f1] * F[3 * f2] + F[3 * f1 + 1] * F[3 * f2 + 1] + F[3 * f1 + 2] * F[3 * f2 + 2]))) * 180 / Math.PI);
      const lap = (P) => { const L = new Float64Array(ng); for (let gk = 0; gk < ng; gk++) { if (!nb[gk].size) continue; let x = 0, y = 0, z = 0, el = 0; const r = 3 * rep[gk]; for (const h of nb[gk]) { const q = 3 * rep[h]; x += P[q]; y += P[q + 1]; z += P[q + 2]; el += Math.hypot(P[q] - P[r], P[q + 1] - P[r + 1], P[q + 2] - P[r + 2]); } const s = nb[gk].size; L[gk] = Math.hypot(x / s - P[r], y / s - P[r + 1], z / s - P[r + 2]) / (el / s || 1); } return L; };
      const skin = (mesh) => { // returns positions (model space) and skinned normals
        mesh.skeleton.update(); const gg = mesh.geometry, pos = gg.attributes.position, nor = gg.attributes.normal, si = gg.attributes.skinIndex, sw = gg.attributes.skinWeight, bm = mesh.skeleton.boneMatrices;
        const P = new Float64Array(n * 3), N = new Float64Array(n * 3), m = new THREE.Matrix4(), tmp = new THREE.Matrix4(), full = new THREE.Matrix4(), p = new THREE.Vector3(), nn = new THREE.Vector3();
        for (let i = 0; i < n; i++) { m.elements.fill(0); for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (!w) continue; tmp.fromArray(bm, si.getComponent(i, k) * 16); for (let e = 0; e < 16; e++) m.elements[e] += w * tmp.elements[e]; }
          full.copy(mesh.bindMatrixInverse).multiply(m).multiply(mesh.bindMatrix); p.fromBufferAttribute(pos, i).applyMatrix4(full); nn.fromBufferAttribute(nor, i).transformDirection(full);
          P[3 * i] = p.x; P[3 * i + 1] = p.y; P[3 * i + 2] = p.z; N[3 * i] = nn.x; N[3 * i + 1] = nn.y; N[3 * i + 2] = nn.z; }
        return { P, N, I: gg.index.array };
      };
      const bindRef = {};
      for (const s of ['L', 'R']) { const gg = meshes[s].geometry, P = Float64Array.from(gg.attributes.position.array); const Ib = gg.index.array; const save = I; bindRef[s] = { D: null, L: lap(P), P, Ib }; }
      // dihedrals at bind use each hand's own index (the mirror flips winding; angles between normals are unaffected)
      const faceNI = (P, Ix) => { const F = new Float64Array(nf * 3); for (let f = 0; f < nf; f++) { const a = 3 * Ix[3 * f], b = 3 * Ix[3 * f + 1], c = 3 * Ix[3 * f + 2]; const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]; const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1; F[3 * f] = x / l; F[3 * f + 1] = y / l; F[3 * f + 2] = z / l; } return F; };
      for (const s of ['L', 'R']) bindRef[s].D = dihed(faceNI(bindRef[s].P, bindRef[s].Ib));
      const sliver = new Uint8Array(nf); { const P = bindRef.R.P; const ang = (a, b, c) => { const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]; return Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / ((Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz)) || 1)))) * 180 / Math.PI; }; for (let f = 0; f < nf; f++) { const a = 3 * I[3 * f], b = 3 * I[3 * f + 1], c = 3 * I[3 * f + 2]; if (Math.min(ang(a, b, c), ang(b, c, a), ang(c, a, b)) < 8) sliver[f] = 1; } }
      // bind: flipped normals per region (sanity)
      const nearSliver = new Uint8Array(ng); for (let f = 0; f < nf; f++) if (sliver[f]) for (let r = 0; r < 3; r++) nearSliver[key[I[3 * f + r]]] = 1;
      const regEdge = E.map(([a, b, f1, f2]) => !sliver[f1] && !sliver[f2] && region[rep[a]] === region[rep[b]] ? region[rep[a]] : null);
      const bones = (mesh) => mesh.skeleton.bones;
      const wq = (b) => new THREE.Quaternion().setFromRotationMatrix(b.matrixWorld);
      const dirOf = (mesh, a, b) => { const bs = bones(mesh); const pa = new THREE.Vector3().setFromMatrixPosition(bs[bi(a)].matrixWorld), pb = new THREE.Vector3().setFromMatrixPosition(bs[bi(b)].matrixWorld); return pb.sub(pa).normalize(); };
      const bindRel = {}; for (const s of ['L', 'R']) { const bs = meshes[s].skeleton; const Wb = bs.boneInverses[iW].clone().invert(), Fb = bs.boneInverses[iF].clone().invert(); bindRel[s] = new THREE.Quaternion().setFromRotationMatrix(Fb.clone().invert().multiply(Wb)); }
      const frames = [];
      const worstVerts = {};
      const ts = times ?? []; if (!times) for (let t = 0.5; t < Math.min(dur, tmax); t += step) ts.push(t);
      for (const t of ts) {
        app.renderAt(t);
        for (const s of ['L', 'R']) {
          const mesh = meshes[s]; mesh.updateMatrixWorld(true);
          const { P, N, I: Ix } = skin(mesh);
          const F = faceNI(P, Ix);
          const acc = new Float64Array(ng * 3);
          for (let f = 0; f < nf; f++) { const a = 3 * Ix[3 * f], b = 3 * Ix[3 * f + 1], c = 3 * Ix[3 * f + 2]; const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]; const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; for (let r = 0; r < 3; r++) { const gk = key[Ix[3 * f + r]] * 3; acc[gk] += x; acc[gk + 1] += y; acc[gk + 2] += z; } }
          const R = {}; for (const r of regions) R[r] = { flip: 0, crease: 0, creaseN: 0, spike: 0, cv: -1, sv: -1, dmax: 0, d60: 0 };
          for (let i = 0; i < n; i++) { const gk = key[i] * 3, l = Math.hypot(acc[gk], acc[gk + 1], acc[gk + 2]) || 1; if ((acc[gk] * N[3 * i] + acc[gk + 1] * N[3 * i + 1] + acc[gk + 2] * N[3 * i + 2]) / l < Math.cos(50 * Math.PI / 180)) R[region[i]].flip++; }
          const D = dihed(F), Db = bindRef[s].D;
          for (let e = 0; e < E.length; e++) { const r = regEdge[e]; if (!r) continue; if (D[e] > R[r].dmax) R[r].dmax = +D[e].toFixed(1); if (D[e] > 60) R[r].d60++; const d = D[e] - Db[e]; if (d > R[r].crease) { R[r].crease = d; R[r].cv = rep[E[e][0]]; } if (d > 40) R[r].creaseN++; }
          const L = lap(P), Lb = bindRef[s].L;
          for (let gk = 0; gk < ng; gk++) { if (nearSliver[gk]) continue; const r = region[rep[gk]], d = L[gk] - Lb[gk]; if (d > R[r].spike) { R[r].spike = d; R[r].sv = rep[gk]; } }
          for (const r of regions) { R[r].crease = +R[r].crease.toFixed(1); R[r].spike = +R[r].spike.toFixed(3); }
          // pose descriptors
          const thumbExt = dirOf(mesh, /Thumb_A/, /Thumb_B/).angleTo(dirOf(mesh, /Index_A/, /Index_B/)) * 180 / Math.PI;
          let curl = 0; for (const f of ['Index', 'Middle', 'Ring', 'Pinky']) curl += dirOf(mesh, new RegExp(f + '_A'), new RegExp(f + '_B')).angleTo(dirOf(mesh, new RegExp(f + '_B'), new RegExp(f + '_C'))) * 180 / Math.PI;
          const bs = bones(mesh), rel = wq(bs[iF]).invert().multiply(wq(bs[iW])).multiply(bindRel[s].clone().invert());
          const ax = new THREE.Vector3(0, 1, 0); // twist about the forearm's axis (bones along +Y)
          const pr = new THREE.Vector3(rel.x, rel.y, rel.z).projectOnVector(ax), tw = new THREE.Quaternion(pr.x, pr.y, pr.z, rel.w).normalize();
          const twist = Math.abs(2 * Math.acos(Math.min(1, Math.abs(tw.w))) * 180 / Math.PI), total = 2 * Math.acos(Math.min(1, Math.abs(rel.w))) * 180 / Math.PI;
          const sw2 = tw.clone().invert().multiply(rel), bend = 2 * Math.acos(Math.min(1, Math.abs(sw2.w))) * 180 / Math.PI;
          frames.push({ t: +t.toFixed(2), s, thumbExt: +thumbExt.toFixed(1), curl: +curl.toFixed(1), twist: +twist.toFixed(1), bend: +bend.toFixed(1), total: +total.toFixed(1), R });
        }
      }
      const counts = {}; for (const r of region) counts[r] = (counts[r] ?? 0) + 1;
      return { dur, counts, frames, slivers: sliver.reduce((a, b) => a + b, 0), nf, nearSliver: nearSliver.reduce((a, b) => a + b, 0), ng };
    }, [Number(step), Number(tmax), times]);
    all[demo] = res;
    console.log(demo, 'dur', res.dur, 'frames', res.frames.length, 'regions', JSON.stringify(res.counts));
    await page.close();
  }
  fs.writeFileSync(out, JSON.stringify(all));
  await browser.close();
})();
