import './style.css';
import { arErrorMessage } from './ar-ui';
import { hasClue, resetProgress, saveClue, stations, type StationId } from './mission';
import type { bindStations } from './station-dialogs';

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <main class="shell">
    <section id="landing" class="intro" aria-labelledby="mission-title">
      <h1 id="mission-title">Последний сеанс связи</h1>
      <p>Музейный квест о пропавшем маршруте экипажа. Наводи камеру на таблички экспонатов и собирай улики.</p>
      <div class="sim-controls">
        <button type="button" data-start-ar>Начать AR-квест</button>
        <button type="button" data-journal aria-haspopup="dialog">Бортовой журнал <span data-count>0/3</span></button>
        <button type="button" data-reset-progress disabled>Сбросить прогресс</button>
      </div>
      <section class="route" aria-labelledby="route-title">
        <h2 id="route-title">Экспонаты</h2>
        <ol class="station-list">
          ${stations.map(({ id, name }) => `
            <li>${name} <span data-station-status="${id}" hidden>· улика найдена</span></li>`).join('')}
        </ol>
      </section>
    </section>

    <section id="scanner" aria-label="AR-сканер" hidden>
      <div class="scanner-header">
        <button type="button" data-stop-ar>Закрыть камеру</button>
        <button type="button" data-journal aria-haspopup="dialog">Журнал <span data-count>0/3</span></button>
      </div>
      <div class="sim-viewport" data-viewport tabindex="-1" role="group" aria-label="Камера и управление звёздным скоплением">
        <p class="sim-loader" data-loader role="status">Запускаем камеру…</p>
      </div>
      <div class="scanner-panel">
        <p class="tracking-status" data-tracking role="status"></p>
        <div data-stations></div>
      </div>
    </section>
  </main>
  <dialog class="dialog" id="journal" aria-labelledby="journal-title">
    <div class="dialog-header"><h2 id="journal-title">Бортовой журнал</h2><button type="button" data-close>Закрыть</button></div>
    <ol class="evidence-list" data-evidence></ol>
  </dialog>`;

const landing = document.querySelector<HTMLElement>('#landing')!;
const scanner = document.querySelector<HTMLElement>('#scanner')!;
const viewport = scanner.querySelector<HTMLDivElement>('[data-viewport]')!;
const loader = scanner.querySelector<HTMLParagraphElement>('[data-loader]')!;
const status = scanner.querySelector<HTMLParagraphElement>('[data-tracking]')!;
const stationHost = scanner.querySelector<HTMLDivElement>('[data-stations]')!;
const startButton = document.querySelector<HTMLButtonElement>('[data-start-ar]')!;
const resetButton = landing.querySelector<HTMLButtonElement>('[data-reset-progress]')!;
const stopButton = document.querySelector<HTMLButtonElement>('[data-stop-ar]')!;
const journal = document.querySelector<HTMLDialogElement>('#journal')!;
const scanPrompt = 'Наведи камеру на любую из трёх табличек.';
let session: AbortController | undefined;
let ownsFullscreen = false;

function refreshJournal() {
  const found = stations.filter(({ id }) => hasClue(id)).length;
  resetButton.disabled = found === 0;
  document.querySelectorAll('[data-count]').forEach(label => {
    label.textContent = `${found}/${stations.length}`;
  });
  journal.querySelector('[data-evidence]')!.innerHTML = stations.map(station => {
    const revealed = hasClue(station.id);
    landing.querySelector<HTMLElement>(`[data-station-status="${station.id}"]`)!.hidden = !revealed;
    return `<li>${station.evidence}<strong>${revealed ? station.result : 'Ожидает расшифровки'}</strong></li>`;
  }).join('');
}

function stop(focusStart: boolean) {
  session?.abort();
  session = undefined;
  stationHost.replaceChildren();
  viewport.classList.remove('orbit-view');
  viewport.tabIndex = -1;
  scanner.hidden = true;
  landing.hidden = false;
  document.body.classList.remove('scanning');
  if (ownsFullscreen && document.fullscreenElement === document.documentElement) {
    void document.exitFullscreen().catch(() => undefined);
  }
  ownsFullscreen = false;
  if (focusStart) startButton.focus();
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
      if (session) ownsFullscreen = true;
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
      status.textContent = id ? 'Табличка распознана.' : 'Табличка вне кадра. Наведи камеру на любую табличку.';
      panels?.select(id);
    });
    attempt.signal.throwIfAborted();
    panels = createPanels(stationHost, viewport, ar, attempt.signal, id => {
      saveClue(id);
      refreshJournal();
    });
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
resetButton.addEventListener('click', () => {
  if (!window.confirm('Сбросить прогресс? Все найденные улики будут удалены.')) return;
  resetProgress();
  refreshJournal();
  startButton.focus();
});
stopButton.addEventListener('click', () => stop(true));
window.addEventListener('pagehide', () => { if (session) stop(false); });
document.querySelectorAll('[data-journal]').forEach(button => button.addEventListener('click', () => journal.showModal()));
journal.querySelector('[data-close]')!.addEventListener('click', () => journal.close());
journal.addEventListener('click', event => { if (event.target === journal) journal.close(); });
refreshJournal();
