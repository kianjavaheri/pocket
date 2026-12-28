/**
 * Browser: follows one finger that moves up (`way` -1) or down (1), from where it went down. A tap, or a
 * swipe sideways, is left alone.
 */
export function followFinger(e: PointerEvent, way: 1 | -1, to: { start: () => void; move: (dy: number) => void; end: (dy: number, /** px per second */ velocity: number, canceled: boolean) => void }) {
  if (!e.isPrimary || e.button !== 0) return;
  const { pointerId: id, clientX: x0, clientY: y0 } = e;
  let from: number | null = null;
  let recent = [{ y: y0, t: e.timeStamp }];
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    recent = [...recent.filter((p) => ev.timeStamp - p.t < 90), { y: ev.clientY, t: ev.timeStamp }];
    if (from === null) {
      const [dx, dy] = [Math.abs(ev.clientX - x0), (ev.clientY - y0) * way];
      if (dx > 18 && dx > dy) return stop();
      if (dy < 8) return;
      from = ev.clientY;
      to.start();
    }
    to.move(ev.clientY - from);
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
    const speed = ev.timeStamp - recent.at(-1)!.t > 90 ? 0 : ((ev.clientY - first.y) / Math.max(1, ev.timeStamp - first.t)) * 1000;
    to.end(ev.clientY - from, canceled ? 0 : speed, canceled);
  };
  const up = (ev: PointerEvent) => finish(ev, false);
  const cancel = (ev: PointerEvent) => finish(ev, true);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
}
