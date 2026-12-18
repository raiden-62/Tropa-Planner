import { eaterCount, foodProductKey, ingredientMass, portionNorm } from './food';
import type { Ingredient, Meal, Trip } from './types';
import { getCargo } from './utils';

export type ShortFoodRow = {
  id: string; meal?: Meal; item?: Ingredient; product: string; norm: number | null; eaters: number | null;
  grams: number; carrier: string; note: string; cargoId: string; reserveKey?: string;
};

export function shortMenuRows(trip: Trip) {
  const rows: ShortFoodRow[] = trip.meals.flatMap(meal => meal.ingredients.map(item => {
    const cargoId = item.carry_mode === 'shared' ? `stock_${foodProductKey(item.name)}` : `food_${meal.id}:${item.id}`;
    return {
      id: `${meal.id}:${item.id}`, meal, item, product: item.name, norm: portionNorm(trip, meal, item),
      eaters: item.eater_count_override ?? eaterCount(trip, meal), grams: ingredientMass(trip, meal, item),
      carrier: trip.assignments[cargoId] ?? '', note: item.packing_note ?? '', cargoId,
    };
  }));
  const extras: ShortFoodRow[] = getCargo(trip).filter(item => item.scope === 'reserve').map(item => ({
    id: item.id, product: item.product ?? item.name, norm: null, eaters: null, grams: item.content_g ?? 0,
    carrier: trip.assignments[item.id] ?? '', note: 'Резерв', cargoId: item.id, reserveKey: item.id.slice('reserve_'.length),
  }));
  return { rows, extras };
}
