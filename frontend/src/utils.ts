import type { Cargo, Trip } from './types';

export const kg = (grams: number, digits = 1) => (grams / 1000).toLocaleString('ru-RU', { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const weight = (grams: number) => grams < 1000 ? `${Math.round(grams)} г` : `${kg(grams, 2)} кг`;
export const daysCount = (trip: Pick<Trip, 'start_date' | 'end_date'>) => Math.round((Date.parse(trip.end_date) - Date.parse(trip.start_date)) / 86400000) + 1;
export const productKey = (name: string) => name.toLowerCase().replaceAll('ё', 'е').trim().replace(/\s+/g, ' ');
export const defaultShared = (name: string) => /^(соль|сахар|масло|сухое молоко|молоко сухое|специи|приправы|чай)$/.test(productKey(name)) || /^(масло|чай|специи|приправы) /.test(productKey(name));
export const loadFactor = (p: Trip['participants'][number]) => p.gender === 'female' ? 0.7 : 1;
export const mealWeight = (meal: Trip['meals'][number], trip: Trip) => meal.ingredients.reduce((s, i) => s + Math.round(i.grams * trip.participants.length), 0);
export function getCargo(trip: Trip): Cargo[] {
  const food = new Map<string, Cargo>();
  for (const m of trip.meals) for (const i of m.ingredients) {
    const shared = i.carry_mode === 'shared';
    const id = shared ? `stock_${productKey(i.name)}` : `food_${m.id}:${i.id}`;
    const unit = food.get(id) || { id, product: i.name, name: shared ? `${i.name} · весь поход` : `${i.name} · день ${m.day}, ${m.kind.toLowerCase()}`, category: 'Продукты', kind: 'food' as const, scope: i.carry_mode, content_g: 0, weight_g: 0, packed: false, uses: [] };
    const grams = Math.round(i.grams * trip.participants.length);
    unit.content_g = (unit.content_g || 0) + grams;
    unit.uses!.push({ day: m.day, kind: m.kind, meal: m.title, grams });
    food.set(id, unit);
  }
  for (const unit of food.values()) {
    unit.packaging_g = trip.food_packing[unit.id]?.packaging_g ?? (unit.scope === 'shared' ? 15 : 5);
    unit.packed = trip.food_packing[unit.id]?.packed ?? false;
    unit.weight_g = unit.content_g! + unit.packaging_g;
  }
  return [...trip.gear.map(g => ({ id: `gear_${g.id}`, name: g.name, category: g.category, weight_g: g.weight_g, packed: g.packed, kind: 'gear' as const })), ...food.values()];
}
export function balanceKey(trip: Trip): string {
  return JSON.stringify({ people: trip.participants.map(p => [p.id, loadFactor(p)]), cargo: getCargo(trip).map(i => [i.id, i.weight_g]), locks: [...trip.locked_ids].sort().map(id => [id, trip.assignments[id]]) });
}
export const dateRange = (trip: Pick<Trip, 'start_date' | 'end_date'>) => {
  const fmt = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  return `${fmt(trip.start_date)} — ${fmt(trip.end_date)}, ${trip.start_date.slice(0, 4)}`;
};
let csrf = '';
export const setCSRF = (token: string) => { csrf = token; };
export class APIError extends Error {
  constructor(message: string, public status: number) { super(message); }
}
export async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { method, credentials: 'same-origin', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(method !== 'GET' && csrf ? { 'X-CSRF-Token': csrf } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch { throw new Error('Не удалось связаться с сервером. Проверьте подключение и повторите попытку — ваши правки остаются на экране.'); }
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('session-expired'));
    throw new APIError(data?.message || (typeof data?.detail === 'string' ? data.detail : '') || 'Не удалось выполнить действие', response.status);
  }
  return data as T;
}
export function download(name: string, content: string, type: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content], { type })); link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
export function sharedTrip(trip: Trip) {
  const result = structuredClone(trip);
  for (const person of result.participants) {
    delete person.exclusions;
    delete person.exclusions_hidden;
  }
  return result;
}
export function exportCSV(trip: Trip) {
  const rows = [['Поход', trip.title], ['Версия сохранения', String(trip.version)], ['Статус', 'Текущий черновик — проверьте распределение перед выходом'], ['Сформировано', new Date().toLocaleString('ru-RU')], [], ['Участник', 'Категория', 'Что взять', 'Вес, г', 'Упаковано']];
  for (const item of getCargo(trip)) rows.push([trip.participants.find(p => p.id === trip.assignments[item.id])?.name || 'Не назначено', item.category, item.name, String(item.weight_g), item.packed ? 'Да' : 'Нет']);
  download('tropa-spisok.csv', '\ufeff' + rows.map(row => row.map(cell => `"${/^[=+@\-\t\r]/.test(cell) ? "'" : ''}${cell.replaceAll('"', '""')}"`).join(';')).join('\r\n'), 'text/csv;charset=utf-8');
}

export function kcalPerDay(trip: Trip): number {
  const portions = trip.participants.length;
  const energy = trip.meals.reduce((s, m) => s + m.ingredients.reduce((sum, i) => sum + i.grams * portions * i.kcal_per_100 / 100, 0), 0);
  return Math.round(energy / portions / daysCount(trip));
}

export function menuWarnings(trip: Trip): string[] {
  const excluded = new Set<string>(trip.participants.flatMap(p => p.exclusions || []));
  return trip.meals.filter(m => m.ingredients.some(i => i.tags.some(t => excluded.has(t))))
    .map(m => `День ${m.day}, ${m.title}: есть исключённые группой продукты`);
}
