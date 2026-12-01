export const stations = [
  {
    id: 'satellite',
    name: 'Орбитальный спутник',
    evidence: 'Точка начала сеанса',
    result: 'Орбитальная точка 04',
  },
  {
    id: 'capsule',
    name: 'Спускаемая капсула',
    evidence: 'Район посадки',
    result: 'Район посадки B',
  },
  {
    id: 'star-map',
    name: 'Звёздная карта',
    evidence: 'Курс экипажа',
    result: 'Курс 120°',
  },
] as const;

const storageKey = 'museum-quest:v1:demo';
export type StationId = typeof stations[number]['id'];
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

export function resetProgress() {
  clues.clear();
  try {
    localStorage.removeItem(storageKey);
  } catch {
    // Continue with the in-memory result.
  }
}
