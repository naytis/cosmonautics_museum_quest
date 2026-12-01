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
    result: 'Район посадки B',
  },
  {
    id: 'star-map',
    name: 'Звёздная карта',
    description: 'Поверни звёздное скопление, чтобы четыре звезды совпали с метками на карте.',
    evidence: 'Курс экипажа',
    result: 'Курс 120°',
  },
] as const;

const storageKey = 'museum-quest:v1:demo';
export type StationId = typeof stations[number]['id'];
export type StationMode = 'demo' | 'ar';
const clues = new Set<StationId>();

try {
  const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
  for (const { id } of stations) {
    if (saved?.[id] === true) clues.add(id);
  }
} catch {
  // The current session can still keep the clue when browser storage is unavailable.
}

export function hasClue(id: StationId) {
  return clues.has(id);
}

export function saveClue(id: StationId) {
  clues.add(id);
  try {
    localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries([...clues].map(id => [id, true]))));
  } catch {
    // Continue with the in-memory result.
  }
}
