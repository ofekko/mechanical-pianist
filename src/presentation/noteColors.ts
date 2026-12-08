// The falling notes' colours: one rim colour per slot (fn3: up to 6 slots, one
// per MIDI track in track mode; slot 0 = R and slot 1 = L in split mode), the
// viewer's choice, remembered; the black-key variant derived from it in OKLCH.
// Pure: no three.js, no DOM (storage is passed in), so it is unit-tested
// directly. Colours are visual only: they never touch the performance layer.

export type HandColors = { L: string; R: string };

/** at most this many colour slots (tracks ranked 7+ share the last) */
export const MAX_SLOTS = 6;
/** the Designer's palette (fn3 §5.2): slot 0 R, slot 1 L, then the 3rd..6th track */
export const DEFAULT_SLOTS: readonly string[] = Object.freeze(['#6fa8ff', '#e0367a', '#f2b544', '#3ddc97', '#b48cff', '#ff7a45']);
/** the two hands' defaults (slot 1 and slot 0); the core is mix(rim, white, 0.75) */
export const DEFAULT_COLORS: Readonly<HandColors> = Object.freeze({ L: DEFAULT_SLOTS[1], R: DEFAULT_SLOTS[0] });
/** the black-key variants of the defaults (fn3 §3: equal to the formula's output) */
export const DEFAULT_DARK: Readonly<HandColors> = Object.freeze({ L: '#7c003c', R: '#25549b' });
/** where the choice is remembered, next to the on/off preference */
export const COLORS_KEY = 'mechanical-pianist/falling-notes-colors';
/** the stored shape's version ({ v: 2, slots: [...] }; v1 was { L, R }) */
export const COLORS_VERSION = 2;
/** OKLCH lightness gap under which two slots in use may be hard to tell apart (fn3: 0.10, no default exception) */
export const SIMILAR_LIGHTNESS = 0.1;
/** the dark variant (fn3): L_dark = max(DARK_FLOOR, min(DARK_L * L, L - DARK_DELTA)), chroma x DARK_C, same hue */
export const DARK_L = 0.62;
export const DARK_C = 0.9;
export const DARK_DELTA = 0.18;
export const DARK_FLOOR = 0.16;

const HEX = /^#[0-9a-f]{6}$/;

/** '#RRGGBB' (any case) -> '#rrggbb', anything else -> null */
export function normHex(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  return HEX.test(s) ? s : null;
}

const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function rgbToHex([r, g, b]: [number, number, number]): string {
  const h = (c: number) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** sRGB (0..1, gamma-encoded) -> OKLCH [L, C, h radians] */
export function srgbToOklch(rgb: [number, number, number]): [number, number, number] {
  const [r, g, b] = rgb.map(toLin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), Math.atan2(B, A)];
}

/** OKLCH -> linear sRGB (may be out of gamut) */
function oklchToLinear(L: number, C: number, h: number): [number, number, number] {
  const A = C * Math.cos(h);
  const B = C * Math.sin(h);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = (c: number[]) => c.every((v) => v >= -1e-6 && v <= 1 + 1e-6);

/** OKLCH -> sRGB hex, reducing chroma (same L and hue) until it fits sRGB */
export function oklchToHex(L: number, C: number, h: number): string {
  let lin = oklchToLinear(L, C, h);
  if (!inGamut(lin)) {
    let lo = 0;
    let hi = C;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToLinear(L, mid, h))) lo = mid;
      else hi = mid;
    }
    lin = oklchToLinear(L, lo, h);
  }
  return rgbToHex(lin.map((c) => toSrgb(Math.min(1, Math.max(0, c)))) as [number, number, number]);
}

/** the black-key variant of a rim colour: L max(0.16, min(0.62 L, L - 0.18)), C x 0.90, same hue, gamut-clamped */
export function deriveDark(hex: string): string {
  const [L, C, h] = srgbToOklch(hexToRgb(hex));
  const target = Math.max(DARK_FLOOR, Math.min(DARK_L * L, L - DARK_DELTA));
  const out = oklchToHex(target, C * DARK_C, h);
  // 8-bit rounding can give back a little of the gap; where the L - 0.18 term binds, take it back once
  const lost = DARK_DELTA - (L - srgbToOklch(hexToRgb(out))[0]);
  if (lost > 0 && target > DARK_FLOOR) return oklchToHex(Math.max(DARK_FLOOR, target - lost), C * DARK_C, h);
  return out;
}

const DEFAULT_DARKS = new Map<string, string>([
  [DEFAULT_COLORS.L, DEFAULT_DARK.L],
  [DEFAULT_COLORS.R, DEFAULT_DARK.R],
]);

/** the colour a black key's bars use: the Designer's value for a default hand colour (equal to the rule), derived otherwise */
export function darkOf(hex: string): string {
  return DEFAULT_DARKS.get(hex) ?? deriveDark(hex);
}

const lightness = (hex: string) => srgbToOklch(hexToRgb(hex))[0];

/** OKLCH lightness gap between the two hands' colours */
export function lightnessGap(c: HandColors): number {
  return Math.abs(lightness(c.L) - lightness(c.R));
}

/** the smallest OKLCH lightness gap between any two of these colours (Infinity for fewer than 2) */
export function minPairwiseGap(colors: readonly string[]): number {
  const L = colors.map(lightness);
  let m = Infinity;
  for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) m = Math.min(m, Math.abs(L[i] - L[j]));
  return m;
}

/**
 * The slots in use are close in lightness: kept as picked, but the viewer is
 * told. Every pair is checked; the default pair (0.118 apart) is not flagged
 * because it is over the 0.10 threshold, not by an exception.
 */
export const tooSimilar = (inUse: readonly string[]) => minPairwiseGap(inUse) < SIMILAR_LIGHTNESS;

/** every slot normalised: missing or invalid entries take that slot's default */
export function normSlots(v: readonly unknown[] | null | undefined): string[] {
  return DEFAULT_SLOTS.map((d, i) => normHex(v?.[i]) ?? d);
}

export const slotsDefault = (s: readonly string[]) => DEFAULT_SLOTS.every((d, i) => normHex(s[i]) === d);

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/**
 * The remembered slots (always MAX_SLOTS entries). v2 is { v: 2, slots: [...] };
 * the v1 { L, R } save migrates to slots [R, L]. Missing, unreadable or
 * malformed values (per slot) fall back to the palette.
 */
export function loadSlots(storage: Pick<Storage, 'getItem'> | null): string[] {
  let raw: unknown = null;
  try {
    const s = storage?.getItem(COLORS_KEY);
    raw = s ? JSON.parse(s) : null;
  } catch {
    raw = null;
  }
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  if (Array.isArray(o.slots)) return normSlots(o.slots);
  return normSlots([o.R, o.L]);
}

/** remember the slots (normalised); all defaults are stored as no entry at all */
export function saveSlots(slots: readonly unknown[], storage: Store | null): string[] {
  const v = normSlots(slots);
  try {
    if (slotsDefault(v)) storage?.removeItem(COLORS_KEY);
    else storage?.setItem(COLORS_KEY, JSON.stringify({ v: COLORS_VERSION, slots: v }));
  } catch {
    /* storage unavailable: the choice lasts for the visit */
  }
  return v;
}

/** every slot (hidden ones too) back to the palette, and forget the choice */
export function resetSlots(storage: Store | null): string[] {
  return saveSlots(DEFAULT_SLOTS, storage);
}
