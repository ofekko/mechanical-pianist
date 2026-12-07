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

export type HandKind = 'robot' | 'human';
export const HANDS_KEY = 'mechanical-pianist/hands';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** the stored choice: 'human' or 'robot'; anything else (or unreadable storage) robot */
export function loadHandsPref(storage: Store | null): HandKind {
  try {
    return storage?.getItem(HANDS_KEY) === 'human' ? 'human' : 'robot';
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

/** `?hands=human|robot` wins and is written through; otherwise the stored choice; otherwise robot */
export function resolveHandsPref(params: URLSearchParams, storage: Store | null): HandKind {
  const q = params.get('hands');
  if (q === 'human' || q === 'robot') {
    saveHandsPref(q, storage);
    return q;
  }
  return loadHandsPref(storage);
}
