import { describe, expect, test } from 'vitest';
import * as THREE from 'three';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { planChecked } from '../src/app/plan';
import { buildScore, readMidi } from '../src/interpretation/MidiEngine';
import { composePhrase, composeNocturne, midiBytes } from '../src/interpretation/demoPiece';
import { FINGERS, REST_FINGER_POSES, REST_THUMB_POSE, REST_TIPS, THUMB, fingerFK, thumbFK } from '../src/core/handGeometry';
import { solveFinger, solveThumb } from '../src/performance/HandIK';
import { CONTACT, HUMAN_1, HUMAN_2, HumanHandRig, calibrate, mirrorModel, type HandModelProfile } from '../src/presentation/HumanHandRig';
import { handCapsules, segmentDistance, type Capsule } from '../src/performance/HandCollision';
import { readFileSync } from 'node:fs';
import { defaultTrackSelection } from '../src/interpretation/MidiEngine';
import { createHash } from 'node:crypto';
import { DEFAULT_HANDS, HANDS_KEY, loadHandsPref, resolveHandsPref } from '../src/presentation/HandView';
import type { HandPose } from '../src/performance/HandPoser';
import type { Hand } from '../src/core/types';

/** the processed asset's skeleton as three.js bones (no WebGL, no textures) */
async function skeleton(profile: HandModelProfile = HUMAN_1): Promise<THREE.Object3D> {
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(`public/assets/${profile.assets.high}.glb`);
  const scene = new THREE.Group();
  const make = (n: ReturnType<typeof doc.getRoot>['listNodes'] extends () => (infer N)[] ? N : never): THREE.Object3D => {
    const o = new THREE.Bone();
    o.name = n.getName();
    o.position.fromArray(n.getTranslation());
    o.quaternion.fromArray(n.getRotation());
    o.scale.fromArray(n.getScale());
    for (const c of n.listChildren()) o.add(make(c));
    return o;
  };
  for (const n of doc.getRoot().listScenes()[0].listChildren()) scene.add(make(n));
  if (profile.leftSource) mirrorModel(scene); // as makeHumanHands does
  return scene;
}

const v = new THREE.Vector3();
const restPose = { wrist: [0, 0, 0], rot: [1, 0, 0, 0, 1, 0, 0, 0, 1], fingers: REST_FINGER_POSES, thumb: REST_THUMB_POSE } as unknown as HandPose;

describe('human hand rig', { timeout: 120000 }, () => {

  test('the left hand is the exact mirror of the right (baked mirror, no negative scale)', async () => {
    const tpl = await skeleton();
    const cal = calibrate(tpl);
    const R = new HumanHandRig(tpl.clone(true), 'R', cal);
    const L = new HumanHandRig(tpl.clone(true), 'L', cal);
    const pose = { ...restPose, wrist: [0.1, 0.05, -0.02], rot: new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.2, -0.3, 0.1))).transpose().elements } as unknown as HandPose;
    R.apply(pose);
    L.apply(pose);
    const a = new THREE.Vector3();
    for (let i = 0; i < 5; i++) {
      R.tipWorld(i, a).sub(new THREE.Vector3(0.1, 0.05, -0.02));
      L.tipWorld(i, v).sub(new THREE.Vector3(0.1, 0.05, -0.02));
      expect(v.x).toBeCloseTo(-a.x, 9);
      expect(v.y).toBeCloseTo(a.y, 9);
      expect(v.z).toBeCloseTo(a.z, 9);
    }
    L.root.traverse((o) => expect(o.scale.x).toBeGreaterThan(0));
  });

  test('a mirrored mesh: x negated, winding and tangent.w flipped, inverse binds match the new pose', () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([1, 0, 0, 1, 0, 0, 1, 0, 0], 3));
    g.setAttribute('tangent', new THREE.Float32BufferAttribute([0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1], 4));
    g.setIndex([0, 1, 2]);
    const bone = new THREE.Bone();
    bone.position.set(2, 0, 0);
    bone.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.5);
    const root = new THREE.Group();
    root.add(bone);
    root.updateMatrixWorld(true);
    const mesh = new THREE.SkinnedMesh(g, new THREE.MeshBasicMaterial());
    root.add(mesh);
    mesh.bind(new THREE.Skeleton([bone]));
    mirrorModel(root);
    expect(Array.from(mesh.geometry.getAttribute('position').array).slice(0, 3)).toEqual([-1, 0, 0]);
    expect(Array.from(mesh.geometry.getIndex()!.array)).toEqual([0, 2, 1]);
    expect(mesh.geometry.getAttribute('normal').getX(0)).toBe(-1);
    expect(mesh.geometry.getAttribute('tangent').getX(0)).toBe(-0);
    expect(mesh.geometry.getAttribute('tangent').getW(0)).toBe(-1);
    expect(g.getAttribute('position').getX(0)).toBe(1); // the original is untouched
    root.updateMatrixWorld(true);
    // IBM is the inverse of the mirrored bind world, not S·IBM·S of a mismatched space
    const e = bone.matrixWorld.clone().multiply(mesh.skeleton.boneInverses[0]).elements;
    e.forEach((x, i) => expect(x).toBeCloseTo(new THREE.Matrix4().elements[i], 9));
    expect(bone.position.x).toBe(-2);
  });

  test('the mirrored mesh is not inside-out: face winding agrees with vertex normals', () => {
    const agree = (mesh: THREE.Mesh) => {
      const g = mesh.geometry;
      const pos = g.getAttribute('position') as THREE.BufferAttribute;
      const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
      const idx = g.getIndex();
      if (!idx || !nrm) return { mean: 1, n: 0 };
      const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), f = new THREE.Vector3();
      const na = new THREE.Vector3(), nb = new THREE.Vector3(), nc = new THREE.Vector3();
      let sum = 0, n = 0, neg = 0;
      for (let i = 0; i < idx.count; i += 3) {
        a.fromBufferAttribute(pos, idx.getX(i));
        b.fromBufferAttribute(pos, idx.getX(i + 1));
        c.fromBufferAttribute(pos, idx.getX(i + 2));
        f.subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize();
        na.fromBufferAttribute(nrm, idx.getX(i));
        nb.fromBufferAttribute(nrm, idx.getX(i + 1));
        nc.fromBufferAttribute(nrm, idx.getX(i + 2));
        const d = (na.dot(f) + nb.dot(f) + nc.dot(f)) / 3;
        sum += d;
        n++;
        if (d < -0.1) neg++;
      }
      return { mean: sum / n, n, neg };
    };
    // use a real loaded-like skinned mesh: build a tiny one and also check the triangle used in the unit above
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    g.setIndex([0, 1, 2]);
    const bone = new THREE.Bone();
    const root = new THREE.Group();
    root.add(bone);
    const mesh = new THREE.SkinnedMesh(g, new THREE.MeshBasicMaterial());
    root.add(mesh);
    root.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton([bone]));
    const before = agree(mesh);
    expect(before.mean).toBeGreaterThan(0.9);
    mirrorModel(root);
    const after = agree(mesh);
    expect(after.n).toBe(before.n);
    expect(after.mean).toBeGreaterThan(0.9);
    expect(after.neg).toBe(0);
  });


  // the same checks for each human model (Human 1 is the default profile)
  for (const [label, profile, tag] of [
    ['Human 1', HUMAN_1, 'human hand'],
    ['Human 2', HUMAN_2, 'human hand 2'],
  ] as const) {
    test(`${label} calibration: scale from the rest tip spread (0.0735 m); at the contact pose the five tips are on the robot\'s; at rest within a few mm`, async () => {
      const tpl = await skeleton(profile);
      const cal = calibrate(tpl, profile);
      const rig = new HumanHandRig(tpl.clone(true), 'R', cal);
      const at = (f: number): [number, number, number] => [0, 1, 2].map((k) => REST_TIPS[f][k] + CONTACT[f - 1][k]) as [number, number, number];
      const contact = { ...restPose, fingers: FINGERS.map((_, i) => solveFinger(i, at(i + 2))), thumb: solveThumb(at(1)) } as unknown as HandPose;
      rig.apply(contact);
      const robotTips = [thumbFK(THUMB, contact.thumb)[3], ...FINGERS.map((f, i) => fingerFK(f, contact.fingers[i])[3])];
      // Euro: a few µm left (up to 7.4, the thumb): its bind has a little twist in the finger bones, which the closed-form retarget leaves off-plane
      const exact = profile === HUMAN_1 ? 1e-6 : 1e-5;
      for (let i = 0; i < 5; i++) expect(rig.tipWorld(i, v).distanceTo(new THREE.Vector3(...robotTips[i]))).toBeLessThan(exact);
      rig.apply(restPose);
      const rest = [0, 1, 2, 3, 4].map((i) => rig.tipWorld(i, v).distanceTo(new THREE.Vector3(...REST_TIPS[i + 1])) * 1000);
      console.log(`[${tag}] rest-pose tip offsets (thumb..little) ${rest.map((x) => x.toFixed(1)).join(' / ')} mm`);
      for (const e of rest) expect(e).toBeLessThan(15);
      expect(REST_TIPS[5][0] - REST_TIPS[2][0]).toBeCloseTo(0.0735, 3);
      console.log(`[${tag}] scale ${cal.scale.toFixed(5)} (model units → m), offset ${cal.offset.toArray().map((x) => x.toFixed(4))} m, Base bones moved (thumb..little) ${cal.moved.map((m) => (m * 1000).toFixed(1)).join(' / ')} mm`);
      expect(cal.scale).toBeGreaterThan(profile.baseScale * 0.7);
      expect(cal.scale).toBeLessThan(profile.baseScale * 1.4);
    });

    // the acceptance measure: on slow pieces, the human tip against the planned target, at sample times
    for (const [name, make] of [
      ['phrase', composePhrase],
      ['nocturne', composeNocturne],
    ] as const) {
      test(`${label} tips track the planned keys (${name}): fingertip-to-target error at sample times`, async () => {
        const tpl = await skeleton(profile);
        const cal = calibrate(tpl, profile);
        const rigs: Record<Hand, HumanHandRig> = { R: new HumanHandRig(tpl.clone(true), 'R', cal), L: new HumanHandRig(tpl.clone(true), 'L', cal) };
        const score = buildScore(readMidi(midiBytes(make()), `${name}.mid`));
        const { timeline } = planChecked(score);
        const dur = Math.min(score.duration, 60);
        const on: number[] = [];
        const all: number[] = [];
        const robot: number[] = [];
        const perFinger = [0, 0, 0, 0, 0, 0];
        const t2 = new THREE.Vector3();
        for (let t = 0.5; t < dur; t += 0.05) {
          const frame = timeline.evaluate(t);
          for (const h of ['L', 'R'] as Hand[]) {
            const p = frame.hands[h];
            rigs[h].apply(p);
            for (let f = 1; f <= 5; f++) {
              const s = p.states[f];
              rigs[h].tipWorld(f - 1, v);
              const e = v.distanceTo(t2.fromArray(s.target));
              all.push(v.distanceTo(t2.fromArray(s.tip)));
              if (s.phase === 'attack' || s.phase === 'hold') {
                on.push(e);
                perFinger[f] = Math.max(perFinger[f], e);
                robot.push(t2.fromArray(s.tip).distanceTo(new THREE.Vector3().fromArray(s.target)));
              }
            }
          }
        }
        const stat = (a: number[]) => {
          const s = [...a].sort((x, y) => x - y);
          return { max: s[s.length - 1] * 1000, p95: s[Math.floor(0.95 * (s.length - 1))] * 1000, mean: (a.reduce((x, y) => x + y, 0) / a.length) * 1000, n: a.length };
        };
        const s = stat(on), r = stat(robot), a = stat(all);
        console.log(`[${tag}] ${name}: fingers on keys, human tip → planned target: max ${s.max.toFixed(1)} mm, p95 ${s.p95.toFixed(1)} mm, mean ${s.mean.toFixed(1)} mm (n ${s.n}; max per digit thumb..little ${perFinger.slice(1).map((x) => (x * 1000).toFixed(1)).join(' / ')}); robot tip → target max ${r.max.toFixed(1)} mean ${r.mean.toFixed(1)} mm; all fingers, human tip → robot tip: max ${a.max.toFixed(1)} mean ${a.mean.toFixed(1)} mm`);
        expect(s.n).toBeGreaterThan(50);
        // measured, not tuned to pass: see the log line; the bounds catch a regression
        // phase 2 (retarget onto the robot's tip): under 8 mm (H1) / 9 mm (H2);
        // phase 3 (REACH 0.99 and the knuckle slide, KNUCKLE_SLIDE): measured
        // H1 nocturne max 3.7 (thumb 0.1, little 3.7), p95 ≤ 0.1, mean ≤ 0.1; Human 2 (Euro) max 1.6 (thumb 1.6, little 1.5), p95 0.0, mean 0.0
        const lim = profile === HUMAN_1 ? { mean: 0.3, p95: 0.5, max: 4.5, thumb: 0.5, little: 4.5 } : { mean: 0.1, p95: 0.5, max: 4, thumb: 3, little: 4 };
        expect(s.mean).toBeLessThan(lim.mean);
        expect(s.p95).toBeLessThan(lim.p95);
        expect(s.max).toBeLessThan(lim.max);
        expect(perFinger[1] * 1000).toBeLessThan(lim.thumb);
        expect(perFinger[5] * 1000).toBeLessThan(lim.little);
      });
    }

    // close-hand clearance: the same capsule measure as the robot's (HandCollision), on the human joints
    test(`${label} close hands (Raindrop, bars near the end): the human hands overlap no more than the robot's`, async () => {
      const tpl = await skeleton(profile);
      const cal = calibrate(tpl, profile);
      const rigs: Record<Hand, HumanHandRig> = { R: new HumanHandRig(tpl.clone(true), 'R', cal), L: new HumanHandRig(tpl.clone(true), 'L', cal) };
      const parsed = readMidi(new Uint8Array(readFileSync('src/music/chopin-raindrop-prelude.mid')), 'raindrop.mid');
      const full = buildScore(parsed, defaultTrackSelection(parsed.tracks));
      const [a, b] = [218, 223];
      const notes = full.notes.filter((n) => n.start >= a && n.start < b).map((n, id) => ({ ...n, id, start: n.start - a, end: Math.min(n.end, b) - a }));
      const score = { ...full, notes, pedal: full.pedal.filter((p) => p.time >= a && p.time < b).map((p) => ({ ...p, time: p.time - a })), duration: b - a + 1 };
      const { timeline: tl } = planChecked(score);
      const P = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3()).toArray() as [number, number, number];
      const human = (h: Hand, pose: HandPose): Capsule[] => {
        const rig = rigs[h];
        const robot = handCapsules(pose);
        const out: Capsule[] = [];
        const chains = [profile.thumb, ...profile.digits].map((c) => c.slice(1));
        chains.forEach((names, i) => {
          const pts = [...names.map((n) => P(rig.get(n))), rig.tipWorld(i, new THREE.Vector3()).toArray() as [number, number, number]];
          for (let k = 0; k < 3; k++) out.push({ ...robot[i * 3 + k], a: pts[k], b: pts[k + 1] });
        });
        const wrist = P(rig.get(profile.wrist)!);
        for (const [j, n] of [[15, profile.digits[0][1]], [16, profile.digits[1][1]], [17, profile.digits[3][1]]] as const) out.push({ ...robot[j], a: wrist, b: P(rig.get(n)!) });
        return out;
      };
      const overlap = (cl: Capsule[], cr: Capsule[]) => {
        let d = -Infinity;
        for (const x of cl) for (const y of cr) {
          const e = x.r + y.r - segmentDistance(x.a, x.b, y.a, y.b);
          if (e > d) { d = e; pair = `${x.part}${x.digit}-${y.part}${y.digit}`; }
        }
        return d;
      };
      let pair = '';
      const pairs: Record<string, number> = {};
      const st = { robot: { worst: -Infinity, deep: 0 }, human: { worst: -Infinity, deep: 0 }, n: 0, worse: 0 };
      for (let t = 0; t < score.duration - 1; t += 1 / 30) {
        const f = tl.evaluate(t);
        rigs.L.apply(f.hands.L);
        rigs.R.apply(f.hands.R);
        const r = overlap(handCapsules(f.hands.L), handCapsules(f.hands.R));
        const h = overlap(human('L', f.hands.L), human('R', f.hands.R));
        st.n++;
        st.robot.worst = Math.max(st.robot.worst, r);
        st.human.worst = Math.max(st.human.worst, h);
        if (r > 0.001) st.robot.deep++;
        if (h > 0.001) st.human.deep++;
        if (h > r + 0.001) { st.worse++; pairs[pair] = (pairs[pair] ?? 0) + 1; }
      }
      console.log(`[${tag}] close hands (Raindrop 218-223 s, ${st.n} frames): deepest overlap robot ${(st.robot.worst * 1000).toFixed(1)} mm, human ${(st.human.worst * 1000).toFixed(1)} mm; frames overlapping > 1 mm robot ${st.robot.deep}, human ${st.human.deep}; frames where the human overlaps > 1 mm more than the robot: ${st.worse} ${JSON.stringify(pairs)}`);
      expect(st.human.worst).toBeLessThanOrEqual(st.robot.worst + 0.0005);
      expect(st.human.deep).toBeLessThanOrEqual(st.robot.deep);
    });
  }

  // three.js's GLTFLoader strips '.', '[', ']', ':' and '/' from node names: a profile name with one would never be found
  test('the profiles\' bone names survive the loader', () => {
    for (const p of [HUMAN_1, HUMAN_2]) for (const n of [p.wrist, ...p.thumb, ...p.digits.flat(), ...p.forearm, ...Object.keys(p.tipLocal)]) expect(n).toMatch(/^[^.[\]:/\s]+$/);
  });

  // Human 1's pose, bit for bit: every calibration constant and every node's
  // world matrix over the nocturne's first minute, both hands, hashed. Phase 2's
  // value (main 057d79e…4e0c9ce) was dc288142…db66b; phase 3's tip tightening
  // (REACH 0.97 → 0.99, KNUCKLE_SLIDE) changes it deliberately to 4efc6a56…20a9.
  test('Human 1 pose hash (bit for bit; changed deliberately by the phase 3 tip tightening)', async () => {
    const tpl = await skeleton();
    const cal = calibrate(tpl);
    const h = createHash('sha256');
    const f64 = (xs: number[]) => h.update(Buffer.from(new Float64Array(xs).buffer));
    f64([cal.scale, ...cal.offset.toArray(), ...cal.moved]);
    for (const c of cal.chains) f64([...c.pre.toArray(), ...c.M.flatMap((q) => q.toArray()), ...c.pos.toArray(), ...c.tip.toArray(), ...c.p0.toArray(), ...c.m0.toArray(), ...c.len, ...c.K.toArray()]);
    const rigs: Record<Hand, HumanHandRig> = { R: new HumanHandRig(tpl.clone(true), 'R', cal), L: new HumanHandRig(tpl.clone(true), 'L', cal) };
    const { timeline } = planChecked(buildScore(readMidi(midiBytes(composeNocturne()), 'n.mid')));
    for (let t = 0.5; t < 60; t += 0.25) {
      const fr = timeline.evaluate(t);
      for (const hd of ['L', 'R'] as Hand[]) {
        rigs[hd].apply(fr.hands[hd]);
        rigs[hd].root.updateMatrixWorld(true);
        rigs[hd].root.traverse((o) => f64(o.matrixWorld.elements));
      }
    }
    expect(h.digest('hex')).toBe('4efc6a56f5a5f5188c0c51e63256dfd287e5b75235bd6b46c2338717ae1b20a9');
  });

  test('apply() allocates nothing: the pose is all preallocated quaternions (static check)', async () => {
    const src = (await import('node:fs')).readFileSync('src/presentation/HumanHandRig.ts', 'utf8');
    const body = src.slice(src.indexOf('  apply(p: HandPose) {'), src.indexOf('/** both hands from the loaded scene'));
    expect(body).not.toMatch(/new |\.clone\(|\[\s*\.\.\.|\.map\(|=>/);
  });
});

describe('hands preference', () => {
  const store = (initial?: string) => {
    const data = new Map<string, string>(initial === undefined ? [] : [[HANDS_KEY, initial]]);
    return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, x: string) => void data.set(k, x) };
  };
  // phase 3: Human 1 is the default for anyone without a (valid) saved choice; a saved robot or human2 and ?hands= still win
  test('Human 1 by default; ?hands= wins and is remembered; a saved robot stays robot; junk is Human 1', () => {
    expect(DEFAULT_HANDS).toBe('human');
    expect(loadHandsPref(null)).toBe('human');
    expect(loadHandsPref(store())).toBe('human');
    expect(loadHandsPref(store('nonsense'))).toBe('human');
    expect(loadHandsPref(store('robot'))).toBe('robot');
    expect(resolveHandsPref(new URLSearchParams(''), store('robot'))).toBe('robot');
    const s = store();
    expect(resolveHandsPref(new URLSearchParams('hands=human'), s)).toBe('human');
    expect(resolveHandsPref(new URLSearchParams(''), s)).toBe('human');
    expect(resolveHandsPref(new URLSearchParams('hands=robot'), s)).toBe('robot');
    expect(resolveHandsPref(new URLSearchParams('hands=x'), s)).toBe('robot'); // junk in the URL: the saved robot
    // the second human model; a stored 'human' is still the first
    const s2 = store();
    expect(resolveHandsPref(new URLSearchParams('hands=human2'), s2)).toBe('human2');
    expect(s2.getItem(HANDS_KEY)).toBe('human2');
    expect(loadHandsPref(s2)).toBe('human2');
    expect(loadHandsPref(store('human'))).toBe('human');
    expect(loadHandsPref({ getItem: () => { throw new Error('denied'); }, setItem: () => {} })).toBe('human');
  });
});
