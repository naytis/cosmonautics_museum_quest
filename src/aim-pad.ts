const turnLimit = 75;
const tiltLimit = 50;

export function bindAimPad(pad: HTMLDivElement, values: HTMLOutputElement, onAim: (turn: number, tilt: number) => void) {
  let turn = 0;
  let tilt = 0;
  let pointer: number | null = null;
  let enabled = false;
  const clamp = (value: number, limit: number) => Math.round(Math.max(-limit, Math.min(limit, value)));

  function set(nextTurn: number, nextTilt: number) {
    turn = clamp(nextTurn, turnLimit);
    tilt = clamp(nextTilt, tiltLimit);
    pad.style.setProperty('--aim-x', `${50 + 50 * turn / turnLimit}%`);
    pad.style.setProperty('--aim-y', `${50 - 50 * tilt / tiltLimit}%`);
    values.value = `Поворот ${turn}° · Наклон ${tilt}°`;
    onAim(turn, tilt);
  }

  function move(event: PointerEvent) {
    const bounds = pad.getBoundingClientRect();
    set((2 * (event.clientX - bounds.left) / bounds.width - 1) * turnLimit,
      (1 - 2 * (event.clientY - bounds.top) / bounds.height) * tiltLimit);
  }

  pad.addEventListener('pointerdown', event => {
    if (!enabled || pointer !== null || event.button !== 0) return;
    pointer = event.pointerId;
    pad.setPointerCapture(pointer);
    move(event);
  });
  pad.addEventListener('pointermove', event => {
    if (enabled && event.pointerId === pointer) move(event);
  });
  pad.addEventListener('lostpointercapture', event => {
    if (event.pointerId === pointer) pointer = null;
  });
  pad.addEventListener('keydown', event => {
    if (!enabled) return;
    const step = event.shiftKey ? 10 : 2;
    switch (event.key) {
      case 'ArrowLeft': set(turn - step, tilt); break;
      case 'ArrowRight': set(turn + step, tilt); break;
      case 'ArrowUp': set(turn, tilt + step); break;
      case 'ArrowDown': set(turn, tilt - step); break;
      case 'Home': set(0, 0); break;
      default: return;
    }
    event.preventDefault();
  });

  return {
    setEnabled(value: boolean) {
      enabled = value;
      pad.tabIndex = value ? 0 : -1;
      pad.setAttribute('aria-disabled', String(!value));
      if (!value && pointer !== null) {
        if (pad.hasPointerCapture(pointer)) pad.releasePointerCapture(pointer);
        pointer = null;
      }
    },
    reset() { set(0, 0); },
  };
}
