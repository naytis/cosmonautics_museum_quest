export const stations = [
  {
    id: 'satellite',
    name: 'Орбитальный спутник',
    evidence: 'Точка начала сеанса',
    result: 'Орбитальная точка 04',
    alternatives: ['Орбитальная точка 02', 'Орбитальная точка 03'],
  },
  {
    id: 'capsule',
    name: 'Спускаемая капсула',
    evidence: 'Район посадки',
    result: 'Район посадки B',
    alternatives: ['Район посадки A', 'Район посадки C'],
  },
  {
    id: 'star-map',
    name: 'Звёздная карта',
    evidence: 'Курс экипажа',
    result: 'Курс 120°',
    alternatives: ['Курс 180°', 'Курс 240°'],
  },
] as const;

const storageKey = 'museum-quest:v1:demo';
export type StationId = typeof stations[number]['id'];
const clues = new Set<StationId>();
let routeConfirmed = false;

try {
  const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
  for (const { id } of stations) {
    if (saved?.[id] === true) clues.add(id);
  }
  routeConfirmed = hasAllClues() && saved?.routeConfirmed === true;
} catch {
  // The current session can still keep the clue when browser storage is unavailable.
}

export function hasClue(id: StationId) {
  return clues.has(id);
}

export function saveClue(id: StationId) {
  clues.add(id);
  saveProgress();
}

export function hasAllClues() {
  return clues.size === stations.length;
}

export function isRouteConfirmed() {
  return routeConfirmed;
}

export function confirmRoute(answers: FormData) {
  if (!hasAllClues() || !stations.every(({ id, result }) => answers.get(id) === result)) return false;
  routeConfirmed = true;
  saveProgress();
  return true;
}

function saveProgress() {
  try {
    const saved = Object.fromEntries([...clues].map(id => [id, true]));
    localStorage.setItem(storageKey, JSON.stringify({ ...saved, routeConfirmed }));
  } catch {
    // Continue with the in-memory result.
  }
}

export function resetProgress() {
  clues.clear();
  routeConfirmed = false;
  try {
    localStorage.removeItem(storageKey);
  } catch {
    // Continue with the in-memory result.
  }
}
