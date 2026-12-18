import { useState } from 'react';
import { EditableGrid } from './EditableGrid';
import { eaterCount, foodNormKey, foodProductKey, ingredientMass, portionNorm } from './food';
import type { Product } from './foodTypes';
import { gridNumber } from './gridModel';
import type { CellEdit, GridColumn } from './gridModel';
import type { Ingredient, Meal, Trip } from './types';
import { daysCount, getCargo } from './utils';

type Row = {
  id: string; meal?: Meal; item?: Ingredient; product: string; norm: number | null; eaters: number | null;
  grams: number; carrier: string; note: string; cargoId: string; reserveKey?: string;
};
const gramsText = (value: number) => value.toLocaleString('ru-RU', { maximumFractionDigits: 3 });
const displayDay = (start: string, day: number) =>
  new Date(Date.parse(start) + (day - 1) * 86_400_000).toLocaleDateString('ru-RU', { timeZone: 'UTC', day: '2-digit', month: '2-digit' });

export function shortMenuRows(trip: Trip) {
  const rows: Row[] = trip.meals.flatMap(meal => meal.ingredients.map(item => {
    const cargoId = item.carry_mode === 'shared' ? `stock_${foodProductKey(item.name)}` : `food_${meal.id}:${item.id}`;
    return {
      id: `${meal.id}:${item.id}`, meal, item, product: item.name, norm: portionNorm(trip, meal, item),
      eaters: item.eater_count_override ?? eaterCount(trip, meal), grams: ingredientMass(trip, meal, item),
      carrier: trip.assignments[cargoId] ?? '', note: item.packing_note ?? '', cargoId,
    };
  }));
  const extras: Row[] = getCargo(trip).filter(item => item.scope === 'reserve').map(item => ({
    id: item.id, product: item.product ?? item.name, norm: null, eaters: null, grams: item.content_g ?? 0,
    carrier: trip.assignments[item.id] ?? '', note: 'Резерв', cargoId: item.id, reserveKey: item.id.slice('reserve_'.length),
  }));
  return { rows, extras };
}

export function ShortFoodGrid({ trip, products, canEdit, canBalance, edit, openMeal, addProduct, onAddExtra }: {
  trip: Trip; products: Product[]; canEdit: boolean; canBalance: boolean;
  edit: (change: (draft: Trip) => void) => void; openMeal: (meal: Meal) => void; addProduct: (meal: Meal) => void; onAddExtra: () => void;
}) {
  const [selected, setSelected] = useState('');
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const { rows, extras } = shortMenuRows(trip);
  const allRows = [...rows, ...extras];
  const active = allRows.find(row => row.id === selected) ?? rows[0];
  const people = trip.participants.map(person => ({ value: person.id, label: person.name }));
  const catalog = new Map(products.map(product => [foodProductKey(product.name), product]));
  const columns: GridColumn<Row>[] = [
    { id: 'meal', label: 'Приём пищи', width: 125, pinned: true, value: row => row.meal?.kind ?? 'На выезд' },
    { id: 'product', label: 'Продукт', width: 205, pinned: true, value: row => row.product,
      canEdit: row => canEdit && !!row.item, options: () => products.map(product => ({ value: product.name, label: product.name })),
      parse: text => {
        const value = text.trim();
        if (!value || value.length > 80) throw new Error('Укажите название продукта длиной до 80 символов.');
        return value;
      } },
    { id: 'norm', label: 'г/едока', width: 100, editor: 'number', value: row => row.norm, canEdit: row =>
      canEdit && !!row.meal && !!row.item && !trip.food_norms?.[foodNormKey(row.meal.kind, row.item.name)],
      parse: text => {
        const value = gridNumber(text, 0.001, 5000);
        if (value === null) throw new Error('Укажите массу на едока.');
        return value;
      } },
    { id: 'eaters', label: 'Едоков', width: 100, editor: 'number', value: row => row.eaters,
      canEdit: row => canEdit && !!row.item, parse: text => gridNumber(text, 0, 40, true) },
    { id: 'grams', label: 'Вес, г', width: 105, editor: 'number', value: row => row.grams,
      canEdit: () => canEdit, display: (value, row) => `${gramsText(Number(value))}${row.item?.weight_override_g != null || row.reserveKey ? ' ✎' : ''}`,
      inputText: value => String(value), parse: (text, row) => {
        const value = gridNumber(text.replace(/\s*✎$/, ''), 0, row.reserveKey ? 50_000_000 : 200_000);
        if (row.reserveKey && (value === 0 || value === null)) throw new Error('Измените или удалите допы в закупке.');
        return value;
      } },
    { id: 'note', label: 'Дополнительно', width: 190, value: row => row.note, canEdit: row => canEdit && !!row.item,
      parse: text => {
        if (text.trim().length > 500) throw new Error('Введите до 500 символов.');
        return text.trim();
      } },
    { id: 'carrier', label: 'Кто несёт', width: 155, editor: 'choice', value: row => row.carrier,
      canEdit: () => canBalance, options: () => [{ value: '', label: 'Не назначено' }, ...people],
      display: value => people.find(person => person.value === value)?.label ?? '',
      parse: text => {
        const value = text.trim();
        if (!value || value === 'Не назначено') return '';
        const matches = people.filter(person => person.value === value || person.label === value);
        if (matches.length !== 1) throw new Error('Выберите однозначного участника из состава выезда.');
        return matches[0].value;
      } },
  ];

  const groups = Array.from({ length: daysCount(trip) }, (_, index) => {
    const day = index + 1;
    const items = rows.filter(row => row.meal?.day === day);
    return { id: String(day), label: `День ${day} · ${displayDay(trip.start_date, day)} · ${gramsText(items.reduce((sum, row) => sum + row.grams, 0))} г`,
      rows: items, collapsed: collapsed.includes(String(day)) };
  });
  if (extras.length) groups.push({ id: 'extras', label: 'Допы на выезд', rows: extras, collapsed: collapsed.includes('extras') });

  function apply(edits: CellEdit[]) {
    const sources = new Map(allRows.map(row => [row.id, row]));
    edit(draft => {
      const byId = new Map(draft.meals.map(meal => [meal.id, meal]));
      for (const change of edits) {
        const source = sources.get(change.rowId);
        if (!source) continue;
        const item = source.meal && byId.get(source.meal.id)?.ingredients.find(ingredient => ingredient.id === source.item?.id);
        const value = change.value;
        if (change.columnId === 'carrier') {
          const id = item?.carry_mode === 'shared' ? `stock_${foodProductKey(item.name)}` : source.cargoId;
          if (value) draft.assignments[id] = String(value);
          else delete draft.assignments[id];
        } else if (source.reserveKey && change.columnId === 'grams' && draft.purchase_settings?.[source.reserveKey]) {
          draft.purchase_settings[source.reserveKey].reserve_g = Number(value);
        } else if (item) {
          if (change.columnId === 'product') {
            const name = String(value);
            const product = catalog.get(foodProductKey(name));
            Object.assign(item, { name, kcal_per_100: product?.kcal_per_100 ?? null, protein_per_100: product?.protein_per_100 ?? null,
              fat_per_100: product?.fat_per_100 ?? null, carbs_per_100: product?.carbs_per_100 ?? null, tags: product?.tags ?? [],
              composition_known: product?.composition_known ?? false });
          } else if (change.columnId === 'norm') item.grams = Number(value);
          else if (change.columnId === 'eaters') item.eater_count_override = value === null ? null : Number(value);
          else if (change.columnId === 'grams') item.weight_override_g = value === null ? null : Number(value);
          else if (change.columnId === 'note') item.packing_note = String(value);
        }
      }
    });
  }

  return <section className="short-food-grid">
    {canEdit && <div className="toolbar">
      {active?.meal && <><button className="button secondary" onClick={() => openMeal(active.meal!)}>Карточка приёма</button>
        <button className="button secondary" onClick={() => addProduct(active.meal!)}>Добавить продукт</button></>}
      <button className="button secondary" onClick={onAddExtra}>Добавить допы</button>
    </div>}
    <EditableGrid label="Короткая раскладка" groups={groups} columns={columns} rowLabel={row => row.product}
      onToggleGroup={id => setCollapsed(previous => previous.includes(id) ? previous.filter(key => key !== id) : [...previous, id])}
      onSelectRow={setSelected} onChange={apply} emptyText="Добавьте приём пищи."
      summary={<>
        <strong>Итого {gramsText(allRows.reduce((sum, row) => sum + row.grams, 0))} г</strong>
        <span>Без назначения {gramsText(allRows.reduce((sum, row) => sum + (row.carrier ? 0 : row.grams), 0))} г</span>
      </>} />
  </section>;
}
