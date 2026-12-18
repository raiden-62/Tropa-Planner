import type { Cargo, Gear, Trip } from './types';
import { dietWarnings, foodDayPeople, foodProductKey, ingredientMass, nutritionTotals, roundGrams, shoppingRows } from './food';

export const kg = (grams: number, digits = 1) => (grams / 1000).toLocaleString('ru-RU', { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const weight = (grams: number | null | undefined) => grams == null ? 'Вес неизвестен' : grams < 1000 ? `${grams.toLocaleString('ru-RU', { maximumFractionDigits: 3 })} г` : `${kg(grams, 2)} кг`;
export const daysCount = (trip: Pick<Trip, 'start_date' | 'end_date'>) => Math.round((Date.parse(trip.end_date) - Date.parse(trip.start_date)) / 86400000) + 1;
export const productKey = foodProductKey;
export const defaultShared = (name: string) => /^(соль|сахар|масло|сухое молоко|молоко сухое|специи|приправы|чай)$/.test(productKey(name)) || /^(масло|чай|специи|приправы) /.test(productKey(name));
export const loadFactor = (p: Trip['participants'][number]) => p.load_factor;
export const mealWeight = (meal: Trip['meals'][number], trip: Trip) => meal.ingredients.reduce((sum, item) => sum + roundGrams(ingredientMass(trip, meal, item)), 0);
export const gearWeight = (gear: Gear) => gear.weight_g === null ? null : roundGrams(gear.weight_g * (gear.weight_factor ?? 1));
export function getCargo(trip: Trip): Cargo[] {
  const food = new Map<string, Cargo>();
  for (const m of trip.meals) for (const i of m.ingredients) {
    const shared = i.carry_mode === 'shared';
    const id = shared ? `stock_${productKey(i.name)}` : `food_${m.id}:${i.id}`;
    const unit = food.get(id) || { id, product: i.name, name: shared ? `${i.name} · весь поход` : `${i.name} · день ${m.day}, ${m.kind.toLowerCase()}`, category: 'Продукты', kind: 'food' as const, scope: i.carry_mode, content_g: 0, weight_g: 0, packed: false, uses: [] };
    const grams = roundGrams(ingredientMass(trip, m, i));
    unit.content_g = (unit.content_g || 0) + grams;
    unit.uses!.push({ day: m.day, kind: m.kind, meal: m.title, grams });
    food.set(id, unit);
  }
  if (Object.keys(trip.purchase_settings ?? {}).length) {
    for (const row of shoppingRows(trip)) {
      if (!row.reserve_g) continue;
      const id = `reserve_${row.id}`;
      food.set(id, { id, product: row.name, name: `${row.name} · резерв`, category: 'Продукты', kind: 'food', scope: 'reserve', content_g: row.reserve_g, weight_g: 0, packed: false, uses: [] });
    }
  }
  for (const unit of food.values()) {
    const packing = trip.food_packing[unit.id];
    unit.packaging_g = !unit.content_g ? 0 : packing?.packaging_g ?? (unit.scope === 'meal' ? 5 : 15);
    unit.packed = packing?.packed ?? false;
    unit.packer_id = packing?.packer_id ?? null;
    unit.portioned = packing?.portioned ?? false;
    unit.handed_over = packing?.handed_over ?? false;
    unit.weight_g = unit.content_g! + unit.packaging_g;
  }
  return [...trip.gear.filter(g => !g.in_reserve).map(g => ({ id: `gear_${g.id}`, name: g.name, category: g.category, weight_g: gearWeight(g), packed: g.packed, kind: 'gear' as const })), ...food.values()];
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
    delete person.preferences;
    delete person.profile;
    delete person.food_answers;
    delete person.tickets;
    delete person.preference_comment;
    delete person.questionnaire_complete;
  }
  return result;
}
export function exportCSV(trip: Trip) {
  const rows = [['Поход', trip.title], ['Версия сохранения', String(trip.version)], ['Статус', 'Текущий черновик — проверьте распределение перед выходом'], ['Сформировано', new Date().toLocaleString('ru-RU')], [], ['Участник', 'Категория', 'Что взять', 'Вес, г', 'Упаковано']];
  for (const item of getCargo(trip)) rows.push([trip.participants.find(p => p.id === trip.assignments[item.id])?.name || 'Не назначено', item.category, item.name, String(item.weight_g), item.packed ? 'Да' : 'Нет']);
  download('tropa-spisok.csv', '\ufeff' + rows.map(row => row.map(cell => `"${/^[=+@\-\t\r]/.test(cell) ? "'" : ''}${cell.replaceAll('"', '""')}"`).join(';')).join('\r\n'), 'text/csv;charset=utf-8');
}

export function kcalPerDay(trip: Trip): number | null {
  const energy = nutritionTotals(trip).kcal;
  const people = Array.from({ length: daysCount(trip) }, (_, index) => foodDayPeople(trip, index + 1).length).reduce((sum, count) => sum + count, 0);
  return trip.meals.length && people && !energy.unknown.size ? Math.round(energy.known / people) : null;
}

export function menuWarnings(trip: Trip): string[] {
  return dietWarnings(trip);
}
