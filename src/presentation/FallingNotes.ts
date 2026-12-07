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
// which hand) and the frame's key depressions each frame it draws.
import * as THREE from 'three';
import { KEYS, KEY_COUNT, LOWEST_MIDI, keySurfacePoint, type KeyInfo } from '../core/keyboard';
import type { PerformanceNote, Score } from '../core/types';
import { DEFAULT_COLORS, darkOf, type HandColors } from './noteColors';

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
export const WIDTH_BLACK = 0.85;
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
  /** 0..1 from the note's velocity: about 0.45 + 0.55 * velocity */
  intensity: number;
  /** 1 at the strike, 0 after IMPACT_TIME (and before it) */
  impact: number;
  /** where the bottom sits on the key's back edge (the landing), for tests */
  landingY: number;
}

export const newBar = (): Bar => ({ visible: false, x: 0, y: 0, z: 0, width: 0, height: 0, intensity: 0, impact: 0, landingY: 0 });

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
 */
export function barAt(note: { start: number; end: number; velocity: number }, key: KeyInfo, t: number, depression: number, out: Bar = newBar()): Bar {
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
  out.intensity = Math.min(1, Math.max(0, 0.45 + 0.55 * note.velocity));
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

// ------------------------------------------------------------- which hand
/**
 * Which hand's colour a note takes (visual only; the performance layer is not consulted).
 * Two or more selected tracks that each have notes: ranked by mean pitch, the upper
 * half (by rank) R, the rest L. Otherwise by pitch: midi >= 60 (C4) R, below L.
 */
export function handRule(score: Pick<Score, 'notes' | 'selectedTracks'> | null | undefined): Map<number, 'L' | 'R'> | null {
  if (!score) return null;
  const sel = new Set(score.selectedTracks);
  const sum = new Map<number, [number, number]>();
  for (const n of score.notes) {
    if (!sel.has(n.track)) continue;
    const s = sum.get(n.track) ?? [0, 0];
    s[0] += n.midi;
    s[1]++;
    sum.set(n.track, s);
  }
  const tracks = [...sum.entries()].filter(([, s]) => s[1] > 0).map(([track, s]) => ({ track, mean: s[0] / s[1] }));
  if (tracks.length < 2) return null;
  tracks.sort((a, b) => b.mean - a.mean || a.track - b.track);
  const rule = new Map<number, 'L' | 'R'>();
  tracks.forEach((x, i) => rule.set(x.track, i < tracks.length / 2 ? 'R' : 'L'));
  return rule;
}

export function handOf(note: { midi: number; track: number }, score: Pick<Score, 'notes' | 'selectedTracks'> | null | undefined, rule = handRule(score)): 'L' | 'R' {
  return rule?.get(note.track) ?? (note.midi >= 60 ? 'R' : 'L');
}

/** every note's hand, once per piece: 1 = R, 0 = L */
export function handsOf(notes: readonly { midi: number; track: number }[], score: Pick<Score, 'notes' | 'selectedTracks'> | null | undefined): Uint8Array {
  const rule = handRule(score);
  const out = new Uint8Array(notes.length);
  for (let i = 0; i < notes.length; i++) out[i] = handOf(notes[i], score, rule) === 'R' ? 1 : 0;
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
varying vec2 vP;
varying vec2 vHalf;
varying vec3 vRim;
varying float vGain;
const float R = ${CORNER_RADIUS.toFixed(4)};
const float C0 = ${C0.toFixed(4)};
void main() {
  vec2 sg = sign(position.xy);
  vec2 xy = sg * (aHalf - R) + (position.xy - sg * C0);
  vP = xy;
  vHalf = aHalf;
  vRim = instanceColor;
  vGain = aGain;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(xy, position.z, 1.0);
}`;

const barFS = /* glsl */ `
varying vec2 vP;
varying vec2 vHalf;
varying vec3 vRim;
varying float vGain;
const float R = ${CORNER_RADIUS.toFixed(4)};
${SD_ROUND}
void main() {
  float inside = -sdRound(vP, vHalf, R);
  float w = smoothstep(0.0, max(vHalf.x * 0.55, 1e-4), inside);
  vec3 core = mix(vRim, vec3(1.0), ${CORE_MIX.toFixed(2)}) * ${CORE_GAIN.toFixed(2)};
  vec3 rim = vRim * ${RIM_GAIN.toFixed(2)};
  gl_FragColor = vec4(mix(rim, core, w) * vGain, 1.0);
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
  gl_FragColor = vec4(vCol * vGain * g, 1.0);
}`;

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

/** a pool of instances with per-instance size, inner size and gain (no per-frame allocation) */
function pool(geo: THREE.BufferGeometry, mat: THREE.Material, inner: boolean) {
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
  const mesh = new THREE.InstancedMesh(g, mat, CAPACITY);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.count = 0;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.setColorAt(0, new THREE.Color(0));
  mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
  return { mesh, half, gain, inner: innerAttr };
}

type Pool = ReturnType<typeof pool>;

const glowMaterial = (cyl: boolean) =>
  new THREE.ShaderMaterial({
    vertexShader: glowVS,
    fragmentShader: glowFS,
    uniforms: { uCyl: { value: cyl ? 1 : 0 } },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });

const WHITE = new THREE.Color(1, 1, 1);

export class FallingNotes {
  readonly group = new THREE.Group();
  private bars: Pool;
  private halos: Pool;
  private flares: Pool;
  private endsMax: Float64Array = new Float64Array(0);
  private notes: readonly PerformanceNote[] | null = null;
  private hands: Uint8Array = new Uint8Array(0);
  private pick = new Int32Array(4096);
  private score = new Float32Array(4096);
  private bar = newBar();
  private m = new THREE.Matrix4();
  private c = new THREE.Color();
  /** rim colours (linear): [L white, L black, R white, R black] */
  private rims = [new THREE.Color(), new THREE.Color(), new THREE.Color(), new THREE.Color()];
  private colors: HandColors = { ...DEFAULT_COLORS };
  /** scratch for overflow: which of the current window to keep (preallocated, never grown in sync) */
  private order = new Int32Array(4096);
  private keptScratch = new Int32Array(4096);
  /** how many note indices in pick were considered last sync (after overflow drop) */
  private filled = 0;

  constructor() {
    this.group.name = 'FallingNotes';
    const barMat = new THREE.ShaderMaterial({ vertexShader: barVS, fragmentShader: barFS, fog: false, toneMapped: false });
    this.bars = pool(roundedPrism(), barMat, false);
    const quad = new THREE.PlaneGeometry(1, 1);
    this.halos = pool(quad, glowMaterial(true), true);
    this.flares = pool(quad, glowMaterial(false), true);
    this.halos.mesh.renderOrder = 4;
    this.flares.mesh.renderOrder = 5;
    this.group.add(this.bars.mesh, this.halos.mesh, this.flares.mesh);
    this.setColors(DEFAULT_COLORS);
    this.group.visible = false;
  }

  /** the hands' rim colours (black keys: the derived darker variant) */
  setColors(c: HandColors) {
    this.colors = { L: c.L, R: c.R };
    this.rims[0].set(c.L);
    this.rims[1].set(darkOf('L', c.L));
    this.rims[2].set(c.R);
    this.rims[3].set(darkOf('R', c.R));
  }

  get currentColors(): HandColors {
    return { ...this.colors };
  }

  /** the rim colour (linear) a note on this key in this hand takes */
  rimOf(hand: 'L' | 'R', black: boolean): THREE.Color {
    return this.rims[(hand === 'R' ? 2 : 0) + (black ? 1 : 0)];
  }

  /**
   * Pose every bar for time t. `keys` is the frame's depression per key;
   * `glow` is look.glow; `score` decides each note's hand (colour only).
   * Nothing is allocated here except once per new piece (the hands).
   */
  sync(t: number, notes: readonly PerformanceNote[] | null, keys: Float32Array, enabled: boolean, glow: number, score?: Pick<Score, 'notes' | 'selectedTracks'> | null) {
    if (!enabled || !notes || !notes.length) {
      this.group.visible = false;
      this.filled = 0;
      return;
    }
    if (notes !== this.notes) {
      this.notes = notes;
      this.endsMax = endsPrefixMax(notes);
      this.hands = handsOf(notes, score);
    }
    let n = visibleWindow(notes, this.endsMax, t, this.pick, this.score);
    if (n > CAPACITY) n = this.dropFurthest(n);
    this.filled = n;
    let nb = 0;
    let nf = 0;
    const g = Math.max(0, glow);
    const B = this.bars;
    const H = this.halos;
    const F = this.flares;
    for (let k = 0; k < n; k++) {
      const ni = this.pick[k];
      const note = notes[ni];
      const idx = note.midi - LOWEST_MIDI;
      if (idx < 0 || idx >= KEY_COUNT) continue;
      const key = KEYS[idx];
      const bar = barAt(note, key, t, keys[idx], this.bar);
      const rim = this.rims[(this.hands[ni] ? 2 : 0) + (key.black ? 1 : 0)];
      const k0 = bar.intensity * g;
      if (bar.visible) {
        const hw = bar.width / 2;
        const hh = bar.height / 2;
        this.m.makeTranslation(bar.x, bar.y + hh, bar.z);
        B.mesh.setMatrixAt(nb, this.m);
        B.mesh.setColorAt(nb, rim);
        B.half.setXY(nb, hw, hh);
        B.gain.setX(nb, k0 * (1 + IMPACT_BOOST * bar.impact));
        // the halo: HALO_SCALE x the bar's width across, the same margin above and below
        const extra = (HALO_SCALE - 1) * hw;
        H.mesh.setMatrixAt(nb, this.m);
        H.mesh.setColorAt(nb, rim);
        H.half.setXY(nb, hw + extra, hh + extra);
        H.inner!.setXY(nb, hw, hh);
        H.gain.setX(nb, HALO_INTENSITY * k0);
        nb++;
      }
      if (bar.impact > 0) {
        const fr = (FLARE_SCALE * bar.width) / 2;
        this.m.makeTranslation(bar.x, bar.landingY, bar.z);
        F.mesh.setMatrixAt(nf, this.m);
        F.mesh.setColorAt(nf, this.c.copy(rim).lerp(WHITE, CORE_MIX));
        F.half.setXY(nf, fr, fr);
        F.inner!.setXY(nf, 0, 0);
        F.gain.setX(nf, FLARE_GAIN * g * bar.impact);
        nf++;
      }
    }
    for (const [P, count] of [
      [B, nb],
      [H, nb],
      [F, nf],
    ] as const) {
      P.mesh.count = count;
      P.mesh.visible = count > 0;
      if (count > 0) {
        P.mesh.instanceMatrix.needsUpdate = true;
        P.mesh.instanceColor!.needsUpdate = true;
        P.half.needsUpdate = true;
        P.gain.needsUpdate = true;
        if (P.inner) P.inner.needsUpdate = true;
      }
    }
    this.group.visible = nb + nf > 0;
  }

  /**
   * Keep the CAPACITY bars nearest their onset (the rare dense window).
   * Uses only preallocated scratch: no typed-array views, no sort comparator,
   * no Int32Array.from. Same rule as before: lowest |start - t|, held notes
   * first (score 0), ties by index.
   */
  private dropFurthest(n: number): number {
    const order = this.order;
    for (let i = 0; i < n; i++) order[i] = i;
    this.sortRange(order, n);
    const tmp = this.keptScratch;
    const pick = this.pick;
    for (let i = 0; i < CAPACITY; i++) tmp[i] = pick[order[i]];
    for (let i = 0; i < CAPACITY; i++) pick[i] = tmp[i];
    return CAPACITY;
  }

  /** score[a] - score[b], then index (a and b are positions in this.pick) */
  private nearer(a: number, b: number): number {
    const d = this.score[a] - this.score[b];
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
    return { bars: this.bars.mesh.count, halos: this.halos.mesh.count, flashes: this.flares.mesh.count };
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
