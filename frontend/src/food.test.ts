import { describe, expect, it } from 'vitest';
import { defaultPurchase, shoppingRows } from './food';
import type { Meal, Trip } from './types';
import { getCargo } from './utils';
import { resizeMenu } from './foodPeriod';

const meal: Meal = {
  id: 'm', day: 1, kind: 'Завтрак', title: 'Каша', cooking_minutes: 10,
  ingredients: [{ id: 'grain', name: 'Гречка', grams: 80, kcal_per_100: null, tags: [], carry_mode: 'meal' }],
};
const trip: Trip = {
  schema_version: 2, id: 'trip', version: 1, title: 'Поход', region: '', notes: '', start_date: '2027-07-01', end_date: '2027-07-02',
  participants: Array.from({ length: 4 }, (_, i) => ({ id: `p${i}`, name: `Участник ${i}`, gender: 'unspecified', role: 'Участник', base_weight_g: 0, load_factor: 1 })),
  meals: [meal, { ...meal, id: 'm2', day: 2 }], gear: [], assignments: {}, locked_ids: [], distribution_hash: null, food_packing: {},
};

describe('shopping and packing agreement', () => {
  it('restores a day and its package after shortening the trip', () => {
    const key = 'food_m2:grain';
    const short = resizeMenu({ ...trip, end_date: trip.start_date, food_packing: { [key]: { packaging_g: 10, packed: true } },
      assignments: { [key]: 'p1' }, locked_ids: [key] }, 1);
    expect(short.meals).toHaveLength(1);
    expect(short.meal_reserve?.assignments[key]).toBe('p1');
    const restored = resizeMenu({ ...short, end_date: trip.end_date }, 2);
    expect(restored.meals.map(item => item.id)).toEqual(['m', 'm2']);
    expect(restored.assignments[key]).toBe('p1');
    expect(restored.food_packing[key]).toEqual({ packaging_g: 10, packed: true });
    expect(restored.locked_ids).toEqual([key]);
  });
  it('distinguishes unknown stock from a confirmed empty stock', () => {
    expect(shoppingRows(trip)[0]).toMatchObject({ required_g: 640, in_stock_g: null, purchase_g: null });
    const confirmed = { ...trip, purchase_settings: { 'гречка': { ...defaultPurchase, in_stock_g: 0 } } };
    expect(shoppingRows(confirmed)[0].purchase_g).toBe(640);
  });
  it('assigns the extra store weight to surplus rather than carried cargo', () => {
    const plan = {
      ...trip, purchase_settings: { 'гречка': { ...defaultPurchase, in_stock_g: 0, reserve_percent: 10, package_g: 500 } },
      food_packing: { 'reserve_гречка': { packaging_g: 10, packed: false } },
    };
    expect(shoppingRows(plan)[0]).toMatchObject({ reserve_g: 64, required_g: 704, package_count: 2, surplus_g: 296 });
    expect(getCargo(plan).reduce((total, item) => total + (item.weight_g ?? 0), 0)).toBe(724);
  });
});
