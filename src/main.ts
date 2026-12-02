import './style.css';
import { arErrorMessage } from './ar-ui';
import { confirmRoute, hasClue, isRouteConfirmed, resetProgress, saveClue, stations, type StationId } from './mission';
import type { bindStations } from './station-dialogs';
import stickerUrl from './media/mission-sticker.png?url';

const finaleHint = '<p class="finale-hint" data-finale-hint role="status"></p>';
const compactStationNames: Record<StationId, string> = {
  satellite: 'Спутник',
  capsule: 'Капсула',
  'star-map': 'Карта',
};
const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <main class="shell">
    <section id="landing" class="intro" aria-labelledby="mission-title">
      <h1 id="mission-title">Последний сеанс <span class="title-accent">связи</span></h1>
      <p class="mission-intro">Найди в музее три карточки экспонатов и отсканируй их камерой. Выполни задание на каждой станции и собери данные маршрута. Восстанови маршрут экипажа в бортовом журнале, чтобы получить награду.</p>
      <p class="mode-note">Рекомендуем проходить квест в режиме AR.</p>
      <div class="sim-controls intro-actions">
        <button type="button" data-start-ar>Начать AR-квест</button>
        <button type="button" data-start-simulation>Пройти без камеры</button>
        <button type="button" data-journal aria-haspopup="dialog">Бортовой журнал <span data-count>0/3</span></button>
      </div>
      ${finaleHint}
      <section class="route" aria-labelledby="route-title">
        <h2 id="route-title">Экспонаты</h2>
        <ol class="station-list">
          ${stations.map(({ id, name }) => `
            <li>${name} <span data-station-status="${id}" hidden>· данные собраны</span></li>`).join('')}
        </ol>
      </section>
      <button type="button" data-reset-progress disabled>Сбросить прогресс</button>
    </section>

    <section id="simulation" class="simulation" aria-labelledby="simulation-title" hidden>
      <h1 id="simulation-title">Квест без камеры</h1>
      <div class="sim-controls simulation-actions">
        <button type="button" data-stop-simulation>На главную</button>
        <button type="button" data-journal aria-haspopup="dialog">Бортовой журнал <span data-count>0/3</span></button>
      </div>
      ${finaleHint}
      <nav class="sim-controls simulation-actions simulation-stations" aria-label="Станции квеста">
        ${stations.map(({ id, name }) => `
          <button type="button" data-choose-station="${id}" aria-label="${name}" aria-pressed="false">
            <span class="station-name-full">${name}</span><span class="station-name-compact">${compactStationNames[id]}</span>
          </button>`).join('')}
      </nav>
      <div class="sim-viewport simulation-canvas" data-viewport tabindex="-1" role="group" aria-label="Интерактивная 3D-модель">
        <p class="sim-loader" data-loader role="status">Загружаем 3D-сцену…</p>
      </div>
      <div class="simulation-panel" data-stations></div>
    </section>

    <section id="scanner" aria-label="AR-сканер" hidden>
      <div class="scanner-header">
        <button type="button" data-stop-ar>Закрыть камеру</button>
        <button type="button" data-journal aria-haspopup="dialog">Журнал <span data-count>0/3</span></button>
      </div>
      <div class="sim-viewport" data-viewport tabindex="-1" role="group" aria-label="Камера и управление экспонатами">
        <p class="sim-loader" data-loader role="status">Запускаем камеру…</p>
      </div>
      <div class="scanner-panel">
        <p class="tracking-status" data-tracking role="status"></p>
        ${finaleHint}
        <div data-stations></div>
      </div>
    </section>
  </main>
  <dialog class="dialog" id="journal" aria-labelledby="journal-title">
    <div class="dialog-header"><h2 id="journal-title">Бортовой журнал</h2><button type="button" data-close>Закрыть</button></div>
    <div data-journal-overview>
      <ol class="evidence-list" data-evidence></ol>
      <button type="button" data-open-finale hidden>Восстановить маршрут</button>
    </div>
    <form class="finale-form" data-final-form hidden aria-labelledby="finale-title">
      <h3 id="finale-title" tabindex="-1">Восстановление маршрута</h3>
      <p>Восстанови маршрут экипажа по записям в журнале.</p>
      ${stations.map(({ id, evidence, result, alternatives }) => `
        <label>${evidence}
          <select name="${id}" required>
            <option value="">Выбери вариант</option>
            ${[...alternatives, result].sort().map(option => `<option>${option}</option>`).join('')}
          </select>
        </label>`).join('')}
      <p class="finale-feedback" data-final-feedback role="status"></p>
      <div class="sim-controls">
        <button type="submit">Передать маршрут</button>
        <button type="button" data-back-to-clues>К записям журнала</button>
      </div>
    </form>
    <section class="finale-reward" data-final-reward hidden aria-labelledby="reward-title">
      <h3 id="reward-title" tabindex="-1">Маршрут восстановлен!</h3>
      <p>Последний сеанс связи расшифрован. Забери наклейку экипажа на память.</p>
      <img data-sticker width="240" height="240" alt="Нашивка «Орбита» с капсулой на красной орбите">
      <p>Покажи наклейку на кассе музея, чтобы получить сувенир или скидку на сувениры.</p>
      <p><a class="sticker-download" href="${stickerUrl}" download="posledniy-seans-svyazi.png">Скачать наклейку (PNG)</a></p>
      <button type="button" data-back-to-clues>К записям журнала</button>
    </section>
  </dialog>`;

const landing = document.querySelector<HTMLElement>('#landing')!;
const scanner = document.querySelector<HTMLElement>('#scanner')!;
const viewport = scanner.querySelector<HTMLDivElement>('[data-viewport]')!;
const loader = scanner.querySelector<HTMLParagraphElement>('[data-loader]')!;
const status = scanner.querySelector<HTMLParagraphElement>('[data-tracking]')!;
const stationHost = scanner.querySelector<HTMLDivElement>('[data-stations]')!;
const startButton = document.querySelector<HTMLButtonElement>('[data-start-ar]')!;
const simulation = document.querySelector<HTMLElement>('#simulation')!;
const simulationButton = landing.querySelector<HTMLButtonElement>('[data-start-simulation]')!;
const stopSimulationButton = simulation.querySelector<HTMLButtonElement>('[data-stop-simulation]')!;
const simulationViewport = simulation.querySelector<HTMLDivElement>('[data-viewport]')!;
const simulationHost = simulation.querySelector<HTMLDivElement>('[data-stations]')!;
const simulationLoader = simulation.querySelector<HTMLParagraphElement>('[data-loader]')!;
const simulationChoices = simulation.querySelectorAll<HTMLButtonElement>('[data-choose-station]');
const resetButton = landing.querySelector<HTMLButtonElement>('[data-reset-progress]')!;
const stopButton = document.querySelector<HTMLButtonElement>('[data-stop-ar]')!;
const journal = document.querySelector<HTMLDialogElement>('#journal')!;
const journalOverview = journal.querySelector<HTMLElement>('[data-journal-overview]')!;
const finaleButton = journal.querySelector<HTMLButtonElement>('[data-open-finale]')!;
const finaleHints = document.querySelectorAll<HTMLElement>('[data-finale-hint]');
const finaleForm = journal.querySelector<HTMLFormElement>('[data-final-form]')!;
const finaleFeedback = journal.querySelector<HTMLParagraphElement>('[data-final-feedback]')!;
const reward = journal.querySelector<HTMLElement>('[data-final-reward]')!;
const sticker = reward.querySelector<HTMLImageElement>('[data-sticker]')!;
const scanPrompt = 'Наведи камеру на любую из трёх табличек.';
let session: AbortController | undefined;
let ownsFullscreen = false;

function refreshJournal() {
  const found = stations.filter(({ id }) => hasClue(id)).length;
  const allFound = found === stations.length;
  const routeConfirmed = isRouteConfirmed();
  resetButton.disabled = found === 0;
  finaleButton.hidden = !allFound;
  finaleButton.textContent = routeConfirmed ? 'Открыть награду' : 'Восстановить маршрут';
  const message = allFound && !routeConfirmed
    ? 'Все данные маршрута собраны. Открой журнал и выбери «Восстановить маршрут», чтобы завершить квест.'
    : '';
  for (const hint of finaleHints) {
    if (hint.textContent !== message) hint.textContent = message;
  }
  document.querySelectorAll('[data-count]').forEach(label => {
    label.textContent = `${found}/${stations.length}`;
  });
  journal.querySelector('[data-evidence]')!.innerHTML = stations.map(station => {
    const revealed = hasClue(station.id);
    landing.querySelector<HTMLElement>(`[data-station-status="${station.id}"]`)!.hidden = !revealed;
    return `<li${revealed ? ' data-revealed' : ''}>${station.evidence}<strong>${revealed ? station.result : 'Ожидает расшифровки'}</strong></li>`;
  }).join('');
}

function showJournal(view: 'overview' | 'form' | 'reward') {
  journalOverview.hidden = view !== 'overview';
  finaleForm.hidden = view !== 'form';
  reward.hidden = view !== 'reward';
  journal.scrollTop = 0;
  if (view === 'form') finaleForm.querySelector('h3')!.focus({ preventScroll: true });
  if (view === 'reward') {
    if (!sticker.hasAttribute('src')) sticker.src = stickerUrl;
    reward.querySelector('h3')!.focus({ preventScroll: true });
  }
}

function markClue(id: StationId) {
  saveClue(id);
  refreshJournal();
}

function stop(focusStart: boolean) {
  const wasSimulation = !simulation.hidden;
  session?.abort();
  session = undefined;
  stationHost.replaceChildren();
  simulationHost.replaceChildren();
  viewport.classList.remove('orbit-view');
  simulationViewport.classList.remove('orbit-view');
  viewport.tabIndex = -1;
  simulationViewport.tabIndex = -1;
  simulation.hidden = true;
  scanner.hidden = true;
  landing.hidden = false;
  document.body.classList.remove('scanning');
  if (ownsFullscreen && document.fullscreenElement === document.documentElement) {
    void document.exitFullscreen().catch(() => undefined);
  }
  ownsFullscreen = false;
  if (focusStart) (wasSimulation ? simulationButton : startButton).focus();
}

async function openSimulation() {
  if (session) return;
  const attempt = new AbortController();
  const { signal } = attempt;
  session = attempt;
  landing.hidden = true;
  simulation.hidden = false;
  simulationLoader.textContent = 'Загружаем 3D-сцену…';
  simulationLoader.hidden = false;
  for (const choice of simulationChoices) {
    choice.disabled = true;
    choice.setAttribute('aria-pressed', 'false');
  }
  stopSimulationButton.focus();
  try {
    const [{ startSimulationView }, { bindStations: createPanels }] = await Promise.all([
      import('./simulation-view'), import('./station-dialogs'),
    ]);
    signal.throwIfAborted();
    const stage = startSimulationView(simulationViewport, signal);
    const panels = createPanels(simulationHost, simulationViewport, stage.view, signal, markClue, true);
    function select(id: StationId) {
      for (const choice of simulationChoices) {
        choice.setAttribute('aria-pressed', String(choice.dataset.chooseStation === id));
      }
      stage.select(id);
      panels.select(id);
    }
    for (const choice of simulationChoices) {
      choice.disabled = false;
      choice.addEventListener('click', () => select(choice.dataset.chooseStation as StationId), { signal });
    }
    select(stations[0].id);
    simulationLoader.hidden = true;
  } catch (error) {
    if (signal.aborted) return;
    attempt.abort();
    console.error(error);
    simulationLoader.textContent = 'Не удалось запустить 3D-сцену. Вернись на главную и попробуй снова.';
  }
}

async function start() {
  if (session) return;
  const attempt = new AbortController();
  session = attempt;
  landing.hidden = true;
  scanner.hidden = false;
  document.body.classList.add('scanning');
  if (!document.fullscreenElement && document.fullscreenEnabled && document.documentElement.requestFullscreen) {
    void document.documentElement.requestFullscreen({ navigationUI: 'hide' }).then(() => {
      if (session === attempt) ownsFullscreen = true;
      else if (document.fullscreenElement === document.documentElement) return document.exitFullscreen();
    }).catch(() => undefined);
  }
  loader.hidden = false;
  loader.textContent = 'Запускаем камеру…';
  status.textContent = '';
  stopButton.focus();
  let target: StationId | null = null;
  let panels: ReturnType<typeof bindStations> | undefined;
  try {
    const [{ startArSession }, { bindStations: createPanels }] = await Promise.all([
      import('./ar-view'), import('./station-dialogs'),
    ]);
    const ar = await startArSession(viewport, attempt.signal, id => {
      target = id;
      status.textContent = id ? 'Табличка распознана.' : 'Трекинг таблички потерян.';
      panels?.select(id);
    });
    attempt.signal.throwIfAborted();
    panels = createPanels(stationHost, viewport, ar, attempt.signal, markClue);
    panels.select(target);
    loader.hidden = true;
    if (!target) status.textContent = scanPrompt;
  } catch (error) {
    if (attempt.signal.aborted) return;
    attempt.abort();
    console.error(error);
    loader.textContent = arErrorMessage(error);
  }
}

startButton.addEventListener('click', start);
simulationButton.addEventListener('click', openSimulation);
stopSimulationButton.addEventListener('click', () => stop(true));
resetButton.addEventListener('click', () => {
  if (!window.confirm('Сбросить прогресс? Данные маршрута будут удалены из журнала.')) return;
  resetProgress();
  finaleForm.reset();
  finaleFeedback.textContent = '';
  refreshJournal();
  startButton.focus();
});
stopButton.addEventListener('click', () => stop(true));
window.addEventListener('pagehide', () => { if (session) stop(false); });
document.querySelectorAll('[data-journal]').forEach(button => button.addEventListener('click', () => {
  showJournal('overview');
  journal.showModal();
}));
finaleButton.addEventListener('click', () => showJournal(isRouteConfirmed() ? 'reward' : 'form'));
journal.querySelectorAll('[data-back-to-clues]').forEach(button => button.addEventListener('click', () => {
  showJournal('overview');
  finaleButton.focus();
}));
finaleForm.addEventListener('change', () => { finaleFeedback.textContent = ''; });
finaleForm.addEventListener('submit', event => {
  event.preventDefault();
  if (!confirmRoute(new FormData(finaleForm))) {
    finaleFeedback.textContent = 'Маршрут не совпал. Сверь значения с записями в журнале.';
    return;
  }
  refreshJournal();
  showJournal('reward');
});
journal.querySelector('[data-close]')!.addEventListener('click', () => journal.close());
journal.addEventListener('click', event => { if (event.target === journal) journal.close(); });
refreshJournal();
