import { bindAimPad } from './aim-pad';
import type { ArSession } from './ar-view';
import { stations, type StationId } from './mission';
import type { mountCapsule, mountStarMap } from './exhibits';
import type { SatelliteControls } from './satellite';

const instructions = {
  satellite: 'Раскрой оба крыла, затем направь панели на Солнце.',
  capsule: 'Открой разрез и выбери слой, который защищает капсулу при входе в атмосферу.',
  'star-map': 'Держи телефон перед наклонённой табличкой. Вращай скопление пальцем, пока четыре звезды не совпадут с метками.',
};

const controls = {
  satellite: `
    <div class="sim-controls">
      <button type="button" data-wing="left">Раскрыть левое крыло</button>
      <button type="button" data-wing="right">Раскрыть правое крыло</button>
    </div>
    <div class="aim-control">
      <div class="aim-caption"><span id="aim-title">Наведение панелей</span><output data-angle>Поворот 0° · Наклон 0°</output></div>
      <div class="aim-pad" data-aim tabindex="-1" role="group" aria-labelledby="aim-title"
        aria-describedby="aim-help" aria-disabled="true"><span class="aim-point" aria-hidden="true"></span></div>
      <p class="aim-help" id="aim-help">Перемещай точку, чтобы повернуть и наклонить панели.</p>
    </div>
    <div class="charge">
      <label for="charge-progress">Заряд приёмника</label>
      <progress id="charge-progress" max="100" value="0"></progress>
      <output data-percent>0%</output>
    </div>`,
  capsule: `
    <button type="button" data-section>Показать разрез</button>
    <fieldset class="capsule-options" data-options hidden>
      <legend>Какой слой принимает основной нагрев?</legend>
      <button type="button" data-layer="shell">Корпус</button>
      <button type="button" data-layer="insulation">Изоляция</button>
      <button type="button" data-layer="shield">Теплозащитный экран</button>
    </fieldset>`,
  'star-map': `
    <div class="sim-controls">
      <output data-matches>Совпало 0 из 4</output>
      <button type="button" data-reset>Вернуть звёзды в исходное положение</button>
    </div>`,
};

function bindRotation(
  viewport: HTMLElement, signal: AbortSignal,
  move: (dx: number, dy: number) => void, reset: () => void,
) {
  let drag: { id: number; x: number; y: number } | undefined;
  viewport.addEventListener('pointerdown', event => {
    if (!viewport.classList.contains('orbit-view') || drag || event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    viewport.setPointerCapture(event.pointerId);
  }, { signal });
  viewport.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    move(-(event.clientX - drag.x) * .007, (event.clientY - drag.y) * .007);
    drag.x = event.clientX;
    drag.y = event.clientY;
  }, { signal });
  viewport.addEventListener('lostpointercapture', () => { drag = undefined; }, { signal });
  viewport.addEventListener('keydown', event => {
    if (!viewport.classList.contains('orbit-view')) return;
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
  }, { signal });
}

export function bindStations(
  host: HTMLElement, viewport: HTMLElement, ar: ArSession, signal: AbortSignal,
  onClue: (id: StationId) => void,
) {
  host.innerHTML = stations.map(({ id, name, result }) => `
    <section data-panel="${id}" hidden aria-labelledby="${id}-title">
      <h2 id="${id}-title">${name}</h2>
      <p>${instructions[id]}</p>
      <p data-panel-status role="status">Загружаем модель…</p>
      <fieldset class="station-controls" data-controls disabled>${controls[id]}</fieldset>
      <p data-clue role="status" hidden><strong>${result}</strong> — улика добавлена в журнал.</p>
    </section>`).join('');
  const panels = Object.fromEntries(stations.map(({ id }) =>
    [id, host.querySelector<HTMLElement>(`[data-panel="${id}"]`)!])) as Record<StationId, HTMLElement>;
  const loaded = new Map<StationId, Promise<void>>();
  const fieldset = (id: StationId) => panels[id].querySelector<HTMLFieldSetElement>('[data-controls]')!;
  const ready = new Set<StationId>();
  let shown: StationId | null = null;
  let active: StationId | null = null;

  function report(id: StationId, message: string) {
    const element = panels[id].querySelector<HTMLElement>('[data-panel-status]')!;
    element.textContent = message;
    element.hidden = message === '';
  }
  function finish(id: StationId) {
    onClue(id);
    panels[id].querySelector<HTMLElement>('[data-clue]')!.hidden = false;
  }

  const satellite = panels.satellite;
  const sides = ['left', 'right'] as const;
  const labels = { left: 'Левое крыло', right: 'Правое крыло' };
  const wings = {
    left: satellite.querySelector<HTMLButtonElement>('[data-wing="left"]')!,
    right: satellite.querySelector<HTMLButtonElement>('[data-wing="right"]')!,
  };
  let satelliteControls: SatelliteControls | undefined;
  let bothOpen = false;
  const aim = bindAimPad(
    satellite.querySelector<HTMLDivElement>('[data-aim]')!,
    satellite.querySelector<HTMLOutputElement>('[data-angle]')!,
    (turn, tilt) => satelliteControls?.setAim(turn, tilt),
  );
  const charge = satellite.querySelector<HTMLProgressElement>('progress')!;
  const percent = satellite.querySelector<HTMLOutputElement>('[data-percent]')!;
  for (const side of sides) {
    wings[side].addEventListener('click', () => {
      wings[side].disabled = true;
      wings[side].textContent = 'Крыло раскрывается…';
      satelliteControls?.deploy(side);
    });
  }

  const capsule = panels.capsule;
  const section = capsule.querySelector<HTMLButtonElement>('[data-section]')!;
  const layers = capsule.querySelector<HTMLFieldSetElement>('[data-options]')!;
  let capsuleControls: Awaited<ReturnType<typeof mountCapsule>> | undefined;
  section.addEventListener('click', () => {
    section.disabled = true;
    capsuleControls?.showSection();
  });
  layers.querySelectorAll<HTMLButtonElement>('[data-layer]').forEach(button => button.addEventListener('click', () => {
    switch (button.dataset.layer) {
      case 'shell':
        report('capsule', 'Корпус придаёт капсуле форму. Ищи наружный слой у основания.');
        return;
      case 'insulation':
        report('capsule', 'Изоляция замедляет передачу тепла внутрь. Какой наружный слой нагревается первым?');
        return;
      case 'shield':
        layers.disabled = true;
        report('capsule', 'Верно. Капсула собирается перед спуском.');
        capsuleControls?.startDescent();
    }
  }));

  const chart = panels['star-map'];
  const matches = chart.querySelector<HTMLOutputElement>('[data-matches]')!;
  const reset = chart.querySelector<HTMLButtonElement>('[data-reset]')!;
  let chartControls: Awaited<ReturnType<typeof mountStarMap>> | undefined;
  let chartSolved = false;
  reset.addEventListener('click', () => chartControls?.reset());
  bindRotation(viewport, signal, (x, y) => { if (active === 'star-map') chartControls?.rotate(x, y); }, () => {
    if (active === 'star-map') chartControls?.reset();
  });

  function sync() {
    for (const { id } of stations) {
      panels[id].hidden = id !== shown;
      fieldset(id).disabled = active !== id || !ready.has(id);
    }
    aim.setEnabled(active === 'satellite' && bothOpen);
    const canRotate = active === 'star-map' && ready.has('star-map') && !chartSolved;
    viewport.classList.toggle('orbit-view', canRotate);
    viewport.tabIndex = canRotate ? 0 : -1;
    reset.disabled = chartSolved;
  }

  async function load(id: StationId) {
    try {
      report(id, 'Загружаем модель…');
      if (id === 'satellite') {
        const { mountSatellite } = await import('./satellite');
        satelliteControls = await mountSatellite(ar, signal, {
          wingOpened(side, readyToAim) {
            wings[side].textContent = `${labels[side]} раскрыто`;
            bothOpen = readyToAim;
            sync();
          },
          chargeChanged(value) {
            charge.value = value;
            percent.value = `${value}%`;
            if (value === 100) finish(id);
          },
        });
      } else {
        const { mountCapsule, mountStarMap } = await import('./exhibits');
        if (id === 'capsule') {
          capsuleControls = await mountCapsule(ar, signal, {
            sectionReady() { layers.hidden = false; },
            descentStarted() { report(id, 'Капсула входит в атмосферу.'); },
            parachuteOpened() { report(id, 'Парашют раскрыт. Капсула снижается.'); },
            touchedDown() { report(id, 'Капсула коснулась поверхности.'); },
            landed() { finish(id); },
          });
        } else {
          chartControls = await mountStarMap(ar, signal, {
            matched(count) { matches.value = `Совпало ${count} из 4`; },
            revealStarted() {
              chartSolved = true;
              sync();
              report(id, 'Все звёзды совмещены. Определяем курс.');
            },
            revealed() {
              report(id, '');
              finish(id);
            },
          });
        }
      }
      signal.throwIfAborted();
      ready.add(id);
      report(id, '');
      sync();
    } catch (error) {
      if (signal.aborted) return;
      loaded.delete(id);
      console.error(error);
      report(id, 'Не удалось загрузить модель. Убери табличку из кадра и наведи камеру снова.');
    }
  }

  return {
    select(id: StationId | null) {
      active = id;
      if (id) shown = id;
      sync();
      if (id && !loaded.has(id)) loaded.set(id, load(id));
    },
  };
}
