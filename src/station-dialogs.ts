import { bindGestures } from './gestures';
import type { ArSession } from './ar-view';
import { stations, type StationId } from './mission';
import type { mountCapsule, mountStarMap } from './exhibits';
import type { SatelliteControls } from './satellite';

const instructions = {
  satellite: 'Коснись каждого солнечного крыла, чтобы его раскрыть.',
  capsule: 'Проведи пальцем вверх по капсуле, чтобы открыть разрез.',
  'star-map': 'Держи телефон прямо перед центром наклонённой таблички. Вращай скопление пальцем, пока четыре звезды не совпадут с метками.',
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

export function bindStations(
  host: HTMLElement, viewport: HTMLElement, ar: ArSession, signal: AbortSignal,
  onClue: (id: StationId) => void,
) {
  host.innerHTML = stations.map(({ id, name, result }) => `
    <section data-panel="${id}" hidden aria-labelledby="${id}-title">
      <h2 id="${id}-title">${name}</h2>
      <p data-instruction>${instructions[id]}</p>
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
  let capsuleControls: Awaited<ReturnType<typeof mountCapsule>> | undefined;
  let capsulePhase: 'closed' | 'opening' | 'open' | 'descent' = 'closed';
  function chooseLayer(layer: 'shell' | 'insulation' | 'shield' | null) {
    switch (layer) {
      case 'shell':
        report('capsule', 'Корпус придаёт капсуле форму. Ищи наружный слой у основания.');
        return;
      case 'insulation':
        report('capsule', 'Изоляция замедляет передачу тепла внутрь. Какой наружный слой нагревается первым?');
        return;
      case 'shield':
        capsulePhase = 'descent';
        instruct('capsule', 'Удерживай табличку в кадре до посадки.');
        report('capsule', 'Верно. Капсула собирается перед спуском.');
        capsuleControls?.startDescent();
    }
  }

  const chart = panels['star-map'];
  const matches = chart.querySelector<HTMLOutputElement>('[data-matches]')!;
  const reset = chart.querySelector<HTMLButtonElement>('[data-reset]')!;
  let chartControls: Awaited<ReturnType<typeof mountStarMap>> | undefined;
  let chartSolved = false;
  reset.addEventListener('click', () => chartControls?.reset());
  const cancelGestures = bindGestures(viewport, signal, point => {
    if (!active || !ready.has(active)) return;
    if (active === 'satellite') {
      const wing = satelliteControls?.pickWing(point);
      if (!wing) return;
      return {
        move(dx, dy) {
          if (!bothOpen) return;
          turn = Math.max(-75, Math.min(75, turn + dx * .6));
          tilt = Math.max(-50, Math.min(50, tilt - dy * .6));
          satelliteControls?.setAim(turn, tilt);
        },
        end(_dx, _dy, dragged) {
          if (dragged || wingStates[wing]) return;
          wingStates[wing] = true;
          satelliteControls?.deploy(wing);
          report('satellite', 'Крыло раскрывается…');
        },
      };
    }
    if (active === 'capsule') {
      if (capsulePhase === 'closed' && capsuleControls?.hitCapsule(point)) {
        return { end(dx, dy) {
          if (dy > -32 || -dy < Math.abs(dx) * .7) return;
          capsulePhase = 'opening';
          capsuleControls?.showSection();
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
  }, factor => ar.zoom(factor));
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
          wingOpened(_side, readyToAim) {
            bothOpen = readyToAim;
            if (bothOpen) {
              instruct(id, 'Потяни за любое крыло, чтобы направить панели на Солнце. Удерживай положение до полной зарядки.');
              report(id, '');
            } else {
              report(id, 'Одно крыло раскрыто.');
            }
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
            sectionReady() {
              capsulePhase = 'open';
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
      if (active !== id) cancelGestures();
      active = id;
      if (id) shown = id;
      sync();
      if (id && !loaded.has(id)) loaded.set(id, load(id));
    },
  };
}
