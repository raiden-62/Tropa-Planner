export const roles = ['Организатор', 'Завпит', 'Завснар', 'Ремонтник', 'Медик', 'Участник'] as const;
export const categories = ['Лагерь', 'Кухня', 'Топливо', 'Ремнабор', 'Аптечка', 'Другое'] as const;
export const foodTags = ['мясо', 'рыба', 'молоко', 'глютен', 'орехи'] as const;
export type Participant = {
  id: string; name: string; role: typeof roles[number]; base_weight_g: number;
  gender: 'male' | 'female' | 'unspecified'; load_factor: number; exclusions?: (typeof foodTags[number])[]; exclusions_hidden?: boolean;
};
export type Ingredient = { id: string; name: string; grams: number; kcal_per_100: number; tags: string[]; carry_mode: 'meal' | 'shared' };
export type Meal = { id: string; day: number; kind: 'Завтрак' | 'Обед' | 'Ужин' | 'Перекус'; title: string; ingredients: Ingredient[]; cooking_minutes: number };
export type Gear = { id: string; name: string; category: typeof categories[number]; weight_g: number; owner: string; packed: boolean };
export type Trip = {
  schema_version: 2; id: string; version: number; title: string; region: string; start_date: string; end_date: string; notes: string;
  participants: Participant[]; meals: Meal[]; gear: Gear[]; assignments: Record<string, string>;
  locked_ids: string[]; distribution_hash: string | null; food_packing: Record<string, { packaging_g: number; packed: boolean }>;
};
export type Cargo = { id: string; name: string; category: string; weight_g: number; packed: boolean; kind: 'food' | 'gear'; product?: string; scope?: 'meal' | 'shared'; content_g?: number; packaging_g?: number; uses?: { day: number; kind: string; meal: string; grams: number }[] };
export type Envelope = { access: { role: 'organizer' | 'member'; participant_id: string; can_edit: boolean; linked_participant_ids?: string[] }; trip: Trip; cargo: Cargo[]; shopping: { name: string; grams: number }[]; summary: {
  days: number; food_g: number; gear_g: number; total_g: number; packed: number; item_count: number;
  kcal_per_person_day: number; distribution_valid: boolean; loads: Record<string, number>; targets: Record<string, number>; warnings: string[];
} };
export type TripBrief = { id: string; title: string; region: string; start_date: string };
export type View = 'overview' | 'participants' | 'food' | 'gear' | 'balance';
export const uid = () => crypto.randomUUID().replaceAll('-', '');
export type AccountSession = { user: { id: string; name: string; email: string }; csrf_token: string };
