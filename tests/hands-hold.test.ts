// HH4-BUG-001: a hand model that fails on first load must still show its toast
// (the event fires in App.start(), before main.ts builds the UI), and a model
// that fell back is held off for the rest of the session.
import { afterEach, expect, test, vi } from 'vitest';
import { App } from '../src/app/App';
import { HANDS_HOLD_KEY, heldFallback, holdHands, loadHandsHold, releaseHands } from '../src/presentation/HandView';

const session = () => {
  const data = new Map<string, string>();
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
};

/** a bare App with only the event plumbing */
const bare = () => {
  const app = Object.create(App.prototype) as App;
  Object.assign(app, { listeners: new Set(), pending: [] });
  return app;
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('a hands-failed event emitted before anyone listens is replayed once to the first listener (after it subscribes)', async () => {
  const app = bare();
  app.emit('hands-failed-human2');
  app.emit('view'); // ordinary events are not kept
  const got: string[] = [];
  app.on((w) => got.push(w));
  expect(got).toEqual([]); // not inside on(): the UI finishes building first
  await Promise.resolve();
  expect(got).toEqual(['hands-failed-human2']);
  // replayed once only
  const later: string[] = [];
  app.on((w) => later.push(w));
  await Promise.resolve();
  expect(later).toEqual([]);
  // with a listener, events go straight through and are not kept
  app.emit('hands-failed');
  expect(got).toEqual(['hands-failed-human2', 'hands-failed']);
  expect(later).toEqual(['hands-failed']);
});

test('both fallbacks before the UI: both toasts replayed, in order', async () => {
  const app = bare();
  app.emit('hands-failed-human2');
  app.emit('hands-failed');
  const got: string[] = [];
  app.on((w) => got.push(w));
  await Promise.resolve();
  expect(got).toEqual(['hands-failed-human2', 'hands-failed']);
});

test('the start-up path: applyHands failing with no UI yet, then the UI subscribing, shows the toast', async () => {
  const app = bare();
  Object.assign(app, {
    hands: 'human2',
    view: {
      post: { quality: 'medium' },
      setHandKind: async (kind: string) => {
        if (kind === 'human2') throw new Error('blocked');
      },
    },
    invalidate: () => {},
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const ss = session();
  vi.stubGlobal('sessionStorage', ss);
  await (app as unknown as { applyHands(): Promise<void> }).applyHands();
  expect(app.hands).toBe('human');
  const got: string[] = [];
  app.on((w) => got.push(w));
  await Promise.resolve();
  expect(got).toContain('hands-failed-human2');
  // and Human 2 is held off for this session
  expect(JSON.parse(ss.data.get(HANDS_HOLD_KEY)!)).toEqual(['human2']);
});

test('both failing holds both off; the robot is never held', async () => {
  const app = bare();
  Object.assign(app, {
    hands: 'human2',
    view: {
      post: { quality: 'medium' },
      setHandKind: async (kind: string) => {
        if (kind !== 'robot') throw new Error('blocked');
      },
    },
    invalidate: () => {},
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const ss = session();
  vi.stubGlobal('sessionStorage', ss);
  await (app as unknown as { applyHands(): Promise<void> }).applyHands();
  expect(app.hands).toBe('robot');
  expect(loadHandsHold(ss)).toEqual(['human2', 'human']);
});

test('held models are skipped on reload (Human 2 -> Human 1 -> robot); choosing one releases it', () => {
  expect(heldFallback('human2', [])).toBe('human2');
  expect(heldFallback('human2', ['human2'])).toBe('human');
  expect(heldFallback('human2', ['human2', 'human'])).toBe('robot');
  expect(heldFallback('human', ['human2'])).toBe('human');
  expect(heldFallback('human', ['human'])).toBe('robot');
  expect(heldFallback('robot', ['human', 'human2'])).toBe('robot');
  const ss = session();
  holdHands('human2', ss);
  holdHands('human2', ss);
  holdHands('robot', ss);
  expect(loadHandsHold(ss)).toEqual(['human2']);
  releaseHands('human2', ss);
  expect(loadHandsHold(ss)).toEqual([]);
  // unreadable or malformed: nothing held; no storage: no throw
  expect(loadHandsHold({ getItem: () => '{bad' })).toEqual([]);
  expect(loadHandsHold({ getItem: () => '["robot","x","human"]' })).toEqual(['human']);
  expect(loadHandsHold({ getItem: () => { throw new Error('denied'); } })).toEqual([]);
  expect(() => holdHands('human', null)).not.toThrow();
  expect(() => holdHands('human', { getItem: () => null, setItem: () => { throw new Error('quota'); } })).not.toThrow();
});
