import { afterEach, expect, test, vi } from 'vitest';
import { App } from '../src/app/App';

/** the fallback chain of App's private applyHands() on a bare app: the view's setHandKind fails for `fails` */
async function fallback(wanted: 'robot' | 'human' | 'human2', fails: string[]) {
  const app = Object.create(App.prototype) as App;
  const events: string[] = [];
  const calls: string[] = [];
  Object.assign(app, {
    hands: wanted,
    view: {
      post: { quality: 'medium' },
      setHandKind: async (kind: string) => {
        calls.push(kind);
        if (fails.includes(kind)) throw new Error(`${kind} unavailable`);
      },
    },
    invalidate: () => {},
    emit: (e: string) => events.push(e),
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await (app as unknown as { applyHands(): Promise<void> }).applyHands();
  return { hands: app.hands, calls, events };
}

afterEach(() => vi.restoreAllMocks());

test('Human 2 that fails to load falls back to Human 1, with its toast', async () => {
  expect(await fallback('human2', ['human2'])).toEqual({ hands: 'human', calls: ['human2', 'human'], events: ['hands-failed-human2', 'view'] });
});

test('Human 2 and Human 1 both failing fall back to the robot', async () => {
  expect(await fallback('human2', ['human2', 'human'])).toEqual({ hands: 'robot', calls: ['human2', 'human', 'robot'], events: ['hands-failed', 'view'] });
});

test('Human 1 that fails to load falls back to the robot (unchanged)', async () => {
  expect(await fallback('human', ['human'])).toEqual({ hands: 'robot', calls: ['human', 'robot'], events: ['hands-failed', 'view'] });
});
