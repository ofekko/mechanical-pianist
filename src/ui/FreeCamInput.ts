// The viewer's hands on the free camera: the mouse, a touch screen and the
// keyboard, gathered between frames and handed over once per frame as a
// FreeInput. Active only while the free camera is on screen. Keys are matched
// by their physical position (KeyboardEvent.code), so W A S D fly on any
// layout (a Hebrew keyboard included). Held keys are let go on keyup, when the
// window loses focus and when the tab is hidden, so flight never sticks.
// (Not while playing live in v1: there the keyboard is the piano.)
import { DOLLY_STEP, type FreeInput } from '../presentation/FreeCamera';

const DEG = Math.PI / 180;
/** look, per pixel dragged (Designer, addendum A7) */
export const LOOK_MOUSE = 0.2 * DEG;
export const LOOK_TOUCH = 0.25 * DEG;
/** pan, metres per pixel dragged */
export const PAN_PER_PX = 0.0015;
/** a pinch "notch": this many pixels of spread is one DOLLY_STEP */
const PINCH_NOTCH_PX = 40;

/** physical keys that fly: [axis, sign] (x right, y up, z forward) */
export const FLY_KEYS: Record<string, ['x' | 'y' | 'z', 1 | -1]> = {
  KeyW: ['z', 1],
  KeyS: ['z', -1],
  KeyA: ['x', -1],
  KeyD: ['x', 1],
  KeyQ: ['y', -1],
  KeyE: ['y', 1],
};

export type FreeKeyAction = 'fly' | 'reset' | 'exit' | 'narrow' | 'widen' | 'shift' | null;

/** physical keys that enter or leave free mode (F, 5) */
export const FREE_TOGGLE_CODES = new Set(['KeyF', 'Digit5', 'Numpad5']);

/** a held F or 5 auto-repeats: those keydowns must not toggle, or the view flickers */
export function isFreeToggleRepeat(e: { code: string; repeat: boolean }): boolean {
  return e.repeat && FREE_TOGGLE_CODES.has(e.code);
}

/** what a physical key (KeyboardEvent.code) does in free mode */
export function freeKeyAction(code: string): FreeKeyAction {
  if (code in FLY_KEYS) return 'fly';
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'shift';
  if (code === 'KeyR') return 'reset';
  if (code === 'KeyF') return 'exit';
  if (code === 'Minus' || code === 'NumpadSubtract') return 'narrow';
  if (code === 'Equal' || code === 'NumpadAdd') return 'widen';
  return null;
}

/** a pointer on the canvas: where it was last, and what its drag does */
interface Ptr {
  x: number;
  y: number;
  touch: boolean;
  pan: boolean;
}

export class FreeCamInput {
  /** the free camera is on screen (set by the app) */
  active = false;
  /** any camera input arrived (the entry toast goes away) */
  onInput: (() => void) | null = null;
  /** the app should draw a frame (input arrived while paused) */
  onWake: (() => void) | null = null;
  private held = new Set<string>();
  /** fly keys still physically down after free mode ended: swallow until keyup */
  private suppressed = new Set<string>();
  private shift = false;
  private yaw = 0;
  private pitch = 0;
  private panX = 0;
  private panY = 0;
  private dolly = 0;
  private ptrs = new Map<number, Ptr>();
  /** two fingers: their last centre and spread */
  private pair: { cx: number; cy: number; spread: number } | null = null;

  /**
   * A key went down while the free camera is on screen. Returns what it does
   * (null: not a free-camera key; the caller lets the usual shortcuts have it).
   * Fly and Shift keys are held here; reset, exit and the lens are the caller's.
   */
  keyDown(code: string, shiftKey: boolean): FreeKeyAction {
    if (!this.active) return null;
    const a = freeKeyAction(code);
    if (!a) return null;
    this.shift = shiftKey || a === 'shift';
    if (a === 'fly') this.held.add(code);
    this.input();
    return a;
  }

  keyUp(code: string, shiftKey = false) {
    this.held.delete(code);
    this.suppressed.delete(code);
    if (code === 'ShiftLeft' || code === 'ShiftRight') this.shift = false;
    else this.shift = shiftKey && this.shift;
  }

  /** let go of everything held: keys and drags (focus lost, tab hidden, mode left). Keys waiting for keyup stay suppressed. */
  releaseAll() {
    this.held.clear();
    this.shift = false;
    this.ptrs.clear();
    this.pair = null;
  }

  /**
   * Free mode is ending with keys still down: remember them and let go of the flight.
   * Auto-repeat of A, D or S must not fire the drawer, debug or style shortcut until that key is released.
   */
  suppressHeld() {
    for (const c of this.held) this.suppressed.add(c);
    this.releaseAll();
  }

  isSuppressed(code: string) {
    return this.suppressed.has(code);
  }

  /** keys held now (for tests) */
  get heldKeys(): string[] {
    return [...this.held];
  }

  /** keys waiting for keyup (for tests) */
  get suppressedKeys(): string[] {
    return [...this.suppressed];
  }

  /** this frame's input; the drags and notches gathered since the last call are used up */
  consume(): FreeInput {
    const move = { x: 0, y: 0, z: 0 };
    for (const code of this.held) {
      const [axis, sign] = FLY_KEYS[code];
      move[axis] += sign;
    }
    const out: FreeInput = { yaw: this.yaw, pitch: this.pitch, move, fast: this.shift, panX: this.panX, panY: this.panY, dolly: this.dolly };
    this.yaw = this.pitch = this.panX = this.panY = this.dolly = 0;
    return out;
  }

  // ------------------------------------------------------------- pointer, wheel (DOM)
  /** listen on the canvas (pointer, wheel) and the window (keyup, focus, visibility) */
  attach(canvas: HTMLElement) {
    canvas.addEventListener('pointerdown', (e) => this.down(e, canvas));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    const up = (e: PointerEvent) => this.up(e);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('lostpointercapture', up);
    canvas.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    canvas.addEventListener('contextmenu', (e) => {
      if (this.active) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keyUp(e.code, e.shiftKey));
    window.addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') this.releaseAll();
    });
  }

  private down(e: PointerEvent, canvas: HTMLElement) {
    if (!this.active) return;
    const touch = e.pointerType === 'touch';
    // mouse: left looks, right (or Shift + left) pans; the middle button is left alone
    if (!touch && e.button !== 0 && e.button !== 2) return;
    e.preventDefault();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic events have no capture */
    }
    this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, touch, pan: !touch && (e.button === 2 || e.shiftKey) });
    this.pair = this.touches().length === 2 ? this.pairOf() : null;
    this.input();
  }

  private move(e: PointerEvent) {
    const p = this.ptrs.get(e.pointerId);
    if (!p || !this.active) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (p.touch) {
      const n = this.touches().length;
      if (n === 1) this.look(dx, dy, LOOK_TOUCH);
      else if (n === 2 && this.pair) {
        // two fingers: the centre pans (grabbing the room), the spread dollies
        const q = this.pairOf();
        this.panBy(q.cx - this.pair.cx, q.cy - this.pair.cy);
        this.dolly += ((q.spread - this.pair.spread) / PINCH_NOTCH_PX) * DOLLY_STEP;
        this.pair = q;
      }
    } else if (p.pan) this.panBy(dx, dy);
    else this.look(dx, dy, LOOK_MOUSE);
    this.input();
  }

  private up(e: PointerEvent) {
    if (!this.ptrs.delete(e.pointerId)) return;
    // a finger lifted from a pair: the one left looks on from where it is, with no jump
    this.pair = this.touches().length === 2 ? this.pairOf() : null;
  }

  private wheel(e: WheelEvent) {
    if (!this.active) return;
    e.preventDefault();
    // pixels, lines or pages to notches (a mouse wheel's notch is about 100 px)
    const notches = e.deltaMode === 1 ? e.deltaY / 3 : e.deltaMode === 2 ? e.deltaY * 3 : e.deltaY / 100;
    this.dolly += -notches * DOLLY_STEP;
    this.input();
  }

  /** look follows the drag: right turns right, up looks up */
  private look(dx: number, dy: number, perPx: number) {
    this.yaw += dx * perPx;
    this.pitch -= dy * perPx;
  }

  /** pan grabs the room: it follows the drag across the screen */
  private panBy(dx: number, dy: number) {
    this.panX -= dx * PAN_PER_PX;
    this.panY += dy * PAN_PER_PX;
  }

  private touches() {
    return [...this.ptrs.values()].filter((p) => p.touch);
  }

  private pairOf() {
    const [a, b] = this.touches();
    return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, spread: Math.hypot(a.x - b.x, a.y - b.y) };
  }

  private input() {
    this.onInput?.();
    this.onWake?.();
  }
}
