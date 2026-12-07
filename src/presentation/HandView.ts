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

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** the stored choice ('human' is still the first human model); anything else (or unreadable storage) robot */
export function loadHandsPref(storage: Store | null): HandKind {
  try {
    const v = storage?.getItem(HANDS_KEY);
    return isKind(v) ? v : 'robot';
  } catch {
    return 'robot';
  }
}

export function saveHandsPref(kind: HandKind, storage: Store | null) {
  try {
    storage?.setItem(HANDS_KEY, kind);
  } catch {
    /* storage unavailable: the choice lasts for the visit */
  }
}

/** `?hands=robot|human|human2` wins and is written through; otherwise the stored choice; otherwise robot */
export function resolveHandsPref(params: URLSearchParams, storage: Store | null): HandKind {
  const q = params.get('hands');
  if (isKind(q)) {
    saveHandsPref(q, storage);
    return q;
  }
  return loadHandsPref(storage);
}
