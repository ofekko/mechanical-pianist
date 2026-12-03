// Falling notes: glowing bars fall toward the keyboard and land on the edge of
// their key as its hammer strikes. A bar is a pure function of the performance
// time t, the note and the key's current depression (nothing is integrated, no
// particle outlives its frame), so pausing, seeking, scrubbing, stepping, speed
// changes and video export all show exactly the pose t requires.
//
// The bar meets the strike (note.start), not the fingertip: the lookahead is
// already in the hands and keys. Its length is the notated length. The mesh
// knows nothing about the performance layer; App hands it the notes and the
// frame's key depressions each frame it draws.
import * as THREE from 'three';
import { KEYS, KEY_COUNT, LOWEST_MIDI, keySurfacePoint, type KeyInfo } from '../core/keyboard';
import type { PerformanceNote } from '../core/types';

/** a bar becomes visible this long (s) before its note, and falls FALL_DISTANCE in that time */
export const FALL_TIME = 2.0;
export const FALL_DISTANCE = 0.8;
export const FALL_SPEED = FALL_DISTANCE / FALL_TIME;
/** the top of a bar is never higher than this above its landing (m) */
export const MAX_HEIGHT = 1.6;
/** the impact flash decays over this long (s) after the strike */
export const IMPACT_TIME = 0.12;
/** a bar is a thin slab this deep (m), this far in front of the key's front face */
export const BAR_DEPTH = 0.007;
export const BAR_CLEARANCE = 0.002;
/** instances drawn at most; beyond it the bars furthest from their onset are dropped */
export const CAPACITY = 512;

/** one bar's pose at a time: bottom centre, size, brightness and impact */
export interface Bar {
  /** the bar itself is drawn (before its note ends) */
  visible: boolean;
  x: number;
  /** bottom of the bar */
  y: number;
  /** centre of the slab's depth */
  z: number;
  width: number;
  height: number;
  /** 0..1 from the note's velocity: about 0.45 + 0.55 * velocity */
  intensity: number;
  /** 1 at the strike, 0 after IMPACT_TIME (and before it) */
  impact: number;
  /** where the bottom sits on the key's edge (the landing), for tests */
  landingY: number;
}

export const newBar = (): Bar => ({ visible: false, x: 0, y: 0, z: 0, width: 0, height: 0, intensity: 0, impact: 0, landingY: 0 });

const SURF = [0, 0, 0];

/**
 * The bar of `note` on `key` at time t, with the key depressed by `depression`
 * (0..1, from the frame evaluated at t). Written into `out` (no allocation).
 */
export function barAt(note: { start: number; end: number; velocity: number }, key: KeyInfo, t: number, depression: number, out: Bar = newBar()): Bar {
  const { start, end } = note;
  keySurfacePoint(key, key.frontZ, depression, SURF);
  out.landingY = SURF[1];
  out.x = (key.frontLeft + key.frontRight) / 2;
  out.z = SURF[2] + BAR_CLEARANCE + BAR_DEPTH / 2;
  out.width = key.frontRight - key.frontLeft;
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
  const top = Math.min(rise + length, MAX_HEIGHT);
  out.height = Math.max(0, top - rise);
  out.y = out.landingY + rise;
  out.visible = out.height > 0;
  return out;
}

/** the top this many metres of a bar fade from opaque to clear (the landing stays fully opaque) */
export const FADE_LENGTH = 0.12;

/** alpha along a bar of height `height` at `y` metres up from the landing (1 at the edge, 0 at the top) */
export function barAlpha(height: number, y: number): number {
  if (height <= 0) return 0;
  const fromTop = height - y;
  const fade = Math.min(FADE_LENGTH, height);
  return Math.min(1, Math.max(0, fromTop / fade));
}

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

// the colours (linear, above 1 so bloom picks the bright part up): warmer ivory-gold on white keys, amber on black
export const WHITE = new THREE.Color(1.0, 0.70, 0.36);
export const BLACK = new THREE.Color(0.95, 0.42, 0.10);
export const GAIN = 1.5;
/** the flash's own gain (on top of GAIN); at the strike this puts a white-key peak above the bloom threshold */
export const FLASH_GAIN = 1.4;
const FLASH_RADIUS = 0.018;

export class FallingNotes {
  readonly group = new THREE.Group();
  private bars: THREE.InstancedMesh;
  private flashes: THREE.InstancedMesh;
  private endsMax: Float64Array = new Float64Array(0);
  private notes: readonly PerformanceNote[] | null = null;
  private pick = new Int32Array(4096);
  private score = new Float32Array(4096);
  private bar = newBar();
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();
  private c = new THREE.Color();
  /** scratch for overflow: which of the current window to keep (preallocated, never grown in sync) */
  private order = new Int32Array(4096);
  private keptScratch = new Int32Array(4096);
  /** how many note indices in pick were considered last sync (after overflow drop) */
  private filled = 0;

  constructor() {
    this.group.name = 'FallingNotes';
    // a unit box standing on its bottom face: scaled to the bar, placed at its bottom centre
    const box = new THREE.BoxGeometry(1, 1, 1);
    box.translate(0, 0.5, 0);
    // translucent, no depth write: a hand (or the case) shows through a bar that crosses it
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false, transparent: true, opacity: 0.82, depthWrite: false });
    mat.customProgramCacheKey = () => 'falling-notes-bar';
    mat.onBeforeCompile = (shader) => {
      // local y is 0 at the landing, 1 at the top; fade the top FADE_LENGTH metres, keep the edge opaque
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vBarAlpha;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
      {
        float h = length(instanceMatrix[1].xyz);
        float fromTop = (1.0 - position.y) * h;
        float fade = min(${FADE_LENGTH.toFixed(3)}, h);
        vBarAlpha = fade > 0.0 ? clamp(fromTop / fade, 0.0, 1.0) : 1.0;
      }`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vBarAlpha;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vBarAlpha;');
    };
    this.bars = new THREE.InstancedMesh(box, mat, CAPACITY);
    this.flashes = new THREE.InstancedMesh(
      new THREE.SphereGeometry(1, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
      CAPACITY,
    );
    for (const m of [this.bars, this.flashes]) {
      m.frustumCulled = false;
      m.castShadow = false;
      m.receiveShadow = false;
      m.count = 0;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.setColorAt(0, this.c.set(0));
      m.instanceColor!.setUsage(THREE.DynamicDrawUsage);
      this.group.add(m);
    }
    this.flashes.renderOrder = 5;
    this.group.visible = false;
  }

  /**
   * Pose every bar for time t. `keys` is the frame's depression per key;
   * `glow` is look.glow. Nothing is allocated here (overflow uses preallocated scratch).
   */
  sync(t: number, notes: readonly PerformanceNote[] | null, keys: Float32Array, enabled: boolean, glow: number) {
    if (!enabled || !notes || !notes.length) {
      this.group.visible = false;
      this.filled = 0;
      return;
    }
    if (notes !== this.notes) {
      this.notes = notes;
      this.endsMax = endsPrefixMax(notes);
    }
    let n = visibleWindow(notes, this.endsMax, t, this.pick, this.score);
    if (n > CAPACITY) n = this.dropFurthest(n);
    this.filled = n;
    let nb = 0;
    let nf = 0;
    const g = Math.max(0, glow);
    for (let k = 0; k < n; k++) {
      const note = notes[this.pick[k]];
      const idx = note.midi - LOWEST_MIDI;
      if (idx < 0 || idx >= KEY_COUNT) continue;
      const key = KEYS[idx];
      const bar = barAt(note, key, t, keys[idx], this.bar);
      const base = key.black ? BLACK : WHITE;
      if (bar.visible) {
        // the landing bar brightens with the impact
        const gain = GAIN * g * bar.intensity * (1 + 0.5 * bar.impact);
        this.p.set(bar.x, bar.y, bar.z);
        this.s.set(bar.width, bar.height, BAR_DEPTH);
        this.m.compose(this.p, this.q, this.s);
        this.bars.setMatrixAt(nb, this.m);
        this.bars.setColorAt(nb, this.c.copy(base).multiplyScalar(gain));
        nb++;
      }
      if (bar.impact > 0) {
        const r = FLASH_RADIUS * (0.6 + 0.4 * bar.impact);
        this.p.set(bar.x, bar.landingY, bar.z);
        this.s.set(r, r * 0.7, r * 0.7);
        this.m.compose(this.p, this.q, this.s);
        this.flashes.setMatrixAt(nf, this.m);
        this.flashes.setColorAt(nf, this.c.copy(base).multiplyScalar(GAIN * g * bar.impact * FLASH_GAIN));
        nf++;
      }
    }
    this.bars.count = nb;
    this.flashes.count = nf;
    this.bars.instanceMatrix.needsUpdate = nb > 0;
    this.bars.instanceColor!.needsUpdate = nb > 0;
    this.flashes.instanceMatrix.needsUpdate = nf > 0;
    this.flashes.instanceColor!.needsUpdate = nf > 0;
    this.bars.visible = nb > 0;
    this.flashes.visible = nf > 0;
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
    return { bars: this.bars.count, flashes: this.flashes.count };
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
