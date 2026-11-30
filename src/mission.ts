export const stations = [
  {
    id: 'satellite',
    name: 'Орбитальный спутник',
    description: 'Раскрой солнечные крылья и поймай сигнал с орбиты.',
    evidence: 'Точка начала сеанса',
    result: 'Орбитальная точка 04',
  },
  {
    id: 'capsule',
    name: 'Спускаемая капсула',
    description: 'Изучи теплозащиту капсулы и проследи за её спуском.',
    evidence: 'Район посадки',
  },
  {
    id: 'star-map',
    name: 'Звёздная карта',
    description: 'Найди ракурс, в котором четыре звезды совпадут с метками.',
    evidence: 'Курс экипажа',
  },
] as const;

const storageKey = 'museum-quest:v1:demo';
let satelliteFound = false;

try {
  const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
  satelliteFound = saved?.satellite === true;
} catch {
  // The current session can still keep the clue when browser storage is unavailable.
}

export function hasSatelliteClue() {
  return satelliteFound;
}

export function saveSatelliteClue() {
  satelliteFound = true;
  try {
    localStorage.setItem(storageKey, JSON.stringify({ satellite: true }));
  } catch {
    // Continue with the in-memory result.
  }
}
