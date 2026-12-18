import { useState } from 'react';
import { EditableGrid } from './EditableGrid';
import { foodProductKey } from './food';
import { nutritionInputs } from './FoodMealEditor';
import { mealKinds } from './foodTypes';
import type { Product } from './foodTypes';
import { gridNumber } from './gridModel';
import type { CellEdit, GridColumn } from './gridModel';
import { uid } from './types';
import type { Ingredient, Meal } from './types';

const grams = (value: number) => value.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
const recipeMass = (meal: Meal) => meal.ingredients.reduce((sum, item) => sum + item.grams, 0);

export function RecipeNorms({ recipes, edit, add, update, onEditorActive }: {
  recipes: Meal[]; edit?: (meal: Meal) => void; add?: (kind: Meal['kind']) => void; update?: (meals: Meal[]) => void;
  onEditorActive: (active: boolean) => void;
}) {
  const [kind, setKind] = useState<Meal['kind']>('Завтрак');
  const [chosen, setChosen] = useState('');
  const [one, setOne] = useState(() => window.matchMedia('(max-width: 767px)').matches);
  const variants = recipes.filter(recipe => recipe.kind === kind);
  const selected = variants.find(recipe => recipe.id === chosen) ?? variants[0];
  const visible = one ? variants.filter(recipe => recipe === selected) : variants;
  const ingredients = new Map(variants.flatMap(meal => meal.ingredients.map(item => [foodProductKey(item.name), item] as const)));
  const rows = [...ingredients].map(([id, item]) => ({ id, name: item.name }));
  const allRows = rows.length ? [...rows, { id: '', name: 'Итого, г' }] : rows;
  const columns: GridColumn<typeof rows[number]>[] = [
    { id: 'name', label: 'Ингредиент', width: 178, pinned: true, value: row => row.name },
    ...visible.map((recipe): GridColumn<typeof rows[number]> => {
      const portions = new Map<string, Ingredient[]>();
      for (const item of recipe.ingredients) {
        const key = foodProductKey(item.name);
        portions.set(key, [...(portions.get(key) ?? []), item]);
      }
      return { id: recipe.id, label: recipe.title, width: 145, editor: 'number',
        value: row => row.id ? portions.get(row.id)?.reduce((sum, item) => sum + item.grams, 0) ?? null : recipeMass(recipe),
        canEdit: row => !!update && !!row.id && (portions.get(row.id)?.length ?? 0) <= 1,
        parse: text => gridNumber(text, 0.001, 5000),
        tooltip: row => !row.id ? 'Сумма норм ингредиентов этого варианта.' : (portions.get(row.id)?.length ?? 0) > 1 ? 'Несколько позиций с этим названием. Откройте вариант.' : '',
      };
    }),
  ];
  const average = (meals: Meal[]) => meals.length ? meals.reduce((sum, recipe) => sum + recipeMass(recipe), 0) / meals.length : 0;
  const daily = mealKinds.reduce((sum, slot) => sum + average(recipes.filter(recipe => recipe.kind === slot)), 0);

  function apply(edits: CellEdit[]) {
    const changed = new Map<string, Meal>();
    for (const { rowId, columnId, value } of edits) {
      const recipe = changed.get(columnId) ?? structuredClone(variants.find(item => item.id === columnId)!);
      const existing = recipe.ingredients.find(item => foodProductKey(item.name) === rowId);
      if (value === null) recipe.ingredients = recipe.ingredients.filter(item => item !== existing);
      else if (existing) existing.grams = Number(value);
      else recipe.ingredients.push({ ...structuredClone(ingredients.get(rowId)!), id: uid(), grams: Number(value),
        eater_count_override: null, weight_override_g: null, packing_note: '' });
      changed.set(columnId, recipe);
    }
    if ([...changed.values()].some(recipe => recipe.ingredients.length === 0 || recipe.ingredients.length > 30)) {
      throw new Error('В варианте должно быть от 1 до 30 ингредиентов.');
    }
    update?.([...changed.values()]);
  }

  return <section className="workflow-panel">
    <div className="toolbar"><label>Приём <select value={kind} onChange={event => setKind(event.target.value as Meal['kind'])}>
      {mealKinds.map(slot => <option key={slot}>{slot}</option>)}
    </select></label>
      <button className="button secondary" onClick={() => setOne(!one)}>{one ? 'Все варианты' : 'Один вариант'}</button>
      {one && variants.length > 0 && <label>Вариант <select value={selected?.id ?? ''} onChange={event => setChosen(event.target.value)}>
        {variants.map(recipe => <option key={recipe.id} value={recipe.id}>{recipe.title}</option>)}
      </select></label>}
      {edit && selected && <button className="button secondary" onClick={() => edit(selected)}>Состав варианта</button>}
      {add && <button className="button primary" onClick={() => add(kind)}>Добавить вариант</button>}
    </div>
    <EditableGrid label="Нормы по вариантам" columns={columns} groups={allRows.length ? [{ id: 'norms', rows: allRows }] : []}
      rowLabel={row => row.name} onChange={apply} onEditorActive={onEditorActive} onSelectCell={cell => { if (cell.columnId !== 'name') setChosen(cell.columnId); }}
      emptyText="Для этого приёма вариантов пока нет."
      summary={<><span>Средняя норма · {variants.length ? `${grams(average(variants))} г` : '—'}</span>
        <span>Сумма средних за день · {grams(daily)} г{mealKinds.some(slot => !recipes.some(recipe => recipe.kind === slot)) && ' · Итог неполный'}</span></>} />
  </section>;
}

type ProductRow = Product & { id: string; derived: boolean };
export function ProductCatalog({ products, mixtureKeys, edit, add, update, onEditorActive }: {
  products: Product[]; mixtureKeys: Set<string>; edit?: (product: Product) => void; add?: () => void; update?: (products: Product[]) => void;
  onEditorActive: (active: boolean) => void;
}) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState('');
  const rows = products.map(product => ({ ...product, id: foodProductKey(product.name), derived: mixtureKeys.has(foodProductKey(product.name)) }));
  const visible = rows.filter(row => row.id.includes(foodProductKey(query)));
  const current = visible.find(item => item.id === selected) ?? visible[0];
  const open = ({ id: _id, derived, ...row }: ProductRow) => { if (!derived) edit?.(row); };
  const columns: GridColumn<ProductRow>[] = [
    { id: 'name', label: 'Продукт', width: 195, pinned: true, value: row => row.name, activate: open },
    ...nutritionInputs.map(([id, label, max]): GridColumn<ProductRow> => ({
      id, label, width: 105, editor: 'number', value: row => row[id] ?? null, canEdit: row => !!update && !row.derived,
      parse: text => gridNumber(text, 0, max),
    })),
    { id: 'unit', label: 'Ед.', width: 76, value: row => row.unit },
  ];
  return <section className="workflow-panel">
    <div className="toolbar"><input type="search" aria-label="Поиск продуктов" placeholder="Найти продукт" value={query} onChange={event => setQuery(event.target.value)} />
      {edit && current && !current.derived && <button className="button secondary" onClick={() => open(current)}>Карточка · {current.name}</button>}
      {add && <button className="button primary" onClick={add}>Добавить продукт</button>}
    </div>
    <EditableGrid label="Пищевая ценность на 100 г" columns={columns} groups={visible.length ? [{ id: 'products', rows: visible }] : []}
      rowLabel={row => row.name} onSelectRow={setSelected} onEditorActive={onEditorActive} emptyText="Продуктов не найдено." onChange={edits => {
        const next = new Map<string, Product>();
        for (const { rowId, columnId, value } of edits) {
          const { id: _id, derived: _derived, ...product } = rows.find(row => row.id === rowId)!;
          next.set(rowId, { ...(next.get(rowId) ?? product), [columnId]: value });
        }
        update?.([...next.values()]);
      }} />
  </section>;
}
