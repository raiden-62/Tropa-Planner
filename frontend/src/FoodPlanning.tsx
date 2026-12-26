import { useEffect, useState } from 'react';
import { ProductCatalog, RecipeNorms } from './FoodCatalogGrids';
import { FoodMealEditor, nutritionInputs } from './FoodMealEditor';
import { Modal } from './Editors';
import Packing from './Packing';
import { FoodMatrix } from './FoodMatrix';
import { ShortFoodGrid } from './ShortFoodGrid';
import LoadBreakdown from './LoadBreakdown';
import { Mixtures, type MixtureReport } from './Mixtures';
import { defaultPurchase, eaterCount, emptyTargets, foodDayPeople, foodMealPeople, foodProductKey, nutritionFields, nutritionTotals, portionNorm, shoppingRows } from './food';
import { mealKinds, nutrientKeys } from './foodTypes';
import type { FoodCatalogData, NutritionTargets, Product, PurchaseSettings, ShoppingRow } from './foodTypes';
import { uid, type Cargo, type Meal, type Trip } from './types';
import { daysCount, getCargo, mealWeight, request, weight } from './utils';
import './food.css';

type Props = {
  trip: Trip;
  edit: (change: (draft: Trip) => void, affectsBalance?: boolean) => void;
  editGrid: Props['edit'];
  onEditorActive: (active: boolean) => void;
  canEdit: boolean;
  canBalance: boolean;
  initialView?: FoodView;
  initialUnassigned?: boolean;
  generate?: (include: boolean) => void;
  proposeMenu?: () => void;
  assign: (id: string, person: string) => void;
  toggle: (item: Cargo) => void;
  splitPackage?: (item: Cargo, grams: number, carrier: string | null) => Promise<void>;
  mixtures?: Record<string, MixtureReport>;
  preparationTask?: (title: string) => Promise<void>;
};

const EMPTY_CATALOG: FoodCatalogData = { products: [], recipes: [] };
export type FoodView = 'menu' | 'shopping' | 'packing' | 'catalog' | 'norms' | 'load';
type Dialog = { kind: 'meal' | 'recipe'; meal: Meal | null; slot: Meal['kind']; day?: number }
  | { kind: 'product'; product?: Product }
  | { kind: 'purchase'; row?: ShoppingRow }
  | { kind: 'targets' };

export default function FoodPlanning({ trip, edit, editGrid, onEditorActive, canEdit, canBalance, initialView = 'menu', initialUnassigned = false, generate, proposeMenu, assign, toggle, splitPackage, mixtures = {}, preparationTask }: Props) {
  const [view, setView] = useState<FoodView>(initialView);
  const [catalogView, setCatalogView] = useState<'products' | 'recipes' | 'mixtures'>('products');
  const [selectedDay, setDay] = useState(1);
  const [matrix, setMatrix] = useState(() => !initialUnassigned);
  const [matrixProduct, setMatrixProduct] = useState('');
  const [slot, setSlot] = useState<Meal['kind']>('Завтрак');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [catalog, setCatalog] = useState(EMPTY_CATALOG);
  const [error, setError] = useState('');
  const days = daysCount(trip);
  const day = Math.min(days, selectedDay);
  const attendance = foodDayPeople(trip, day);
  const personDays = Array.from({ length: days }, (_, index) => foodDayPeople(trip, index + 1).length).reduce((sum, count) => sum + count, 0);

  useEffect(() => {
    let active = true;
    request<FoodCatalogData>('/food/catalog').then(result => { if (active) setCatalog(result); })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);

  const recipes = [...new Map([...(trip.use_builtin_recipes === false ? [] : catalog.recipes), ...(trip.recipes ?? [])].map(recipe => [recipe.id, recipe])).values()];
  const blendProducts = (trip.food_mixtures ?? []).flatMap(recipe => {
    const data = mixtures[foodProductKey(recipe.name)];
    return data ? [{ name: recipe.name, unit: 'г' as const, grams_per_unit: null, tags: data.tags,
      composition_known: data.composition_known, ...data.nutrition }] : [];
  });
  const products = [...new Map([...catalog.products, ...(trip.products ?? []), ...blendProducts].map(product => [foodProductKey(product.name), product])).values()];
  const dailyMeals = trip.meals.filter(meal => meal.day === day);
  const skipped = (day: number, kind: Meal['kind']) => trip.skipped_meals?.some(slot => slot.day === day && slot.kind === kind);
  const close = () => setDialog(null);
  const rows = shoppingRows(trip);

  function toggleSkipped(day: number, kind: Meal['kind']) {
    if (!skipped(day, kind) && trip.meals.some(meal => meal.day === day && meal.kind === kind) && !window.confirm('Пропустить приём пищи? Его блюда, фасовка и назначения будут удалены.')) return;
    edit(draft => {
      const slots = draft.skipped_meals ?? [];
      if (skipped(day, kind)) draft.skipped_meals = slots.filter(slot => slot.day !== day || slot.kind !== kind);
      else {
        draft.skipped_meals = [...slots, { day, kind }];
        draft.meals = draft.meals.filter(meal => meal.day !== day || meal.kind !== kind);
      }
    });
  }

  const editMeal = dialog?.kind === 'meal' || dialog?.kind === 'recipe' ? dialog : null;
  return <section className="food-planning">
    <div className="toolbar">
      <div className="segmented" aria-label="Разделы питания">
        {([['menu', 'Меню'], ['packing', 'Фасовка'], ['load', days < 4 ? 'Кто несёт' : 'Нагрузка'], ['norms', 'Нормы'], ['catalog', 'Продукты и рецепты']] as const).map(([id, label]) =>
          <button key={id} className={view === id ? 'selected' : ''} aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>)}
      </div>
      {view === 'menu' && proposeMenu && <button className="button secondary" onClick={proposeMenu}>Предложить меню с ИИ</button>}
      {generate && <details><summary className="button primary">Распределить продукты</summary><div className="toolbar">
        <button className="button secondary" onClick={() => generate(true)}>С учётом снаряжения</button>
        <button className="button secondary" onClick={() => generate(false)}>Без учёта снаряжения</button>
      </div></details>}
    </div>
    {error && <p className="error-banner" role="alert">{error}</p>}
    {days >= 4 && (view === 'menu' || view === 'packing') && <div className="toolbar">
      <button className="button secondary" onClick={() => setMatrix(!matrix)}>{matrix ? 'Список' : 'Таблица'}</button>
      <label>День <select aria-label="День раскладки" value={day} onChange={event => setDay(Number(event.target.value))}>
        {Array.from({ length: days }, (_, index) => <option value={index + 1} key={index}>День {index + 1}</option>)}
      </select></label>
      {view === 'menu' && canEdit && <><label>Приём <select value={slot} onChange={event => setSlot(event.target.value as Meal['kind'])}>
        {mealKinds.map(kind => <option key={kind}>{kind}</option>)}
      </select></label><button className="button primary" disabled={skipped(day, slot)}
        onClick={() => setDialog({ kind: 'meal', meal: null, slot, day })}>Добавить приём</button></>}
    </div>}
    {days >= 4 && matrix && (view === 'menu' || view === 'packing') &&
      <FoodMatrix trip={trip} packing={view === 'packing'} canEdit={canEdit} canBalance={canBalance} edit={editGrid} mixtures={mixtures}
        onEditorActive={onEditorActive}
        onSelect={(next, product) => { setDay(next); setMatrixProduct(product); }}
        onOpen={(next, product, kind) => {
          setDay(next);
          setMatrixProduct(product);
          if (view === 'menu') {
            const meal = trip.meals.find(row => row.day === next && row.kind === kind &&
              row.ingredients.some(item => foodProductKey(item.name) === foodProductKey(product)));
            if (meal && canEdit) setDialog({ kind: 'meal', meal, slot: meal.kind, day: next });
          }
        }} />}
    {view === 'menu' && <>
      {!!trip.meal_reserve?.meals.length && <p>В резерве блюд: {trip.meal_reserve.meals.length}. Чтобы вернуть их в меню, расширьте даты похода.</p>}
      <details className="panel workflow-panel">
        <summary>Едоки по дням</summary>
        <label>День <select aria-label="День питания" value={day} onChange={event => setDay(Number(event.target.value))}>
          {Array.from({ length: days }, (_, index) => <option key={index + 1} value={index + 1}>День {index + 1} · {foodDayPeople(trip, index + 1).length} чел.</option>)}
        </select></label>
        <div className="choice-chips">{trip.participants.map(person => <label className="choice" key={person.id}>
          <input type="checkbox" checked={attendance.includes(person.id)} disabled={!canEdit} onChange={event => {
            const checked = event.target.checked;
            edit(draft => {
              const days = draft.food_attendance ??= {};
              days[day] = checked ? [...attendance, person.id] : attendance.filter(id => id !== person.id);
              if (days[day].length === draft.participants.length) delete days[day];
            });
          }} />{person.name}
        </label>)}</div>
      </details>
      {days < 4 && <>
        {canEdit && <div className="toolbar">
          <label>День <select value={day} onChange={event => setDay(Number(event.target.value))}>
            {Array.from({ length: days }, (_, index) => <option value={index + 1} key={index}>День {index + 1}</option>)}
          </select></label>
          <label>Приём <select value={slot} onChange={event => setSlot(event.target.value as Meal['kind'])}>
            {mealKinds.map(kind => <option key={kind}>{kind}</option>)}
          </select></label>
          <button className="button primary" disabled={skipped(day, slot)} onClick={() => setDialog({ kind: 'meal', meal: null, slot, day })}>Добавить приём</button>
        </div>}
        <ShortFoodGrid trip={trip} products={products} canEdit={canEdit} canBalance={canBalance} edit={editGrid} onEditorActive={onEditorActive}
          openMeal={meal => setDialog({ kind: 'meal', meal, slot: meal.kind, day: meal.day })}
          addProduct={meal => {
            if (meal.ingredients.length >= 30) return;
            const ingredient = { id: uid(), name: '', grams: 80, tags: [], kcal_per_100: null, carry_mode: 'meal' as const, composition_known: false };
            setDialog({ kind: 'meal', meal: { ...meal, ingredients: [...meal.ingredients, ingredient] }, slot: meal.kind, day: meal.day });
          }} onAddExtra={() => setDialog({ kind: 'purchase' })} />
      </>}
      {days >= 4 && <div className="toolbar">
        <label>Начало второго периода <select disabled={!canEdit} value={trip.food_second_period_day ?? ''} onChange={event => {
          const value = event.target.value;
          edit(draft => { draft.food_second_period_day = value ? Number(value) : null; });
        }}>
          <option value="">Один период</option>
          {Array.from({ length: Math.max(days, trip.food_second_period_day ?? 0) - 1 }, (_, index) => index + 2).map(index =>
            <option key={index} value={index}>День {index}{index > days ? ' · в резерве' : ''}</option>)}
        </select></label>
      </div>}
      <details open={days >= 4 ? !matrix : false} className="menu-day"><summary>Блюда и порции по дням</summary>
      {(days < 4 ? Array.from({ length: days }, (_, index) => index + 1) : [day]).map(menuDay => <section key={menuDay} className="menu-day">
      <h2>День {menuDay}</h2>
      <div className="food-grid">
        {mealKinds.map(kind => {
          const meals = trip.meals.filter(meal => meal.day === menuDay && meal.kind === kind);
          return <section className="panel workflow-panel" key={kind}>
            <div className="section-heading"><h3>{kind}</h3><span className="count-badge">{skipped(menuDay, kind) ? 'Пропуск' : `${meals.length} блюд`}</span></div>
            {meals.map(meal => <article className="food-row" key={meal.id}>
              <div><h3>{meal.title}</h3>
                <p>{eaterCount(trip, meal)} чел. · {weight(mealWeight(meal, trip))} · {meal.requires_heat ?? meal.cooking_minutes > 0 ? `Нагрев, ${meal.cooking_minutes} мин` : 'Без нагрева'}</p>
                <details><summary>Ингредиенты и едоки</summary>
                  <p>{trip.participants.filter(person => foodMealPeople(trip, meal).includes(person.id)).map(person => person.name).join(', ') || 'Нет едоков'}</p>
                  <ul>{meal.ingredients.map(item => <li key={item.id}>{item.name} · {weight(portionNorm(trip, meal, item))} на порцию
                    {item.weight_override_g != null && ` · вручную ${weight(item.weight_override_g)} · расчёт ${weight(portionNorm(trip, meal, item) * (item.eater_count_override ?? eaterCount(trip, meal)))}`}
                    {item.packing_note && ` · ${item.packing_note}`}
                  </li>)}</ul>
                  <NutritionValues trip={trip} meals={[meal]} mixtures={mixtures} />
                </details>
              </div>
              {canEdit && <button className="button secondary" onClick={() => setDialog({ kind: 'meal', meal, slot: kind, day: menuDay })}>Изменить</button>}
            </article>)}
            {!meals.length && !skipped(menuDay, kind) && <p>Меню ещё не составлено.</p>}
            {canEdit && <div className="workflow-actions">
              {!skipped(menuDay, kind) && <button className="button secondary" onClick={() => setDialog({ kind: 'meal', meal: null, slot: kind, day: menuDay })}>{meals.length ? 'Добавить вариант блюда' : 'Добавить блюдо'}</button>}
              <button className="button secondary" onClick={() => toggleSkipped(menuDay, kind)}>{skipped(menuDay, kind) ? 'Вернуть приём пищи' : 'Пропустить'}</button>
            </div>}
          </section>;
        })}
      </div>
      </section>)}
      </details>
      <section className="panel workflow-panel"><h2>Пищевая ценность</h2>
        <h3>День {day} · на всю группу</h3><NutritionValues trip={trip} meals={dailyMeals} mixtures={mixtures} />
        <h3>Весь поход · на всю группу</h3><NutritionValues trip={trip} meals={trip.meals} mixtures={mixtures} />
        <h3>В среднем на человека в день</h3>{personDays
          ? <NutritionValues trip={trip} meals={trip.meals} mixtures={mixtures} divisor={personDays} targets={trip.nutrition_targets} />
          : <p>Нет состава.</p>}
        {canEdit && <button className="button secondary" onClick={() => setDialog({ kind: 'targets' })}>Задать целевые диапазоны</button>}
      </section>
    </>}
    {view === 'packing' && <details className="panel workflow-panel">
      <summary>Запасы и резерв продуктов</summary><div className="section-heading"><div><h2>Закупка продуктов</h2><p>Вес для покупки учитывает выход после подготовки и отличается от веса в рюкзаках.</p></div>
        {canEdit && <div className="workflow-actions">
          <button className="button secondary" onClick={() => setDialog({ kind: 'purchase' })}>Добавить резерв</button>
          {rows.some(row => row.in_stock_g == null) && <button className="button secondary" onClick={() => {
            if (!window.confirm('Подтвердить, что по всем позициям с неизвестным запасом продуктов в наличии нет?')) return;
            edit(draft => {
              const settings = draft.purchase_settings ??= {};
              for (const row of rows.filter(item => item.in_stock_g == null)) settings[row.id] = { ...defaultPurchase, ...settings[row.id], in_stock_g: 0 };
            });
          }}>Подтвердить отсутствие запасов</button>}
        </div>}
      </div>
      {rows.length ? <div className="table-scroll"><table>
        <thead><tr><th>Продукт</th><th>Порции и резерв</th><th>Нужно / в наличии</th><th>Купить</th><th>Покупатель</th><th>Статус</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id}><td><strong>{row.name}</strong>
          {!!row.uses.length && <details><summary>В меню</summary><ul>{row.uses.map((use, i) => <li key={i}>День {use.day}, {use.meal} · {weight(use.grams)}</li>)}</ul></details>}
          {mixtures[row.id]?.complete && <details><summary>Ингредиенты смеси для закупки</summary><ul>{mixtures[row.id].components.map(part =>
            <li key={part.name}>{part.name} · {weight(part.weight_g * row.required_g / mixtures[row.id].weight_g)}</li>)}</ul></details>}
          {canEdit && <button className="text-button" onClick={() => setDialog({ kind: 'purchase', row })}>Настроить</button>}
        </td><td>{weight(row.grams)} + {weight(row.reserve_g)}</td><td>{weight(row.required_g)} / {weight(row.in_stock_g)}</td>
          <td>{weight(row.purchase_g)}{row.package_count != null && <small>{row.package_count} уп. по {weight(row.package_g)}</small>}<small>Остаток {weight(row.surplus_g)}</small></td>
          <td>{trip.participants.find(p => p.id === row.buyer_id)?.name ?? 'Не назначен'}</td>
          <td>{row.missing_g == null ? 'Уточнить запас' : row.missing_g === 0 ? 'Есть в наличии' : row.purchased ? 'Куплено' : 'Нужно купить'}</td></tr>)}</tbody>
      </table></div> : <p>Добавьте блюда или укажите отдельный резерв продукта.</p>}
    </details>}
    {view === 'packing' && <>
      <Packing trip={trip} edit={edit} canEdit={canEdit} canBalance={canBalance} assign={assign} toggle={toggle} day={day} setDay={setDay}
        product={days >= 4 && matrix ? matrixProduct : ''} onClearProduct={() => setMatrixProduct('')} splitPackage={splitPackage}
        initialUnassigned={initialUnassigned} />
    </>}
    {view === 'load' && <LoadBreakdown trip={trip} cargo={getCargo(trip)} />}
    {view === 'norms' && <RecipeNorms recipes={recipes}
      edit={canEdit ? recipe => setDialog({ kind: 'recipe', meal: recipe, slot: recipe.kind }) : undefined}
      add={canEdit ? kind => setDialog({ kind: 'recipe', meal: null, slot: kind }) : undefined}
      onEditorActive={onEditorActive} update={canEdit ? changed => editGrid(draft => {
        const ids = new Set(changed.map(recipe => recipe.id));
        const next = [...(draft.recipes ?? []).filter(recipe => !ids.has(recipe.id)), ...changed];
        if (next.length > 100) throw new Error('В походе можно хранить до 100 вариантов.');
        draft.recipes = next;
      }, false) : undefined} />}
    {view === 'catalog' && <>
      <div className="segmented" aria-label="Вид справочника">
        {([['products', 'Продукты'], ['recipes', 'Рецепты'], ['mixtures', 'Смеси и заготовки']] as const).map(([id, label]) =>
          <button key={id} className={id === catalogView ? 'selected' : ''} aria-pressed={id === catalogView} onClick={() => setCatalogView(id)}>{label}</button>)}
      </div>
      {catalogView === 'products' && <ProductCatalog products={products} mixtureKeys={new Set(blendProducts.map(product => foodProductKey(product.name)))}
        add={canEdit ? () => setDialog({ kind: 'product' }) : undefined}
        edit={canEdit ? product => setDialog({ kind: 'product', product }) : undefined}
        onEditorActive={onEditorActive} update={canEdit ? changed => editGrid(draft => {
          const keys = new Set(changed.map(product => foodProductKey(product.name)));
          const next = [...(draft.products ?? []).filter(product => !keys.has(foodProductKey(product.name))), ...changed];
          if (next.length > 200) throw new Error('В походе можно хранить до 200 продуктов.');
          draft.products = next;
        }, false) : undefined} />}
      {catalogView === 'mixtures' && <Mixtures recipes={trip.food_mixtures ?? []} reports={mixtures} products={products} editable={canEdit}
        update={value => edit(draft => { draft.food_mixtures = value; }, false)} task={preparationTask} />}
      {catalogView === 'recipes' && <section className="panel workflow-panel">
        <div className="section-heading"><h2>Рецепты</h2>{canEdit && <button className="button secondary" onClick={() => setDialog({ kind: 'recipe', meal: null, slot: 'Завтрак' })}>Добавить рецепт</button>}</div>
        <label className="packing-row"><input type="checkbox" checked={trip.use_builtin_recipes !== false} disabled={!canEdit}
          onChange={event => edit(draft => { draft.use_builtin_recipes = event.target.checked; }, false)} />Использовать исходные рецепты</label>
        <ul className="workflow-list">{recipes.map(recipe => <li className="food-row" key={recipe.id}>
          <span>{recipe.title}<small>{recipe.kind} · {recipe.cooking_minutes} мин</small></span>
          {canEdit && <button className="button secondary" onClick={() => setDialog({ kind: 'recipe', meal: recipe, slot: recipe.kind })}>Настроить копию</button>}
        </li>)}</ul>
      </section>}
    </>}
    {canEdit && editMeal && <FoodMealEditor
      meal={editMeal.meal} kind={editMeal.slot} day={editMeal.day ?? 1}
      normFor={editMeal.kind === 'meal' ? (meal, item) => portionNorm(trip, meal, item) : undefined}
      attendance={editMeal.kind === 'meal' ? foodDayPeople(trip, editMeal.day ?? 1) : undefined}
      participants={trip.participants} otherMeals={trip.meals} products={products} recipes={recipes} catalogMode={editMeal.kind === 'recipe'} close={close}
      submit={meal => {
        edit(draft => {
          const key = editMeal.kind === 'recipe' ? 'recipes' : 'meals';
          const entries = draft[key] ?? [];
          draft[key] = entries.some(entry => entry.id === meal.id) ? entries.map(entry => entry.id === meal.id ? meal : entry) : [...entries, meal];
        });
        close();
      }}
      remove={editMeal.meal && (editMeal.kind === 'meal' || trip.recipes?.some(recipe => recipe.id === editMeal.meal?.id)) ? () => {
        if (!window.confirm(editMeal.kind === 'meal' ? 'Удалить блюдо и его зависимые упаковки и назначения?' : 'Удалить копию рецепта из каталога похода?')) return;
        edit(draft => {
          const key = editMeal.kind === 'recipe' ? 'recipes' : 'meals';
          draft[key] = (draft[key] ?? []).filter(entry => entry.id !== editMeal.meal?.id);
        });
        close();
      } : undefined}
    />}
    {canEdit && dialog?.kind === 'purchase' && <PurchaseEditor row={dialog.row} trip={trip} close={close} submit={(key, settings) => {
      edit(draft => { (draft.purchase_settings ??= {})[key] = settings; }); close();
    }} />}
    {canEdit && dialog?.kind === 'product' && <ProductEditor product={dialog.product} close={close} submit={product => {
      edit(draft => {
        const key = foodProductKey(product.name);
        draft.products = [...(draft.products ?? []).filter(entry => foodProductKey(entry.name) !== key), product];
      }, false);
      close();
    }} />}
    {canEdit && dialog?.kind === 'targets' && <TargetsEditor targets={trip.nutrition_targets} close={close} submit={targets => {
      edit(draft => { draft.nutrition_targets = targets; }, false); close();
    }} />}
  </section>;
}

function NutritionValues({ trip, meals, divisor = 1, targets, mixtures }: {
  trip: Trip; meals: Meal[]; divisor?: number; targets?: NutritionTargets; mixtures?: Record<string, MixtureReport>;
}) {
  const values = nutritionTotals(trip, meals, mixtures);
  return meals.length ? <ul className="food-nutrition">{nutrientKeys.map(key => {
    const meta = nutritionFields[key];
    const { known, unknown } = values[key];
    const value = known / divisor;
    const range = targets?.[key];
    const outside = range && !unknown.size && (range.minimum != null && value < range.minimum || range.maximum != null && value > range.maximum);
    return <li key={key}>{meta.label} <strong>{value.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} {meta.unit}</strong>
      {unknown.size > 0 && <small>Неполные данные: {[...unknown].join(', ')}</small>}{outside && <small>За пределами заданного диапазона</small>}</li>;
  })}</ul> : <p>Нет приёмов пищи.</p>;
}

type EditorActions = { close: () => void };
function Actions({ close }: EditorActions) {
  return <div className="modal-actions"><button type="button" className="button secondary" onClick={close}>Отмена</button><button className="button primary">Применить</button></div>;
}
const optionalNumber = (value: string) => value === '' ? null : Number(value);

function PurchaseEditor({ row, trip, close, submit }: { row?: ShoppingRow; trip: Trip; submit: (key: string, settings: PurchaseSettings) => void } & EditorActions) {
  const [name, setName] = useState(row?.name ?? '');
  const [settings, setSettings] = useState<PurchaseSettings>(() => ({ ...defaultPurchase, ...(row ? trip.purchase_settings?.[row.id] : undefined) }));
  const change = (patch: Partial<PurchaseSettings>) => setSettings(previous => ({ ...previous, ...patch }));
  return <Modal title={row ? `Закупка · ${row.name}` : 'Отдельный резерв'} close={close}>
    <form onSubmit={e => { e.preventDefault(); const key = foodProductKey(name); if (key) submit(key, settings); }}>
      <div className="form-fields">
        {!row && <label>Продукт<input required maxLength={80} value={name} onChange={e => setName(e.target.value)} /></label>}
        <div className="form-row">
          <label>Имеется, г<input type="number" min={0} max={50000000} step="any" placeholder="Неизвестно" value={settings.in_stock_g ?? ''} onChange={e => change({ in_stock_g: optionalNumber(e.target.value) })} /></label>
          <label>Масса магазинной упаковки, г<input type="number" min={0.001} max={50000000} step="any" value={settings.package_g ?? ''} onChange={e => change({ package_g: optionalNumber(e.target.value) })} /></label>
        </div>
        <label>Выход после подготовки, %<input type="number" required min={1} max={100} step="any" value={settings.yield_percent} onChange={e => change({ yield_percent: Number(e.target.value) })} /></label>
        <div className="form-row">
          <label>Резерв, г<input type="number" required={!row} min={row ? 0 : 1} max={10000000} step="any" value={settings.reserve_g || ''} onChange={e => change({ reserve_g: Number(e.target.value), reserve_percent: 0 })} /></label>
          {row && <label>Резерв, %<input type="number" min={0} max={100} step="any" value={settings.reserve_percent || ''} onChange={e => change({ reserve_percent: Number(e.target.value), reserve_g: 0 })} /></label>}
        </div>
        <label>Покупатель<select value={settings.buyer_id ?? ''} onChange={e => change({ buyer_id: e.target.value || null })}><option value="">Не назначен</option>{trip.participants.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
        <label className="food-check"><input type="checkbox" checked={settings.purchased} onChange={e => change({ purchased: e.target.checked })} />Куплено</label>
      </div><Actions close={close} />
    </form>
  </Modal>;
}

function ProductEditor({ product, close, submit }: { product?: Product; submit: (product: Product) => void } & EditorActions) {
  const [draft, setDraft] = useState<Product>(() => product ?? { name: '', unit: 'г', grams_per_unit: null, kcal_per_100: null, tags: [], composition_known: false });
  const change = (patch: Partial<Product>) => setDraft(previous => ({ ...previous, ...patch }));
  return <Modal title="Продукт для каталога похода" close={close}><form onSubmit={e => { e.preventDefault(); if (draft.name.trim()) submit({ ...draft, name: draft.name.trim() }); }}>
    <div className="form-fields">
      <label>Название<input required maxLength={80} value={draft.name} onChange={e => change({ name: e.target.value })} /></label>
      <div className="form-row"><label>Единица<select value={draft.unit} onChange={e => change({ unit: e.target.value as Product['unit'] })}><option>г</option><option>мл</option><option>шт</option></select></label>
        {draft.unit !== 'г' && <label>Масса единицы, г<input type="number" min={0.001} max={5000} step="any" placeholder="Неизвестно" value={draft.grams_per_unit ?? ''} onChange={e => change({ grams_per_unit: optionalNumber(e.target.value) })} /></label>}
      </div>
      <h3>На 100 г продукта</h3>
      <div className="food-grid">{nutritionInputs.map(([key, label, max]) => <label key={key}>{label}<input type="number" min={0} max={max} step="any" placeholder="Неизвестно" value={draft[key] ?? ''} onChange={e => change({ [key]: optionalNumber(e.target.value) })} /></label>)}</div>
      <label>Признаки ограничений через запятую<input value={draft.tags.join(',')} onChange={e => change({ tags: e.target.value.split(',').slice(0, 10) })} /></label>
      <label className="food-check"><input type="checkbox" checked={draft.composition_known ?? true} onChange={e => change({ composition_known: e.target.checked })} />Состав известен</label>
    </div><Actions close={close} />
  </form></Modal>;
}

function TargetsEditor({ targets, close, submit }: { targets?: NutritionTargets; submit: (targets: NutritionTargets) => void } & EditorActions) {
  const [draft, setDraft] = useState(() => targets ?? emptyTargets());
  const [error, setError] = useState('');
  return <Modal title="Цели на человека в день" close={close}><form onSubmit={e => {
    e.preventDefault();
    if (Object.values(draft).some(range => range.minimum != null && range.maximum != null && range.minimum > range.maximum)) setError('Минимум должен быть меньше максимума или равен ему.');
    else submit(draft);
  }}><div className="form-fields">
    {nutrientKeys.map(key => <div className="form-row" key={key}>{(['minimum', 'maximum'] as const).map(bound =>
      <label key={bound}>{nutritionFields[key].label} · {bound === 'minimum' ? 'минимум' : 'максимум'}<input type="number" min={0} max={50000} step="any" value={draft[key][bound] ?? ''} onChange={e => setDraft({ ...draft, [key]: { ...draft[key], [bound]: optionalNumber(e.target.value) } })} /></label>)}</div>)}
    {error && <p className="inline-error" role="alert">{error}</p>}
  </div><Actions close={close} /></form></Modal>;
}
