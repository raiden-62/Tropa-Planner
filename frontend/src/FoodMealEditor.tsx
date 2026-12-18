import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Modal } from './Editors';
import { mealKinds } from './foodTypes';
import type { Product } from './foodTypes';
import { foodTags, uid } from './types';
import type { Ingredient, Meal, Participant } from './types';
import { defaultShared } from './utils';

type Props = {
  meal: Meal | null;
  day: number;
  kind?: Meal['kind'];
  participants?: Participant[];
  attendance?: readonly string[];
  otherMeals?: Meal[];
  products?: Product[];
  recipes?: Meal[];
  catalogMode?: boolean;
  normFor?: (meal: Meal, item: Ingredient) => number;
  close: () => void;
  submit: (meal: Meal) => void;
  remove?: () => void;
};

const emptyIngredient = (): Ingredient => ({
  id: uid(), name: '', grams: 80, kcal_per_100: null, tags: [], carry_mode: 'meal', composition_known: false,
});

export function FoodMealEditor({ meal, day, kind = 'Завтрак', participants = [], attendance = participants.map(person => person.id), otherMeals = [], products = [], recipes = [], catalogMode = false, normFor, close, submit, remove }: Props) {
  const [draft, setDraft] = useState<Meal>(() => meal ? structuredClone(meal) : {
    id: uid(), day, kind, title: '', cooking_minutes: 10, requires_heat: true, ingredients: [emptyIngredient()],
    eater_ids: otherMeals.some(item => item.day === day && item.kind === kind)
      ? participants.filter(person => !otherMeals.some(item => item.day === day && item.kind === kind && (item.eater_ids?.includes(person.id) ?? true))).map(person => person.id)
      : null,
  });
  const [error, setError] = useState('');
  const useRecipe = (id: string) => {
    const recipe = recipes.find(entry => entry.id === id);
    if (recipe) setDraft({ ...structuredClone(recipe), id: draft.id, day: draft.day, kind: draft.kind, eater_ids: draft.eater_ids });
  };
  const changeIngredient = (id: string, patch: Partial<Ingredient>) => {
    setDraft(old => ({ ...old, ingredients: old.ingredients.map(item => item.id === id ? { ...item, ...patch } : item) }));
  };
  const submitMeal = () => {
    const title = draft.title.trim();
    if (!title || draft.ingredients.some(item => !item.name.trim())) { setError('Укажите название блюда и всех ингредиентов.'); return; }
    if (!catalogMode) {
      const diners = draft.eater_ids ?? participants.map(person => person.id);
      const competing = otherMeals.filter(item => item.id !== draft.id && item.day === draft.day && item.kind === draft.kind);
      if (!diners.length) { setError('Выберите хотя бы одного едока.'); return; }
      if (competing.some(item => !item.eater_ids || item.eater_ids.some(id => diners.includes(id)))) {
        setError('Некоторые едоки уже указаны у другого блюда этого приёма пищи.'); return;
      }
    }
    submit({ ...draft, title, ingredients: draft.ingredients.map(item => ({ ...item, name: item.name.trim() })), eater_ids: catalogMode ? null : draft.eater_ids });
  };
  return <Modal title={catalogMode ? 'Рецепт похода' : meal ? 'Изменить блюдо' : 'Добавить блюдо'} close={close} wide>
    <form onSubmit={event => { event.preventDefault(); submitMeal(); }}>
      <div className="form-fields food-form">
        {!catalogMode && recipes.some(entry => entry.kind === draft.kind) && <label>Взять за основу рецепт<select defaultValue="" onChange={event => useRecipe(event.target.value)}><option value="">Выберите рецепт</option>{recipes.filter(entry => entry.kind === draft.kind).map(entry => <option key={entry.id} value={entry.id}>{entry.title}</option>)}</select></label>}
        <div className="form-row">
          <label>Название блюда<input autoFocus required maxLength={120} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
          <label>Приём пищи<select disabled={!catalogMode} value={draft.kind} onChange={event => setDraft({ ...draft, kind: event.target.value as Meal['kind'] })}>{mealKinds.map(label => <option key={label}>{label}</option>)}</select></label>
        </div>
        {!catalogMode && <div>
          <label className="food-check"><input type="checkbox" checked={draft.eater_ids == null} onChange={event => setDraft({ ...draft, eater_ids: event.target.checked ? null : participants.map(person => person.id) })} />Для всей группы</label>
          {draft.eater_ids != null && <div className="choice-chips">{participants.map(person => <label key={person.id} className="choice"><input type="checkbox" checked={draft.eater_ids!.includes(person.id)} onChange={event => setDraft({ ...draft, eater_ids: event.target.checked ? [...draft.eater_ids!, person.id] : draft.eater_ids!.filter(id => id !== person.id) })} />{person.name}</label>)}</div>}
        </div>}
        <h3>Ингредиенты на одну порцию</h3>
        {draft.ingredients.map(item => <IngredientForm key={item.id} item={item} products={products} norm={normFor?.(draft, item) ?? item.grams} actual={catalogMode ? null : attendance.filter(id => draft.eater_ids == null || draft.eater_ids.includes(id)).length} change={patch => changeIngredient(item.id, patch)} remove={draft.ingredients.length > 1 ? () => setDraft({ ...draft, ingredients: draft.ingredients.filter(ingredient => ingredient.id !== item.id) }) : undefined} />)}
        <button type="button" className="text-button" disabled={draft.ingredients.length >= 30} onClick={() => setDraft({ ...draft, ingredients: [...draft.ingredients, emptyIngredient()] })}><Plus size={15} />Ещё ингредиент</button>
        <div className="form-row">
          <label>Время приготовления, мин<input type="number" required min={0} max={180} value={draft.cooking_minutes} onChange={event => setDraft({ ...draft, cooking_minutes: Number(event.target.value) })} /></label>
          <label>Вода на порцию, мл<input type="number" min={0} max={5000} step="any" value={draft.water_ml ?? ''} placeholder="Неизвестно" onChange={event => setDraft({ ...draft, water_ml: event.target.value === '' ? null : Number(event.target.value) })} /></label>
        </div>
        <label className="food-check"><input type="checkbox" checked={draft.requires_heat ?? draft.cooking_minutes > 0} onChange={event => setDraft({ ...draft, requires_heat: event.target.checked })} />Нужен нагрев</label>
        {error && <p className="inline-error" role="alert">{error}</p>}
        {remove && meal && <button type="button" className="text-button danger" onClick={remove}><Trash2 size={15} />Удалить {catalogMode ? 'копию рецепта' : 'блюдо'}</button>}
      </div>
      <div className="modal-actions"><button type="button" className="button secondary" onClick={close}>Отмена</button><button className="button primary">Применить</button></div>
    </form>
  </Modal>;
}

export const nutritionInputs = [
  ['kcal_per_100', 'Ккал', 1000], ['protein_per_100', 'Белки, г', 100],
  ['fat_per_100', 'Жиры, г', 100], ['carbs_per_100', 'Углеводы, г', 100],
] as const;

function IngredientForm({ item, products, norm, actual, change, remove }: { item: Ingredient; products: Product[]; norm: number; actual: number | null; change: (patch: Partial<Ingredient>) => void; remove?: () => void }) {
  const product = products.find(entry => entry.name === item.name);
  const applyProduct = (name: string) => {
    const entry = products.find(candidate => candidate.name === name);
    if (!entry) return;
    change({ name: entry.name, tags: [...entry.tags], carry_mode: defaultShared(name) ? 'shared' : 'meal', composition_known: entry.composition_known,
      kcal_per_100: entry.kcal_per_100, protein_per_100: entry.protein_per_100, fat_per_100: entry.fat_per_100, carbs_per_100: entry.carbs_per_100 });
  };
  return <div className="ingredient-editor food-form">
    <div className="form-row">
      <label>Продукт<input required maxLength={80} value={item.name} onChange={event => change({ name: event.target.value, carry_mode: defaultShared(event.target.value) ? 'shared' : 'meal', composition_known: false })} /></label>
      <label>Масса порции, г<input type="number" min={0.001} max={5000} step="any" required value={item.grams || ''} onChange={event => change({ grams: Number(event.target.value) })} /></label>
    </div>
    {norm !== item.grams && <p>Норма выбранного периода — {norm.toLocaleString('ru-RU')} г.</p>}
    {actual !== null && <div className="form-row">
      <label>Едоков для продукта<input type="number" min={0} max={40} step={1} placeholder={String(actual)} value={item.eater_count_override ?? ''} onChange={e => change({ eater_count_override: e.target.value ? e.target.valueAsNumber : null })} /></label>
      <label>Ручной вес, г<input type="number" min={0} max={200000} step="any"
        placeholder={String(Number((norm * (item.eater_count_override ?? actual)).toFixed(3)))}
        value={item.weight_override_g ?? ''} onChange={e => change({ weight_override_g: e.target.value ? e.target.valueAsNumber : null })} /></label>
      <label>Примечание к фасовке<input maxLength={500} value={item.packing_note ?? ''} onChange={e => change({ packing_note: e.target.value })} /></label>
    </div>}
    {products.length > 0 && <label>Данные из каталога<select value="" onChange={event => applyProduct(event.target.value)}><option value="">Выбрать продукт</option>{products.map(entry => <option key={entry.name}>{entry.name}</option>)}</select></label>}
    {product && product.unit !== 'г' && (product.grams_per_unit ? <label>Количество, {product.unit}<input type="number" min={0} step={product.unit === 'шт' ? 1 : 'any'} value={Number((item.grams / product.grams_per_unit).toFixed(3)) || ''} onChange={event => change({ grams: Number(event.target.value) * product.grams_per_unit! })} /></label> : <p className="form-help">Чтобы пересчитать {product.unit} в граммы, укажите массу единицы в каталоге.</p>)}
    <label>Как нести<select value={item.carry_mode} onChange={event => change({ carry_mode: event.target.value as Ingredient['carry_mode'] })}><option value="meal">Отдельно на приём пищи</option><option value="shared">Общий запас на поход</option></select></label>
    <label className="food-check"><input type="checkbox" checked={item.composition_known ?? true} onChange={event => change({ composition_known: event.target.checked })} />Состав известен</label>
    <div className="small-chips"><span>Содержит</span>{foodTags.map(tag => <label className="mini-choice" key={tag}><input type="checkbox" checked={item.tags.includes(tag)} onChange={event => change({ tags: event.target.checked ? [...item.tags, tag] : item.tags.filter(value => value !== tag) })} />{tag}</label>)}</div>
    <details><summary>Пищевая ценность на 100 г</summary><div className="food-number-grid">{nutritionInputs.map(([field, label, max]) => <label key={field}>{label}<input type="number" min={0} max={max} step="any" placeholder="Неизвестно" value={item[field] ?? ''} onChange={event => change({ [field]: event.target.value === '' ? null : Number(event.target.value) })} /></label>)}</div></details>
    {remove && <button type="button" className="text-button danger" onClick={remove}><Trash2 size={15} />Удалить ингредиент</button>}
  </div>;
}
