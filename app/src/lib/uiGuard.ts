// Animations run outside of React, on the thread that draws. An error there (a value a view can't take, a view that just went
// away) isn't caught by anything on iOS, so it closes the whole app. Here it costs one frame of that one animation, and what
// went wrong is written down on the phone, so the cause can be fixed (`pocket.uiErrors` in the app's storage; it's sent nowhere).
//
// Loaded first (index.js): Reanimated keeps the `requestAnimationFrame` it finds when its first animated style is made.
import { runOnUISync, scheduleOnRN } from 'react-native-worklets';

import { kv } from './storage';

type UiError = { at: string; where: string; error: string; times: number };
type Ui = {
  requestAnimationFrame: (f: (t: number) => void) => number;
  queueMicrotask: (f: () => void) => void;
  _updateProps?: (operations: unknown) => void;
  _maybeFlushUIUpdatesQueue?: () => void;
  __caught?: (where: string, error: unknown) => void;
};

const KEY = 'pocket.uiErrors';
const KEEP = 40;
let writing: Promise<void> = Promise.resolve();

function write(where: string, error: string, times: number) {
  console.warn(`An animation went wrong (${where}): ${error}`);
  writing = writing
    .then(async () => {
      const list = (await kv.get<UiError[]>(KEY)) ?? [];
      await kv.set(KEY, [...list, { at: new Date().toISOString(), where, error, times }].slice(-KEEP));
    })
    .catch(() => {});
}

runOnUISync(() => {
  'worklet';
  const ui = globalThis as unknown as Ui;
  // The same error can come 120 times a second: it's written down the 1st, 10th, 100th… time.
  const seen: Record<string, number> = {};
  ui.__caught = (where, error) => {
    const e = error as { message?: string; stack?: string } | null | undefined;
    const text = `${e?.message ?? String(error)}\n${e?.stack ?? ''}`.slice(0, 1200);
    const n = (seen[text] ?? 0) + 1;
    seen[text] = n;
    if (n === 1 || n === 10 || n === 100 || n % 1000 === 0) scheduleOnRN(write, where, text, n);
  };
  const frame = ui.requestAnimationFrame;
  ui.requestAnimationFrame = (f) =>
    frame((t) => {
      try {
        f(t);
      } catch (e) {
        ui.__caught!('frame', e);
      }
    });
  const micro = ui.queueMicrotask;
  ui.queueMicrotask = (f) =>
    micro(() => {
      try {
        f();
      } catch (e) {
        ui.__caught!('microtask', e);
      }
    });
});

/**
 * The two calls that hand new styles to the views (called once Reanimated has put them there). They get their own guard: an
 * error halfway would leave Reanimated waiting for an update that never ends, and nothing would move anymore.
 */
export function guardUpdates() {
  runOnUISync(() => {
    'worklet';
    const ui = globalThis as unknown as Ui;
    const update = ui._updateProps;
    if (update) {
      ui._updateProps = (operations) => {
        try {
          update(operations);
        } catch (e) {
          ui.__caught!('styles', e);
        }
      };
    }
    const flush = ui._maybeFlushUIUpdatesQueue;
    if (flush) {
      ui._maybeFlushUIUpdatesQueue = () => {
        try {
          flush();
        } catch (e) {
          ui.__caught!('views', e);
        }
      };
    }
  });
}
