// fn3 (Designer spec DESIGN_SPEC_fn3): velocity curve, embers, shimmer, tiers,
// shadows guard, glow floor. Everything is a pure function of t: checked by
// re-syncing the same t after visiting others.
import { describe, expect, test } from 'vitest';
import * as THREE from 'three';
import { KEY_COUNT } from '../src/core/keyboard';
import type { PerformanceNote } from '../src/core/types';
import {
  CAPACITY_LOW,
  EMBER_CAP,
  EMBER_CAP_LOW,
  EMBER_LIFE,
  FallingNotes,
  MIN_GLOW,
  SHIMMER_AMP,
  barGainOf,
  embersOf,
  flareGainOf,
  flareScaleOf,
  haloExtOf,
  haloOpOf,
  hash01,
  noteGlow,
  notesTier,
  velFactor,
  velocitiesOf,
} from '../src/presentation/FallingNotes';

const note = (i: number, midi: number, start: number, velocity = 0.8, end = start + 0.5): PerformanceNote => ({
  id: i,
  midi,
  start,
  end,
  velocity,
  track: 0,
  hand: 'R',
  finger: 1,
  keyEnd: end,
  flags: [],
});
const keys = new Float32Array(KEY_COUNT);
/** a quiet note far away, so a test piece is not "flat" (which would count every note as MIDI 64) */
const anchor = (i = 999) => note(i, 30, 60, 0.05);

describe('fn3 §4: velocity -> aura', () => {
  test('C1: the spec table (±0.005)', () => {
    const rows: [number, number, number, number, number, number, number, number][] = [
      // MIDI vel, v, barGain/g, haloOp/g, haloExt, flareGain/g, flareScale, embers
      [20, 0.33, 0.698, 0.244, 2.05, 3.19, 1.52, 4],
      [40, 0.5, 0.775, 0.28, 2.14, 3.8, 1.6, 5],
      [64, 0.663, 0.848, 0.314, 2.23, 4.39, 1.68, 6],
      [90, 0.813, 0.916, 0.346, 2.32, 4.93, 1.75, 7],
      [127, 1, 1, 0.385, 2.42, 5.6, 1.84, 8],
    ];
    for (const [mv, v, bg, ho, he, fg, fs, ne] of rows) {
      const x = velFactor(mv / 127);
      expect(Math.abs(x - v)).toBeLessThan(0.005);
      expect(Math.abs(barGainOf(x) - bg)).toBeLessThan(0.005);
      expect(Math.abs(3 * barGainOf(x) - 3 * bg)).toBeLessThan(0.016);
      expect(Math.abs(haloOpOf(x) - ho)).toBeLessThan(0.005);
      expect(Math.abs(haloExtOf(x) - he)).toBeLessThan(0.006);
      expect(Math.abs(flareGainOf(x) - fg)).toBeLessThan(0.006);
      expect(Math.abs(flareScaleOf(x) - fs)).toBeLessThan(0.006);
      expect(embersOf(x, false)).toBe(ne);
    }
  });

  test('C2: monotonic in velocity on every output', () => {
    const vs = [20, 40, 64, 90, 127].map((m) => velFactor(m / 127));
    for (const f of [barGainOf, haloOpOf, haloExtOf, flareGainOf, flareScaleOf]) for (let i = 1; i < vs.length; i++) expect(f(vs[i])).toBeGreaterThan(f(vs[i - 1]));
    for (let i = 1; i < vs.length; i++) expect(embersOf(vs[i], false)).toBeGreaterThan(embersOf(vs[i - 1], false));
  });

  test('missing velocity -> 64; flat piece (span <= 3/127) -> every note 64 (C3: all-100 renders as all-64)', () => {
    expect(velFactor(undefined)).toBeCloseTo(velFactor(64 / 127), 12);
    expect(velFactor(NaN)).toBeCloseTo(velFactor(64 / 127), 12);
    const v64 = velFactor(64 / 127);
    expect(Array.from(velocitiesOf([{ velocity: 100 / 127 }, { velocity: 100 / 127 }, { velocity: 102 / 127 }])).every((x) => Math.abs(x - v64) < 1e-6)).toBe(true);
    expect(Array.from(velocitiesOf([{ velocity: 20 / 127 }, { velocity: 120 / 127 }])).map((x) => +x.toFixed(4))).toEqual([+velFactor(20 / 127).toFixed(4), +velFactor(120 / 127).toFixed(4)]);
    // all-100 and all-64 pose identically
    const mk = (vel: number) => [note(0, 60, 1, vel), note(1, 64, 1.2, vel), note(2, 67, 1.3, vel)];
    const a = new FallingNotes();
    const b = new FallingNotes();
    a.sync(1.25, mk(100 / 127), keys, true, 1);
    b.sync(1.25, mk(64 / 127), keys, true, 1);
    expect(a.drawn).toEqual(b.drawn);
    for (let i = 0; i < a.drawn.embers; i++) expect(a.emberAt(i)).toEqual(b.emberAt(i));
    type G = { geometry: { getAttribute(n: string): { array: Float32Array } } };
    const gains = (f: FallingNotes) => Array.from((f.group.children[0] as unknown as G).geometry.getAttribute('aGain').array.slice(0, 3));
    expect(gains(a)).toEqual(gains(b));
  });

  test('FN2-BUG-005: the notes never go below glow 0.35 (glow 0 is a dim coloured bar, not a black slab)', () => {
    expect(MIN_GLOW).toBe(0.35);
    expect(noteGlow(0)).toBe(0.35);
    expect(noteGlow(-1)).toBe(0.35);
    expect(noteGlow(1.6)).toBe(1.6);
    const f = new FallingNotes();
    f.sync(1.25, [note(0, 60, 1, 0.05)], keys, true, 0);
    type G = { geometry: { getAttribute(n: string): { array: Float32Array } } };
    const gain = (f.group.children[0] as unknown as G).geometry.getAttribute('aGain').array[0];
    // core HDR >= 0.35 x 3.0 x 0.55
    expect(3 * gain).toBeGreaterThanOrEqual(0.35 * 3 * 0.55 - 1e-6);
  });
});

describe('fn3 §2.2: embers', () => {
  const strikes = (n: number, t0 = 1, vel = 1) => Array.from({ length: n }, (_, i) => note(i, 21 + (i % KEY_COUNT), t0 + i * 0.001, vel));

  test('A3: 2..8 per strike on desktop, 1..4 on the low tier', () => {
    for (const [vel, d, l] of [
      [0, 2, 1],
      [1, 8, 4],
    ] as const) {
      const f = new FallingNotes();
      f.sync(1.1, [note(0, 60, 1, vel), anchor()], keys, true, 1);
      expect(f.drawn.embers).toBe(d);
      f.setTier('low', false);
      f.sync(1.1, [note(0, 60, 1, vel), anchor()], keys, true, 1);
      expect(f.drawn.embers).toBe(l);
    }
    for (let v = 0; v <= 1; v += 0.01) {
      expect(embersOf(v, false)).toBeGreaterThanOrEqual(2);
      expect(embersOf(v, false)).toBeLessThanOrEqual(8);
      expect(embersOf(v, true)).toBeGreaterThanOrEqual(1);
      expect(embersOf(v, true)).toBeLessThanOrEqual(4);
    }
  });

  test('A3: at most 256 drawn (64 on the low tier), the newest strikes kept', () => {
    const notes = strikes(100);
    const f = new FallingNotes();
    f.sync(1.2, notes, keys, true, 1);
    expect(EMBER_CAP).toBe(256);
    expect(f.drawn.embers).toBe(256);
    f.setTier('low', false);
    f.sync(1.2, notes, keys, true, 1);
    expect(EMBER_CAP_LOW).toBe(64);
    expect(f.drawn.embers).toBe(64);
  });

  test('life 0.9 s: drawn while 0 <= t - start < 0.9; rising and fading', () => {
    const f = new FallingNotes();
    const n = [note(0, 60, 1, 1, 1.05), anchor()];
    f.sync(0.999, n, keys, true, 1);
    expect(f.drawn.embers).toBe(0);
    f.sync(1, n, keys, true, 1);
    expect(f.drawn.embers).toBe(8);
    const y0 = f.emberAt(0).y;
    f.sync(1.5, n, keys, true, 1);
    expect(f.emberAt(0).y).toBeGreaterThan(y0);
    expect(f.emberAt(0).y - y0).toBeLessThan(0.16);
    f.sync(1 + EMBER_LIFE - 1e-6, n, keys, true, 1);
    expect(f.drawn.embers).toBe(8);
    f.sync(1 + EMBER_LIFE + 1e-9, n, keys, true, 1);
    expect(f.drawn.embers).toBe(0);
  });

  test('A4: a pure function of t: the same t after seeking elsewhere gives identical embers', () => {
    const notes = strikes(40, 1, 0.7);
    const f = new FallingNotes();
    const snap = () => Array.from({ length: f.drawn.embers }, (_, i) => f.emberAt(i));
    f.sync(1.3, notes, keys, true, 1);
    const a = snap();
    for (const t of [5, 0.2, 1.7, 1.31, 1.29]) f.sync(t, notes, keys, true, 1);
    f.sync(1.3, notes, keys, true, 1);
    expect(snap()).toEqual(a);
    const g = new FallingNotes();
    g.sync(1.3, notes, keys, true, 1);
    expect(Array.from({ length: g.drawn.embers }, (_, i) => g.emberAt(i))).toEqual(a);
  });

  test('the hash is deterministic and spread over [0, 1)', () => {
    expect(hash01(3, 4, 5)).toBe(hash01(3, 4, 5));
    let lo = 1;
    let hi = 0;
    let sum = 0;
    for (let i = 0; i < 2000; i++) {
      const h = hash01(i, i % 8, 1);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
      sum += h;
    }
    expect(lo).toBeGreaterThanOrEqual(0);
    expect(hi).toBeLessThan(1);
    expect(sum / 2000).toBeGreaterThan(0.45);
    expect(sum / 2000).toBeLessThan(0.55);
  });
});

describe('fn3 §2.3: tiers and reduced motion', () => {
  type G = { geometry: { getAttribute(n: string): { array: Float32Array } } };
  const shimAmp = (f: FallingNotes) => (f.group.children[0] as unknown as G).geometry.getAttribute('aShim').array[0];

  test('A5: reduced motion: no embers, shimmer amplitude 0; bars, halo and flare unchanged', () => {
    const n = [note(0, 60, 1, 1), note(1, 64, 1.05, 0.5)];
    const a = new FallingNotes();
    a.sync(1.1, n, keys, true, 1);
    expect(shimAmp(a)).toBeCloseTo(SHIMMER_AMP, 6);
    const b = new FallingNotes();
    b.setTier('full', true);
    b.sync(1.1, n, keys, true, 1);
    expect(b.drawn.embers).toBe(0);
    expect(shimAmp(b)).toBe(0);
    expect({ ...b.drawn, embers: 0 }).toEqual({ ...a.drawn, embers: 0 });
    for (const i of [0, 1, 2]) {
      const ga = (a.group.children[i] as unknown as G).geometry.getAttribute('aGain').array.slice(0, 2);
      const gb = (b.group.children[i] as unknown as G).geometry.getAttribute('aGain').array.slice(0, 2);
      expect(Array.from(gb)).toEqual(Array.from(ga));
    }
  });

  test('low tier: no shimmer, bars capped at 256', () => {
    const f = new FallingNotes();
    f.setTier('low', false);
    const many = Array.from({ length: 400 }, (_, i) => note(i, 21 + (i % KEY_COUNT), 10 + (i / 400) * 1.9, 0.8, 14));
    f.sync(10, many, keys, true, 1);
    expect(CAPACITY_LOW).toBe(256);
    expect(f.drawn.bars).toBe(256);
    expect(shimAmp(f)).toBe(0);
  });

  test('the tier: the hands\' inputs plus ?fx=full|low', () => {
    expect(notesTier({ quality: 'high', coarse: false })).toBe('full');
    expect(notesTier({ quality: 'low', coarse: false })).toBe('low');
    expect(notesTier({ quality: 'high', coarse: true })).toBe('low');
    expect(notesTier({ quality: 'high', coarse: false, deviceMemory: 4 })).toBe('low');
    expect(notesTier({ quality: 'high', coarse: false, cores: 4 })).toBe('low');
    expect(notesTier({ quality: 'high', coarse: false, deviceMemory: 8, cores: 8 })).toBe('full');
    expect(notesTier({ quality: 'low', coarse: true, param: 'full' })).toBe('full');
    expect(notesTier({ quality: 'high', coarse: false, param: 'low' })).toBe('low');
  });
});

describe('fn3 §2.1: shadows', () => {
  test('A2: every Object3D under fallingNotes.group has castShadow and receiveShadow false', () => {
    const f = new FallingNotes();
    f.sync(1.1, [note(0, 60, 1, 1), note(1, 61, 1.05, 0.3)], keys, true, 1);
    let n = 0;
    f.group.traverse((o: THREE.Object3D) => {
      n++;
      expect(o.castShadow).toBe(false);
      expect(o.receiveShadow).toBe(false);
    });
    expect(n).toBe(5); // the group, bars, halos, flares, embers
  });

  test('self-lit: the bars write alpha 0 and the glows lower the alpha, so the AO is kept off them (PostPipeline selfLit)', () => {
    const f = new FallingNotes();
    type M = { material: THREE.ShaderMaterial };
    const [bar, halo, flare, embers] = f.group.children as unknown as M[];
    expect(bar.material.fragmentShader).toMatch(/gl_FragColor = vec4\([^;]*, 0\.0\);/);
    for (const g of [halo, flare, embers]) expect(g.material.fragmentShader).toMatch(/clamp\(max\(/);
  });
});
