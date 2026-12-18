import { useEffect, useState } from 'react';
import { EditableGrid } from './EditableGrid';
import type { GridColumn } from './gridModel';
import type { Envelope, View } from './types';
import { request } from './utils';

type Status = 'empty' | 'draft' | 'submitted';
type Counts = { done: number; total: number };
type Row = { id: string; name: string; profile: boolean; food: Status; medical: Status | null; kit: Counts; todos: Counts };
type Summary = { rows: Row[]; draft_expenses: number | null };
const status = { empty: 'Не начата', draft: 'Черновик', submitted: 'Отправлена' };
const progress = ({ done, total }: Counts) => `${done} из ${total}`;

export function PreparationSummary({ data, own, open }: { data: Envelope; own?: boolean; open: (view: View, filter?: string) => void }) {
  const { access, trip, cargo } = data;
  const organizer = access.role === 'organizer' && !own;
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    request<Summary>(`/trips/${trip.id}/preparation`).then(result => { if (active) { setSummary(result); setError(''); } })
      .catch(issue => { if (active) setError(issue.message); });
    return () => { active = false; };
  }, [trip.id, trip.version, retry]);

  const unknown = cargo.filter(item => item.kind === 'gear' && item.weight_g === null).length;
  const unassigned = cargo.filter(item => item.kind === 'gear' && !trip.assignments[item.id]).length;
  const unpackedFood = cargo.filter(item => item.kind === 'food' && !trip.assignments[item.id]).length;
  const rows = summary?.rows.filter(row => organizer || row.id === access.participant_id) ?? [];
  const columns: GridColumn<Row>[] = [
    { id: 'name', label: 'Участник', pinned: true, width: 177, value: row => row.name },
    { id: 'profile', label: 'Профиль', width: 150, value: row => row.profile ? 'Готов' : 'Нужно заполнить', activate: () => open('participants') },
    { id: 'food', label: 'Еда', width: 145, value: row => status[row.food], activate: () => open('preferences') },
    { id: 'medical', label: 'Меданкета', width: 135, value: row => row.medical ? status[row.medical] : null, activate: () => open('medical') },
    { id: 'kit', label: 'Личные вещи', width: 124, value: row => progress(row.kit), activate: () => open('personal-kit') },
    { id: 'tasks', label: 'Дела', width: 120, value: row => progress(row.todos), activate: () => open('tasks') },
  ];

  return <section className="panel workflow-panel preparation-summary">
    <h2>{organizer ? 'Готовность группы' : 'Готовность'}</h2>
    {error && <p role="alert">{error} <button className="button secondary" onClick={() => setRetry(number => number + 1)}>Повторить</button></p>}
    {summary && <><div className="preparation-summary__grid"><EditableGrid label="Готовность участников" columns={columns}
      groups={rows.length ? [{ id: 'readiness', rows }] : []} emptyText="Ваше участие в выезде ещё не отмечено."
      rowLabel={row => row.name} onChange={() => {}} /></div>
      <div className="preparation-summary__list">{rows.map(row => <section key={row.id}><h3>{row.name}</h3>
        <ul className="workflow-list">{columns.slice(1).map(column => <li key={column.id}>
          <span>{column.label} · {column.value(row) ?? '—'}</span>
          <button className="button secondary" onClick={() => column.activate?.(row)}>Открыть</button>
        </li>)}</ul>
      </section>)}</div></>}
    {organizer && <div className="workflow-actions">
      <button className="button secondary" onClick={() => open('participants')}>Открыть состав</button>
      {unknown > 0 && <button className="button secondary" onClick={() => open('gear', 'Без веса')}>Вещи без веса · {unknown}</button>}
      {unassigned > 0 && <button className="button secondary" onClick={() => open('gear', 'Без несущего')}>Вещи без несущего · {unassigned}</button>}
      {unpackedFood > 0 && <button className="button secondary" onClick={() => open('food', 'Без назначения')}>Пакеты без несущего · {unpackedFood}</button>}
      {!!summary?.draft_expenses && <button className="button secondary" onClick={() => open('expenses', 'Черновики')}>Черновики расходов · {summary.draft_expenses}</button>}
    </div>}
  </section>;
}
