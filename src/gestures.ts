import type { TouchPoint } from './ar-view';

type Gesture = {
  move?: (dx: number, dy: number) => void;
  end?: (dx: number, dy: number, dragged: boolean) => void;
};

export function bindGestures(
  view: HTMLElement, signal: AbortSignal,
  begin: (point: TouchPoint) => Gesture | undefined,
) {
  const pointers = new Set<number>();
  let single: { id: number; from: TouchPoint; last: TouchPoint; dragged: boolean; gesture: Gesture } | undefined;
  const point = (event: PointerEvent) => ({ x: event.clientX, y: event.clientY });
  view.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    const start = point(event);
    pointers.add(event.pointerId);
    view.setPointerCapture(event.pointerId);
    if (pointers.size > 1) {
      single = undefined;
      return;
    }
    const gesture = begin(start);
    if (gesture) single = { id: event.pointerId, from: start, last: start, dragged: false, gesture };
  }, { signal });
  view.addEventListener('pointermove', event => {
    if (!single || single.id !== event.pointerId) return;
    const next = point(event);
    const totalX = next.x - single.from.x;
    const totalY = next.y - single.from.y;
    if (single.dragged) {
      single.gesture.move?.(next.x - single.last.x, next.y - single.last.y);
    } else if (Math.hypot(totalX, totalY) >= 9) {
      single.dragged = true;
      single.gesture.move?.(totalX, totalY);
    }
    single.last = next;
  }, { signal });
  function release(event: PointerEvent, done: boolean) {
    if (single?.id === event.pointerId) {
      const current = single;
      single = undefined;
      const dx = event.clientX - current.from.x;
      const dy = event.clientY - current.from.y;
      if (done) current.gesture.end?.(dx, dy, current.dragged || Math.hypot(dx, dy) >= 9);
    }
    pointers.delete(event.pointerId);
  }
  view.addEventListener('pointerup', event => release(event, true), { signal });
  view.addEventListener('pointercancel', event => release(event, false), { signal });
  view.addEventListener('lostpointercapture', event => release(event, false), { signal });

  return () => {
    const captured = [...pointers];
    pointers.clear();
    single = undefined;
    for (const id of captured) {
      if (view.hasPointerCapture(id)) view.releasePointerCapture(id);
    }
  };
}
