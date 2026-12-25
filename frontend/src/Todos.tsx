import { useEffect, useState } from 'react';
import type { Envelope } from './types';
import { request } from './utils';

const states = { todo: 'Не начато', doing: 'В работе', ordered: 'Заказано', done: 'Сделано' };
type Progress = keyof typeof states;
type Todo = {
  id: string; title: string; due: string | null; everyone: boolean; assignee: string | null;
  statuses: Record<string, Progress>; completed: number; total: number; overdue: boolean; my_target: string | null;
};
type TodoList = { version: number; manage?: boolean; items: Todo[] };
type Edit = Pick<Todo, 'id' | 'title' | 'due' | 'everyone' | 'assignee'>;
const empty: Edit = { id: '', title: '', due: null, everyone: false, assignee: null };
const filters = [['all', 'Все'], ['mine', 'Мои'], ['late', 'Просрочены']] as const;

export function Todos({ data, disabled, onChange, mine = false }: { data: Envelope; disabled: boolean; onChange: (result: Envelope) => void; mine?: boolean }) {
  const [list, setList] = useState<TodoList | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<typeof filters[number][0]>(mine ? 'mine' : 'all');
  const trip = data.trip;
  const path = `/trips/${trip.id}/todos`;
  const locked = disabled || busy || trip.status === 'archived' || !!data.outings?.archived;
  const organizer = data.access.role === 'organizer' || !!list?.manage;
  const stale = list?.version !== trip.version;
  const next = list?.items.filter(task => task.due && task.my_target !== null && task.statuses[task.my_target] !== 'done')
    .sort((a, b) => a.due!.localeCompare(b.due!))[0];
  const finished = (task: Todo) => task.total > 0 && task.completed === task.total;
  const visible = list?.items.filter(task => filter === 'all' || (filter === 'mine' ? task.my_target !== null : task.overdue))
    .sort((a, b) => Number(finished(a)) - Number(finished(b)) || (a.due ?? '9999-12-31').localeCompare(b.due ?? '9999-12-31'));

  useEffect(() => {
    let active = true;
    request<TodoList>(path).then(value => { if (active) setList(value); })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [path, trip.version]);

  async function act(action: () => Promise<Envelope>, resetEditor = false) {
    setBusy(true);
    setError('');
    try {
      onChange(await action());
      if (resetEditor) setEdit(null);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  return <section className="panel workflow-panel">
    <div className="section-heading">
      <h2>Поручения</h2>
      {organizer && !edit && <button className="button secondary" disabled={locked} onClick={() => setEdit(empty)}>Добавить дело</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {next && <p>Ближайший срок · {next.due} · {next.title}{next.overdue && ' · Просрочено'}</p>}
    <div className="segmented" aria-label="Фильтры дел">{filters.map(([id, label]) =>
      <button key={id} className={filter === id ? 'selected' : ''} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}</div>
    {edit && <form onSubmit={e => {
      e.preventDefault();
      const { id, ...fields } = edit;
      void act(() => request<Envelope>(id ? `${path}/${id}` : path, id ? 'PUT' : 'POST', { version: trip.version, ...fields }), true);
    }}>
      <fieldset disabled={locked} className="form-fields">
        <label>Дело <input required maxLength={300} value={edit.title} onChange={e => setEdit({ ...edit, title: e.target.value })} /></label>
        <label>Срок <input type="date" value={edit.due ?? ''} onChange={e => setEdit({ ...edit, due: e.target.value || null })} /></label>
        <label>Исполнитель <select value={edit.everyone ? 'everyone' : edit.assignee ? `p:${edit.assignee}` : ''} onChange={e => setEdit({
          ...edit, everyone: e.target.value === 'everyone', assignee: e.target.value.startsWith('p:') ? e.target.value.slice(2) : null,
        })}>
          <option value="">Не назначен</option><option value="everyone">Вся группа</option>
          {trip.participants.map(person => <option key={person.id} value={`p:${person.id}`}>{person.name}</option>)}
        </select></label>
        <div className="toolbar"><button className="button primary">Сохранить</button><button type="button" className="button secondary" onClick={() => setEdit(null)}>Отмена</button></div>
      </fieldset>
    </form>}
    <ul className="workflow-list">{visible?.map(task => <li key={task.id}>
      <div><strong>{task.title}</strong><small>{task.due ?? 'Без срока'} · {task.everyone ? 'Вся группа'
        : trip.participants.find(person => person.id === task.assignee)?.name ?? 'Без исполнителя'}
        {task.overdue ? ' · Просрочено' : ''}</small>
        {task.total > 0 && (organizer || task.my_target !== null ? <details>
          <summary>Выполнили {task.completed} из {task.total}</summary>
          <ul>{trip.participants.filter(person => (task.everyone || task.assignee === person.id) && (organizer || person.id === task.my_target))
            .map(person => <li key={person.id}>{person.name} · {states[task.statuses[person.id] ?? 'todo']}</li>)}
          {!task.everyone && !task.assignee && organizer && <li>Организатор · {states[task.statuses[''] ?? 'todo']}</li>}</ul>
        </details> : <small>Выполнили {task.completed} из {task.total}</small>)}
      </div>
      {task.my_target !== null ? <select aria-label={`Состояние: ${task.title}`} disabled={locked || stale} value={task.statuses[task.my_target] ?? 'todo'}
        onChange={e => { const status = e.target.value; void act(() => request<Envelope>(`${path}/${task.id}/progress`, 'POST', { version: trip.version, status })); }}>
        {Object.entries(states).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select> : <span>{task.completed === task.total && task.total > 0 ? 'Сделано' : task.everyone ? '' : states[task.statuses[task.assignee ?? ''] ?? 'todo']}</span>}
      {organizer && !edit && <div>
        <button className="button secondary" disabled={locked || stale} onClick={() => {
          const { id, title, due, everyone, assignee } = task;
          setEdit({ id, title, due, everyone, assignee });
        }}>Изменить</button>{' '}
        <button className="button secondary" disabled={locked || stale} onClick={() => {
          if (window.confirm('Удалить дело?')) void act(() => request<Envelope>(`${path}/${task.id}?version=${trip.version}`, 'DELETE'));
        }}>Удалить</button>
      </div>}
    </li>)}</ul>
    {visible?.length === 0 && <p>{list?.items.length ? 'По этому фильтру дел нет.' : 'Поручений пока нет.'}</p>}
  </section>;
}
