import { useState } from 'react';
import { EditableGrid } from './EditableGrid';
import { foodNormKey, foodProductKey } from './food';
import type { Product } from './foodTypes';
import { gridNumber } from './gridModel';
import type { CellEdit, GridColumn } from './gridModel';
import { shortMenuRows } from './shortFoodModel';
import type { ShortFoodRow as Row } from './shortFoodModel';
import type { Meal, Trip } from './types';
import { daysCount } from './utils';

const gramsText = (value: number) => value.toLocaleString('ru-RU', { maximumFractionDigits: 3 });
const displayDay = (start: string, day: number) =>
  new Date(Date.parse(start) + (day - 1) * 86_400_000).toLocaleDateString('ru-RU', { timeZone: 'UTC', day: '2-digit', month: '2-digit' });

export function ShortFoodGrid({ trip, products, canEdit, canBalance, edit, openMeal, addProduct, onAddExtra, onEditorActive }: {
  trip: Trip; products: Product[]; canEdit: boolean; canBalance: boolean;
  edit: (change: (draft: Trip) => void) => void; openMeal: (meal: Meal) => void; addProduct: (meal: Meal) => void; onAddExtra: () => void;
  onEditorActive: (active: boolean) => void;
}) {
  const [selected, setSelected] = useState('');
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const { rows, extras } = shortMenuRows(trip);
  const allRows = [...rows, ...extras];
  const active = allRows.find(row => row.id === selected) ?? rows[0];
  const people = trip.participants.map((person, index) => ({ value: person.id,
    label: trip.participants.filter(other => other.name === person.name).length > 1 ? `${person.name} · №${index + 1}` : person.name,
  }));
  const narrow = window.matchMedia('(max-width: 767px)').matches;
  const catalog = new Map(products.map(product => [foodProductKey(product.name), product]));
  const columns: GridColumn<Row>[] = [
    { id: 'meal', label: 'Приём пищи', width: 125, pinned: !narrow, value: row => row.meal?.kind ?? 'На выезд' },
    { id: 'product', label: 'Продукт', width: narrow ? 145 : 205, pinned: true, value: row => row.product,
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
      tooltip: row => row.norm === null || row.eaters === null ? 'Резерв на выезд' : `${gramsText(row.norm)} г × ${row.eaters} = ${gramsText(row.norm * row.eaters)} г`,
      inputText: value => String(value), parse: (text, row) => {
        const value = gridNumber(text.replace(/\s*✎$/, ''), 0, row.reserveKey ? 10_000_000 : 200_000);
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
      const carriers = new Map<string, string>();
      for (const change of edits) {
        const source = sources.get(change.rowId);
        if (!source) continue;
        const item = source.meal && byId.get(source.meal.id)?.ingredients.find(ingredient => ingredient.id === source.item?.id);
        const value = change.value;
        if (change.columnId === 'carrier') {
          const id = item?.carry_mode === 'shared' ? `stock_${foodProductKey(item.name)}` : source.cargoId;
          const carrier = String(value ?? '');
          if (carriers.has(id) && carriers.get(id) !== carrier) throw new Error('В диапазоне указаны разные переносчики общей упаковки.');
          carriers.set(id, carrier);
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
      for (const [id, carrier] of carriers) {
        if (carrier) draft.assignments[id] = carrier;
        else delete draft.assignments[id];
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
      onSelectRow={setSelected} onChange={apply} onEditorActive={onEditorActive} emptyText="Добавьте приём пищи."
      summary={<>
        <strong>Итого {gramsText(allRows.reduce((sum, row) => sum + row.grams, 0))} г</strong>
        <span>Без назначения {gramsText(allRows.reduce((sum, row) => sum + (row.carrier ? 0 : row.grams), 0))} г</span>
      </>} />
  </section>;
}
