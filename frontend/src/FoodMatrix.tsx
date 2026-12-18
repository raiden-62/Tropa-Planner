import { useState } from 'react';
import { EditableGrid } from './EditableGrid';
import { foodDayPeople } from './food';
import { mealKinds } from './foodTypes';
import { canTurnOn, foodMatrixRows, matrixSubtotals, setMatrixProduct, unassignedMass } from './foodMatrixModel';
import type { MatrixProduct } from './foodMatrixModel';
import { gridNumber } from './gridModel';
import type { CellEdit, GridColumn } from './gridModel';
import type { MixtureReport } from './Mixtures';
import type { Meal, Trip } from './types';
import { daysCount, weight } from './utils';

type Summary = { id: string; name: string; byDay: (number | null)[]; total: number | null };
type MatrixRow = MatrixProduct | Summary;
const isProduct = (row: MatrixRow): row is MatrixProduct => 'cells' in row;
const decimal = (n: unknown) => Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 2 });
const total = (row: MatrixRow) => isProduct(row) ? [...row.cells.values()].reduce((sum, cell) => sum + cell.grams, 0) : row.total;
const parseToggle = (text: string) => {
  const state = text.trim().toLowerCase();
  if (['✓', 'да', '1'].includes(state)) return true;
  if (['', '—', 'нет', '0'].includes(state)) return false;
  throw new Error('Укажите «Да» или «Нет».');
};

export function FoodMatrix({ trip, packing, onSelect, onOpen, edit, canEdit, canBalance, mixtures, onEditorActive }: {
  trip: Trip; packing: boolean; onSelect: (day: number, product: string) => void;
  onOpen: (day: number, name: string, kind: Meal['kind']) => void;
  edit: (change: (draft: Trip) => void) => void; canEdit: boolean; canBalance: boolean; mixtures: Record<string, MixtureReport>;
  onEditorActive: (active: boolean) => void;
}) {
  const days = daysCount(trip);
  const [showNorms, setShowNorms] = useState(() => !window.matchMedia('(max-width: 767px)').matches);
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const dayNumbers = Array.from({ length: days }, (_, index) => index + 1);
  const products = foodMatrixRows(trip);
  const byId = new Map(products.map(row => [row.id, row]));
  const people = trip.participants.map((person, index) => ({
    value: person.id, label: trip.participants.filter(other => other.name === person.name).length > 1 ? `${person.name} · №${index + 1}` : person.name,
  }));
  const groups = mealKinds.flatMap(kind => {
    const rows: MatrixRow[] = products.filter(row => row.kind === kind);
    if (!rows.length) return [];
    if (!packing) rows.push(...matrixSubtotals(trip, days, kind, mixtures).map(row => ({ ...row, id: `${kind}:${row.name}` })));
    return [{ id: kind, label: kind, rows, collapsed: collapsed.includes(kind) }];
  });
  const when = (day: number) => new Date(Date.parse(trip.start_date) + (day - 1) * 86_400_000)
    .toLocaleDateString('ru-RU', { timeZone: 'UTC', day: '2-digit', month: '2-digit' });

  const columns: GridColumn<MatrixRow>[] = [
    { id: 'name', label: 'Продукт', width: 215, pinned: true, value: row => row.name },
    ...(['first_g', 'second_g'] as const).map((field, index): GridColumn<MatrixRow> => ({
      id: field, label: `Н${index + 1}, г`, width: 96, editor: 'number',
      value: row => isProduct(row) ? trip.food_norms?.[row.id]?.[field] ?? null : null,
      canEdit: row => !packing && canEdit && isProduct(row), parse: text => gridNumber(text, 0.001, 5000),
    })),
    ...(['group1', 'group2'] as const).map((field, index): GridColumn<MatrixRow> => ({
      id: field, label: `Группа ${index + 1}, г`, width: 112, computed: true,
      value: row => {
        if (!isProduct(row)) return null;
        const day = index === 0 ? 1 : trip.food_second_period_day;
        const rule = trip.food_norms?.[row.id];
        const norm = (index === 0 ? rule?.first_g : rule?.second_g ?? rule?.first_g) ?? row.sample.grams;
        return day ? norm * foodDayPeople(trip, day).length : null;
      },
    })),
    ...dayNumbers.map((day): GridColumn<MatrixRow> => ({
      id: `day-${day}`, label: `День ${day} · ${when(day)} · Н${trip.food_second_period_day && day >= trip.food_second_period_day ? 2 : 1}`,
      width: 144, divider: day === trip.food_second_period_day,
      editor: packing ? 'choice' : 'checkbox', quickToggle: !packing,
      value: row => {
        if (!isProduct(row)) return row.byDay[day - 1];
        const cell = row.cells.get(day);
        if (!packing) return !!cell;
        if (!cell) return null;
        const ids = [...cell.packages.keys()];
        return ids.length === 1 ? trip.assignments[ids[0]] ?? '' : '';
      },
      display: (value, row) => {
        if (!isProduct(row)) return value === null ? '' : decimal(value);
        const cell = row.cells.get(day);
        if (!cell) return '';
        if (!packing) return '✓';
        const ids = [...cell.packages.keys()];
        const carriers = new Set(ids.flatMap(id => trip.assignments[id] ? [trip.assignments[id]] : []));
        const person = people.find(row => row.value === value);
        const label = ids.length > 1 ? `${carriers.size} чел.` : person?.label ?? 'Назначить';
        return `${label} · ${decimal(cell.grams)} г`;
      },
      options: () => [{ label: 'Без назначения', value: '' }, ...people],
      canEdit: row => isProduct(row) && (packing
        ? canBalance && row.cells.get(day)?.packages.size === 1
        : canEdit && (row.cells.has(day) || canTurnOn(trip, row, day))),
      parse: (text, row) => {
        if (!packing) return parseToggle(text);
        const textValue = text.trim();
        if (!textValue || textValue === 'Без назначения') return '';
        const label = textValue.replace(/ · [\d\s,]+ г$/, '');
        if (label === 'Назначить') return '';
        const person = people.find(candidate => candidate.value === label || candidate.label === label);
        if (!person || !isProduct(row)) throw new Error('Выберите переносчика из состава выезда.');
        return person.value;
      },
      activate: row => { if (isProduct(row)) onOpen(day, row.name, row.kind); },
    })),
    { id: 'total', label: 'Всего, г', width: 110, computed: true, value: total,
      display: value => value === null ? '' : decimal(value) },
  ];
  if (packing) columns.push({
    id: 'unassigned', label: 'Без назначения', width: 130, computed: true,
    value: row => isProduct(row) ? unassignedMass(row, trip.assignments) : null,
  });

  function apply(edits: CellEdit[]) {
    const commands = edits.map(change => ({ change, row: byId.get(change.rowId), day: Number(change.columnId.slice(4)) }));
    const assigned = new Map<string, string>();
    if (packing) {
      for (const { change, row, day } of commands) {
        const id = row?.cells.get(day)?.packages.keys().next().value;
        if (id === undefined) continue;
        const carrier = String(change.value ?? '');
        if (assigned.has(id) && assigned.get(id) !== carrier) throw new Error('В диапазоне указаны разные переносчики для одной общей упаковки.');
        assigned.set(id, carrier);
      }
    }
    const removesAssignments = !packing && commands.some(({ row, change, day }) =>
      change.value === false && [...(row?.cells.get(day)?.packages.keys() ?? [])].some(id => trip.assignments[id]));
    if (removesAssignments && !window.confirm('В выбранном диапазоне есть назначенные упаковки. Убрать продукты из этих дней?')) return;
    edit(draft => {
      if (packing) {
        for (const [id, carrier] of assigned) {
          if (carrier) draft.assignments[id] = carrier;
          else delete draft.assignments[id];
        }
      } else {
        for (const { change, row, day } of commands) {
          if (!row) continue;
          if (change.columnId === 'first_g' || change.columnId === 'second_g') {
            const norms = draft.food_norms ??= {};
            const norm = { ...norms[row.id], [change.columnId]: change.value === null ? null : Number(change.value) };
            if (norm.first_g == null && norm.second_g == null) delete norms[row.id];
            else norms[row.id] = norm;
          } else setMatrixProduct(draft, row, day, change.value === true);
        }
      }
    });
  }

  const shown = showNorms ? columns : columns.filter(column => !['first_g', 'second_g', 'group1', 'group2'].includes(column.id));
  return <>
    <button className="button secondary" aria-expanded={showNorms} onClick={() => setShowNorms(!showNorms)}>{showNorms ? 'Свернуть нормы' : 'Показать нормы'}</button>
    <EditableGrid label={packing ? 'Фасовка по дням' : 'Меню по дням'} columns={shown} groups={groups} rowLabel={row => row.name}
    emptyText="Добавьте блюда в меню, чтобы заполнить таблицу." onChange={apply} onEditorActive={onEditorActive}
    onToggleGroup={id => setCollapsed(previous => previous.includes(id) ? previous.filter(key => key !== id) : [...previous, id])}
    onSelectCell={cell => { if (cell.columnId.startsWith('day-')) onSelect(Number(cell.columnId.slice(4)), byId.get(cell.rowId)?.name ?? ''); }}
    summary={<strong>Вес продуктов · {weight(products.reduce((sum, row) => sum + (total(row) ?? 0), 0))}</strong>} />
  </>;
}
