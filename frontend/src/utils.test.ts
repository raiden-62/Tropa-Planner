import { describe, expect, it } from 'vitest';
import { balanceKey, daysCount, defaultShared, getCargo, kcalPerDay, loadFactor, mealWeight, menuWarnings, sharedTrip } from './utils';
import type { Trip } from './types';
const trip: Trip = {
  schema_version: 2, id: 't', version: 1, title: 'Тест', region: '', start_date: '2027-07-01', end_date: '2027-07-03', notes: '',
  participants: [{ id: 'p', name: 'Тест', role: 'Участник', gender: 'female', base_weight_g: 5000, load_factor: 0.7, exclusions: [] }],
  meals: [{ id: 'm', title: 'Каша', day: 1, kind: 'Завтрак', ingredients: [
    { id: 'grain', name: 'Крупа', grams: 80, kcal_per_100: 350, tags: [], carry_mode: 'meal' },
    { id: 'sugar', name: 'Сахар', grams: 10, kcal_per_100: 400, tags: [], carry_mode: 'shared' },
  ], cooking_minutes: 10 }],
  gear: [{ id: 'g', name: 'Баллон', weight_g: 660, category: 'Топливо', owner: 'Общее', packed: false }],
  assignments: {}, locked_ids: [], distribution_hash: null, food_packing: {},
};
describe('packing and shared-load rules', () => {
  it('removes personal restrictions from shared exports without changing the plan', () => {
    const next = structuredClone(trip); next.participants[0].exclusions = ['молоко'];
    const exported = sharedTrip(next);
    expect(exported.participants[0]).not.toHaveProperty('exclusions');
    expect(next.participants[0].exclusions).toEqual(['молоко']);
    expect(exported.meals).toEqual(next.meals);
  });
  it('handles a member response with hidden restrictions', () => {
    const next = structuredClone(trip);
    delete next.participants[0].exclusions;
    next.participants[0].exclusions_hidden = true;
    expect(menuWarnings(next)).toEqual([]);
    expect(sharedTrip(next).participants[0]).not.toHaveProperty('exclusions_hidden');
  });
  it('includes both dates', () => expect(daysCount(trip)).toBe(3));
  it('uses equal portions regardless of gender and personal weight', () => {
    expect(mealWeight(trip.meals[0], trip)).toBe(90);
    const next = structuredClone(trip); next.participants.push({ ...next.participants[0], id: 'male', gender: 'male', load_factor: 1, base_weight_g: 12000 });
    expect(mealWeight(next.meals[0], next)).toBe(180);
  });
  it('uses the saved category coefficient independently of gender', () =>
    expect(loadFactor({ ...trip.participants[0], gender: 'male', load_factor: 0.6 })).toBe(0.6));
  it('excludes personal weight from distribution inputs', () => {
    const next = structuredClone(trip); next.participants[0].base_weight_g = 90000;
    expect(balanceKey(next)).toBe(balanceKey(trip));
  });
  it('separates ingredients and counts tare once', () => expect(getCargo(trip).map(i => [i.id, i.weight_g])).toEqual([['gear_g',660],['food_m:grain',85],['stock_сахар',25]]));
  it('aggregates stock and retains its issue schedule', () => {
    const next = structuredClone(trip); next.meals.push({ ...structuredClone(next.meals[0]), id: 'm2', day: 2 });
    const stock = getCargo(next).filter(i => i.scope === 'shared');
    expect(stock).toHaveLength(1); expect(stock[0].content_g).toBe(20); expect(stock[0].weight_g).toBe(35); expect(stock[0].uses).toHaveLength(2);
    expect(getCargo(next).filter(i => i.scope === 'meal')).toHaveLength(2);
  });
  it('uses custom tare and packing status', () => {
    const next = structuredClone(trip); next.food_packing['stock_сахар'] = { packaging_g: 30, packed: true };
    expect(getCargo(next).find(i => i.id === 'stock_сахар')).toMatchObject({weight_g:40, packed:true});
  });
  it('recognises common supplies', () => {
    for (const name of ['Соль','Сахар','Масло растительное','Сухое молоко','Чай чёрный','Приправы']) expect(defaultShared(name)).toBe(true);
    expect(defaultShared('Гречка')).toBe(false);
  });
  it('updates calories with equal portions', () => expect(kcalPerDay(trip)).toBe(107));
  it('shows food conflicts before saving', () => {
    const next = structuredClone(trip); next.participants[0].exclusions = ['молоко']; next.meals[0].ingredients[0].tags = ['молоко'];
    expect(menuWarnings(next)).toEqual(['День 1, Каша: есть исключённые группой продукты']);
  });
});
