import { foodNormKey, foodProductKey, ingredientMass, nutritionTotals } from './food';
import type { MixtureReport } from './Mixtures';
import { uid, type Ingredient, type Meal, type Trip } from './types';

export type MatrixCell = { grams: number; packages: Map<string, number> };
export type MatrixProduct = { id: string; kind: Meal['kind']; name: string; sample: Ingredient; cells: Map<number, MatrixCell> };

export const unassignedMass = (row: MatrixProduct, assignments: Trip['assignments']) =>
  [...row.cells.values()].reduce((sum, cell) =>
    sum + [...cell.packages].reduce((subtotal, [id, grams]) => subtotal + (assignments[id] ? 0 : grams), 0), 0);

export function foodMatrixRows(trip: Trip) {
  const rows = new Map<string, MatrixProduct>();
  for (const meal of trip.meals) {
    for (const item of meal.ingredients) {
      const id = foodNormKey(meal.kind, item.name);
      const row = rows.get(id) ?? { id, kind: meal.kind, name: item.name, sample: item, cells: new Map<number, MatrixCell>() };
      const cell = row.cells.get(meal.day) ?? { grams: 0, packages: new Map<string, number>() };
      const grams = ingredientMass(trip, meal, item);
      cell.grams += grams;
      const cargo = item.carry_mode === 'shared' ? `stock_${foodProductKey(item.name)}` : `food_${meal.id}:${item.id}`;
      cell.packages.set(cargo, (cell.packages.get(cargo) ?? 0) + grams);
      row.cells.set(meal.day, cell);
      rows.set(id, row);
    }
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

export function canTurnOn(trip: Trip, product: MatrixProduct, day: number) {
  return !trip.skipped_meals?.some(slot => slot.day === day && slot.kind === product.kind) &&
    trip.meals.filter(meal => meal.day === day && meal.kind === product.kind).length <= 1;
}

export function setMatrixProduct(trip: Trip, product: MatrixProduct, day: number, included: boolean) {
  const key = foodProductKey(product.name);
  const slot = trip.meals.filter(meal => meal.day === day && meal.kind === product.kind);
  if (included) {
    if (!canTurnOn(trip, product, day) || slot.some(meal => meal.ingredients.some(item => foodProductKey(item.name) === key))) return;
    const item = { ...structuredClone(product.sample), id: uid(), eater_count_override: null, weight_override_g: null, packing_note: '' };
    if (slot.length) {
      if (slot[0].ingredients.length >= 30) throw new Error('В этом приёме уже 30 позиций.');
      slot[0].ingredients.push(item);
    } else {
      if (trip.meals.length >= 480) throw new Error('Достигнут предел количества приёмов.');
      trip.meals.push({ id: uid(), day, kind: product.kind, title: product.kind, cooking_minutes: 0, ingredients: [item] });
    }
  } else {
    const removed = new Set<string>();
    for (const meal of slot) {
      meal.ingredients = meal.ingredients.filter(item => foodProductKey(item.name) !== key);
      if (!meal.ingredients.length) removed.add(meal.id);
    }
    if (removed.size) trip.meals = trip.meals.filter(meal => !removed.has(meal.id));
  }
}

export const subtotalLabels = ['Вес, г', 'Белки, г', 'Жиры, г', 'Углеводы, г', 'Ккал'] as const;
export type SubtotalLabel = typeof subtotalLabels[number];

export function matrixSubtotals(trip: Trip, days: number, kind: Meal['kind'], mixtures: Record<string, MixtureReport>) {
  const values = Array.from({ length: days }, (_, index) => {
    const meals = trip.meals.filter(meal => meal.kind === kind && meal.day === index + 1);
    const macros = nutritionTotals(trip, meals, mixtures);
    const grams = meals.reduce((sum, meal) => sum + meal.ingredients.reduce((mass, item) => mass + ingredientMass(trip, meal, item), 0), 0);
    return [grams, ...([macros.protein, macros.fat, macros.carbs, macros.kcal].map(value => value.unknown.size ? null : value.known))];
  });
  return subtotalLabels.map((name, index) => {
    const byDay = values.map(day => day[index]);
    return { name, byDay, total: byDay.some(day => day === null) ? null : byDay.reduce<number>((sum, day) => sum + (day ?? 0), 0) };
  });
}
