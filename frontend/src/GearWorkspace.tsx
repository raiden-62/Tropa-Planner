import { useState } from 'react';
import { EditableGrid } from './EditableGrid';
import { gearColumns, gearRows } from './gearGridModel';
import type { GearGridRow } from './gearGridModel';
import type { CellEdit } from './gridModel';
import LoadBreakdown from './LoadBreakdown';
import { categories } from './types';
import type { Cargo, Gear, Trip } from './types';
import { gearWeight } from './utils';

type Props = {
  trip: Trip;
  cargo: Cargo[];
  participantId?: string;
  canGear: (category: Gear['category']) => boolean;
  canBalance: boolean;
  active: boolean;
  dirty: boolean;
  filter: string;
  search: string;
  onFilter: (filter: string) => void;
  onSearch: (search: string) => void;
  onEdit: (edits: CellEdit[]) => void;
  onEditorActive: (active: boolean) => void;
  onUndo?: () => void;
  onDetails: (gear: Gear) => void;
  onAdd?: () => void;
  onSuggest?: () => void;
  onReceive: (row: Gear, received: boolean) => void;
};

const views = ['В походе', 'Резерв', 'Возврат', 'Мои вещи'] as const;
const filters = ['Все', 'Без веса', 'Без несущего', ...categories];
const formatGrams = (grams: number) => `${grams.toLocaleString('ru-RU')} г`;

function sumGear(rows: readonly GearGridRow[]) {
  return rows.reduce((total, row) => {
    const grams = gearWeight(row);
    total.mass += grams ?? 0;
    if (grams === null) total.unknown++;
    if (!row.carrier) total.unassigned += grams ?? 0;
    return total;
  }, { mass: 0, unknown: 0, unassigned: 0 });
}

export function GearWorkspace({
  trip, cargo, participantId, canGear, canBalance, active, dirty, filter, search, onFilter, onSearch,
  onEdit, onEditorActive, onUndo, onDetails, onAdd, onSuggest, onReceive,
}: Props) {
  const [view, setView] = useState<typeof views[number]>('В походе');
  const [sort, setSort] = useState('name');
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [hidden, setHidden] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const allRows = gearRows(trip);
  const current = allRows.filter(row => !row.in_reserve);
  const tabRows = allRows.filter(row => {
    if (view === 'Резерв') return row.in_reserve;
    if (view === 'Возврат') return !!row.returned_on || !!row.holder && row.holder !== row.owner;
    if (view === 'Мои вещи') return !!participantId && row.carrier === participantId && !row.in_reserve;
    return !row.in_reserve;
  });
  const query = search.trim().toLocaleLowerCase('ru-RU');
  const filtered = tabRows.filter(row => {
    const matches = filter === 'Все' || (filter === 'Без веса' ? row.weight_g === null
      : filter === 'Без несущего' ? !row.carrier : row.category === filter);
    return matches && [row.name, row.description ?? '', row.owner, row.holder ?? ''].some(value => value.toLocaleLowerCase('ru-RU').includes(query));
  });
  const groups = categories.flatMap(category => {
    const rows = filtered.filter(row => row.category === category).sort((a, b) => {
      const byName = a.name.localeCompare(b.name, 'ru');
      return sort === 'weight' ? (gearWeight(a) ?? Infinity) - (gearWeight(b) ?? Infinity) || byName : byName;
    });
    return rows.length ? [{ id: category, label: category, rows, collapsed: collapsed.includes(category) }] : [];
  });
  const visible = groups.flatMap(group => group.collapsed ? [] : group.rows);
  const selected = visible.find(row => row.id === selectedId) ?? visible[0];
  const total = sumGear(current);
  const subtotal = sumGear(filtered);
  const canReceive = active && selected?.carrier && !selected.in_reserve && (canGear(selected.category) || selected.carrier === participantId);
  const allColumns = gearColumns(trip.participants, { gear: canGear, distribution: canBalance });
  const order = view === 'Возврат' ? ['name', 'holder', 'owner', 'returned'] : [];
  const cols = allColumns.filter(column => !hidden.includes(column.id));
  const columns = order.length ? [
    ...order.flatMap(id => cols.filter(column => column.id === id)), ...cols.filter(column => !order.includes(column.id)),
  ] : cols;

  function show(next: typeof views[number]) {
    setView(next);
    setSelectedId(null);
    onFilter('Все');
  }

  return <section className="gear-workspace">
    <div className="gear-workspace__heading">
      <h2>Общее снаряжение</h2>
      <div className="gear-workspace__actions">
        {onSuggest && <button className="button secondary" onClick={onSuggest}>Подобрать комплект</button>}
        {onAdd && <button className="button primary" onClick={onAdd}>Добавить вещь</button>}
      </div>
    </div>
    <div className="gear-workspace__views" aria-label="Списки снаряжения">
      {views.map(name => <button key={name} type="button" className="button secondary" aria-pressed={view === name}
        onClick={() => show(name)}>{name}</button>)}
    </div>
    <div className="gear-workspace__filters">
      <input type="search" aria-label="Поиск снаряжения" placeholder="Найти вещь" value={search} onChange={event => onSearch(event.target.value)} />
      <label>Фильтр <select value={filter} onChange={event => onFilter(event.target.value)}>
        {filters.map(name => <option key={name}>{name}</option>)}
      </select></label>
      <label>Сортировка <select value={sort} onChange={event => setSort(event.target.value)}>
        <option value="name">По названию</option><option value="weight">По весу</option>
      </select></label>
      <details className="gear-workspace__columns"><summary>Столбцы</summary>
        <div>{allColumns.filter(column => column.id !== 'name').map(column => <label key={column.id}>
          <input type="checkbox" checked={!hidden.includes(column.id)} onChange={event => {
            setHidden(event.target.checked ? hidden.filter(id => id !== column.id) : [...hidden, column.id]);
          }} />{column.label}
        </label>)}</div>
      </details>
      {(query || filter !== 'Все') && <button className="button secondary" onClick={() => { onSearch(''); onFilter('Все'); }}>Сбросить фильтры</button>}
    </div>
    {selected && (canGear(selected.category) || canReceive) && <div className="gear-workspace__actions gear-workspace__selection">
      {canGear(selected.category) && <button className="button secondary" onClick={() => onDetails(selected)}>
        Карточка · {selected.name}
      </button>}
      {canGear(selected.category) && !selected.returned_on && selected.holder && selected.holder !== selected.owner &&
        <button className="button secondary" onClick={() => onEdit([{
          rowId: selected.id, columnId: 'returned', value: new Date().toLocaleDateString('sv-SE'),
        }])}>Вернуть</button>}
      {canReceive && !selected.returned_on && <button className="button secondary" disabled={dirty}
        title={dirty ? 'Сначала сохраните изменения в таблице' : undefined} onClick={() => onReceive(selected, !selected.received)}>
        {selected.received ? 'Снять отметку получения' : 'Подтвердить получение'}
      </button>}
    </div>}
    <EditableGrid label={`Общее снаряжение · ${view}`} groups={groups} columns={columns} rowLabel={row => row.name}
      onToggleGroup={id => setCollapsed(previous => previous.includes(id) ? previous.filter(key => key !== id) : [...previous, id])}
      onSelectRow={setSelectedId} onEditorActive={onEditorActive} onChange={onEdit} onUndo={onUndo}
      emptyText={query || filter !== 'Все' ? 'По этому фильтру вещей нет.' : 'В этом списке пока нет вещей.'}
      summary={<>
        <span>Показано {filtered.length} из {tabRows.length}</span>
        <strong>В походе · {formatGrams(total.mass)}</strong>
        <span>Без назначения · {formatGrams(total.unassigned)}</span>
        {total.unknown > 0 && <span>Без веса · {total.unknown}</span>}
        {(filtered.length !== current.length || view !== 'В походе') && <span>В выборке · {formatGrams(subtotal.mass)}</span>}
      </>} />
    <details className="gear-workspace__load"><summary>Нагрузка по участникам</summary><LoadBreakdown trip={trip} cargo={cargo} /></details>
  </section>;
}
