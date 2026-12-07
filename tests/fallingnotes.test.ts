import { describe, expect, test } from 'vitest';
import { planChecked } from '../src/app/plan';
import { KEYS, KEY_COUNT, keyOf, keySurfacePoint } from '../src/core/keyboard';
import { keyTravel } from '../src/performance/KeyMechanics';
import {
  BACK_OFFSET_BLACK,
  BACK_OFFSET_WHITE,
  CAPACITY,
  CORE_GAIN,
  CORE_MIX,
  FLARE_GAIN,
  HALO_INTENSITY,
  MIN_LENGTH,
  RIM_GAIN,
  WIDTH_BLACK,
  WIDTH_WHITE,
  handOf,
  handRule,
  handsOf,
  FALL_DISTANCE,
  FALL_SPEED,
  FALL_TIME,
  FallingNotes,
  IMPACT_TIME,
  MAX_HEIGHT,
  NOTES_KEY,
  barAt,
  endsPrefixMax,
  loadNotesPref,
  lowerBound,
  newBar,
  resolveNotesPref,
  saveNotesPref,
  visibleWindow,
} from '../src/presentation/FallingNotes';
import { Color } from 'three';
import type { PerformanceNote } from '../src/core/types';
import { BLOOM_THRESHOLD, DEFAULT_LOOK } from '../src/presentation/SceneRenderer';
import { line, scoreOf } from './helpers';

const C4 = keyOf(60);
const Fs4 = keyOf(66); // a black key
const note = (o: Partial<{ start: number; end: number; velocity: number }> = {}) => ({ start: 10, end: 11, velocity: 0.6, ...o });
const backZ = (k = C4) => k.backZ + (k.black ? BACK_OFFSET_BLACK : BACK_OFFSET_WHITE);
const surface = (k = C4, d = 1) => keySurfacePoint(k, backZ(k), d, [0, 0, 0]);

describe('falling notes: a bar at time t', () => {
  test('constants: 2 s over 0.8 m is 0.4 m/s', () => {
    expect(FALL_TIME).toBe(2);
    expect(FALL_DISTANCE).toBe(0.8);
    expect(FALL_SPEED).toBeCloseTo(0.4, 12);
  });

  test('at the strike the bottom sits on the depressed BACK edge (backZ + 4.5 / 6.5 mm), white and black, correct x and width', () => {
    expect(BACK_OFFSET_WHITE).toBe(0.0045);
    expect(BACK_OFFSET_BLACK).toBe(0.0065);
    for (const k of [C4, Fs4, keyOf(21), keyOf(108), keyOf(61), keyOf(62)]) {
      const n = note();
      const b = barAt(n, k, n.start, 1);
      const s = surface(k, 1);
      expect(b.visible).toBe(true);
      expect(b.y).toBe(s[1]);
      expect(b.landingY).toBe(s[1]);
      expect(b.z).toBe(s[2]);
      // white keys: the narrow tail between the black keys; 80 % / 85 % of the key's width there
      const left = k.black ? k.frontLeft : k.tailLeft;
      const right = k.black ? k.frontRight : k.tailRight;
      expect(b.x).toBeCloseTo((left + right) / 2, 12);
      expect(b.width).toBeCloseTo((right - left) * (k.black ? WIDTH_BLACK : WIDTH_WHITE), 12);
      // at the back, not the front
      expect(b.z).toBeLessThan(k.frontZ - 0.05);
      expect(Math.abs(b.z - k.backZ)).toBeLessThan(0.01);
    }
    expect(WIDTH_WHITE).toBe(0.8);
    expect(WIDTH_BLACK).toBe(0.85);
    // black keys land higher than white ones
    expect(barAt(note(), Fs4, 10, 1).y).toBeGreaterThan(barAt(note(), C4, 10, 1).y);
  });

  test('a very short note is still a closed bar MIN_LENGTH (8 mm) long', () => {
    expect(MIN_LENGTH).toBe(0.008);
    const n = note({ start: 10, end: 10.005 });
    expect(barAt(n, C4, 9, 0).height).toBeCloseTo(MIN_LENGTH, 12);
    expect(barAt(n, C4, 10.001, 1).height).toBeCloseTo(MIN_LENGTH, 12);
    expect(barAt(n, C4, 10.005, 1).visible).toBe(false);
  });

  test('the landing is the onset, not the fingertip contact (a non-zero keyTravel lookahead changes nothing)', () => {
    const n = note({ velocity: 0.3 });
    expect(keyTravel(n.velocity)).toBeGreaterThan(0.01);
    const contact = n.start - keyTravel(n.velocity);
    // at the fingertip's contact the bar is still above the key by FALL_SPEED * travel
    expect(barAt(n, C4, contact, 0).y - barAt(n, C4, contact, 0).landingY).toBeCloseTo(FALL_SPEED * keyTravel(n.velocity), 12);
    // at the onset it is on the edge
    const at = barAt(n, C4, n.start, 1);
    expect(at.y).toBe(at.landingY);
  });

  test('at start - FALL_TIME the bottom is FALL_DISTANCE above the landing; before that nothing', () => {
    const n = note();
    const b = barAt(n, C4, n.start - FALL_TIME, 0);
    expect(b.visible).toBe(true);
    expect(b.y - b.landingY).toBeCloseTo(FALL_DISTANCE, 12);
    expect(barAt(n, C4, n.start - FALL_TIME - 0.001, 0).visible).toBe(false);
    expect(barAt(n, C4, 0, 0).visible).toBe(false);
  });

  test('length is duration * FALL_SPEED (the notated length) until it lands', () => {
    const n = note({ start: 10, end: 10.75 });
    for (const t of [8, 8.5, 9.9, 10]) expect(barAt(n, C4, t, 0).height).toBeCloseTo(0.75 * FALL_SPEED, 12);
  });

  test('during a hold the bottom stays on the edge and the rest shrinks as FALL_SPEED * (end - t)', () => {
    const n = note({ start: 10, end: 12 });
    const t = (n.start + n.end) / 2;
    const b = barAt(n, C4, t, 1);
    expect(b.y).toBe(b.landingY);
    expect(b.height).toBeCloseTo(FALL_SPEED * (n.end - t), 12);
    // and it follows the key: a different depression moves the landing, not the length
    const lifted = barAt(n, C4, t, 0.2);
    expect(lifted.landingY).toBeGreaterThan(b.landingY);
    expect(lifted.y).toBe(lifted.landingY);
    expect(lifted.height).toBeCloseTo(b.height, 12);
  });

  test('gone at the end of the note', () => {
    const n = note();
    expect(barAt(n, C4, n.end - 1e-6, 1).visible).toBe(true);
    expect(barAt(n, C4, n.end, 1).visible).toBe(false);
    expect(barAt(n, C4, n.end + 5, 0).visible).toBe(false);
  });

  test('long notes are clipped at MAX_HEIGHT above the landing; the landing stays exact', () => {
    const n = note({ start: 10, end: 20 }); // 4 m of bar
    const early = barAt(n, C4, n.start - FALL_TIME, 0);
    expect(early.y - early.landingY + early.height).toBeCloseTo(MAX_HEIGHT, 12);
    expect(early.height).toBeCloseTo(MAX_HEIGHT - FALL_DISTANCE, 12);
    const onset = barAt(n, C4, n.start, 1);
    expect(onset.height).toBe(MAX_HEIGHT);
    expect(onset.y).toBe(onset.landingY);
  });

  test('velocity scales intensity: about 0.45 + 0.55 * velocity, within 0..1', () => {
    expect(barAt(note({ velocity: 0 }), C4, 10, 1).intensity).toBeCloseTo(0.45, 12);
    expect(barAt(note({ velocity: 1 }), C4, 10, 1).intensity).toBeCloseTo(1, 12);
    expect(barAt(note({ velocity: 0.5 }), C4, 10, 1).intensity).toBeCloseTo(0.725, 12);
    expect(barAt(note({ velocity: 7 }), C4, 10, 1).intensity).toBe(1);
  });

  test('the impact peaks at the strike and is gone by IMPACT_TIME; none before', () => {
    const n = note();
    expect(barAt(n, C4, n.start - 0.01, 0).impact).toBe(0);
    expect(barAt(n, C4, n.start, 1).impact).toBe(1);
    const mid = barAt(n, C4, n.start + IMPACT_TIME / 2, 1).impact;
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    expect(barAt(n, C4, n.start + IMPACT_TIME, 1).impact).toBeCloseTo(0, 12);
    // monotone decay
    let last = 1;
    for (let i = 1; i < 12; i++) {
      const v = barAt(n, C4, n.start + (i / 12) * IMPACT_TIME, 1).impact;
      expect(v).toBeLessThanOrEqual(last);
      last = v;
    }
  });

  test('a pure function of t: the same inputs give the same pose in any order (seek, scrub, step)', () => {
    const n = note({ start: 5, end: 6.5 });
    const ts = [4, 3.2, 5, 5.05, 6, 3, 6.4, 5.5];
    const first = ts.map((t) => ({ ...barAt(n, C4, t, 0.4, newBar()) }));
    const again = [...ts].reverse().map((t) => ({ ...barAt(n, C4, t, 0.4, newBar()) })).reverse();
    expect(again).toEqual(first);
    // and writing into a reused object leaves no trace of the last call
    const reused = newBar();
    barAt(n, C4, 5.5, 1, reused);
    expect({ ...barAt(n, C4, 3.2, 0.4, reused) }).toEqual(first[1]);
  });
});

describe('falling notes: which notes are drawn', () => {
  const mk = (list: [number, number, number?][]): PerformanceNote[] =>
    list.map(([start, end, midi], id) => ({ id, midi: midi ?? 60, start, end, velocity: 0.6, track: 0, hand: 'R', finger: 1, keyEnd: end, flags: [] }) as PerformanceNote);
  const run = (notes: PerformanceNote[], t: number) => {
    const out = new Int32Array(64);
    const score = new Float32Array(64);
    const n = visibleWindow(notes, endsPrefixMax(notes), t, out, score);
    return Array.from(out.subarray(0, n)).sort((a, b) => a - b);
  };

  test('lowerBound and the window: upcoming within FALL_TIME, just struck, and held', () => {
    const notes = mk([[1, 1.5], [3, 3.5], [4.2, 4.4], [6, 12], [9, 9.2]]);
    expect(lowerBound(notes, 3)).toBe(1);
    expect(lowerBound(notes, 100)).toBe(5);
    expect(run(notes, 2)).toEqual([1]);
    // t = 4: the note at 3 ended at 3.5; those landing by 6.0 are in
    expect(run(notes, 4)).toEqual([2, 3]);
    // t = 8: the long note (6..12) is held; the one at 9 is falling
    expect(run(notes, 8)).toEqual([3, 4]);
    // just struck: 0.05 s after an onset it is still in (for its flash)
    expect(run(notes, 9.05)).toContain(4);
    // nothing before the first window and after the last
    expect(run(notes, -5)).toEqual([]);
    expect(run(notes, 50)).toEqual([]);
  });

  test('an early long note is still found while it is held (running maximum of the ends)', () => {
    const notes = mk([[0, 30], [1, 1.2], [2, 2.2], [3, 3.2], [20, 20.5]]);
    expect(run(notes, 10)).toEqual([0]);
    expect(run(notes, 19)).toEqual([0, 4]);
  });

  const posedSet = (f: FallingNotes) => {
    const s = new Set<number>();
    for (let i = 0; i < f.posedCount; i++) s.add(f.posedIndex(i));
    return s;
  };

  test('over capacity the bars furthest from their onset are dropped', () => {
    const over = new FallingNotes();
    // 900 notes landing inside one window, all different starts
    const list: [number, number, number][] = [];
    for (let i = 0; i < 900; i++) list.push([10 + (i / 900) * 1.9, 14, 21 + (i % KEY_COUNT)]);
    const notes = mk(list);
    over.sync(10, notes, new Float32Array(KEY_COUNT), true, 1);
    expect(over.drawn.bars).toBe(CAPACITY);
    expect(over.posedCount).toBe(CAPACITY);
    const kept = posedSet(over);
    expect(kept.size).toBe(CAPACITY);
    // at t = 10 every start is at or after t, so nearest to onset = the earliest 512 (indices 0..511)
    for (let i = 0; i < CAPACITY; i++) expect(kept.has(i)).toBe(true);
    for (let i = CAPACITY; i < 900; i++) expect(kept.has(i)).toBe(false);
  });

  test('a held note is kept when later notes overflow the window', () => {
    const over = new FallingNotes();
    const list: [number, number, number][] = [[0, 30, 60]]; // held at t = 10, score 0
    for (let i = 0; i < 700; i++) list.push([10 + (i / 700) * 1.8, 14, 21 + (i % KEY_COUNT)]);
    const notes = mk(list);
    over.sync(10, notes, new Float32Array(KEY_COUNT), true, 1);
    expect(over.drawn.bars).toBe(CAPACITY);
    const kept = posedSet(over);
    expect(kept.has(0)).toBe(true); // the held note
    expect(kept.size).toBe(CAPACITY);
    // and the 511 falling notes nearest their onset (the earliest of the 700)
    for (let i = 1; i <= 511; i++) expect(kept.has(i)).toBe(true);
    expect(kept.has(512)).toBe(false);
    expect(kept.has(700)).toBe(false);
  });
});

describe('falling notes: scene object', () => {
  const some: PerformanceNote[] = [
    { id: 0, midi: 60, start: 5, end: 6, velocity: 0.8, track: 0, hand: 'R', finger: 1, keyEnd: 6, flags: [] },
    { id: 1, midi: 66, start: 5.5, end: 5.55, velocity: 0.4, track: 0, hand: 'R', finger: 2, keyEnd: 5.55, flags: [] },
  ];
  const keys = new Float32Array(KEY_COUNT);

  test('disabled, or with no piece: hidden, and nothing is posed', () => {
    const f = new FallingNotes();
    expect(f.group.visible).toBe(false);
    f.sync(5, some, keys, false, 1);
    expect(f.group.visible).toBe(false);
    f.sync(5, null, keys, true, 1);
    expect(f.group.visible).toBe(false);
    f.sync(5, [], keys, true, 1);
    expect(f.group.visible).toBe(false);
  });

  test('enabled: bars (and the flash at the strike) are drawn; toggling off hides them at once', () => {
    const f = new FallingNotes();
    f.sync(5, some, keys, true, 1);
    expect(f.group.visible).toBe(true);
    expect(f.drawn.bars).toBe(2);
    expect(f.drawn.flashes).toBe(1);
    f.sync(5, some, keys, false, 1);
    expect(f.group.visible).toBe(false);
    f.sync(100, some, keys, true, 1);
    expect(f.group.visible).toBe(false);
  });

  test('the bars are plain scene objects: no shadows, not culled away, one draw call each for bars, halos and flares', () => {
    const f = new FallingNotes();
    expect(f.group.children.length).toBe(3);
    for (const m of f.group.children) {
      expect(m.castShadow).toBe(false);
      expect(m.receiveShadow).toBe(false);
      expect(m.frustumCulled).toBe(false);
    }
  });

  test('bars are solid closed shapes; halo and flare are additive and do not write depth', () => {
    const f = new FallingNotes();
    type M = { material: { transparent: boolean; depthWrite: boolean; blending: number } };
    const [bar, halo, flare] = f.group.children as unknown as M[];
    expect(bar.material.transparent).toBe(false);
    for (const g of [halo, flare]) {
      expect(g.material.transparent).toBe(true);
      expect(g.material.depthWrite).toBe(false);
      expect(g.material.blending).toBe(2); // THREE.AdditiveBlending
    }
  });

  test('a halo per bar; the flare only within IMPACT_TIME of the strike', () => {
    const f = new FallingNotes();
    f.sync(5.5 + IMPACT_TIME / 2, some, keys, true, 1);
    expect(f.drawn.halos).toBe(f.drawn.bars);
    expect(f.drawn.flashes).toBe(1);
    f.sync(5.5 + IMPACT_TIME, some, keys, true, 1);
    expect(f.drawn.flashes).toBe(0);
  });

  test('colours: rim per hand, black keys the darker variant; defaults are the Designer\'s exact values', () => {
    const f = new FallingNotes();
    const hex = (c: { getHexString(): string }) => '#' + c.getHexString();
    expect(hex(f.rimOf('L', false))).toBe('#e0367a');
    expect(hex(f.rimOf('L', true))).toBe('#a82560');
    expect(hex(f.rimOf('R', false))).toBe('#6fa8ff');
    expect(hex(f.rimOf('R', true))).toBe('#3e6fd8');
    f.setColors({ L: '#22aa44', R: '#6fa8ff' });
    expect(hex(f.rimOf('L', false))).toBe('#22aa44');
    expect(hex(f.rimOf('R', true))).toBe('#3e6fd8');
  });
});

describe('falling notes: HDR colour versus the bloom threshold', () => {
  const glow = DEFAULT_LOOK.glow;
  const lin = (hex: string) => new Color(hex);
  const maxCh = (c: Color) => Math.max(c.r, c.g, c.b);
  const core = (hex: string) => lin(hex).lerp(new Color(1, 1, 1), CORE_MIX).multiplyScalar(CORE_GAIN * glow);

  test('the core and rim of every default colour, and the flare, are over the bloom threshold; the halo is a soft shell under it', () => {
    expect([CORE_GAIN, RIM_GAIN, CORE_MIX, HALO_INTENSITY, FLARE_GAIN, IMPACT_TIME]).toEqual([3, 1.8, 0.75, 0.35, 4, 0.15]);
    for (const hex of ['#e0367a', '#a82560', '#6fa8ff', '#3e6fd8']) {
      expect(maxCh(core(hex))).toBeGreaterThan(BLOOM_THRESHOLD);
      expect(maxCh(lin(hex).multiplyScalar(FLARE_GAIN * glow).lerp(new Color(FLARE_GAIN, FLARE_GAIN, FLARE_GAIN), CORE_MIX))).toBeGreaterThan(BLOOM_THRESHOLD);
      expect(maxCh(lin(hex).multiplyScalar(HALO_INTENSITY * glow))).toBeLessThan(BLOOM_THRESHOLD);
    }
    // the rim is always dimmer than the core, so each bar reads as a hot centre with a coloured edge
    for (const hex of ['#e0367a', '#a82560', '#6fa8ff', '#3e6fd8']) {
      expect(maxCh(lin(hex).multiplyScalar(RIM_GAIN))).toBeLessThan(maxCh(core(hex)));
    }
  });
});

describe('falling notes: which hand (colour only)', () => {
  type SN = Parameters<typeof handOf>[0];
  let id = 0;
  const n = (midi: number, track = 0) => ({ id: `n${id++}`, midi, track, start: 0, end: 1, velocity: 0.8 }) as SN;
  const sc = (notes: SN[], selectedTracks: number[]) => ({ notes, selectedTracks }) as unknown as Parameters<typeof handRule>[0] & object;

  test('one track (or none selected with notes): split at C4, 59 L / 60 R', () => {
    const one = sc([n(40), n(70)], [0]);
    expect(handRule(one)).toBeNull();
    expect(handOf(n(59), one)).toBe('L');
    expect(handOf(n(60), one)).toBe('R');
    expect(handOf(n(59), null)).toBe('L');
    expect(handOf(n(60), undefined)).toBe('R');
    // a second track with no notes does not count
    expect(handRule(sc([n(40), n(70)], [0, 1]))).toBeNull();
  });

  test('two tracks: the higher mean pitch is R, whatever the note itself', () => {
    const two = sc([n(70, 0), n(72, 0), n(40, 1), n(45, 1)], [0, 1]);
    expect(handOf(n(30, 0), two)).toBe('R');
    expect(handOf(n(90, 1), two)).toBe('L');
    // swapped track order: still by pitch
    const swapped = sc([n(40, 0), n(70, 1)], [0, 1]);
    expect(handOf(n(40, 0), swapped)).toBe('L');
    expect(handOf(n(70, 1), swapped)).toBe('R');
    // an unselected track is ignored (its notes fall back to the pitch split)
    const three = sc([n(70, 0), n(40, 1), n(100, 2)], [0, 1]);
    expect(handOf(n(100, 2), three)).toBe('R');
    expect(handOf(n(50, 2), three)).toBe('L');
  });

  test('more than two tracks: ranked by mean pitch, the upper half R', () => {
    const four = sc([n(80, 0), n(70, 1), n(50, 2), n(40, 3)], [0, 1, 2, 3]);
    expect([0, 1, 2, 3].map((t) => handOf(n(60, t), four))).toEqual(['R', 'R', 'L', 'L']);
    const three = sc([n(80, 0), n(60, 1), n(40, 2)], [0, 1, 2]);
    expect([0, 1, 2].map((t) => handOf(n(60, t), three))).toEqual(['R', 'R', 'L']);
  });

  test('the demo pieces: handsOf gives one hand per note, both hands used', () => {
    const score = scoreOf(line('C4 E4 G4 C5', { step: 0.5 }), line('C3+G3', { start: 0.1, step: 2, dur: 1.8, track: 1 }));
    const hands = handsOf(score.notes, score);
    expect(hands.length).toBe(score.notes.length);
    score.notes.forEach((x, i) => expect(hands[i]).toBe(x.track === 0 ? 1 : 0));
    const single = scoreOf(line('B3 C4', { step: 0.5 }));
    expect(Array.from(handsOf(single.notes, single))).toEqual([0, 1]);
  });
});

describe('falling notes: a real performance', () => {
  const score = scoreOf(line('C4 E4 G4 C5', { step: 0.5, vel: 0.5 }), line('C3+G3', { start: 0.1, step: 2, dur: 1.8, vel: 0.9 }));
  const { timeline, perf } = planChecked(score);

  test('every note lands on the key back edge at its onset, and the key is at its full dip then', () => {
    for (const n of perf.notes) {
      const idx = n.midi - 21;
      const frame = timeline.evaluate(n.start);
      // the picture's key is bottomed out at the hammer's strike
      expect(frame.keys[idx]).toBeGreaterThan(0.97);
      const b = barAt(n, KEYS[idx], n.start, frame.keys[idx]);
      const s = keySurfacePoint(KEYS[idx], backZ(KEYS[idx]), frame.keys[idx], [0, 0, 0]);
      expect(b.y).toBe(s[1]);
      expect(b.impact).toBe(1);
    }
  });

  test('the performance is untouched by drawing: stateHash is identical with the toggle on or off', () => {
    const times = [0.3, 1.1, 2.4, 3.7];
    const before = times.map((t) => timeline.stateHash(t));
    const f = new FallingNotes();
    for (const on of [true, false, true]) for (const t of times) f.sync(t, perf.notes, timeline.evaluate(t).keys, on, 1);
    expect(times.map((t) => timeline.stateHash(t))).toEqual(before);
  });
});

describe('falling notes: the preference', () => {
  const store = (initial?: string) => {
    const data = new Map<string, string>(initial === undefined ? [] : [[NOTES_KEY, initial]]);
    return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  };
  const q = (s: string) => new URLSearchParams(s);

  test('off by default: first visit, cleared storage, unreadable or odd values, no storage at all', () => {
    expect(resolveNotesPref(q(''), store())).toBe(false);
    expect(loadNotesPref(null)).toBe(false);
    expect(loadNotesPref(store('yes'))).toBe(false);
    expect(loadNotesPref({ getItem: () => { throw new Error('denied'); }, setItem: () => {} })).toBe(false);
    expect(resolveNotesPref(q(''), null)).toBe(false);
  });

  test('?notes=1 turns it on and ?notes=0 off, and the last explicit choice sticks without the query', () => {
    const s = store();
    expect(resolveNotesPref(q('notes=1'), s)).toBe(true);
    expect(s.data.get(NOTES_KEY)).toBe('1');
    expect(resolveNotesPref(q(''), s)).toBe(true);
    expect(resolveNotesPref(q('notes=0'), s)).toBe(false);
    expect(s.data.get(NOTES_KEY)).toBe('0');
    expect(resolveNotesPref(q('piece=x'), s)).toBe(false);
    // other query values are ignored
    expect(resolveNotesPref(q('notes=maybe'), store('1'))).toBe(true);
  });

  test('uses its own storage key; a failing setItem does not throw', () => {
    expect(NOTES_KEY).toBe('mechanical-pianist/falling-notes');
    expect(() => saveNotesPref(true, { getItem: () => null, setItem: () => { throw new Error('quota'); } })).not.toThrow();
    expect(() => saveNotesPref(true, null)).not.toThrow();
  });
});
