import './style.css';
import { bindAimPad } from './aim-pad';
import { arErrorMessage, scanPrompt, trackingOptions } from './ar-ui';
import { hasClue, saveClue, stations, type StationId, type StationMode } from './mission';
import { bindExhibitDialog, exhibitDialog } from './station-dialogs';
import type { SatelliteControls } from './satellite';

const app = document.querySelector<HTMLDivElement>('#app')!;
const satellite = stations[0];

app.innerHTML = `
  <a class="skip" href="#mission">К содержанию</a>
  <header class="site-header">
    <div class="shell header-layout">
      <a href="#mission" class="brand">Музей космонавтики</a>
      <nav aria-label="Навигация по квесту">
        <a class="nav-route" href="#route">Маршрут</a>
        <button class="journal-button" type="button" data-journal aria-haspopup="dialog">
          Бортовой журнал <span class="journal-count" data-count aria-label="Собрано улик">0/3</span>
        </button>
      </nav>
    </div>
  </header>
  <main class="shell" id="mission">
    <section class="intro" aria-labelledby="mission-title">
        <h1 id="mission-title">Последний сеанс связи</h1>
        <p>Экипаж вышел на связь в последний раз перед посадкой. Изучи три экспоната, собери улики и восстанови его маршрут.</p>
        <div class="hero-actions">
          <button class="button button-primary" type="button" data-satellite aria-haspopup="dialog">Начать 3D-демо</button>
          <button type="button" data-start-ar aria-haspopup="dialog">Начать AR</button>
        </div>
    </section>
    <section id="route" class="route" aria-labelledby="route-title">
      <div class="route-heading">
        <h2 id="route-title">Маршрут миссии</h2>
        <p data-progress>0 из 3 улик собрано</p>
      </div>
      <ol class="station-list">
        ${stations.map(station => `
          <li class="station-card">
              <h3>${station.name}</h3>
              <p>${station.description}</p>
              <button type="button" data-station="${station.id}" aria-haspopup="dialog">Открыть станцию</button>
              <button type="button" data-ar-station="${station.id}" aria-haspopup="dialog">Открыть в AR</button>
              <span class="station-status" data-station-status="${station.id}" hidden>Улика найдена</span>
          </li>
        `).join('')}
      </ol>
    </section>
  </main>

  <dialog class="dialog journal-dialog" id="journal" aria-labelledby="journal-title">
    <div class="dialog-header"><h2 id="journal-title">Бортовой журнал</h2><button class="close" type="button" aria-label="Закрыть журнал" data-close>Закрыть</button></div>
    <p class="dialog-description">Улики из AR и 3D-демо сохраняются на этом устройстве.</p>
    <ol class="evidence-list" data-evidence></ol>
  </dialog>

  <dialog class="dialog sim-dialog" id="sim" aria-labelledby="sim-title">
    <div class="dialog-header">
      <div><p class="station-label" data-mode>Станция 1 · 3D-демо без камеры</p><h2 id="sim-title">Орбитальный спутник</h2></div>
      <button class="close" type="button" aria-label="Закрыть станцию" data-close>Закрыть</button>
    </div>
    <div class="sim-viewport" data-viewport>
      <p class="sim-loader" data-loader role="status">Загружаем спутник…</p>
    </div>
    <p data-tracking role="status" hidden></p>
    <p class="sim-instructions" data-instructions>По очереди раскрой солнечные крылья. Затем направь их на Солнце.</p>
    <div class="sim-controls">
      <button class="button button-secondary" type="button" data-wing="left" disabled>Раскрыть левое крыло</button>
      <button class="button button-secondary" type="button" data-wing="right" disabled>Раскрыть правое крыло</button>
    </div>
    <div class="aim-control">
      <div class="aim-caption">
        <span id="aim-title">Наведение панелей</span>
        <output data-angle>Поворот 0° · Наклон 0°</output>
      </div>
      <div class="aim-pad" data-aim tabindex="-1" role="group" aria-labelledby="aim-title"
        aria-describedby="aim-help" aria-disabled="true">
        <span class="aim-point" aria-hidden="true"></span>
      </div>
      <p class="aim-help" id="aim-help">Перетаскивай точку или используй клавиши со стрелками. Home возвращает в центр.</p>
    </div>
    <div class="charge">
      <label for="charge-progress">Заряд приёмника</label>
      <progress id="charge-progress" max="100" value="0"></progress>
      <output data-percent>0%</output>
    </div>
    <div class="clue" data-clue hidden role="status">
      <div><p>Сигнал расшифрован</p><strong>${satellite.result}</strong></div>
      <button class="button button-secondary" type="button" data-show-evidence>Открыть журнал</button>
    </div>
  </dialog>
  ${exhibitDialog('capsule')}
  ${exhibitDialog('star-map')}
`;

const journal = document.querySelector<HTMLDialogElement>('#journal')!;
const sim = document.querySelector<HTMLDialogElement>('#sim')!;
const viewport = sim.querySelector<HTMLDivElement>('[data-viewport]')!;
const loader = sim.querySelector<HTMLParagraphElement>('[data-loader]')!;
const trackingStatus = sim.querySelector<HTMLParagraphElement>('[data-tracking]')!;
const modeLabel = sim.querySelector<HTMLParagraphElement>('[data-mode]')!;
const instructions = sim.querySelector<HTMLParagraphElement>('[data-instructions]')!;
const aim = sim.querySelector<HTMLDivElement>('[data-aim]')!;
const angle = sim.querySelector<HTMLOutputElement>('[data-angle]')!;
const charge = sim.querySelector<HTMLProgressElement>('progress')!;
const percent = sim.querySelector<HTMLOutputElement>('[data-percent]')!;
const clue = sim.querySelector<HTMLDivElement>('[data-clue]')!;
const wings = Object.fromEntries([...sim.querySelectorAll<HTMLButtonElement>('[data-wing]')]
  .map(button => [button.dataset.wing, button])) as Record<'left' | 'right', HTMLButtonElement>;
const wingLabel = { left: 'Левое крыло', right: 'Правое крыло' };
let controls: SatelliteControls | undefined;
let session: AbortController | undefined;
const aimPad = bindAimPad(aim, angle, (turn, tilt) => controls?.setAim(turn, tilt));
const wingStates = { left: 'ready', right: 'ready' } as Record<'left' | 'right', 'ready' | 'opening' | 'open'>;
let visible = false;

function syncSatelliteControls() {
  for (const side of ['left', 'right'] as const) {
    wings[side].disabled = !controls || !visible || wingStates[side] !== 'ready';
  }
  aimPad.setEnabled(Boolean(controls && visible && wingStates.left === 'open' && wingStates.right === 'open'));
}

function refreshJournal() {
  const found = stations.filter(station => hasClue(station.id)).length;
  document.querySelector('[data-count]')!.textContent = `${found}/${stations.length}`;
  document.querySelector('[data-progress]')!.textContent = `${found} из ${stations.length} улик ${found === 1 ? 'собрана' : 'собрано'}`;
  document.querySelector('[data-evidence]')!.innerHTML = stations.map(station => {
    const revealed = hasClue(station.id);
    document.querySelector<HTMLElement>(`[data-station-status="${station.id}"]`)!.hidden = !revealed;
    const value = revealed ? station.result : 'Ожидает расшифровки';
    return `<li><span>${station.evidence}</span><strong class="${revealed ? 'evidence-found' : ''}">${value}</strong></li>`;
  }).join('');
}
function recordClue(id: StationId) {
  saveClue(id);
  refreshJournal();
}

async function openSatellite(mode: StationMode = 'demo') {
  if (sim.open) return;
  endSatellite();
  const attempt = new AbortController();
  session = attempt;
  visible = mode === 'demo';
  clue.hidden = true;
  aimPad.setEnabled(false);
  aimPad.reset();
  charge.value = 0;
  percent.value = '0%';
  loader.hidden = false;
  loader.textContent = mode === 'ar' ? 'Запускаем AR и камеру…' : 'Загружаем спутник…';
  sim.classList.toggle('ar-dialog', mode === 'ar');
  modeLabel.textContent = mode === 'ar' ? 'Станция 1 · AR с камерой' : 'Станция 1 · 3D-демо без камеры';
  trackingStatus.hidden = mode === 'demo';
  trackingStatus.textContent = scanPrompt('satellite');
  instructions.textContent = 'По очереди раскрой солнечные крылья. Затем направь их на Солнце.';
  for (const side of ['left', 'right'] as const) {
    wings[side].disabled = true;
    wingStates[side] = 'ready';
    wings[side].textContent = side === 'left' ? 'Раскрыть левое крыло' : 'Раскрыть правое крыло';
  }
  sim.showModal();
  try {
    const { mountSatellite } = await import('./satellite');
    if (attempt.signal.aborted) return;
    const mounted = await mountSatellite(viewport, attempt.signal, {
      wingOpened(side, ready) {
        wingStates[side] = 'open';
        wings[side].textContent = `${wingLabel[side]} раскрыто`;
        syncSatelliteControls();
        if (ready) instructions.textContent = 'Перемещай точку, чтобы направить панели на Солнце. Удерживай их в нужном положении до полной зарядки.';
      },
      chargeChanged(value) {
        charge.value = value;
        percent.value = `${value}%`;
        if (value === 100) {
          recordClue('satellite');
          clue.hidden = false;
          instructions.textContent = 'Улика добавлена в бортовой журнал.';
        }
      },
    }, mode === 'ar' ? trackingOptions('satellite', found => {
      visible = found;
      trackingStatus.textContent = found ? 'Табличка распознана.' : 'Табличка вне кадра. Наведи камеру снова.';
      syncSatelliteControls();
    }) : undefined);
    if (attempt.signal.aborted) return;
    controls = mounted;
    loader.hidden = true;
    syncSatelliteControls();
  } catch (error) {
    if (attempt.signal.aborted) return;
    console.error(error);
    loader.textContent = mode === 'ar' ? arErrorMessage(error) : 'Не удалось запустить 3D. Закрой станцию и попробуй открыть её снова.';
    trackingStatus.hidden = true;
  }
}

function endSatellite() {
  session?.abort();
  session = undefined;
  controls = undefined;
  aimPad.setEnabled(false);
}
function closeSatellite() {
  endSatellite();
  sim.close();
}

document.querySelector('[data-satellite]')!.addEventListener('click', () => openSatellite());
document.querySelector('[data-start-ar]')!.addEventListener('click', () => openSatellite('ar'));
const openJournal = () => journal.showModal();
document.querySelector('[data-journal]')!.addEventListener('click', openJournal);
document.querySelector('[data-station="satellite"]')!.addEventListener('click', () => openSatellite());
document.querySelector('[data-ar-station="satellite"]')!.addEventListener('click', () => openSatellite('ar'));
for (const id of ['capsule', 'star-map'] as const) {
  const open = bindExhibitDialog(id, recordClue, openJournal);
  document.querySelector(`[data-station="${id}"]`)!.addEventListener('click', () => open());
  document.querySelector(`[data-ar-station="${id}"]`)!.addEventListener('click', () => open('ar'));
}
sim.querySelector('[data-close]')!.addEventListener('click', closeSatellite);
sim.addEventListener('click', event => { if (event.target === sim) closeSatellite(); });
sim.addEventListener('cancel', event => { event.preventDefault(); closeSatellite(); });
sim.addEventListener('close', () => { if (!sim.open) endSatellite(); });
journal.querySelector('[data-close]')!.addEventListener('click', () => journal.close());
journal.addEventListener('click', event => {
  if (event.target === journal) journal.close();
});
sim.querySelector('[data-show-evidence]')!.addEventListener('click', () => {
  closeSatellite();
  journal.showModal();
});
for (const side of ['left', 'right'] as const) {
  wings[side].addEventListener('click', () => {
    wingStates[side] = 'opening';
    syncSatelliteControls();
    wings[side].textContent = 'Крыло раскрывается…';
    controls?.deploy(side);
  });
}
refreshJournal();
