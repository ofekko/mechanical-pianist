import { describe, expect, test } from 'vitest';
import {
  COLORS_KEY,
  DARK_C,
  DARK_DELTA,
  DARK_FLOOR,
  DARK_L,
  DEFAULT_COLORS,
  DEFAULT_DARK,
  DEFAULT_SLOTS,
  MAX_SLOTS,
  SIMILAR_LIGHTNESS,
  darkOf,
  deriveDark,
  hexToRgb,
  lightnessGap,
  loadSlots,
  minPairwiseGap,
  normHex,
  resetSlots,
  saveSlots,
  slotsDefault,
  srgbToOklch,
  tooSimilar,
} from '../src/presentation/noteColors';

const store = (initial?: string) => {
  const data = new Map<string, string>(initial === undefined ? [] : [[COLORS_KEY, initial]]);
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
};
const L = (hex: string) => srgbToOklch(hexToRgb(hex))[0];

describe('note colours: the defaults (fn3)', () => {
  test('B2: the Designer\'s exact values (rims, black-key variants, palette)', () => {
    expect(DEFAULT_COLORS).toEqual({ L: '#e0367a', R: '#6fa8ff' });
    expect(DEFAULT_DARK).toEqual({ R: '#25549b', L: '#7c003c' }); // v2 { L: #a82560, R: #3e6fd8 }
    expect(darkOf('#e0367a')).toBe('#7c003c');
    expect(darkOf('#6fa8ff')).toBe('#25549b');
    expect([...DEFAULT_SLOTS]).toEqual(['#6fa8ff', '#e0367a', '#f2b544', '#3ddc97', '#b48cff', '#ff7a45']);
    expect(MAX_SLOTS).toBe(6);
    expect(COLORS_KEY).toBe('mechanical-pianist/falling-notes-colors');
  });

  test('the rule (L max(0.16, min(0.62 L, L - 0.18)), C x 0.90) gives the pinned defaults exactly, and the spec table', () => {
    expect([DARK_L, DARK_C, DARK_DELTA, DARK_FLOOR]).toEqual([0.62, 0.9, 0.18, 0.16]);
    expect(deriveDark('#6fa8ff')).toBe(DEFAULT_DARK.R);
    expect(deriveDark('#e0367a')).toBe(DEFAULT_DARK.L);
    expect(DEFAULT_SLOTS.slice(2).map(deriveDark)).toEqual(['#835c00', '#00744a', '#613c9b', '#913200']);
    // spec edge cases
    expect(['#00ffaa', '#ffffff', '#0000ff', '#202020'].map(deriveDark)).toEqual(['#008657', '#868686', '#001373', '#0d0d0d']);
  });

  test('B3: 200 random picks with OKLCH L >= 0.34 keep a lightness gap >= 0.18 after 8-bit rounding', () => {
    let s = 12345;
    const rnd = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296;
    let n = 0;
    while (n < 200) {
      const hex = '#' + [0, 0, 0].map(() => Math.floor(rnd() * 256).toString(16).padStart(2, '0')).join('');
      if (L(hex) < 0.34) continue;
      n++;
      expect(L(hex) - L(deriveDark(hex))).toBeGreaterThanOrEqual(0.18 - 0.002);
    }
  });

  test('the derived variant keeps the hue, is darker and a little less chromatic; near-black hits the floor', () => {
    for (const hex of ['#22aa44', '#ffcc00', '#8844ff', '#e0367a', '#ffffff']) {
      const [l, C, h] = srgbToOklch(hexToRgb(hex));
      const [l2, C2, h2] = srgbToOklch(hexToRgb(deriveDark(hex)));
      expect(l2).toBeCloseTo(Math.max(0.16, Math.min(0.62 * l, l - 0.18)), 2);
      expect(C2).toBeLessThanOrEqual(C * 0.9 + 0.01);
      if (C > 0.05) expect(Math.abs(Math.atan2(Math.sin(h2 - h), Math.cos(h2 - h)))).toBeLessThan(0.05);
    }
    expect(L(deriveDark('#101010'))).toBeCloseTo(0.16, 2);
    expect(darkOf('#22aa44')).toBe(deriveDark('#22aa44'));
  });
});

describe('note colours: persistence (v2 slots)', () => {
  test('missing, corrupt, wrong-shaped or partly bad JSON falls back to the palette safely, per slot', () => {
    for (const raw of [undefined, '{not json', 'null', '"#ffffff"', '{"L":"red","R":"#12345"}', '{"v":2,"slots":"x"}']) expect(loadSlots(store(raw))).toEqual([...DEFAULT_SLOTS]);
    expect(loadSlots(null)).toEqual([...DEFAULT_SLOTS]);
    expect(loadSlots({ getItem: () => { throw new Error('denied'); } })).toEqual([...DEFAULT_SLOTS]);
    expect(loadSlots(store('{"v":2,"slots":["#ABCDEF","bad",null,"#000000"]}'))).toEqual(['#abcdef', DEFAULT_SLOTS[1], DEFAULT_SLOTS[2], '#000000', DEFAULT_SLOTS[4], DEFAULT_SLOTS[5]]);
  });

  test('D5: the v1 { L, R } save migrates to slots [R, L] unchanged', () => {
    expect(loadSlots(store('{"L":"#e0367a","R":"#6fa8ff"}'))).toEqual([...DEFAULT_SLOTS]);
    expect(loadSlots(store('{"L":"#22aa44","R":"#7c3aed"}')).slice(0, 2)).toEqual(['#7c3aed', '#22aa44']);
    expect(loadSlots(store('{"L":"#ABCDEF"}'))).toEqual([DEFAULT_SLOTS[0], '#abcdef', ...DEFAULT_SLOTS.slice(2)]);
  });

  test('save then load round-trips (normalised, versioned); a failing storage does not throw', () => {
    const s = store();
    const v = saveSlots(['#22AA44', '#FFCC00'], s);
    expect(v).toEqual(['#22aa44', '#ffcc00', ...DEFAULT_SLOTS.slice(2)]);
    expect(JSON.parse(s.data.get(COLORS_KEY)!)).toEqual({ v: 2, slots: v });
    expect(loadSlots(s)).toEqual(v);
    // a v1 save is rewritten as v2 on the next change
    const old = store('{"L":"#22aa44","R":"#7c3aed"}');
    const s2 = loadSlots(old);
    s2[3] = '#123456';
    saveSlots(s2, old);
    expect(JSON.parse(old.data.get(COLORS_KEY)!).v).toBe(2);
    const bad = { getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: () => { throw new Error('quota'); } };
    expect(() => saveSlots(['#22aa44'], bad)).not.toThrow();
    expect(() => saveSlots(DEFAULT_SLOTS, null)).not.toThrow();
  });

  test('defaults are stored as no entry; Reset restores every slot (hidden ones too) and forgets the choice', () => {
    const s = store();
    saveSlots(DEFAULT_SLOTS, s);
    expect(s.data.has(COLORS_KEY)).toBe(false);
    saveSlots([...DEFAULT_SLOTS.slice(0, 5), '#000000'], s);
    expect(slotsDefault(loadSlots(s))).toBe(false);
    expect(resetSlots(s)).toEqual([...DEFAULT_SLOTS]);
    expect(s.data.has(COLORS_KEY)).toBe(false);
    expect(slotsDefault(loadSlots(s))).toBe(true);
  });

  test('normHex accepts #rrggbb only', () => {
    expect(normHex('#A0B1C2')).toBe('#a0b1c2');
    for (const v of ['#abc', 'abcdef', '#abcdeg', 12, null, undefined, {}]) expect(normHex(v)).toBeNull();
  });
});

describe('note colours: similar lightness hint (fn3 §6.1)', () => {
  test('threshold 0.10 over every pair of slots in use, no default exception; the default pair (0.118) is not flagged', () => {
    expect(SIMILAR_LIGHTNESS).toBe(0.1);
    expect(lightnessGap(DEFAULT_COLORS)).toBeCloseTo(0.1185, 3);
    expect(tooSimilar(DEFAULT_SLOTS.slice(0, 2))).toBe(false);
    expect(tooSimilar(['#e0367a', '#e0367b'])).toBe(true);
    expect(tooSimilar(['#22aa44', '#33bb55'])).toBe(true);
    expect(tooSimilar(['#000000', '#ffffff'])).toBe(false);
    // a pair 0.11 apart was flagged in v2 (0.12) and is not now
    expect(tooSimilar(['#808080', '#999999'])).toBe(minPairwiseGap(['#808080', '#999999']) < 0.1);
    // more than 2 slots: any close pair flags
    expect(tooSimilar(['#000000', '#ffffff', '#fefefe'])).toBe(true);
    expect(minPairwiseGap(['#000000'])).toBe(Infinity);
    expect(saveSlots(['#e0367a', '#e0367b'], store()).slice(0, 2)).toEqual(['#e0367a', '#e0367b']);
  });
});
