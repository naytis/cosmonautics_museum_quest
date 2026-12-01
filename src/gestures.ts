import type { TouchPoint } from './ar-view';

type Gesture = {
  move?: (dx: number, dy: number) => void;
  end?: (dx: number, dy: number, dragged: boolean) => void;
};

export function bindGestures(
  view: HTMLElement, signal: AbortSignal,
  begin: (point: TouchPoint) => Gesture | undefined,
  zoom: (factor: number) => void,
) {
  const pointers = new Map<number, TouchPoint>();
  let single: { id: number; from: TouchPoint; dragged: boolean; gesture: Gesture } | undefined;
  let pinchDistance = 0;
  const point = (event: PointerEvent) => ({ x: event.clientX, y: event.clientY });
  function separation() {
    const [a, b] = pointers.values();
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }
  view.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointers.size >= 2) return;
    const start = point(event);
    pointers.set(event.pointerId, start);
    view.setPointerCapture(event.pointerId);
    if (pointers.size === 2) {
      single = undefined;
      pinchDistance = separation();
      return;
    }
    const gesture = begin(start);
    if (gesture) single = { id: event.pointerId, from: start, dragged: false, gesture };
  }, { signal });
  view.addEventListener('pointermove', event => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    const next = point(event);
    pointers.set(event.pointerId, next);
    if (pointers.size === 2) {
      const distance = separation();
      if (pinchDistance > 4 && distance > 4) zoom(distance / pinchDistance);
      pinchDistance = distance;
      return;
    }
    if (!single || single.id !== event.pointerId) return;
    const totalX = next.x - single.from.x;
    const totalY = next.y - single.from.y;
    if (single.dragged) {
      single.gesture.move?.(next.x - previous.x, next.y - previous.y);
    } else if (Math.hypot(totalX, totalY) >= 9) {
      single.dragged = true;
      single.gesture.move?.(totalX, totalY);
    }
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
    if (pointers.size < 2) pinchDistance = 0;
  }
  view.addEventListener('pointerup', event => release(event, true), { signal });
  view.addEventListener('pointercancel', event => release(event, false), { signal });
  view.addEventListener('lostpointercapture', event => release(event, false), { signal });

  return () => {
    const captured = [...pointers.keys()];
    pointers.clear();
    single = undefined;
    pinchDistance = 0;
    for (const id of captured) {
      if (view.hasPointerCapture(id)) view.releasePointerCapture(id);
    }
  };
}
