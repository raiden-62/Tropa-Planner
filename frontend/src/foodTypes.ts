import type { Meal } from './types';

export const mealKinds = ['Завтрак', 'Обед', 'Ужин', 'Перекус'] as const;
export const nutrientKeys = ['kcal', 'protein', 'fat', 'carbs'] as const;
export type NutrientKey = typeof nutrientKeys[number];
export type NutrientRange = { minimum: number | null; maximum: number | null };
export type NutritionTargets = Record<NutrientKey, NutrientRange>;
export type IngredientFoodFields = {
  protein_per_100?: number | null;
  fat_per_100?: number | null;
  carbs_per_100?: number | null;
  composition_known?: boolean;
};
export type MealFoodFields = { eater_ids?: string[] | null; requires_heat?: boolean | null; water_ml?: number | null };
export type Product = IngredientFoodFields & {
  name: string;
  unit: 'г' | 'мл' | 'шт';
  grams_per_unit: number | null;
  tags: string[];
  kcal_per_100: number | null;
};
export type PurchaseSettings = {
  in_stock_g: number | null;
  package_g: number | null;
  yield_percent: number;
  reserve_percent: number;
  reserve_g: number;
  buyer_id: string | null;
  purchased: boolean;
};
export type FoodPacking = {
  packaging_g: number;
  packed: boolean;
  packer_id?: string | null;
  portioned?: boolean;
  handed_over?: boolean;
};
export type TripFoodFields = {
  products?: Product[];
  recipes?: Meal[];
  use_builtin_recipes?: boolean;
  purchase_settings?: Record<string, PurchaseSettings>;
  nutrition_targets?: NutritionTargets;
  skipped_meals?: { day: number; kind: Meal['kind'] }[];
};
export type FoodUse = { day: number; kind: string; meal: string; grams: number };
export type ShoppingRow = {
  id: string;
  name: string;
  grams: number;
  reserve_g: number;
  required_g: number;
  in_stock_g: number | null;
  missing_g: number | null;
  package_g: number | null;
  package_count: number | null;
  purchase_g: number | null;
  surplus_g: number | null;
  buyer_id: string | null;
  purchased: boolean;
  uses: FoodUse[];
};
export type FoodCatalogData = { products: Product[]; recipes: Meal[] };
