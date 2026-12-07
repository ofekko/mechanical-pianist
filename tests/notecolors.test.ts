import { describe, expect, test } from 'vitest';
import {
  COLORS_KEY,
  DEFAULT_COLORS,
  DEFAULT_DARK,
  SIMILAR_LIGHTNESS,
  darkOf,
  deriveDark,
  hexToRgb,
  isDefault,
  lightnessGap,
  loadColors,
  normHex,
  resetColors,
  saveColors,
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
const channels = (hex: string) => hexToRgb(hex).map((c) => Math.round(c * 255));

describe('note colours: the defaults', () => {
  test('are the Designer\'s exact values (rims and black-key variants)', () => {
    expect(DEFAULT_COLORS).toEqual({ L: '#e0367a', R: '#6fa8ff' });
    expect(DEFAULT_DARK).toEqual({ L: '#a82560', R: '#3e6fd8' });
    expect(darkOf('L', '#e0367a')).toBe('#a82560');
    expect(darkOf('R', '#6fa8ff')).toBe('#3e6fd8');
    expect(COLORS_KEY).toBe('mechanical-pianist/falling-notes-colors');
  });

  test('the OKLCH rule (L x 0.78, C x 0.95, same hue) on the defaults: actual values recorded (they are NOT within a few units of the Designer hexes, so the defaults are pinned)', () => {
    // reported in the PR rather than fudged: derived vs Designer
    expect(deriveDark('#6fa8ff')).toBe('#4376c5'); // Designer #3e6fd8 (|d| 5, 7, 19)
    expect(deriveDark('#e0367a')).toBe('#aa0054'); // Designer #a82560 (|d| 2, 37, 12)
    const far = (a: string, b: string) => Math.max(...channels(a).map((c, i) => Math.abs(c - channels(b)[i])));
    expect(far(deriveDark('#6fa8ff'), '#3e6fd8')).toBe(19);
    expect(far(deriveDark('#e0367a'), '#a82560')).toBe(37);
  });

  test('the derived variant keeps the hue, is darker and a little less chromatic', () => {
    for (const hex of ['#22aa44', '#ffcc00', '#8844ff', '#e0367a', '#ffffff']) {
      const [L, C, h] = srgbToOklch(hexToRgb(hex));
      const [L2, C2, h2] = srgbToOklch(hexToRgb(deriveDark(hex)));
      expect(L2).toBeCloseTo(L * 0.78, 2);
      expect(C2).toBeLessThanOrEqual(C * 0.95 + 0.01);
      if (C > 0.05) expect(Math.abs(Math.atan2(Math.sin(h2 - h), Math.cos(h2 - h)))).toBeLessThan(0.05);
    }
    // a non-default colour is derived, not pinned
    expect(darkOf('R', '#22aa44')).toBe(deriveDark('#22aa44'));
  });
});

describe('note colours: persistence', () => {
  test('missing, corrupt, wrong-shaped or partly bad JSON falls back to the defaults safely', () => {
    expect(loadColors(null)).toEqual(DEFAULT_COLORS);
    expect(loadColors(store())).toEqual(DEFAULT_COLORS);
    expect(loadColors(store('{not json'))).toEqual(DEFAULT_COLORS);
    expect(loadColors(store('null'))).toEqual(DEFAULT_COLORS);
    expect(loadColors(store('"#ffffff"'))).toEqual(DEFAULT_COLORS);
    expect(loadColors(store('{"L":"red","R":"#12345"}'))).toEqual(DEFAULT_COLORS);
    expect(loadColors(store('{"L":"#ABCDEF"}'))).toEqual({ L: '#abcdef', R: DEFAULT_COLORS.R });
    expect(loadColors({ getItem: () => { throw new Error('denied'); } })).toEqual(DEFAULT_COLORS);
  });

  test('save then load round-trips (normalised); a failing storage does not throw', () => {
    const s = store();
    expect(saveColors({ L: '#22AA44', R: '#FFCC00' }, s)).toEqual({ L: '#22aa44', R: '#ffcc00' });
    expect(JSON.parse(s.data.get(COLORS_KEY)!)).toEqual({ L: '#22aa44', R: '#ffcc00' });
    expect(loadColors(s)).toEqual({ L: '#22aa44', R: '#ffcc00' });
    const bad = { getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: () => { throw new Error('quota'); } };
    expect(() => saveColors({ L: '#22aa44', R: '#ffcc00' }, bad)).not.toThrow();
    expect(() => saveColors(DEFAULT_COLORS, null)).not.toThrow();
  });

  test('reset restores both defaults and forgets the choice', () => {
    const s = store();
    saveColors({ L: '#22aa44', R: '#ffcc00' }, s);
    expect(isDefault(loadColors(s))).toBe(false);
    expect(resetColors(s)).toEqual(DEFAULT_COLORS);
    expect(s.data.has(COLORS_KEY)).toBe(false);
    expect(loadColors(s)).toEqual(DEFAULT_COLORS);
    expect(isDefault(loadColors(s))).toBe(true);
  });

  test('normHex accepts #rrggbb only', () => {
    expect(normHex('#A0B1C2')).toBe('#a0b1c2');
    for (const v of ['#abc', 'abcdef', '#abcdeg', 12, null, undefined, {}]) expect(normHex(v)).toBeNull();
  });
});

describe('note colours: similar lightness hint', () => {
  test('colours under 0.12 OKLCH lightness apart are flagged (and kept as picked); the Designer defaults themselves are 0.118 apart and are not flagged', () => {
    expect(SIMILAR_LIGHTNESS).toBe(0.12);
    expect(lightnessGap(DEFAULT_COLORS)).toBeCloseTo(0.1185, 3);
    expect(tooSimilar(DEFAULT_COLORS)).toBe(false);
    expect(tooSimilar({ L: '#e0367a', R: '#e0367b' })).toBe(true);
    expect(tooSimilar({ L: '#22aa44', R: '#33bb55' })).toBe(true);
    expect(tooSimilar({ L: '#000000', R: '#ffffff' })).toBe(false);
    const s = store();
    expect(saveColors({ L: '#e0367a', R: '#e0367b' }, s)).toEqual({ L: '#e0367a', R: '#e0367b' });
  });
});
