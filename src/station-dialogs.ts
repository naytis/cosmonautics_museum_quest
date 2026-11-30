import { stations, type StationId } from './mission';
import type { mountCapsule, mountStarMap } from './exhibits';

type ExhibitId = Exclude<StationId, 'satellite'>;

const stationContent = {
  capsule: {
    number: 2,
    description: 'Открой разрез и найди слой, который защищает капсулу при входе в атмосферу.',
    controls: `
      <button type="button" data-section disabled>Показать разрез</button>
      <fieldset class="capsule-options" data-options hidden>
        <legend>Какой слой принимает основной нагрев?</legend>
        <button type="button" data-layer="shell">Корпус</button>
        <button type="button" data-layer="insulation">Изоляция</button>
        <button type="button" data-layer="shield">Теплозащитный экран</button>
      </fieldset>`,
  },
  'star-map': {
    number: 3,
    description: 'Вращай звёздное скопление мышью, пальцем или стрелками. Совмести четыре звезды с метками той же формы и ненадолго удержи их в этом положении.',
    controls: `
      <div class="sim-controls">
        <output data-matches>Совпало 0 из 4</output>
        <button type="button" data-reset-view disabled>Вернуть звёзды в исходное положение</button>
      </div>`,
  },
};

export function exhibitDialog(id: ExhibitId) {
  const station = stations.find(item => item.id === id)!;
  const { number, description, controls } = stationContent[id];
  const viewAttributes = id === 'star-map'
    ? 'tabindex="0" role="group" aria-label="Вращение звёздного скопления" aria-describedby="star-map-help"'
    : '';
  return `
    <dialog class="dialog sim-dialog" id="${id}-dialog" aria-labelledby="${id}-title">
      <div class="dialog-header">
        <div><p class="station-label">Станция ${number} · 3D-демо без камеры</p><h2 id="${id}-title">${station.name}</h2></div>
        <button type="button" aria-label="Закрыть станцию" data-close>Закрыть</button>
      </div>
      <div class="sim-viewport ${id === 'star-map' ? 'orbit-view' : ''}" data-viewport ${viewAttributes}>
        <p class="sim-loader" data-loader role="status">Загружаем модель…</p>
      </div>
      <p class="sim-instructions" id="${id}-help">${description}</p>
      ${controls}
      <p data-feedback role="status" hidden></p>
      <div class="clue" data-clue hidden role="status">
        <strong>${station.result}</strong>
        <button type="button" data-show-evidence>Открыть журнал</button>
      </div>
    </dialog>`;
}

function bindRotation(viewport: HTMLElement, move: (dx: number, dy: number) => void, reset: () => void) {
  let drag: { id: number; x: number; y: number } | undefined;
  viewport.addEventListener('pointerdown', event => {
    if (drag || event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    viewport.setPointerCapture(event.pointerId);
  });
  viewport.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    move(-(event.clientX - drag.x) * .007, (event.clientY - drag.y) * .007);
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  viewport.addEventListener('lostpointercapture', () => { drag = undefined; });
  viewport.addEventListener('keydown', event => {
    const step = event.shiftKey ? .16 : .04;
    switch (event.key) {
      case 'ArrowLeft': move(-step, 0); break;
      case 'ArrowRight': move(step, 0); break;
      case 'ArrowUp': move(0, step); break;
      case 'ArrowDown': move(0, -step); break;
      case 'Home': reset(); break;
      default: return;
    }
    event.preventDefault();
  });
}

export function bindExhibitDialog(id: ExhibitId, onClue: (id: ExhibitId) => void, openJournal: () => void) {
  const dialog = document.querySelector<HTMLDialogElement>(`#${id}-dialog`)!;
  const viewport = dialog.querySelector<HTMLDivElement>('[data-viewport]')!;
  const loader = dialog.querySelector<HTMLParagraphElement>('[data-loader]')!;
  const feedback = dialog.querySelector<HTMLParagraphElement>('[data-feedback]')!;
  const clue = dialog.querySelector<HTMLDivElement>('[data-clue]')!;
  let session: AbortController | undefined;
  let capsule: Awaited<ReturnType<typeof mountCapsule>> | undefined;
  let chart: Awaited<ReturnType<typeof mountStarMap>> | undefined;
  const section = dialog.querySelector<HTMLButtonElement>('[data-section]');
  const options = dialog.querySelector<HTMLFieldSetElement>('[data-options]');
  const matches = dialog.querySelector<HTMLOutputElement>('[data-matches]');
  const reset = dialog.querySelector<HTMLButtonElement>('[data-reset-view]');

  function report(message: string) {
    feedback.hidden = false;
    feedback.textContent = message;
  }

  function finish() {
    onClue(id);
    report('Улика добавлена в бортовой журнал.');
    clue.hidden = false;
  }

  function endSession() {
    session?.abort();
    session = undefined;
    capsule = undefined;
    chart = undefined;
  }

  function close() {
    endSession();
    dialog.close();
  }

  if (section && options) {
    section.addEventListener('click', () => {
      section.disabled = true;
      capsule?.showSection();
    });
    for (const button of options.querySelectorAll<HTMLButtonElement>('[data-layer]')) {
      button.addEventListener('click', () => {
        switch (button.dataset.layer) {
          case 'shell':
            report('Корпус придаёт капсуле форму. Ищи наружный слой у основания.');
            return;
          case 'insulation':
            report('Изоляция замедляет передачу тепла внутрь. Какой наружный слой нагревается первым?');
            return;
          case 'shield':
            options.disabled = true;
            report('Верно. Капсула собирается перед спуском.');
            capsule?.startDescent();
        }
      });
    }
  }
  if (reset) {
    reset.addEventListener('click', () => chart?.reset());
    bindRotation(viewport, (x, y) => chart?.rotate(x, y), () => chart?.reset());
  }
  dialog.querySelector('[data-close]')!.addEventListener('click', close);
  dialog.addEventListener('click', event => { if (event.target === dialog) close(); });
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener('close', () => { if (!dialog.open) endSession(); });
  dialog.querySelector('[data-show-evidence]')!.addEventListener('click', () => {
    close();
    openJournal();
  });

  return async function open() {
    if (dialog.open) return;
    endSession();
    const attempt = new AbortController();
    session = attempt;
    loader.hidden = false;
    loader.textContent = 'Загружаем модель…';
    feedback.hidden = true;
    clue.hidden = true;
    if (section) section.disabled = true;
    if (options) { options.hidden = true; options.disabled = false; }
    if (reset) reset.disabled = true;
    if (matches) matches.value = 'Совпало 0 из 4';
    dialog.showModal();
    try {
      const exhibits = await import('./exhibits');
      attempt.signal.throwIfAborted();
      if (section && options) {
        const mounted = await exhibits.mountCapsule(viewport, attempt.signal, {
          sectionReady() { options.hidden = false; },
          descentStarted() { report('Капсула входит в атмосферу.'); },
          parachuteOpened() { report('Парашют раскрыт. Капсула снижается.'); },
          touchedDown() { report('Капсула коснулась поверхности.'); },
          landed: finish,
        });
        attempt.signal.throwIfAborted();
        capsule = mounted;
        section.disabled = false;
      }
      if (matches && reset) {
        const mounted = await exhibits.mountStarMap(viewport, attempt.signal, {
          matched(count) { matches.value = `Совпало ${count} из 4`; },
          revealStarted() {
            reset.disabled = true;
            report('Все звёзды совмещены. Определяем курс.');
          },
          revealed: finish,
        });
        attempt.signal.throwIfAborted();
        chart = mounted;
        reset.disabled = false;
      }
      loader.hidden = true;
    } catch (error) {
      if (attempt.signal.aborted) return;
      console.error(error);
      loader.textContent = 'Не удалось запустить 3D. Закрой станцию и попробуй открыть её снова.';
    }
  };
}
