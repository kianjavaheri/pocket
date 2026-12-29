// Browser: follows one finger along one direction, from where it went down.
interface Follow {
  start: () => void;
  move: (by: number) => void;
  end: (by: number, /** px per second */ velocity: number, canceled: boolean) => void;
}

/** The finger something follows already: what else was waiting for it lets go. */
let taken: number | null = null;

/** `way`: only down or right (1), only up or left (-1), or either (0). A tap, or a swipe the other direction, is left alone. */
function follow(e: PointerEvent, axis: 'x' | 'y', way: 1 | -1 | 0, to: Follow) {
  if (!e.isPrimary || e.button !== 0) return;
  const { pointerId: id, clientX: x0, clientY: y0 } = e;
  const place = (ev: PointerEvent) => (axis === 'x' ? ev.clientX : ev.clientY);
  let from: number | null = null;
  let recent = [{ at: place(e), t: e.timeStamp }];
  taken = null;
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    recent = [...recent.filter((p) => ev.timeStamp - p.t < 90), { at: place(ev), t: ev.timeStamp }];
    if (from === null) {
      if (taken === id) return stop();
      const [dx, dy] = [ev.clientX - x0, ev.clientY - y0];
      const [along, across] = axis === 'x' ? [dx, Math.abs(dy)] : [dy, Math.abs(dx)];
      const went = way ? along * way : Math.abs(along);
      if (across > 18 && across > went) return stop();
      if (went < 8 || (axis === 'x' && went < across * 1.2)) return;
      from = place(ev);
      taken = id;
      to.start();
    }
    to.move(place(ev) - from);
  };
  const stop = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
  };
  const finish = (ev: PointerEvent, canceled: boolean) => {
    if (ev.pointerId !== id) return;
    stop();
    if (from === null) return;
    const first = recent[0]!;
    // Held still before letting go: no speed left.
    const speed = ev.timeStamp - recent.at(-1)!.t > 90 ? 0 : ((place(ev) - first.at) / Math.max(1, ev.timeStamp - first.t)) * 1000;
    to.end(place(ev) - from, canceled ? 0 : speed, canceled);
  };
  const up = (ev: PointerEvent) => finish(ev, false);
  const cancel = (ev: PointerEvent) => finish(ev, true);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
}

/** Up (`way` -1) or down (1). */
export const followFinger = (e: PointerEvent, way: 1 | -1, to: Follow) => follow(e, 'y', way, to);

/** Left and right, or only one of them. */
export const followSideways = (e: PointerEvent, to: Follow, way: 1 | -1 | 0 = 0) =>
  follow(e, 'x', way, {
    ...to,
    end(...how) {
      // It ends on what it began on, which mustn't count as pressing that.
      const drop = (ev: Event) => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      window.addEventListener('click', drop, true);
      setTimeout(() => window.removeEventListener('click', drop, true), 60);
      to.end(...how);
    },
  });
