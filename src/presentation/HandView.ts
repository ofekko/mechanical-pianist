// What the renderer needs from a hand, robot or human: the pipeline's HandPose
// in (Fingering → MotionPlanner → poseHand → HandPose), a posed object out.
import type * as THREE from 'three';
import type { Hand } from '../core/types';
import type { HandPose } from '../performance/HandPoser';

export interface HandView {
  readonly root: THREE.Object3D;
  readonly hand: Hand;
  /** pose the hand; no allocation (called every frame, and again for motion blur) */
  apply(p: HandPose): void;
  /** the robot's servo rings; a human hand has none (no-op) */
  setGlow(base: number, effort: number[]): void;
  /** a named node, for the debug overlay (undefined where the model has none) */
  get(name: string): THREE.Object3D | undefined;
}

/** the robot's hands, the first human model, the second (Human 2) */
export type HandKind = 'robot' | 'human' | 'human2';
export const HAND_KINDS: readonly HandKind[] = ['robot', 'human', 'human2'];
const isKind = (v: unknown): v is HandKind => typeof v === 'string' && (HAND_KINDS as readonly string[]).includes(v);
export const HANDS_KEY = 'mechanical-pianist/hands';
/** what a visitor with no (valid) saved choice gets: Human 1 since phase 3 */
export const DEFAULT_HANDS: HandKind = 'human';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** the stored choice ('human' is the first human model); none, anything else or unreadable storage: DEFAULT_HANDS */
export function loadHandsPref(storage: Store | null): HandKind {
  try {
    const v = storage?.getItem(HANDS_KEY);
    return isKind(v) ? v : DEFAULT_HANDS;
  } catch {
    return DEFAULT_HANDS;
  }
}

export function saveHandsPref(kind: HandKind, storage: Store | null) {
  try {
    storage?.setItem(HANDS_KEY, kind);
  } catch {
    /* storage unavailable: the choice lasts for the visit */
  }
}

/** `?hands=robot|human|human2` wins and is written through; otherwise the stored choice; otherwise DEFAULT_HANDS */
export function resolveHandsPref(params: URLSearchParams, storage: Store | null): HandKind {
  const q = params.get('hands');
  if (isKind(q)) {
    saveHandsPref(q, storage);
    return q;
  }
  return loadHandsPref(storage);
}

/**
 * HH4-BUG-001: a model that failed to load and fell back is held off for the
 * rest of the session (sessionStorage), so a reload does not retry it every
 * time; the saved choice is kept, so the next session tries it again, and
 * choosing it from the Hands button retries it at once.
 */
export const HANDS_HOLD_KEY = 'mechanical-pianist/hands-failed';

type SessionStore = Pick<Storage, 'getItem' | 'setItem'>;

/** the models held off this session (unreadable or malformed: none) */
export function loadHandsHold(session: Pick<Storage, 'getItem'> | null): HandKind[] {
  try {
    const raw = JSON.parse(session?.getItem(HANDS_HOLD_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((k): k is HandKind => isKind(k) && k !== 'robot') : [];
  } catch {
    return [];
  }
}

function writeHold(kinds: HandKind[], session: SessionStore | null) {
  try {
    session?.setItem(HANDS_HOLD_KEY, JSON.stringify(kinds));
  } catch {
    /* storage unavailable: the hold lasts for this page only */
  }
}

/** hold a model off for the session (the robot is never held: it is the last fallback) */
export function holdHands(kind: HandKind, session: SessionStore | null) {
  const held = loadHandsHold(session);
  if (kind !== 'robot' && !held.includes(kind)) writeHold([...held, kind], session);
}

/** let a model be tried again (the viewer chose it) */
export function releaseHands(kind: HandKind, session: SessionStore | null) {
  const held = loadHandsHold(session);
  if (held.includes(kind)) writeHold(held.filter((k) => k !== kind), session);
}

/** what to load for `kind` given the held models: Human 2 -> Human 1 -> robot, skipping held ones */
export function heldFallback(kind: HandKind, held: readonly HandKind[]): HandKind {
  if (kind === 'human2' && held.includes('human2')) kind = 'human';
  if (kind === 'human' && held.includes('human')) kind = 'robot';
  return kind;
}

/** which human-hand assets to load: high (2048² WebP, full mesh) or low (1024² WebP, ~50% triangles) */
export type HandTier = 'high' | 'low';

/**
 * low on the low quality setting, on phones and tablets (coarse pointer) and
 * on low-end machines (navigator.deviceMemory ≤ 4 GB or ≤ 4 cores, when the
 * browser tells); `?handtier=high|low` overrides. Chosen when a model is first
 * loaded: a later automatic quality step-down does not reload it.
 */
export function handTier(o: { quality: string; coarse: boolean; deviceMemory?: number; cores?: number; param?: string | null }): HandTier {
  if (o.param === 'high' || o.param === 'low') return o.param;
  if (o.quality === 'low' || o.coarse) return 'low';
  if (o.deviceMemory !== undefined && o.deviceMemory <= 4) return 'low';
  if (o.cores !== undefined && o.cores <= 4) return 'low';
  return 'high';
}
