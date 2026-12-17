import type { MealReserve, Trip } from './types';
import { getCargo } from './utils';

export function resizeMenu(trip: Trip, days: number): Trip {
  const updated = structuredClone(trip);
  const reserve: MealReserve = updated.meal_reserve ?? {
    meals: [], skipped_meals: [], food_packing: {}, assignments: {}, locked_ids: [], handoffs: [],
  };
  const people = new Set(updated.participants.map(person => person.id));
  const meals = [...updated.meals, ...reserve.meals];
  const skipped = [...(updated.skipped_meals ?? []), ...reserve.skipped_meals];
  reserve.meals = meals.filter(meal => meal.day > days);
  reserve.skipped_meals = skipped.filter(slot => slot.day > days);
  updated.meals = meals.filter(meal => meal.day <= days).map(meal => ({
    ...meal, eater_ids: meal.eater_ids?.filter(id => people.has(id)) ?? null,
  })).filter(meal => meal.eater_ids?.length !== 0);
  updated.skipped_meals = skipped.filter(slot => slot.day <= days);
  const activeCargo = new Set(getCargo(updated).map(row => row.id));
  const reserveCargo = new Set(getCargo({ ...updated, meals: reserve.meals }).filter(row => row.kind === 'food').map(row => row.id));

  const split = <T>(active: Record<string, T>, stored: Record<string, T>) => {
    const data = Object.entries({ ...stored, ...active });
    return [
      Object.fromEntries(data.filter(([id]) => activeCargo.has(id))),
      Object.fromEntries(data.filter(([id]) => !activeCargo.has(id) && reserveCargo.has(id))),
    ];
  };
  [updated.food_packing, reserve.food_packing] = split(updated.food_packing, reserve.food_packing);
  [updated.assignments, reserve.assignments] = split(updated.assignments, reserve.assignments);
  updated.assignments = Object.fromEntries(Object.entries(updated.assignments).filter(([, id]) => people.has(id)));
  for (const packing of Object.values(updated.food_packing)) {
    if (packing.packer_id && !people.has(packing.packer_id)) packing.packer_id = null;
  }
  const locked = [...new Set([...updated.locked_ids, ...reserve.locked_ids])];
  updated.locked_ids = locked.filter(id => id in updated.assignments);
  reserve.locked_ids = locked.filter(id => id in reserve.assignments);
  const handoffs = [...new Set([...(updated.handoffs ?? []), ...reserve.handoffs])];
  updated.handoffs = handoffs.filter(id => activeCargo.has(id));
  reserve.handoffs = handoffs.filter(id => !activeCargo.has(id) && reserveCargo.has(id));
  updated.meal_reserve = reserve;
  return updated;
}
