import type { Ingredient, Meal, Participant, Trip } from './types';
import { nutrientKeys } from './foodTypes';
import type { NutrientKey, NutritionTargets, PurchaseSettings, ShoppingRow } from './foodTypes';
import type { MixtureReport } from './Mixtures';

export const foodProductKey = (name: string) => name.toLowerCase().replaceAll('ё', 'е').trim().replace(/\s+/g, ' ');
export const foodDayPeople = (trip: Trip, day: number) => trip.food_attendance?.[day] ?? trip.participants.map(person => person.id);
export function foodMealPeople(trip: Trip, meal: Meal) {
  const attending = foodDayPeople(trip, meal.day);
  return meal.eater_ids == null ? attending : meal.eater_ids.filter(id => attending.includes(id));
}
export const eaterCount = (trip: Trip, meal: Meal) => foodMealPeople(trip, meal).length;
export const foodNormKey = (kind: Meal['kind'], product: string) => `${kind}:${foodProductKey(product)}`;
export function portionNorm(trip: Trip, meal: Meal, item: Ingredient) {
  const norm = trip.food_norms?.[foodNormKey(meal.kind, item.name)];
  const secondPeriod = trip.food_second_period_day != null && meal.day >= trip.food_second_period_day;
  return (secondPeriod ? norm?.second_g : null) ?? norm?.first_g ?? item.grams;
}
export const ingredientMass = (trip: Trip, meal: Meal, item: Ingredient) =>
  item.weight_override_g ?? portionNorm(trip, meal, item) * (item.eater_count_override ?? eaterCount(trip, meal));
export const decimalAmount = (value: number) => Number(value.toFixed(3));
export const roundGrams = (value: number) => Math.round(Number(value.toPrecision(14)));

export const defaultPurchase: PurchaseSettings = {
  in_stock_g: null, package_g: null, yield_percent: 100,
  reserve_percent: 0, reserve_g: 0, buyer_id: null, purchased: false,
};

export function shoppingRows(trip: Trip): ShoppingRow[] {
  const rows = new Map<string, Pick<ShoppingRow, 'id' | 'name' | 'grams' | 'uses'>>();
  for (const meal of trip.meals) {
    for (const ingredient of meal.ingredients) {
      const id = foodProductKey(ingredient.name);
      const row = rows.get(id) ?? { id, name: ingredient.name, grams: 0, uses: [] };
      const grams = ingredientMass(trip, meal, ingredient);
      row.grams += grams;
      row.uses.push({ day: meal.day, kind: meal.kind, meal: meal.title, grams: decimalAmount(grams) });
      rows.set(id, row);
    }
  }
  for (const [id, settings] of Object.entries(trip.purchase_settings ?? {})) {
    if (!settings.reserve_g || rows.has(id)) continue;
    const name = trip.products?.find(product => foodProductKey(product.name) === id)?.name ?? id;
    rows.set(id, { id, name, grams: 0, uses: [] });
  }
  return [...rows.values()].map(row => {
    const settings = trip.purchase_settings?.[row.id] ?? defaultPurchase;
    const reserve_g = roundGrams(settings.reserve_g || row.grams * settings.reserve_percent / 100);
    const required = (row.grams + reserve_g) * 100 / settings.yield_percent;
    const stock = settings.in_stock_g;
    const missing = stock == null ? null : Math.max(0, required - stock);
    const ratio = settings.package_g && missing != null ? Number((missing / settings.package_g).toPrecision(14)) : null;
    const package_count = ratio === null ? null : Math.ceil(ratio);
    const purchase = package_count === null ? missing : package_count * settings.package_g!;
    return {
      ...row, grams: decimalAmount(row.grams), reserve_g, required_g: decimalAmount(required),
      in_stock_g: stock, missing_g: missing == null ? null : decimalAmount(missing), package_g: settings.package_g,
      package_count, purchase_g: purchase == null ? null : decimalAmount(purchase),
      surplus_g: purchase == null || stock == null ? null : decimalAmount(Math.max(0, stock + purchase - required)),
      buyer_id: settings.buyer_id, purchased: settings.purchased,
    };
  }).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

const nutritionFields = {
  kcal: { field: 'kcal_per_100', label: 'Калорийность', unit: 'ккал' },
  protein: { field: 'protein_per_100', label: 'Белки', unit: 'г' },
  fat: { field: 'fat_per_100', label: 'Жиры', unit: 'г' },
  carbs: { field: 'carbs_per_100', label: 'Углеводы', unit: 'г' },
} as const;
export { nutritionFields };

type NutritionValue = { known: number; unknown: Set<string> };
type Nutrition = Record<NutrientKey, NutritionValue>;

export function nutritionTotals(trip: Trip, meals = trip.meals, mixtures: Record<string, MixtureReport> = {}): Nutrition {
  const value = (): NutritionValue => ({ known: 0, unknown: new Set<string>() });
  const result = { kcal: value(), protein: value(), fat: value(), carbs: value() };
  for (const meal of meals) {
    for (const ingredient of meal.ingredients) {
      const grams = ingredientMass(trip, meal, ingredient);
      if (!grams) continue;
      for (const key of nutrientKeys) {
        const values = mixtures[foodProductKey(ingredient.name)]?.nutrition ?? ingredient;
        const measure = values[nutritionFields[key].field];
        if (measure == null) result[key].unknown.add(ingredient.name);
        else result[key].known += grams * measure / 100;
      }
    }
  }
  return result;
}

export const emptyTargets = (): NutritionTargets => ({
  kcal: { minimum: null, maximum: null }, protein: { minimum: null, maximum: null },
  fat: { minimum: null, maximum: null }, carbs: { minimum: null, maximum: null },
});

type PreferenceProfile = Participant & { preferences?: { kind: 'product' | 'meal'; name: string; rating: string }[] };

export function dietWarnings(trip: Trip): string[] {
  const warnings = [];
  for (const meal of trip.meals) {
    const diners = trip.participants.filter(person => foodMealPeople(trip, meal).includes(person.id)) as PreferenceProfile[];
    const hard = (person: PreferenceProfile) => (person.preferences ?? []).filter(item => item.rating === 'avoid' || item.rating === 'allergy');
    const conflict = diners.some(person => {
      const restrictions = hard(person);
      return restrictions.some(rule => rule.kind === 'meal' && foodProductKey(rule.name) === foodProductKey(meal.title)) || meal.ingredients.some(ingredient =>
        ingredient.tags.some(tag => (person.exclusions as string[] | undefined)?.includes(tag)) ||
        restrictions.some(rule => rule.kind === 'product' && foodProductKey(rule.name) === foodProductKey(ingredient.name)),
      );
    });
    if (conflict) warnings.push(`День ${meal.day}, ${meal.title}: есть исключённые группой продукты`);
    if (meal.ingredients.some(item => item.composition_known === false) && diners.some(person => !!person.exclusions?.length || !!hard(person).length)) {
      warnings.push(`День ${meal.day}, ${meal.title}: состав не позволяет подтвердить совместимость с пищевыми ограничениями`);
    }
  }
  return warnings;
}
