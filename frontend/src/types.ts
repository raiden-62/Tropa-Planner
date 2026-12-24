import type { EquipmentOffer, EquipmentReport, EquipmentRules, EquipmentSet, FuelPlan, GearDetails } from './EquipmentPlanning';
import type { FoodPacking, IngredientFoodFields, MealFoodFields, ShoppingRow, TripFoodFields } from './foodTypes';
import type { Itinerary } from './Itinerary';
import type { CalendarEvent } from './TripCalendar';
import type { Profile } from './ParticipantProfile';
import type { SurveyAnswer } from './FoodSurvey';
import type { TicketPair } from './Tickets';
import type { Mixture, MixtureReport } from './Mixtures';

export const roles = ['Организатор', 'Завпит', 'Завснар', 'Ремонтник', 'Реммастер', 'Финансист', 'Медик', 'Участник'] as const;
export const categories = ['Лагерь', 'Кухня', 'Топливо', 'Ремнабор', 'Аптечка', 'Другое'] as const;
export const foodTags = ['мясо', 'рыба', 'молоко', 'глютен', 'орехи'] as const;
export type CarryCategory = { id: string; name: string; factor: number };
export const defaultCarryCategories: CarryCategory[] = [
  { id: 'standard', name: 'М', factor: 1 }, { id: 'light', name: 'Ж1', factor: 0.7 }, { id: 'lighter', name: 'Ж2', factor: 0.6 },
];
export type Participant = {
  id: string; name: string; role: typeof roles[number]; base_weight_g: number;
  gender: 'male' | 'female' | 'unspecified'; load_factor: number; exclusions?: (typeof foodTags[number])[]; exclusions_hidden?: boolean;
  load_category?: string | null;
  profile?: Profile;
  food_answers?: Record<string, SurveyAnswer>;
  tickets?: TicketPair;
  preferences?: { kind: 'product' | 'meal'; name: string; rating: 'love' | 'eat' | 'dislike' | 'untried' | 'avoid' | 'allergy' }[];
  preference_comment?: string; questionnaire_complete?: boolean;
};
export type Ingredient = { id: string; name: string; grams: number; kcal_per_100: number | null; tags: string[]; carry_mode: 'meal' | 'shared';
  eater_count_override?: number | null; weight_override_g?: number | null; packing_note?: string } & IngredientFoodFields;
export type Meal = { id: string; day: number; kind: 'Завтрак' | 'Обед' | 'Ужин' | 'Перекус'; title: string; ingredients: Ingredient[]; cooking_minutes: number } & MealFoodFields;
export type MealReserve = {
  meals: Meal[]; skipped_meals: { day: number; kind: Meal['kind'] }[]; food_packing: Record<string, FoodPacking>;
  assignments: Record<string, string>; locked_ids: string[]; handoffs: string[];
};
export type PortionNorm = { first_g?: number | null; second_g?: number | null };
export type Gear = { id: string; name: string; category: typeof categories[number]; weight_g: number | null; owner: string; packed: boolean; equipment?: GearDetails;
  holder?: string; returned_on?: string | null; in_reserve?: boolean; description?: string; weight_factor?: number };
export type TripStatus = 'preparation' | 'finalized' | 'ready' | 'archived';
export type Season = 'unspecified' | 'spring' | 'summer' | 'autumn' | 'winter';
export type HotMeals = 'all' | 'breakfast_dinner' | 'none';
export type Permission = 'food' | 'equipment' | 'repair' | 'first_aid' | 'distribution';
export type Readiness = {
  status: TripStatus; label: string; blockers: string[]; incomplete: number; total: number;
  can_finalize: boolean; can_depart: boolean;
};
export type Trip = {
  kit_requirements?: Record<string,string>;
  schema_version: 2; id: string; version: number; title: string; region: string; start_date: string; end_date: string; notes: string;
  participants: Participant[]; meals: Meal[]; gear: Gear[]; assignments: Record<string, string>;
  locked_ids: string[]; distribution_hash: string | null; food_packing: Record<string, FoodPacking>;
  overnights?: number | null; season?: Season; conditions?: string; hot_meals?: HotMeals; route_url?: string | null;
  status?: TripStatus; handoffs?: string[];
  itinerary?: Itinerary;
  utc_offset_minutes?: number;
  calendar?: CalendarEvent[];
  meal_reserve?: MealReserve;
  food_norms?: Record<string, PortionNorm>;
  food_second_period_day?: number | null;
  food_attendance?: Record<number, string[]>;
  food_mixtures?: Mixture[];
  carry_categories?: CarryCategory[];
  equipment_offers?: EquipmentOffer[]; equipment_sets?: EquipmentSet[]; fuel_plan?: FuelPlan; equipment_rules?: EquipmentRules;
} & TripFoodFields;
export type Cargo = { id: string; name: string; category: string; weight_g: number | null; packed: boolean; kind: 'food' | 'gear'; product?: string; scope?: 'meal' | 'shared' | 'reserve'; content_g?: number; packaging_g?: number; uses?: { day: number; kind: string; meal: string; grams: number }[]; packer_id?: string | null; portioned?: boolean; handed_over?: boolean };
export type OutingContext = { trip_id: string; archived: boolean; entries: { id: string; title: string; start_date: string; end_date: string; status: TripStatus }[] };
export type Envelope = { access: { duties?: string[]; role: 'organizer' | 'member'; participant_id: string; can_edit: boolean; linked_participant_ids?: string[]; permissions?: Permission[]; questionnaires_pending?: string[]; profiles_pending?: string[]; can_read_food_answers?: boolean }; trip: Trip; outings?: OutingContext; cargo: Cargo[]; shopping: { name: string; grams: number }[]; procurement?: ShoppingRow[]; readiness?: Readiness; equipment?: EquipmentReport; mixtures?: Record<string, MixtureReport>; summary: {
  days: number; food_g: number; gear_g: number; total_g: number; packed: number; item_count: number;
  kcal_per_person_day: number | null; distribution_valid: boolean; loads: Record<string, number>; targets: Record<string, number>; warnings: string[]; unknown_weight_ids?: string[];
} };
export type TripBrief = { id: string; title: string; region: string; start_date: string; status?: TripStatus };
export type View = 'day' | 'overview' | 'preparation' | 'participants' | 'route' | 'calendar' | 'tasks' | 'gear' | 'personal-kit' | 'repair' | 'first-aid'
  | 'preferences' | 'food' | 'norms' | 'catalog' | 'expenses' | 'medical' | 'settings' | 'balance' | 'history';
export const uid = () => crypto.randomUUID().replaceAll('-', '');
export type AccountSession = { user: { id: string; name: string; email: string }; csrf_token: string };
