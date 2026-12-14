// Human 2 (Euro): the forearm against the robot's (the reference: HandPoser's
// pose.forearm, HandRig's Forearm node), the wrist's twist, the skin's normals
// after the mirror, and the forearm's clearance from the keys, the fallboard
// (Nameboard) and the cheek blocks (ArmL / ArmR), measured on the skinned mesh
// (linear blend skinning, as three.js does it) in node, without WebGL.
import { describe, expect, test } from 'vitest';
import * as THREE from 'three';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { planChecked } from '../src/app/plan';
import { buildScore, readMidi, defaultTrackSelection } from '../src/interpretation/MidiEngine';
import { composeNocturne, midiBytes } from '../src/interpretation/demoPiece';
import { HUMAN_2, HumanHandRig, calibrate, mirrorModel } from '../src/presentation/HumanHandRig';
import { HIGHEST_MIDI, LOWEST_MIDI, BLACK_HEIGHT } from '../src/core/keyboard';
import type { HandPose } from '../src/performance/HandPoser';
import type { Hand, ScoreNote } from '../src/core/types';

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const LOG: string[] = [];
const log = (s: string) => {
  LOG.push(s);
  console.log(s);
};

async function load() {
  const doc = await io.read('public/assets/' + HUMAN_2.assets.high + '.glb');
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
  mirrorModel(scene); // as makeHumanHands: the asset is a left hand
  scene.updateMatrixWorld(true);
  const skin = doc.getRoot().listSkins()[0];
  const names = skin.listJoints().map((j) => j.getName());
  // the template's (right hand's) bind, model space; the left's is its mirror
  const S = new THREE.Matrix4().makeScale(-1, 1, 1);
  const bindR = names.map((n) => scene.getObjectByName(n)!.matrixWorld.clone().invert());
  const bindL = bindR.map((m) => S.clone().multiply(m).multiply(S));
  const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
  const P = prim.getAttribute('POSITION')!, N = prim.getAttribute('NORMAL')!, J = prim.getAttribute('JOINTS_0')!, W = prim.getAttribute('WEIGHTS_0')!;
  const idx = Array.from(prim.getIndices()!.getArray()! as ArrayLike<number>) as number[];
  const fi = names.indexOf(HUMAN_2.forearmBone!);
  const verts: { p: THREE.Vector3; n: THREE.Vector3; j: number[]; w: number[]; fw: number }[] = [];
  for (let i = 0; i < P.getCount(); i++) {
    const j = J.getElement(i, [0, 0, 0, 0]), w = W.getElement(i, [0, 0, 0, 0]);
    let fw = 0;
    for (let k = 0; k < 4; k++) if (j[k] === fi) fw += w[k];
    verts.push({ p: new THREE.Vector3().fromArray(P.getElement(i, [0, 0, 0])), n: new THREE.Vector3().fromArray(N.getElement(i, [0, 0, 0])), j, w, fw });
  }
  return { scene, names, bindR, bindL, verts, idx };
}

type Model = Awaited<ReturnType<typeof load>>;
const m4 = new THREE.Matrix4();
const tmp = new THREE.Vector3();
/** the skinned world positions of the chosen vertices (the right hand's mesh is the mirrored asset) */
function skinned(md: Model, rig: HumanHandRig, h: Hand, sel: number[], out: THREE.Vector3[]) {
  rig.root.updateMatrixWorld(true);
  const bind = h === 'R' ? md.bindR : md.bindL;
  const mats = md.names.map((n, k) => new THREE.Matrix4().multiplyMatrices(rig.get(n).matrixWorld, bind[k]));
  sel.forEach((i, o) => {
    const v = md.verts[i];
    const src = tmp.copy(v.p);
    if (h === 'R') src.x = -src.x;
    const acc = (out[o] ??= new THREE.Vector3()).set(0, 0, 0);
    for (let k = 0; k < 4; k++) if (v.w[k] > 0) acc.addScaledVector(new THREE.Vector3().copy(src).applyMatrix4(m4.copy(mats[v.j[k]])), v.w[k]);
  });
}

/** the piano's parts the forearm must clear, world space (public/assets/piano_case.glb bounds, keys from src/core/keyboard.ts) */
async function obstacles() {
  const doc = await io.read('public/assets/piano_case.glb');
  const boxes: { name: string; box: THREE.Box3 }[] = [];
  for (const n of doc.getRoot().listNodes()) {
    if (!['ArmL', 'ArmR', 'Nameboard', 'KeySlip'].includes(n.getName()) || !n.getMesh()) continue;
    const b = new THREE.Box3();
    const W = new THREE.Matrix4().fromArray(n.getWorldMatrix());
    for (const p of n.getMesh()!.listPrimitives()) {
      const A = p.getAttribute('POSITION')!;
      for (let i = 0; i < A.getCount(); i++) b.expandByPoint(new THREE.Vector3().fromArray(A.getElement(i, [0, 0, 0])).applyMatrix4(W));
    }
    boxes.push({ name: n.getName(), box: b });
  }
  // the keys at rest, black-key height everywhere (conservative): front edge to the fallboard
  boxes.push({ name: 'keys', box: new THREE.Box3(new THREE.Vector3(-0.612, -0.1, -0.15), new THREE.Vector3(0.612, BLACK_HEIGHT, 0)) });
  return boxes;
}
/** signed distance from p to a box (negative inside) */
function sdBox(p: THREE.Vector3, b: THREE.Box3) {
  const c = b.getCenter(new THREE.Vector3()), e = b.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  const q = new THREE.Vector3(Math.abs(p.x - c.x) - e.x, Math.abs(p.y - c.y) - e.y, Math.abs(p.z - c.z) - e.z);
  const outside = new THREE.Vector3(Math.max(q.x, 0), Math.max(q.y, 0), Math.max(q.z, 0)).length();
  return outside + Math.min(Math.max(q.x, q.y, q.z), 0);
}

/** both hands at the keyboard's ends: the lowest and highest octaves, then the extreme keys held */
function extremesScore() {
  const parsed = readMidi(new Uint8Array(readFileSync('src/music/chopin-raindrop-prelude.mid')), 'raindrop.mid');
  const full = buildScore(parsed, defaultTrackSelection(parsed.tracks));
  const proto = full.notes[0];
  const notes: ScoreNote[] = [];
  let t = 0;
  const lo = [LOWEST_MIDI + 12, LOWEST_MIDI + 7, LOWEST_MIDI + 3, LOWEST_MIDI];
  const hi = [HIGHEST_MIDI - 12, HIGHEST_MIDI - 7, HIGHEST_MIDI - 3, HIGHEST_MIDI];
  for (let k = 0; k < lo.length; k++, t += 0.6) {
    notes.push({ ...proto, midi: lo[k], start: t, end: t + 0.5, id: notes.length });
    notes.push({ ...proto, midi: hi[k], start: t, end: t + 0.5, id: notes.length });
  }
  notes.push({ ...proto, midi: LOWEST_MIDI, start: t, end: t + 1.5, id: notes.length });
  notes.push({ ...proto, midi: HIGHEST_MIDI, start: t, end: t + 1.5, id: notes.length });
  return { ...full, notes, pedal: [], duration: t + 2 };
}

describe('Human 2 (Euro) forearm', { timeout: 300000 }, () => {
  test('skin normals agree with face winding before and after the mirror (no flipped normals, no inside-out hand)', async () => {
    const md = await load();
    const agree = (flip: boolean) => {
      let neg = 0, n = 0;
      const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), f = new THREE.Vector3(), nn = new THREE.Vector3();
      for (let i = 0; i < md.idx.length; i += 3) {
        // the mirror: x negated and the winding swapped (mirrorModel)
        const [i0, i1, i2] = flip ? [md.idx[i], md.idx[i + 2], md.idx[i + 1]] : [md.idx[i], md.idx[i + 1], md.idx[i + 2]];
        const pv = (k: number, o: THREE.Vector3) => { o.copy(md.verts[k].p); if (flip) o.x = -o.x; return o; };
        pv(i0, a); pv(i1, b); pv(i2, c);
        f.subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
        if (f.lengthSq() < 1e-14) continue;
        f.normalize();
        nn.set(0, 0, 0);
        for (const k of [i0, i1, i2]) { const v = md.verts[k].n.clone(); if (flip) v.x = -v.x; nn.add(v); }
        if (nn.dot(f) < 0) neg++;
        n++;
      }
      return { neg, n };
    };
    const left = agree(false), right = agree(true);
    log('[euro] faces whose winding disagrees with their vertex normals: left (asset) ' + left.neg + ' / ' + left.n + ', right (mirrored) ' + right.neg + ' / ' + right.n);
    expect(right.neg).toBe(left.neg);
    expect(left.neg / left.n).toBeLessThan(0.002);
  });

  test('the forearm follows the robot forearm (axis, pivot), the wrist twist it absorbs, and its clearance at the keyboard ends', async () => {
    const md = await load();
    const cal = calibrate(md.scene, HUMAN_2);
    const rigs: Record<Hand, HumanHandRig> = { R: new HumanHandRig(md.scene.clone(true), 'R', cal), L: new HumanHandRig(md.scene.clone(true), 'L', cal) };
    const box = await obstacles();
    // the forearm's skin: vertices at least half on the forearm bone (the wrist blend band included)
    const sel = md.verts.map((v, i) => (v.fw >= 0.5 ? i : -1)).filter((i) => i >= 0);
    const pts: THREE.Vector3[] = [];
    const pieces: [string, ReturnType<typeof extremesScore>, number][] = [
      ['extremes (A0 / C8)', extremesScore(), 1 / 30],
      ['nocturne', buildScore(readMidi(midiBytes(composeNocturne()), 'n.mid')) as ReturnType<typeof extremesScore>, 0.1],
    ];
    const ax = new THREE.Vector3(), rob = new THREE.Vector3(), wb = new THREE.Vector3();
    const Z = new THREE.Vector3(0, 0, 1);
    const all = { angle: 0, clear: Infinity };
    for (const [name, score, dt] of pieces) {
      const { timeline } = planChecked(score);
      const st = { angle: 0, angleSum: 0, n: 0, pivot: 0, twist: 0, swing: 0, clear: Infinity, where: '', wristX: [Infinity, -Infinity] };
      for (let t = 0.05; t < Math.min(score.duration, 60); t += dt) {
        const fr = timeline.evaluate(t);
        for (const h of ['L', 'R'] as Hand[]) {
          const p = fr.hands[h] as HandPose;
          const rig = rigs[h];
          rig.apply(p);
          rig.root.updateMatrixWorld(true);
          // the robot forearm's axis: Forearm (rotation p.forearm) along +Z, the left hand mirrored in x (HandRig root scale -1)
          m4.set(p.forearm[0], p.forearm[1], p.forearm[2], 0, p.forearm[3], p.forearm[4], p.forearm[5], 0, p.forearm[6], p.forearm[7], p.forearm[8], 0, 0, 0, 0, 1);
          rob.copy(Z).applyMatrix4(m4);
          if (h === 'L') rob.x = -rob.x;
          rig.forearmAxis(ax);
          const a = THREE.MathUtils.radToDeg(ax.angleTo(rob));
          st.angle = Math.max(st.angle, a);
          st.angleSum += a;
          st.n++;
          st.pivot = Math.max(st.pivot, rig.wristBoneWorld(wb).distanceTo(new THREE.Vector3(...p.wrist)));
          st.wristX[0] = Math.min(st.wristX[0], p.wrist[0]);
          st.wristX[1] = Math.max(st.wristX[1], p.wrist[0]);
          // what the wrist's skin blend absorbs: forearm⁻¹ · palm, split into twist (about the forearm axis) and swing
          const qf = new THREE.Quaternion().setFromRotationMatrix(m4);
          m4.set(p.rot[0], p.rot[1], p.rot[2], 0, p.rot[3], p.rot[4], p.rot[5], 0, p.rot[6], p.rot[7], p.rot[8], 0, 0, 0, 0, 1);
          const rel = qf.invert().multiply(new THREE.Quaternion().setFromRotationMatrix(m4));
          const tw = Math.abs(THREE.MathUtils.radToDeg(2 * Math.atan2(rel.z, rel.w)));
          st.twist = Math.max(st.twist, tw > 180 ? 360 - tw : tw);
          st.swing = Math.max(st.swing, THREE.MathUtils.radToDeg(2 * Math.acos(Math.min(1, Math.hypot(rel.z, rel.w)))));
          skinned(md, rig, h, sel, pts);
          for (const q of pts)
            for (const b of box) {
              const d = sdBox(q, b.box);
              if (d < st.clear) { st.clear = d; st.where = h + ' ' + b.name + ' t=' + t.toFixed(2); }
            }
        }
      }
      log('[euro] ' + name + ': forearm axis vs the robot forearm: max ' + st.angle.toFixed(3) + '°, mean ' + (st.angleSum / st.n).toFixed(3) + '°; wrist pivot vs the robot wrist ' + (st.pivot * 1000).toFixed(1) + ' mm; wrist x ' + st.wristX.map((x) => x.toFixed(3)).join('..') + ' m; wrist twist (forearm→palm, about the forearm) max ' + st.twist.toFixed(1) + '°, swing max ' + st.swing.toFixed(1) + '°; forearm skin clearance from keys/fallboard/cheek blocks/key slip: min ' + (st.clear * 1000).toFixed(1) + ' mm (' + st.where + ')');
      if (name.startsWith('extremes')) expect(Math.min(-st.wristX[0], st.wristX[1])).toBeGreaterThan(0.5); // the hands did reach the ends
      all.angle = Math.max(all.angle, st.angle);
      all.clear = Math.min(all.clear, st.clear);
    }
    mkdirSync('docs/evidence/euro-slim-forearm', { recursive: true });
    writeFileSync('docs/evidence/euro-slim-forearm/forearm.log', LOG.join('\n') + '\n');
    expect(all.angle).toBeLessThan(0.01);
    expect(all.clear).toBeGreaterThan(0.003);
  });
});
