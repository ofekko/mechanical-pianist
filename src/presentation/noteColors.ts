// The falling notes' colours: one rim colour per hand (L, R), the viewer's
// choice, remembered; the black-key variant derived from it in OKLCH. Pure:
// no three.js, no DOM (storage is passed in), so it is unit-tested directly.
// Colours are visual only: they never touch the performance layer.

export type HandColors = { L: string; R: string };

/** the Designer's colours (Brief A): rims; the core is mix(rim, white, 0.75) */
export const DEFAULT_COLORS: Readonly<HandColors> = Object.freeze({ L: '#e0367a', R: '#6fa8ff' });
/** the Designer's black-key variants of the defaults (the defaults use these exactly) */
export const DEFAULT_DARK: Readonly<HandColors> = Object.freeze({ L: '#a82560', R: '#3e6fd8' });
/** where the choice is remembered, next to the on/off preference */
export const COLORS_KEY = 'mechanical-pianist/falling-notes-colors';
/** OKLCH lightness gap under which the two hands may be hard to tell apart */
export const SIMILAR_LIGHTNESS = 0.12;
/** the dark variant: OKLCH L x 0.78, chroma x 0.95, same hue (then into sRGB gamut) */
export const DARK_L = 0.78;
export const DARK_C = 0.95;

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

/** the black-key variant of a rim colour: OKLCH L x 0.78, C x 0.95, same hue, gamut-clamped */
export function deriveDark(hex: string): string {
  const [L, C, h] = srgbToOklch(hexToRgb(hex));
  return oklchToHex(L * DARK_L, C * DARK_C, h);
}

/** the colour a black key's bars use: the Designer's exact value for a default, derived otherwise */
export function darkOf(hand: 'L' | 'R', hex: string): string {
  return hex === DEFAULT_COLORS[hand] ? DEFAULT_DARK[hand] : deriveDark(hex);
}

export const isDefault = (c: HandColors) => c.L === DEFAULT_COLORS.L && c.R === DEFAULT_COLORS.R;

/** OKLCH lightness gap between the two hands' colours */
export function lightnessGap(c: HandColors): number {
  return Math.abs(srgbToOklch(hexToRgb(c.L))[0] - srgbToOklch(hexToRgb(c.R))[0]);
}

/**
 * The two colours are close in lightness: kept as picked, but the viewer is told.
 * The Designer's own pair is 0.118 apart (just under 0.12) and is not flagged:
 * the hint is for colours the viewer picked.
 */
export const tooSimilar = (c: HandColors) => !isDefault(c) && lightnessGap(c) < SIMILAR_LIGHTNESS;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** the remembered colours; missing, unreadable or malformed values (per hand) fall back to the defaults */
export function loadColors(storage: Pick<Storage, 'getItem'> | null): HandColors {
  let raw: unknown = null;
  try {
    const s = storage?.getItem(COLORS_KEY);
    raw = s ? JSON.parse(s) : null;
  } catch {
    raw = null;
  }
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return { L: normHex(o.L) ?? DEFAULT_COLORS.L, R: normHex(o.R) ?? DEFAULT_COLORS.R };
}

/** remember the colours (normalised); the defaults are stored as no entry at all */
export function saveColors(c: HandColors, storage: Store | null): HandColors {
  const v = { L: normHex(c.L) ?? DEFAULT_COLORS.L, R: normHex(c.R) ?? DEFAULT_COLORS.R };
  try {
    if (isDefault(v)) storage?.removeItem(COLORS_KEY);
    else storage?.setItem(COLORS_KEY, JSON.stringify(v));
  } catch {
    /* storage unavailable: the choice lasts for the visit */
  }
  return v;
}

/** back to the Designer's colours (and forget the choice) */
export function resetColors(storage: Store | null): HandColors {
  return saveColors({ ...DEFAULT_COLORS }, storage);
}
