import { describe, expect, it } from 'vitest';
import { shortMenuRows } from './shortFoodModel';
import type { Meal, Trip } from './types';

describe('short-trip food grid', () => {
  it('counts shared reserve once and reports 80 g without a carrier in the 1580 g fixture', () => {
    const make = (id: string, day: number, kind: Meal['kind'], inputs: [string, string, number][]): Meal => ({
      id, title: kind, day, kind, cooking_minutes: 0,
      ingredients: inputs.map(([id, name, grams]) => ({ id, name, grams, kcal_per_100: null, tags: [], carry_mode: 'meal' })),
    });
    const trip: Trip = {
      id: 'trip', schema_version: 2, version: 1, title: 'Выезд', region: '', notes: '',
      start_date: '2027-07-04', end_date: '2027-07-05', gear: [], food_packing: {}, distribution_hash: null,
      locked_ids: [], assignments: { 'food_lunch:cheese': 'p0', 'food_lunch:bread': 'p1', 'food_dinner:buckwheat': 'p1', 'food_breakfast:oats': 'p0', 'reserve_масло': 'p1' },
      participants: Array.from({ length: 8 }, (_, index) => ({
        id: `p${index}`, name: `Участник ${index + 1}`, role: 'Участник', base_weight_g: 0, gender: 'unspecified', load_factor: 1,
      })),
      meals: [make('lunch', 1, 'Обед', [['cheese', 'Сыр', 45], ['bread', 'Хлебцы', 20]]),
        make('dinner', 1, 'Ужин', [['buckwheat', 'Гречка', 50]]),
        make('breakfast', 2, 'Завтрак', [['oats', 'Овсянка', 60], ['milk', 'Сухое молоко', 10]])],
      purchase_settings: { 'масло': { reserve_g: 100, reserve_percent: 0, yield_percent: 100, in_stock_g: null, package_g: null, buyer_id: null, purchased: false } },
    };
    const { rows, extras } = shortMenuRows(trip);
    const all = [...rows, ...extras];
    expect([1, 2].map(day => rows.filter(row => row.meal?.day === day).reduce((sum, row) => sum + row.grams, 0))).toEqual([920, 560]);
    expect(extras.map(row => [row.cargoId, row.grams])).toEqual([['reserve_масло', 100]]);
    expect(all.reduce((sum, row) => sum + row.grams, 0)).toEqual(1580);
    expect(all.filter(row => !row.carrier).reduce((sum, row) => sum + row.grams, 0)).toEqual(80);
  });
});
