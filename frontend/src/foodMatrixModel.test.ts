import { describe, expect, it } from 'vitest';
import { foodMatrixRows, matrixSubtotals, setMatrixProduct, unassignedMass } from './foodMatrixModel';
import type { Meal, Trip } from './types';

const meal = (day: number, name: string): Meal => ({
  id: `m${day}`, day, kind: 'Завтрак', title: name, cooking_minutes: 0,
  ingredients: [{ id: 'portion', name, grams: 60, kcal_per_100: 300, carry_mode: 'meal', tags: [] }],
});

describe('long trip food matrix', () => {
  it('calculates the 1785 g breakfast subtotal and the last 455 g without a carrier', () => {
    const trip: Trip = {
      id: 'trip', schema_version: 2, version: 1, title: 'Летний поход', region: '', notes: '',
      start_date: '2027-07-01', end_date: '2027-07-10', gear: [], food_packing: {}, distribution_hash: null,
      locked_ids: [], assignments: { 'food_m4:portion': 'p0', 'food_m5:portion': 'p0', 'food_m9:portion': 'p0' },
      participants: Array.from({ length: 7 }, (_, index) => ({
        id: `p${index}`, name: `Участник ${index + 1}`, role: 'Участник', base_weight_g: 0, gender: 'unspecified', load_factor: 1,
      })),
      meals: [meal(4, 'Кускус'), meal(5, 'Геркулес'), meal(9, 'Кускус'), meal(10, 'Геркулес')],
      food_second_period_day: 5,
      food_norms: { 'Завтрак:кускус': { first_g: 60, second_g: 65 }, 'Завтрак:геркулес': { first_g: 60, second_g: 65 } },
    };
    const [oats, couscous] = foodMatrixRows(trip);
    expect([unassignedMass(oats, trip.assignments), unassignedMass(couscous, trip.assignments)]).toEqual([455, 0]);
    expect(matrixSubtotals(trip, 10, 'Завтрак', {})[0]).toEqual({
      name: 'Вес, г', byDay: [0, 0, 0, 420, 455, 0, 0, 0, 455, 455], total: 1785,
    });
    trip.assignments['food_m10:portion'] = 'p1';
    expect(unassignedMass(oats, trip.assignments)).toEqual(0);
    expect(matrixSubtotals(trip, 10, 'Завтрак', {})[0].total).toEqual(1785);
    setMatrixProduct(trip, oats, 4, true);
    setMatrixProduct(trip, oats, 10, false);
    expect(foodMatrixRows(trip)[0].cells.get(4)?.grams).toEqual(420);
    expect(foodMatrixRows(trip)[0].cells.has(10)).toEqual(false);
  });
});
