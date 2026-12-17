import { foodNormKey, foodProductKey, ingredientMass } from './food';
import { mealKinds } from './foodTypes';
import type { Meal, PortionNorm, Trip } from './types';
import { daysCount, getCargo, weight } from './utils';

type Cell = { grams: number; meals: Set<string>; names: Set<string> };

export function FoodMatrix({ trip, packing, onSelect, updateNorm }: {
  trip: Trip; packing?: boolean; onSelect: (day: number) => void; updateNorm?: (key: string, patch: PortionNorm) => void;
}) {
  const rows = new Map<string, { name: string; kind: Meal['kind']; cells: Map<number, Cell> }>();
  const days = Array.from({ length: daysCount(trip) }, (_, index) => index + 1);
  const names = new Map(trip.participants.map(person => [person.id, person.name]));
  const cargo = packing ? new Map(getCargo(trip).map(item => [item.id, item])) : null;
  for (const meal of trip.meals) {
    for (const item of meal.ingredients) {
      const product = foodProductKey(item.name);
      const key = foodNormKey(meal.kind, item.name);
      const row = rows.get(key) ?? { name: item.name, kind: meal.kind, cells: new Map<number, Cell>() };
      const cell = row.cells.get(meal.day) ?? { grams: 0, meals: new Set<string>(), names: new Set<string>() };
      cell.grams += ingredientMass(trip, meal, item);
      cell.meals.add(meal.title);
      if (cargo) {
        const id = item.carry_mode === 'shared' ? `stock_${product}` : `food_${meal.id}:${item.id}`;
        if (cargo.has(id)) cell.names.add(names.get(trip.assignments[id]) ?? 'Без назначения');
      }
      row.cells.set(meal.day, cell);
      rows.set(key, row);
    }
  }
  const products = [...rows.values()].sort((a, b) => mealKinds.indexOf(a.kind) - mealKinds.indexOf(b.kind) || a.name.localeCompare(b.name, 'ru'));
  const total = (day?: number) => products.reduce((sum, row) => sum + (day ? row.cells.get(day)?.grams ?? 0 : [...row.cells.values()].reduce((grams, cell) => grams + cell.grams, 0)), 0);
  return <section className="panel workflow-panel">
    <h2>{packing ? 'Фасовка по дням' : 'Меню по дням'}</h2>
    {!products.length ? <p>Добавьте блюда в меню, чтобы заполнить таблицу.</p> : <div className="table-scroll food-matrix"><table>
      <thead><tr><th>Продукт</th>{!packing && <><th>Норма 1, г</th><th>Норма 2, г</th></>}{days.map(day => <th key={day}><button className="text-button" onClick={() => onSelect(day)}>День {day}</button></th>)}<th>Всего</th></tr></thead>
      <tbody>{products.map(row => {
        const key = foodNormKey(row.kind, row.name);
        const norm = trip.food_norms?.[key];
        return <tr key={key}><th scope="row">{row.name}<small>{row.kind}</small></th>
        {!packing && (['first_g', 'second_g'] as const).map((field, index) => <td key={field}>{updateNorm
          ? <input aria-label={`Норма ${index + 1}: ${row.name}, ${row.kind}`} type="number" step="any" min={0.001} max={5000}
            value={norm?.[field] ?? ''} placeholder={index ? 'Как в первой' : 'Из меню'} onChange={e => {
              if (e.currentTarget.validity.valid) updateNorm(key, { [field]: e.target.value === '' ? null : e.target.valueAsNumber });
            }} />
          : norm?.[field] ?? (index ? 'Как в первой' : 'Из меню')}</td>)}
        {days.map(day => { const cell = row.cells.get(day); return <td key={day}>{cell ? <button className="text-button" title={[...cell.meals].join(', ')} onClick={() => onSelect(day)}>
          {weight(cell.grams)}{packing && <small>{[...cell.names].join(', ')}</small>}
        </button> : '—'}</td>; })}
        <td>{weight([...row.cells.values()].reduce((sum, cell) => sum + cell.grams, 0))}</td>
      </tr>; })}</tbody>
      <tfoot><tr><th>Итого</th>{!packing && <td colSpan={2} />}{days.map(day => <td key={day}>{weight(total(day))}</td>)}<td>{weight(total())}</td></tr></tfoot>
    </table></div>}
  </section>;
}
