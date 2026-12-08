// Falling notes: glowing, rounded bars fall toward the keyboard and land on the
// far (back) edge of their key as its hammer strikes. A bar is a pure function
// of the performance time t, the note and the key's current depression
// (nothing is integrated, no particle outlives its frame), so pausing, seeking,
// scrubbing, stepping, speed changes and video export all show exactly the
// pose t requires.
//
// v2 (Designer Brief A): upright rounded slabs (radius 3 mm, closed ends),
// a white-hot core mix(rim, white, 0.75) and a coloured rim per hand, an
// additive Gaussian halo around each bar and a bright flare at the landing.
// The bar meets the strike (note.start), not the fingertip. The mesh knows
// nothing about the performance layer; App hands it the notes, the score (for
// which colour slot) and the frame's key depressions each frame it draws.
//
// fn3 (Designer spec DESIGN_SPEC_fn3): thinner, darker black-key bars; the
// aura, flare and bar gain follow the note's velocity (gamma 0.6); rising
// embers at each strike and a slow shimmer up the bar, both pure functions of
// t and an integer hash (no Math.random, no wall clock), with low-tier and
// reduced-motion fallbacks; one colour slot per MIDI track (up to 6). The
// notes are self-lit: every notes object writes a coverage mask into the scene
// target's alpha, which keeps the screen-space AO off them (PostPipeline
// `selfLit`), and none casts or receives shadows.
import * as THREE from 'three';
import { KEYS, KEY_COUNT, LOWEST_MIDI, keySurfacePoint, type KeyInfo } from '../core/keyboard';
import type { PerformanceNote, Score, TrackInfo } from '../core/types';
import { DEFAULT_SLOTS, MAX_SLOTS, darkOf } from './noteColors';

/** a bar becomes visible this long (s) before its note, and falls FALL_DISTANCE in that time */
export const FALL_TIME = 2.0;
export const FALL_DISTANCE = 0.8;
export const FALL_SPEED = FALL_DISTANCE / FALL_TIME;
/** the top of a bar is never higher than this above its landing (m) */
export const MAX_HEIGHT = 1.6;
/** the landing flare decays over this long (s) after the strike */
export const IMPACT_TIME = 0.15;
/** an upright slab: this thick (z), corners rounded this much, never shorter than MIN_LENGTH (m) */
export const BAR_THICKNESS = 0.006;
export const CORNER_RADIUS = 0.003;
export const MIN_LENGTH = 0.008;
/** bar width as a share of the key's width at its back (white: the tail between black keys) */
export const WIDTH_WHITE = 0.8;
export const WIDTH_BLACK = 0.62;
/** the slab's centre stands this far in front of the key's back edge (m), so it clears the fallboard */
export const BACK_OFFSET_WHITE = 0.0045;
export const BACK_OFFSET_BLACK = 0.0065;
/** brightness (linear, the bloom threshold is 1.6): core and rim of a bar, its halo, the landing flare */
export const CORE_GAIN = 3.0;
export const RIM_GAIN = 1.8;
export const CORE_MIX = 0.75;
export const HALO_SCALE = 2.2;
export const HALO_INTENSITY = 0.35;
export const FLARE_SCALE = 1.6;
export const FLARE_GAIN = 4;
/** the landing bar brightens a little with the impact */
export const IMPACT_BOOST = 0.5;
/** instances drawn at most; beyond it the bars furthest from their onset are dropped */
export const CAPACITY = 512;
/** the low tier's bar cap (fn3 §2.3) */
export const CAPACITY_LOW = 256;
/** the note gain never drops below this (FN2-BUG-005: joint glow 0 gave black slabs) */
export const MIN_GLOW = 0.35;
/** velocity curve: v = clamp(vel, 0, 1)^VEL_GAMMA (lifts soft notes) */
export const VEL_GAMMA = 0.6;
/** a missing or flat velocity counts as MIDI 64 */
export const DEFAULT_VELOCITY = 64 / 127;
/** a piece whose velocities span at most this is "flat": every note counts as DEFAULT_VELOCITY */
export const FLAT_SPAN = 3 / 127;
/** embers: life (s), pool size per tier, most per strike per tier */
export const EMBER_LIFE = 0.9;
export const EMBER_CAP = 256;
export const EMBER_CAP_LOW = 64;
export const EMBERS_MAX = 8;
export const EMBERS_MAX_LOW = 4;
/** shimmer: core gain +-SHIMMER_AMP, period (s), wavelength up the bar (m) */
export const SHIMMER_AMP = 0.06;
export const SHIMMER_PERIOD = 2.4;
export const SHIMMER_WAVE = 0.12;

// ------------------------------------------------------------- velocity
/** the velocity factor v in 0..1 (gamma 0.6); missing or non-finite -> MIDI 64 */
export function velFactor(vel: number | undefined): number {
  const x = typeof vel === 'number' && Number.isFinite(vel) ? vel : DEFAULT_VELOCITY;
  return Math.min(1, Math.max(0, x)) ** VEL_GAMMA;
}
/** bar gain (core and rim), before the glow g */
export const barGainOf = (v: number) => 0.55 + 0.45 * v;
/** halo opacity, before g */
export const haloOpOf = (v: number) => HALO_INTENSITY * (0.5 + 0.6 * v);
/** halo extent (x bar width) */
export const haloExtOf = (v: number) => HALO_SCALE * (0.85 + 0.25 * v);
/** flare gain, before g and the impact */
export const flareGainOf = (v: number) => FLARE_GAIN * (0.5 + 0.9 * v);
/** flare size (x bar width) */
export const flareScaleOf = (v: number) => FLARE_SCALE * (0.85 + 0.3 * v);
/** embers born at one strike: desktop round(2 + 6v) (2..8), low tier round(1 + 3v) (1..4) */
export const embersOf = (v: number, low: boolean) => (low ? Math.min(EMBERS_MAX_LOW, Math.round(1 + 3 * v)) : Math.min(EMBERS_MAX, Math.round(2 + 6 * v)));
/** the notes' glow: look.glow, never under MIN_GLOW */
export const noteGlow = (glow: number) => Math.max(MIN_GLOW, Number.isFinite(glow) ? glow : 0);

/**
 * Every note's velocity factor, once per piece. A flat piece (max - min
 * velocity <= 3/127) counts every note as MIDI 64, so a file written at a
 * constant 100 does not look uniformly loud.
 */
export function velocitiesOf(notes: readonly { velocity?: number }[]): Float32Array {
  const out = new Float32Array(notes.length);
  let lo = Infinity;
  let hi = -Infinity;
  for (const n of notes) {
    const v = n.velocity;
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  const flat = !(hi - lo > FLAT_SPAN + 1e-9);
  const vd = velFactor(DEFAULT_VELOCITY);
  for (let i = 0; i < notes.length; i++) out[i] = flat ? vd : velFactor(notes[i].velocity);
  return out;
}

// ------------------------------------------------------------- the hash
/** an integer hash of (a, b, c) -> [0, 1): deterministic, no Math.random */
export function hash01(a: number, b = 0, c = 0): number {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul((b | 0) + 0x7f4a7c15, 0x85ebca77) ^ Math.imul((c | 0) + 0x165667b1, 0xc2b2ae3d);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** one bar's pose at a time: bottom centre, size, brightness and impact */
export interface Bar {
  /** the bar itself is drawn (before its note ends) */
  visible: boolean;
  x: number;
  /** bottom of the bar */
  y: number;
  /** centre of the slab's thickness */
  z: number;
  width: number;
  height: number;
  /** bar gain before the glow: 0.55 + 0.45 * v */
  intensity: number;
  /** the note's velocity factor v (0..1) */
  v: number;
  /** 1 at the strike, 0 after IMPACT_TIME (and before it) */
  impact: number;
  /** where the bottom sits on the key's back edge (the landing), for tests */
  landingY: number;
}

export const newBar = (): Bar => ({ visible: false, x: 0, y: 0, z: 0, width: 0, height: 0, intensity: 0, v: 0, impact: 0, landingY: 0 });

const SURF = [0, 0, 0];

/** where a key's bar lands: its back edge, a little in front of it (z), and how wide the bar is there */
export function landingOf(key: KeyInfo) {
  const z = key.backZ + (key.black ? BACK_OFFSET_BLACK : BACK_OFFSET_WHITE);
  const left = key.black ? key.frontLeft : key.tailLeft;
  const right = key.black ? key.frontRight : key.tailRight;
  return { z, x: (left + right) / 2, width: (right - left) * (key.black ? WIDTH_BLACK : WIDTH_WHITE) };
}

/**
 * The bar of `note` on `key` at time t, with the key depressed by `depression`
 * (0..1, from the frame evaluated at t). Written into `out` (no allocation).
 * `v` is the note's velocity factor (default: from its own velocity; the
 * piece-level flat rule comes from velocitiesOf).
 */
export function barAt(note: { start: number; end: number; velocity: number }, key: KeyInfo, t: number, depression: number, out: Bar = newBar(), v = velFactor(note.velocity)): Bar {
  const { start, end } = note;
  const black = key.black;
  const z = key.backZ + (black ? BACK_OFFSET_BLACK : BACK_OFFSET_WHITE);
  const left = black ? key.frontLeft : key.tailLeft;
  const right = black ? key.frontRight : key.tailRight;
  keySurfacePoint(key, z, depression, SURF);
  out.landingY = SURF[1];
  out.x = (left + right) / 2;
  out.z = SURF[2];
  out.width = (right - left) * (black ? WIDTH_BLACK : WIDTH_WHITE);
  out.v = v;
  out.intensity = barGainOf(v);
  const dt = t - start;
  out.impact = dt >= 0 && dt < IMPACT_TIME ? (1 - dt / IMPACT_TIME) ** 2 : 0;
  out.visible = false;
  out.y = out.landingY;
  out.height = 0;
  if (t < start - FALL_TIME || t >= end) return out;
  // before the onset the bottom is above the landing; after it, it stays on the edge
  const rise = FALL_SPEED * Math.max(0, start - t);
  const length = FALL_SPEED * (t < start ? end - start : end - t);
  const top = Math.min(rise + Math.max(length, MIN_LENGTH), MAX_HEIGHT);
  out.height = Math.max(MIN_LENGTH, top - rise);
  out.y = out.landingY + rise;
  out.visible = true;
  return out;
}

// ------------------------------------------------------------- which colour slot
/** a track name that means the right hand / the left hand (fn3 §5.1; the name only, never the instrument) */
export const RIGHT_NAME = /\b(right|rh|r\.h\.?|treble|melody|destra|droite|rechts)(?![\w])/i;
export const LEFT_NAME = /\b(left|lh|l\.h\.?|bass|sinistra|gauche|links)(?![\w])/i;
/** an instrument that is a bass but not a piano ("bass guitar", "contrabass"): a left-name on it is ignored */
const NON_PIANO_BASS = /bass/i;

/** how the notes are coloured: by pitch (2 slots, 0 = R, 1 = L) or one slot per selected track */
export interface SlotRule {
  mode: 'split' | 'track';
  /** slots in use (2 in split mode; 2..6 in track mode) */
  count: number;
  /** track mode: track index -> slot (tracks ranked 7+ share slot 5) */
  trackSlot: Map<number, number>;
  /** per slot in use: the track(s) it shows (track mode) or the hand (split) */
  labels: { slot: number; name: string; tracks: number[] }[];
}

type SlotScore = Pick<Score, 'notes' | 'selectedTracks'> & { tracks?: readonly Partial<TrackInfo>[] };

const SPLIT: SlotRule = Object.freeze({
  mode: 'split',
  count: 2,
  trackSlot: new Map<number, number>(),
  labels: [
    { slot: 0, name: 'Right hand', tracks: [] },
    { slot: 1, name: 'Left hand', tracks: [] },
  ],
}) as SlotRule;

/**
 * The colour slots of a piece (visual only; the performance layer is not consulted).
 * T = selected tracks with notes. Track mode when T has a right-named and a
 * left-named track, or exactly 2 tracks: every track gets its own slot, ordered
 * by mean pitch high to low (ties: lower index), right-named tracks before
 * left-named ones, at most 6 (ranks 7+ share the last). Otherwise split mode
 * by pitch: midi >= 60 (C4) slot 0 (R), below slot 1 (L).
 */
export function slotRule(score: SlotScore | null | undefined): SlotRule {
  if (!score) return SPLIT;
  const sel = new Set(score.selectedTracks);
  const sum = new Map<number, [number, number]>();
  for (const n of score.notes) {
    if (!sel.has(n.track)) continue;
    const s = sum.get(n.track) ?? [0, 0];
    s[0] += n.midi;
    s[1]++;
    sum.set(n.track, s);
  }
  const info = (track: number) => score.tracks?.find((x) => x.index === track);
  const T = [...sum.entries()]
    .filter(([, s]) => s[1] > 0)
    .map(([track, s]) => {
      const ti = info(track);
      const name = typeof ti?.name === 'string' ? ti.name.trim() : '';
      const bassInstrument = !ti?.isPiano && NON_PIANO_BASS.test(ti?.instrument ?? '');
      const right = RIGHT_NAME.test(name);
      const left = !right && LEFT_NAME.test(name) && !bassInstrument;
      return { track, mean: s[0] / s[1], name, side: right ? 'R' : left ? 'L' : '' };
    });
  const hasR = T.some((x) => x.side === 'R');
  const hasL = T.some((x) => x.side === 'L');
  if (!((hasR && hasL) || T.length === 2)) return SPLIT;
  T.sort((a, b) => b.mean - a.mean || a.track - b.track);
  // the named tracks keep the places named tracks hold, right-named first (each group in pitch order)
  const namedAt = T.map((x, i) => (x.side ? i : -1)).filter((i) => i >= 0);
  const named = [...T.filter((x) => x.side === 'R'), ...T.filter((x) => x.side === 'L')];
  namedAt.forEach((pos, k) => (T[pos] = named[k]));
  const trackSlot = new Map<number, number>();
  const labels: SlotRule['labels'] = [];
  T.forEach((x, i) => {
    const slot = Math.min(i, MAX_SLOTS - 1);
    trackSlot.set(x.track, slot);
    const nm = x.name || `Track ${x.track + 1}`;
    if (labels[slot]) {
      labels[slot].tracks.push(x.track);
      labels[slot].name += ` + ${nm}`;
    } else labels[slot] = { slot, name: nm, tracks: [x.track] };
  });
  return { mode: 'track', count: labels.length, trackSlot, labels };
}

export function slotOf(note: { midi: number; track: number }, rule: SlotRule): number {
  const s = rule.mode === 'track' ? rule.trackSlot.get(note.track) : undefined;
  return s ?? (note.midi >= 60 ? 0 : 1);
}

/** every note's colour slot, once per piece */
export function slotsOf(notes: readonly { midi: number; track: number }[], score: SlotScore | null | undefined, rule = slotRule(score)): Uint8Array {
  const out = new Uint8Array(notes.length);
  for (let i = 0; i < notes.length; i++) out[i] = slotOf(notes[i], rule);
  return out;
}

// ------------------------------------------------------------- the window
/** the notes' running maximum of `end`: a note earlier than index i is still held at t only while this exceeds t */
export function endsPrefixMax(notes: readonly { end: number }[]): Float64Array {
  const pm = new Float64Array(notes.length);
  let m = -Infinity;
  for (let i = 0; i < notes.length; i++) {
    m = Math.max(m, notes[i].end);
    pm[i] = m;
  }
  return pm;
}

/** first index whose start >= x (notes sorted by start) */
export function lowerBound(notes: readonly { start: number }[], x: number): number {
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (notes[mid].start < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The notes to draw at t, as indices into `notes`: those landing within the
 * next FALL_TIME, those that struck within IMPACT_TIME, and any still held.
 * Writes into `out` (at most out.length) and returns how many; `score` gets
 * how far from its onset each is (held notes count as 0). Over capacity the
 * ones furthest from their onset are dropped.
 */
export function visibleWindow(notes: readonly PerformanceNote[], endsMax: Float64Array, t: number, out: Int32Array, score: Float32Array): number {
  let n = 0;
  const lo = lowerBound(notes, t - IMPACT_TIME);
  // held: began earlier, not yet ended (stop once nothing before can still be held)
  for (let i = lo - 1; i >= 0 && endsMax[i] > t; i--) {
    if (notes[i].end > t && n < out.length) {
      out[n] = i;
      score[n++] = 0;
    }
  }
  const hi = lowerBound(notes, t + FALL_TIME + 1e-9);
  for (let i = lo; i < hi && n < out.length; i++) {
    out[n] = i;
    score[n++] = Math.abs(notes[i].start - t);
  }
  return n;
}


// ------------------------------------------------------------- the shaders
const SD_ROUND = /* glsl */ `
float sdRound(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - (b - r);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}`;

/** a rounded-rect prism built around corner centres (±C0, ±C0): the vertex shader moves each corner to the bar's size, so the caps never stretch */
const C0 = 0.01;

const barVS = /* glsl */ `
attribute vec2 aHalf;
attribute float aGain;
attribute vec2 aShim;
varying vec2 vP;
varying vec2 vHalf;
varying vec3 vRim;
varying float vGain;
varying vec2 vShim;
const float R = ${CORNER_RADIUS.toFixed(4)};
const float C0 = ${C0.toFixed(4)};
void main() {
  vec2 sg = sign(position.xy);
  vec2 xy = sg * (aHalf - R) + (position.xy - sg * C0);
  vP = xy;
  vHalf = aHalf;
  vRim = instanceColor;
  vGain = aGain;
  vShim = aShim;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(xy, position.z, 1.0);
}`;

// alpha 0: the notes' self-lit mask (PostPipeline keeps the AO off these pixels)
const barFS = /* glsl */ `
uniform float uTime;
varying vec2 vP;
varying vec2 vHalf;
varying vec3 vRim;
varying float vGain;
varying vec2 vShim;
const float R = ${CORNER_RADIUS.toFixed(4)};
${SD_ROUND}
void main() {
  float inside = -sdRound(vP, vHalf, R);
  float w = smoothstep(0.0, max(vHalf.x * 0.55, 1e-4), inside);
  // the shimmer: a slow wave up the bar (amplitude 0 on the low tier and with reduced motion)
  float yl = vP.y + vHalf.y;
  float shim = 1.0 + vShim.x * sin(6.2831853 * (uTime / ${SHIMMER_PERIOD.toFixed(2)} - yl / ${SHIMMER_WAVE.toFixed(2)}) + vShim.y);
  vec3 core = mix(vRim, vec3(1.0), ${CORE_MIX.toFixed(2)}) * ${CORE_GAIN.toFixed(2)} * shim;
  vec3 rim = vRim * ${RIM_GAIN.toFixed(2)};
  gl_FragColor = vec4(mix(rim, core, w) * vGain, 0.0);
}`;

/** halo and flare: camera-facing quads (the halo turns about the bar's upright axis), Gaussian falloff outside an inner rounded rect */
const glowVS = /* glsl */ `
attribute vec2 aHalf;
attribute vec2 aInner;
attribute float aGain;
uniform float uCyl;
varying vec2 vP;
varying vec2 vHalf;
varying vec2 vInner;
varying vec3 vCol;
varying float vGain;
void main() {
  vec4 c = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vec2 off = position.xy * 2.0 * aHalf;
  vP = off;
  vHalf = aHalf;
  vInner = aInner;
  vCol = instanceColor;
  vGain = aGain;
  if (uCyl > 0.5) {
    vec3 up = vec3(0.0, 1.0, 0.0);
    vec3 toCam = cameraPosition - c.xyz;
    toCam.y = 0.0;
    vec3 right = dot(toCam, toCam) > 1e-8 ? normalize(cross(up, toCam)) : vec3(1.0, 0.0, 0.0);
    gl_Position = projectionMatrix * viewMatrix * vec4(c.xyz + right * off.x + up * off.y, 1.0);
  } else {
    vec4 mv = viewMatrix * c;
    mv.xy += off;
    gl_Position = projectionMatrix * mv;
  }
}`;

// alpha: how much light this adds (0..1); with selfLitBlending it lowers the scene alpha, the AO mask
const glowFS = /* glsl */ `
varying vec2 vP;
varying vec2 vHalf;
varying vec2 vInner;
varying vec3 vCol;
varying float vGain;
${SD_ROUND}
void main() {
  vec2 inner = max(vInner, vec2(1e-5));
  float d = max(sdRound(vP, inner, min(${CORNER_RADIUS.toFixed(4)}, min(inner.x, inner.y))), 0.0);
  float e = max(vHalf.x - vInner.x, 1e-5);
  float u = d / e;
  float g = exp(-3.0 * u * u) * (1.0 - smoothstep(0.85, 1.0, u));
  vec3 c = vCol * vGain * g;
  gl_FragColor = vec4(c, clamp(max(c.r, max(c.g, c.b)), 0.0, 1.0));
}`;

/** embers: soft round points, exp(-4 r^2), additive; size in px at 1080p scaled by the target's height */
const emberVS = /* glsl */ `
attribute vec3 aColor;
attribute float aSize;
uniform float uPx;
varying vec3 vCol;
void main() {
  vCol = aColor;
  gl_PointSize = max(1.0, aSize * uPx);
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}`;

const emberFS = /* glsl */ `
varying vec3 vCol;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(c, c);
  if (r2 > 1.0) discard;
  vec3 col = vCol * exp(-4.0 * r2);
  gl_FragColor = vec4(col, clamp(max(col.r, max(col.g, col.b)), 0.0, 1.0));
}`;

/**
 * Additive light whose alpha lowers the scene target's alpha (rgb: src + dst,
 * exactly as AdditiveBlending with alpha 1; alpha: dst * (1 - src)). Where a
 * note adds light the alpha drops toward 0, and PostPipeline scales the AO by
 * it, so the notes' own light is never darkened by the occlusion behind them.
 */
function selfLitBlending(m: THREE.ShaderMaterial) {
  m.blending = THREE.CustomBlending;
  m.blendEquation = THREE.AddEquation;
  m.blendSrc = THREE.OneFactor;
  m.blendDst = THREE.OneFactor;
  m.blendEquationAlpha = THREE.AddEquation;
  m.blendSrcAlpha = THREE.ZeroFactor;
  m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  return m;
}

function roundedPrism(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const r = CORNER_RADIUS;
  s.moveTo(-C0, -C0 - r);
  s.lineTo(C0, -C0 - r);
  s.absarc(C0, -C0, r, -Math.PI / 2, 0, false);
  s.lineTo(C0 + r, C0);
  s.absarc(C0, C0, r, 0, Math.PI / 2, false);
  s.lineTo(-C0, C0 + r);
  s.absarc(-C0, C0, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-C0 - r, -C0);
  s.absarc(-C0, -C0, r, Math.PI, (3 * Math.PI) / 2, false);
  const g = new THREE.ExtrudeGeometry(s, { depth: BAR_THICKNESS, bevelEnabled: false, curveSegments: 6 });
  g.translate(0, 0, -BAR_THICKNESS / 2);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  return g;
}

/** no notes object casts or receives shadows (fn3 §2.1; a unit test walks the group) */
function noShadows(o: THREE.Object3D) {
  o.castShadow = false;
  o.receiveShadow = false;
}

/** a pool of instances with per-instance size, inner size, gain and (bars) shimmer (no per-frame allocation) */
function pool(geo: THREE.BufferGeometry, mat: THREE.Material, inner: boolean, shim = false) {
  const g = geo.clone();
  const half = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 2), 2);
  const gain = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY), 1);
  half.setUsage(THREE.DynamicDrawUsage);
  gain.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('aHalf', half);
  g.setAttribute('aGain', gain);
  let innerAttr: THREE.InstancedBufferAttribute | null = null;
  if (inner) {
    innerAttr = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 2), 2);
    innerAttr.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aInner', innerAttr);
  }
  let shimAttr: THREE.InstancedBufferAttribute | null = null;
  if (shim) {
    shimAttr = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 2), 2);
    shimAttr.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aShim', shimAttr);
  }
  const mesh = new THREE.InstancedMesh(g, mat, CAPACITY);
  mesh.frustumCulled = false;
  noShadows(mesh);
  mesh.count = 0;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.setColorAt(0, new THREE.Color(0));
  mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
  return { mesh, half, gain, inner: innerAttr, shim: shimAttr };
}

type Pool = ReturnType<typeof pool>;

const glowMaterial = (cyl: boolean) =>
  selfLitBlending(
    new THREE.ShaderMaterial({
      vertexShader: glowVS,
      fragmentShader: glowFS,
      uniforms: { uCyl: { value: cyl ? 1 : 0 } },
      transparent: true,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    }),
  );

/** the embers' one pooled Points (EMBER_CAP sprites, attribute arrays allocated once) */
function emberPool() {
  const g = new THREE.BufferGeometry();
  const pos = new THREE.BufferAttribute(new Float32Array(EMBER_CAP * 3), 3);
  const col = new THREE.BufferAttribute(new Float32Array(EMBER_CAP * 3), 3);
  const size = new THREE.BufferAttribute(new Float32Array(EMBER_CAP), 1);
  for (const a of [pos, col, size]) a.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('position', pos);
  g.setAttribute('aColor', col);
  g.setAttribute('aSize', size);
  g.setDrawRange(0, 0);
  const mat = selfLitBlending(
    new THREE.ShaderMaterial({
      vertexShader: emberVS,
      fragmentShader: emberFS,
      uniforms: { uPx: { value: 1 } },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      fog: false,
      toneMapped: false,
    }),
  );
  const points = new THREE.Points(g, mat);
  points.frustumCulled = false;
  points.renderOrder = 6;
  noShadows(points);
  points.visible = false;
  // the sprite size follows the height of whatever it is drawn into (1080p reference)
  const rtSize = new THREE.Vector2();
  points.onBeforeRender = (renderer) => {
    const rt = renderer.getRenderTarget();
    const h = rt ? rt.height : renderer.getDrawingBufferSize(rtSize).y;
    mat.uniforms.uPx.value = h / 1080;
  };
  return { points, pos, col, size, mat };
}

const WHITE = new THREE.Color(1, 1, 1);
const TAU = Math.PI * 2;

/** the effects tier (fn3 §2.3): the hands' tier inputs plus ?fx=full|low */
export type NotesTier = 'full' | 'low';
export function notesTier(o: { quality: string; coarse: boolean; deviceMemory?: number; cores?: number; param?: string | null }): NotesTier {
  if (o.param === 'full' || o.param === 'low') return o.param;
  if (o.quality === 'low' || o.coarse) return 'low';
  if (o.deviceMemory !== undefined && o.deviceMemory <= 4) return 'low';
  if (o.cores !== undefined && o.cores <= 4) return 'low';
  return 'full';
}

export class FallingNotes {
  readonly group = new THREE.Group();
  private bars: Pool;
  private halos: Pool;
  private flares: Pool;
  private embers: ReturnType<typeof emberPool>;
  private barMat: THREE.ShaderMaterial;
  private endsMax: Float64Array = new Float64Array(0);
  private notes: readonly PerformanceNote[] | null = null;
  private score: SlotScore | null | undefined = undefined;
  private selKey = '';
  private slotIdx: Uint8Array = new Uint8Array(0);
  private vel: Float32Array = new Float32Array(0);
  private rule: SlotRule = SPLIT;
  private pick = new Int32Array(4096);
  private dist = new Float32Array(4096);
  private bar = newBar();
  private m = new THREE.Matrix4();
  private c = new THREE.Color();
  /** rim colours (linear) per slot: [slot 0 white, slot 0 black, slot 1 white, ...] */
  private rims: THREE.Color[] = Array.from({ length: MAX_SLOTS * 2 }, () => new THREE.Color());
  private slots: string[] = [...DEFAULT_SLOTS];
  /** scratch for overflow: which of the current window to keep (preallocated, never grown in sync) */
  private order = new Int32Array(4096);
  private keptScratch = new Int32Array(4096);
  /** how many note indices in pick were considered last sync (after overflow drop) */
  private filled = 0;
  /** the low tier: 256 bars, 64 embers (<= 4 per strike), no shimmer */
  low = false;
  /** prefers-reduced-motion: no embers, no shimmer (bars, halo and flare unchanged) */
  reducedMotion = false;

  constructor() {
    this.group.name = 'FallingNotes';
    this.barMat = new THREE.ShaderMaterial({ vertexShader: barVS, fragmentShader: barFS, uniforms: { uTime: { value: 0 } }, fog: false, toneMapped: false });
    this.bars = pool(roundedPrism(), this.barMat, false, true);
    const quad = new THREE.PlaneGeometry(1, 1);
    this.halos = pool(quad, glowMaterial(true), true);
    this.flares = pool(quad, glowMaterial(false), true);
    this.halos.mesh.renderOrder = 4;
    this.flares.mesh.renderOrder = 5;
    this.embers = emberPool();
    this.group.add(this.bars.mesh, this.halos.mesh, this.flares.mesh, this.embers.points);
    this.setSlots(DEFAULT_SLOTS);
    this.group.visible = false;
  }

  /** the effects tier and the reduced-motion preference */
  setTier(tier: NotesTier, reducedMotion: boolean) {
    this.low = tier === 'low';
    this.reducedMotion = reducedMotion;
  }

  /** the slots' rim colours (black keys: the derived darker variant) */
  setSlots(slots: readonly string[]) {
    for (let s = 0; s < MAX_SLOTS; s++) {
      const hex = slots[s] ?? DEFAULT_SLOTS[s];
      this.slots[s] = hex;
      this.rims[s * 2].set(hex);
      this.rims[s * 2 + 1].set(darkOf(hex));
    }
  }

  get currentSlots(): string[] {
    return [...this.slots];
  }

  /** the colour slots of the piece last synced (or of `score`) */
  slotRule(score?: SlotScore | null): SlotRule {
    return score === undefined ? this.rule : slotRule(score);
  }

  /** the rim colour (linear) a note in this slot on this key takes */
  rimOf(slot: number, black: boolean): THREE.Color {
    return this.rims[Math.min(Math.max(slot | 0, 0), MAX_SLOTS - 1) * 2 + (black ? 1 : 0)];
  }

  /**
   * Pose every bar, halo, flare and ember for time t. `keys` is the frame's
   * depression per key; `glow` is look.glow; `score` decides each note's colour
   * slot. Nothing is allocated here except once per new piece or track
   * selection (the slots and velocities).
   */
  sync(t: number, notes: readonly PerformanceNote[] | null, keys: Float32Array, enabled: boolean, glow: number, score?: SlotScore | null) {
    if (!enabled || !notes || !notes.length) {
      this.group.visible = false;
      this.filled = 0;
      return;
    }
    const selKey = score ? score.selectedTracks.join(',') : '';
    if (notes !== this.notes || score !== this.score || selKey !== this.selKey) {
      if (notes !== this.notes) {
        this.endsMax = endsPrefixMax(notes);
        this.vel = velocitiesOf(notes);
      }
      this.notes = notes;
      this.score = score;
      this.selKey = selKey;
      this.rule = slotRule(score);
      this.slotIdx = slotsOf(notes, score, this.rule);
    }
    const cap = this.low ? CAPACITY_LOW : CAPACITY;
    let n = visibleWindow(notes, this.endsMax, t, this.pick, this.dist);
    if (n > cap) n = this.dropFurthest(n, cap);
    this.filled = n;
    let nb = 0;
    let nf = 0;
    const g = noteGlow(glow);
    const shimAmp = this.low || this.reducedMotion ? 0 : SHIMMER_AMP;
    this.barMat.uniforms.uTime.value = t;
    const B = this.bars;
    const H = this.halos;
    const F = this.flares;
    for (let k = 0; k < n; k++) {
      const ni = this.pick[k];
      const note = notes[ni];
      const idx = note.midi - LOWEST_MIDI;
      if (idx < 0 || idx >= KEY_COUNT) continue;
      const key = KEYS[idx];
      const v = this.vel[ni];
      const bar = barAt(note, key, t, keys[idx], this.bar, v);
      const rim = this.rimOf(this.slotIdx[ni], key.black);
      if (bar.visible) {
        const hw = bar.width / 2;
        const hh = bar.height / 2;
        this.m.makeTranslation(bar.x, bar.y + hh, bar.z);
        B.mesh.setMatrixAt(nb, this.m);
        B.mesh.setColorAt(nb, rim);
        B.half.setXY(nb, hw, hh);
        B.gain.setX(nb, bar.intensity * g * (1 + IMPACT_BOOST * bar.impact));
        B.shim!.setXY(nb, shimAmp, hash01(ni) * TAU);
        // the aura: haloExt x the bar's width across, the same margin above and below
        const extra = (haloExtOf(v) - 1) * hw;
        H.mesh.setMatrixAt(nb, this.m);
        H.mesh.setColorAt(nb, rim);
        H.half.setXY(nb, hw + extra, hh + extra);
        H.inner!.setXY(nb, hw, hh);
        H.gain.setX(nb, haloOpOf(v) * g);
        nb++;
      }
      if (bar.impact > 0) {
        const fr = (flareScaleOf(v) * bar.width) / 2;
        this.m.makeTranslation(bar.x, bar.landingY, bar.z);
        F.mesh.setMatrixAt(nf, this.m);
        F.mesh.setColorAt(nf, this.c.copy(rim).lerp(WHITE, CORE_MIX));
        F.half.setXY(nf, fr, fr);
        F.inner!.setXY(nf, 0, 0);
        F.gain.setX(nf, flareGainOf(v) * g * bar.impact);
        nf++;
      }
    }
    commit(B, nb);
    commit(H, nb);
    commit(F, nf);
    const ne = this.reducedMotion ? 0 : this.syncEmbers(t, notes, keys);
    const E = this.embers;
    E.points.geometry.setDrawRange(0, ne);
    E.points.visible = ne > 0;
    if (ne > 0) {
      E.pos.needsUpdate = true;
      E.col.needsUpdate = true;
      E.size.needsUpdate = true;
    }
    this.group.visible = nb + nf + ne > 0;
  }

  /**
   * The embers alive at t: born at each strike in the last EMBER_LIFE, a pure
   * function of t, the note and hash01(note index, ember index). Newest strikes
   * first, so over the cap the embers furthest from their birth are dropped.
   */
  private syncEmbers(t: number, notes: readonly PerformanceNote[], keys: Float32Array): number {
    const E = this.embers;
    const cap = this.low ? EMBER_CAP_LOW : EMBER_CAP;
    const P = E.pos.array as Float32Array;
    const C = E.col.array as Float32Array;
    const S = E.size.array as Float32Array;
    let ne = 0;
    for (let i = lowerBound(notes, t + 1e-9) - 1; i >= 0 && ne < cap; i--) {
      const note = notes[i];
      const a = t - note.start;
      if (a >= EMBER_LIFE) break;
      if (a < 0) continue;
      const idx = note.midi - LOWEST_MIDI;
      if (idx < 0 || idx >= KEY_COUNT) continue;
      const key = KEYS[idx];
      const z = key.backZ + (key.black ? BACK_OFFSET_BLACK : BACK_OFFSET_WHITE);
      keySurfacePoint(key, z, keys[idx], SURF);
      const x0 = key.black ? (key.frontLeft + key.frontRight) / 2 : (key.tailLeft + key.tailRight) / 2;
      const v = this.vel[i];
      const rim = this.rimOf(this.slotIdx[i], key.black);
      const life = a / EMBER_LIFE;
      const fade = (1 - life) ** 1.6 * (0.5 + 0.5 * v);
      const count = embersOf(v, this.low);
      for (let k = 0; k < count && ne < cap; k++) {
        const tw = 0.5 + 0.5 * Math.sin(TAU * (3.0 * a + hash01(i, k, 2)));
        const alpha = fade * (0.55 + 0.45 * tw);
        P[ne * 3] = x0 + (hash01(i, k, 1) - 0.5) * 0.05 * a;
        P[ne * 3 + 1] = SURF[1] + 0.22 * a - 0.06 * a * a;
        P[ne * 3 + 2] = SURF[2] + 0.01 * a;
        // mix(rim, white, 0.45), times the opacity (additive)
        C[ne * 3] = (rim.r + (1 - rim.r) * 0.45) * alpha;
        C[ne * 3 + 1] = (rim.g + (1 - rim.g) * 0.45) * alpha;
        C[ne * 3 + 2] = (rim.b + (1 - rim.b) * 0.45) * alpha;
        S[ne] = (2.5 + 2.5 * hash01(i, k, 3)) * (1 - 0.4 * life);
        ne++;
      }
    }
    return ne;
  }

  /**
   * Keep the `cap` bars nearest their onset (the rare dense window).
   * Uses only preallocated scratch: no typed-array views, no sort comparator,
   * no Int32Array.from. Same rule as before: lowest |start - t|, held notes
   * first (score 0), ties by index.
   */
  private dropFurthest(n: number, cap = CAPACITY): number {
    const order = this.order;
    for (let i = 0; i < n; i++) order[i] = i;
    this.sortRange(order, n);
    const tmp = this.keptScratch;
    const pick = this.pick;
    for (let i = 0; i < cap; i++) tmp[i] = pick[order[i]];
    for (let i = 0; i < cap; i++) pick[i] = tmp[i];
    return cap;
  }

  /** dist[a] - dist[b], then index (a and b are positions in this.pick) */
  private nearer(a: number, b: number): number {
    const d = this.dist[a] - this.dist[b];
    return d !== 0 ? d : a - b;
  }

  /** in-place heapsort of order[0..n) by nearer; no allocations */
  private sortRange(order: Int32Array, n: number) {
    for (let i = (n >> 1) - 1; i >= 0; i--) this.siftDown(order, i, n);
    for (let end = n - 1; end > 0; end--) {
      const t = order[0];
      order[0] = order[end];
      order[end] = t;
      this.siftDown(order, 0, end);
    }
  }

  private siftDown(order: Int32Array, i: number, n: number) {
    for (;;) {
      let max = i;
      const l = i * 2 + 1;
      const r = l + 1;
      if (l < n && this.nearer(order[l], order[max]) > 0) max = l;
      if (r < n && this.nearer(order[r], order[max]) > 0) max = r;
      if (max === i) return;
      const t = order[i];
      order[i] = order[max];
      order[max] = t;
      i = max;
    }
  }

  /** instances drawn last sync (for tests and the debug readout) */
  get drawn() {
    return {
      bars: this.bars.mesh.count,
      halos: this.halos.mesh.count,
      flashes: this.flares.mesh.count,
      embers: this.embers.points.visible ? this.embers.points.geometry.drawRange.count : 0,
    };
  }

  /** the embers drawn last sync: position (x, y, z) and size, for tests */
  emberAt(i: number) {
    const P = this.embers.pos.array as Float32Array;
    return { x: P[i * 3], y: P[i * 3 + 1], z: P[i * 3 + 2], size: (this.embers.size.array as Float32Array)[i] };
  }

  /** how many notes were considered last sync (after overflow drop) */
  get posedCount() {
    return this.filled;
  }

  /** the note index (into the piece) of the i-th posed slot last sync */
  posedIndex(i: number) {
    return this.pick[i];
  }
}

/** a pool's instance count and upload flags for this frame */
function commit(P: Pool, count: number) {
  P.mesh.count = count;
  P.mesh.visible = count > 0;
  if (count > 0) {
    P.mesh.instanceMatrix.needsUpdate = true;
    P.mesh.instanceColor!.needsUpdate = true;
    P.half.needsUpdate = true;
    P.gain.needsUpdate = true;
    if (P.inner) P.inner.needsUpdate = true;
    if (P.shim) P.shim.needsUpdate = true;
  }
}

// ------------------------------------------------------------- the preference
/** where the choice is remembered (its own key: the settings object is merged key by key) */
export const NOTES_KEY = 'mechanical-pianist/falling-notes';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** the stored choice: '1' on, '0' off, anything else (or unreadable storage) off */
export function loadNotesPref(storage: Store | null): boolean {
  try {
    return storage?.getItem(NOTES_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveNotesPref(on: boolean, storage: Store | null) {
  try {
    storage?.setItem(NOTES_KEY, on ? '1' : '0');
  } catch {
    /* storage unavailable: the choice lasts for the visit */
  }
}

/**
 * The preference for this visit: `?notes=1` / `?notes=0` win and are written
 * through, so the choice sticks once the query is dropped; otherwise the
 * stored choice; otherwise off.
 */
export function resolveNotesPref(params: URLSearchParams, storage: Store | null): boolean {
  const q = params.get('notes');
  if (q === '1' || q === '0') {
    saveNotesPref(q === '1', storage);
    return q === '1';
  }
  return loadNotesPref(storage);
}
