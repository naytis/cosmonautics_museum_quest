import { bindGestures } from './gestures';
import { bindAimPad } from './aim-pad';
import type { ArSession } from './ar-view';
import { stations, type StationId } from './mission';
import type { mountCapsule, mountStarMap } from './exhibits';
import type { SatelliteControls } from './satellite';

const instructions = {
  satellite: 'Коснись каждой солнечной панели, чтобы раскрыть её.',
  capsule: 'Проведи пальцем вверх по экрану, чтобы открыть разрез.',
  'star-map': 'Наведи камеру на табличку со стороны её нижнего края. Вращай скопление пальцем, пока четыре звезды не совпадут с метками.',
};

const controls = {
  satellite: `
    <div class="charge">
      <label for="charge-progress">Заряд приёмника</label>
      <progress id="charge-progress" max="100" value="0"></progress>
      <output data-percent>0%</output>
    </div>`,
  capsule: '',
  'star-map': `
    <div class="sim-controls">
      <output data-matches>Совпало 0 из 4</output>
      <button type="button" data-reset>Вернуть звёзды в исходное положение</button>
    </div>`,
};

const simulationControls = {
  satellite: `
    <div class="sim-controls" data-open-wings>
      <button type="button" data-wing="left">Раскрыть левую панель</button>
      <button type="button" data-wing="right">Раскрыть правую панель</button>
    </div>
    <div data-aim-controls hidden>
      <div class="aim-pad" data-aim-pad role="group" aria-label="Наведение панелей по двум осям" aria-disabled="true" tabindex="-1">
        <span class="aim-point" aria-hidden="true"></span>
      </div>
      <output data-aim-values>Поворот 0° · Наклон 0°</output>
    </div>`,
  capsule: `
    <button type="button" data-section>Показать разрез</button>
    <div class="sim-controls" data-layers hidden>
      <button type="button" data-layer="shell">Корпус</button>
      <button type="button" data-layer="insulation">Изоляция</button>
      <button type="button" data-layer="shield">Теплозащитный экран</button>
    </div>`,
  'star-map': '',
};

const simulationInstructions = {
  satellite: 'Раскрой обе солнечные панели.',
  capsule: 'Открой разрез и найди слой, который защищает капсулу при входе в атмосферу.',
  'star-map': 'Вращай скопление мышью, пальцем или клавишами со стрелками. Совмести все четыре звезды с метками той же формы и ненадолго удержи положение.',
};

export function bindStations(
  host: HTMLElement, viewport: HTMLElement, ar: ArSession, signal: AbortSignal,
  onClue: (id: StationId) => void, simulation = false,
) {
  host.innerHTML = stations.map(({ id, name, result }) => `
    <section data-panel="${id}" hidden aria-labelledby="${id}-title">
      <h2 id="${id}-title">${name}</h2>
      <p data-instruction>${(simulation ? simulationInstructions : instructions)[id]}</p>
      <p data-panel-status role="status">Загружаем модель…</p>
      <fieldset class="station-controls" data-controls disabled>${simulation ? simulationControls[id] : ''}${controls[id]}</fieldset>
      <p data-clue role="status" hidden><strong>${result}</strong> — данные добавлены в журнал.</p>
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
  function instruct(id: StationId, message: string) {
    panels[id].querySelector<HTMLElement>('[data-instruction]')!.textContent = message;
  }

  const satellite = panels.satellite;
  const wingStates = { left: false, right: false };
  let satelliteControls: SatelliteControls | undefined;
  let bothOpen = false;
  let turn = 0;
  let tilt = 0;
  const charge = satellite.querySelector<HTMLProgressElement>('progress')!;
  const percent = satellite.querySelector<HTMLOutputElement>('[data-percent]')!;
  const wingButtons = satellite.querySelector<HTMLElement>('[data-open-wings]');
  const aimControls = satellite.querySelector<HTMLElement>('[data-aim-controls]');
  const aimPad = aimControls && bindAimPad(
    aimControls.querySelector<HTMLDivElement>('[data-aim-pad]')!,
    aimControls.querySelector<HTMLOutputElement>('[data-aim-values]')!,
    (nextTurn, nextTilt) => satelliteControls?.setAim(nextTurn, nextTilt),
  );
  function deploy(wing: 'left' | 'right') {
    if (!satelliteControls || wingStates[wing]) return;
    wingStates[wing] = true;
    const button = wingButtons?.querySelector<HTMLButtonElement>(`[data-wing="${wing}"]`);
    if (button) button.disabled = true;
    satelliteControls.deploy(wing);
    report('satellite', 'Панель раскрывается…');
  }
  wingButtons?.querySelectorAll<HTMLButtonElement>('[data-wing]').forEach(button => {
    button.addEventListener('click', () => deploy(button.dataset.wing === 'left' ? 'left' : 'right'), { signal });
  });

  let capsuleControls: Awaited<ReturnType<typeof mountCapsule>> | undefined;
  let capsulePhase: 'closed' | 'opening' | 'open' | 'descent' = 'closed';
  const sectionButton = panels.capsule.querySelector<HTMLButtonElement>('[data-section]');
  const layers = panels.capsule.querySelector<HTMLElement>('[data-layers]');
  function showSection() {
    if (!capsuleControls || capsulePhase !== 'closed') return;
    capsulePhase = 'opening';
    if (sectionButton) sectionButton.disabled = true;
    capsuleControls.showSection();
  }
  function chooseLayer(layer: 'shell' | 'insulation' | 'shield' | null) {
    if (capsulePhase !== 'open') return;
    switch (layer) {
      case 'shell':
        report('capsule', 'Корпус придаёт капсуле форму. Ищи наружный слой у основания.');
        return;
      case 'insulation':
        report('capsule', 'Изоляция замедляет передачу тепла внутрь. Какой наружный слой нагревается первым?');
        return;
      case 'shield':
        capsulePhase = 'descent';
        if (layers) layers.hidden = true;
        instruct('capsule', simulation ? 'Проследи за спуском капсулы.' : 'Удерживай табличку в кадре до посадки.');
        report('capsule', 'Верно. Капсула собирается перед спуском.');
        capsuleControls?.startDescent();
    }
  }
  sectionButton?.addEventListener('click', showSection, { signal });
  layers?.querySelectorAll<HTMLButtonElement>('[data-layer]').forEach(button => {
    button.addEventListener('click', () => chooseLayer(button.dataset.layer as 'shell' | 'insulation' | 'shield'), { signal });
  });

  const chart = panels['star-map'];
  const matches = chart.querySelector<HTMLOutputElement>('[data-matches]')!;
  const reset = chart.querySelector<HTMLButtonElement>('[data-reset]')!;
  let chartControls: Awaited<ReturnType<typeof mountStarMap>> | undefined;
  let chartSolved = false;
  reset.addEventListener('click', () => chartControls?.reset());
  const cancelGestures = bindGestures(viewport, signal, point => {
    if (!active || !ready.has(active)) return;
    if (active === 'satellite') {
      if (bothOpen) {
        if (simulation) return;
        return { move(dx, dy) {
          turn = Math.max(-75, Math.min(75, turn + dx * .6));
          tilt = Math.max(-50, Math.min(50, tilt - dy * .6));
          satelliteControls?.setAim(turn, tilt);
        } };
      }
      const wing = satelliteControls?.pickWing(point);
      if (!wing) return;
      return { end(_dx, _dy, dragged) { if (!dragged) deploy(wing); } };
    }
    if (active === 'capsule') {
      if (capsulePhase === 'closed') {
        return { end(dx, dy) {
          if (dy > -32 || -dy < Math.abs(dx) * .7) return;
          showSection();
        } };
      }
      if (capsulePhase === 'open') {
        return { end(_dx, _dy, dragged) {
          if (!dragged) chooseLayer(capsuleControls?.pickLayer(point) ?? null);
        } };
      }
      return;
    }
    if (!chartSolved) return { move(dx, dy) { chartControls?.rotate(-dx * .007, dy * .007); } };
  });
  viewport.addEventListener('keydown', event => {
    if (active !== 'star-map' || chartSolved) return;
    const step = event.shiftKey ? .16 : .04;
    switch (event.key) {
      case 'ArrowLeft': chartControls?.rotate(-step, 0); break;
      case 'ArrowRight': chartControls?.rotate(step, 0); break;
      case 'ArrowUp': chartControls?.rotate(0, step); break;
      case 'ArrowDown': chartControls?.rotate(0, -step); break;
      case 'Home': chartControls?.reset(); break;
      default: return;
    }
    event.preventDefault();
  }, { signal });

  function sync() {
    for (const { id } of stations) {
      panels[id].hidden = id !== shown;
      fieldset(id).disabled = active !== id || !ready.has(id);
    }
    const canRotateStars = active === 'star-map' && ready.has('star-map') && !chartSolved;
    const canAimPanels = active === 'satellite' && ready.has('satellite') && bothOpen && !simulation;
    viewport.classList.toggle('orbit-view', canRotateStars || canAimPanels);
    viewport.tabIndex = canRotateStars ? 0 : -1;
    reset.disabled = chartSolved;
    aimPad?.setEnabled(active === 'satellite' && bothOpen);
  }

  async function load(id: StationId) {
    try {
      report(id, 'Загружаем модель…');
      if (id === 'satellite') {
        const { mountSatellite } = await import('./satellite');
        satelliteControls = await mountSatellite(ar, signal, {
          wingOpened(_side, readyToAim) {
            bothOpen = readyToAim;
            if (bothOpen) {
              if (wingButtons && aimControls) {
                wingButtons.hidden = true;
                aimControls.hidden = false;
                instruct(id, 'Передвигай точку по площадке, чтобы направить панели на Солнце. Удерживай положение до полной зарядки.');
              } else {
                instruct(id, 'Веди пальцем по экрану, чтобы повернуть синие стороны панелей к Солнцу. Удерживай положение до полной зарядки.');
              }
              sync();
              report(id, '');
            } else {
              report(id, 'Одна панель раскрыта.');
            }
          },
          chargeChanged(value) {
            charge.value = value;
            percent.value = `${value}%`;
            if (value === 100) finish(id);
          },
        }, simulation);
      } else {
        const { mountCapsule, mountStarMap } = await import('./exhibits');
        if (id === 'capsule') {
          capsuleControls = await mountCapsule(ar, signal, {
            sectionReady() {
              capsulePhase = 'open';
              if (sectionButton && layers) {
                sectionButton.hidden = true;
                layers.hidden = false;
              }
              instruct(id, 'Коснись слоя, который первым принимает нагрев при входе в атмосферу.');
            },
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
          }, simulation);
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
      report(id, simulation ? 'Не удалось загрузить модель. Выбери станцию ещё раз.'
        : 'Не удалось загрузить модель. Убери табличку из кадра и наведи камеру снова.');
    }
  }

  return {
    select(id: StationId | null) {
      if (active !== id) cancelGestures();
      active = id;
      if (id) shown = id;
      sync();
      if (id && !loaded.has(id)) loaded.set(id, load(id));
    },
  };
}
