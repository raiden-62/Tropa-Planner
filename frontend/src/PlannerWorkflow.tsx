import { useEffect, useState } from 'react';
import { Modal } from './Editors';
import type { Envelope, Readiness, TripStatus, View } from './types';
import { request, weight } from './utils';

type Props = { data: Envelope; disabled: boolean; onChange: (result: Envelope) => void };
type Action = (task: () => Promise<void>) => Promise<void>;
const statusNames: Record<TripStatus, string> = {
  preparation: 'Подготовка', finalized: 'Зафиксирован', ready: 'Готов к выходу', archived: 'В архиве',
};
const taskNames: Record<string, string> = {
  buy: 'Купить', stock: 'Уточнить запас', portion: 'Расфасовать', handoff: 'Передать', pack: 'Упаковать', find: 'Найти',
};

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const act: Action = async task => {
    setBusy(true);
    setError('');
    try { await task(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Не удалось выполнить действие'); }
    finally { setBusy(false); }
  };
  return { busy, error, act };
}

function InlineError({ error }: { error: string }) {
  return error ? <p className="inline-error" role="alert">{error}</p> : null;
}

export function TripReadiness({ data, onChange, disabled, onDelete, go }: Props & { go: (v:View, filter?:string)=>void; onDelete: () => void }) {
  const { busy, error, act } = useAction();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [title, setTitle] = useState('');
  const trip = data.trip;
  const inheritedArchive = data.outings?.archived && trip.id !== data.outings.trip_id;
  const status = inheritedArchive ? 'archived' : trip.status ?? 'preparation';
  const check = data.readiness;
  const canManage = data.access.role === 'organizer' && !inheritedArchive;
  const setStatus = (next: TripStatus) => { void act(async () => {
    onChange(await request<Envelope>(`/trips/${trip.id}/status`, 'POST', { version: trip.version, status: next }));
  }); };
  const groups = new Map<View,string[]>();
  for (const issue of check?.blockers ?? []) {
    const target: View = /анкет/i.test(issue) ? 'participants' : /фасов/i.test(issue) ? 'food' :
      /меню|пищев|блюд/i.test(issue) ? 'food' : /переносчик|распредел/i.test(issue) ? 'balance' :
      /аптеч/i.test(issue) ? 'first-aid' : /ремнабор/i.test(issue) ? 'repair' : 'gear';
    groups.set(target,[...(groups.get(target)??[]),issue]);
  }
  const labels: Partial<Record<View,string>> = {participants:'Анкеты группы',food:'Питание', gear:'Снаряжение', balance:'Распределение',repair:'Ремнабор','first-aid':'Аптечка'};
  return <section className="panel workflow-panel departure">
    <div className="section-heading"><h2>Готовность похода</h2><span className="count-badge">{statusNames[status]}</span></div>
    {!disabled && check && <><button className="completion" onClick={()=>go('preparation')}><span>Выполнено задач</span><strong>{check.total-check.incomplete} из {check.total}</strong>
      <progress value={check.total-check.incomplete} max={check.total||1}/></button>
      {status !== 'archived' && Array.from(groups,([target,issues])=><div className="issue-row" key={target}>
        <details><summary>{labels[target]} · {issues.length}</summary><ul>{issues.map(issue=><li key={issue}>{issue}</li>)}</ul></details>
        <button onClick={()=>go(target,target==='food' && issues.every(i=>/фасов/i.test(i))?'Фасовка':'')}>Открыть</button>
      </div>)}
      {!groups.size && check.incomplete>0 && <p>Осталось выполнить задачи группы в разделе «Подготовка».</p>}
    </>}
    {disabled && <p>Сохраните изменения, чтобы обновить проверку готовности.</p>}
    <InlineError error={error} />
    {canManage && <div className="workflow-actions">
      {status === 'archived' ? <button className="button primary" disabled={busy || disabled} onClick={() => setStatus('preparation')}>Вернуть в подготовку</button> : <>
        {status === 'preparation' && <button className="button primary" disabled={busy || disabled || !check?.can_finalize} onClick={() => setStatus('finalized')}>Зафиксировать план</button>}
        {status === 'finalized' && <button className="button primary" disabled={busy || disabled || !check?.can_depart} onClick={() => setStatus('ready')}>Готов к выходу</button>}

      </>}
      <details className="manage-trip"><summary>Управление походом</summary>
      {status !== 'archived' && <button className="button secondary" disabled={busy || disabled} onClick={() => setStatus('archived')}>Архивировать</button>}
      <button className="button secondary danger" disabled={busy || disabled} onClick={() => { setTitle(''); setConfirmDelete(true); }}>Удалить поход</button></details>
    </div>}
    {confirmDelete && <Modal title="Удалить поход?" close={() => { if (!busy) setConfirmDelete(false); }}>
      <form onSubmit={e => { e.preventDefault(); if (title === trip.title) void act(async () => {
        await request(`/trips/${trip.id}?version=${trip.version}`, 'DELETE');
        onDelete();
      }); }}>
        <div className="form-fields"><p>Поход, задачи и история будут удалены. Для подтверждения введите название «{trip.title}».</p>
          <label>Название похода<input required value={title} onChange={e => setTitle(e.target.value)} /></label>
          <InlineError error={error} />
        </div>
        <div className="modal-actions"><button type="button" className="button secondary" onClick={() => setConfirmDelete(false)} disabled={busy}>Отмена</button><button className="button primary" disabled={busy || title !== trip.title}>Удалить</button></div>
      </form>
    </Modal>}
  </section>;
}

type Task = {
  id: string; kind: string; title: string; assignee: string | null; assignee_name: string | null;
  done: boolean; can_update: boolean;
};
type TaskResult = { version: number; tasks: Task[]; readiness: Readiness };

export function PersonalTasks({ data, onChange, disabled }: Props) {
  const { busy, error, act } = useAction();
  const [loaded, setLoaded] = useState<TaskResult | null>(null);
  const [mode, setMode] = useState<'mine' | 'all'>('mine');
  const [loadError, setLoadError] = useState('');
  const [retry, setRetry] = useState(0);
  const path = `/trips/${data.trip.id}/tasks`;
  useEffect(() => {
    let active = true;
    request<TaskResult>(path).then(value => {
      if (active) { setLoaded(value); setLoadError(''); }
    }).catch(e => { if (active) setLoadError(e.message); });
    return () => { active = false; };
  }, [path, data.trip.version, retry]);
  const mine = data.access.participant_id;
  const [query, search] = useState('');
  const [kind, select] = useState('');
  const [pending, hideDone] = useState(true);
  const scope = loaded?.tasks.filter(task => mode === 'all' || task.assignee === mine) ?? [];
  const tasks = scope.filter(t=>(!pending || !t.done) && (!kind || kind===t.kind) &&
    [t.title,t.assignee_name || 'Без исполнителя'].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const assigned = data.cargo.filter(row => data.trip.assignments[row.id] === mine);
  const ownTotal = assigned.reduce((sum, row) => sum + (row.weight_g ?? 0), 0);
  return <section className="panel workflow-panel">
    {loadError && <p role="alert">{loadError} <button className="button secondary" onClick={() => setRetry(n => n + 1)}>Повторить</button></p>}
    <InlineError error={error} />
    <div className="segmented" aria-label="Задачи">
      <button className={mode === 'mine' ? 'selected' : ''} onClick={() => setMode('mine')}>Мои задачи</button>
      <button className={mode === 'all' ? 'selected' : ''} onClick={() => setMode('all')}>Задачи группы</button>
    </div>
    {mode === 'mine' && <details className="workflow-details">
      <summary>Мой общий груз · {weight(ownTotal)}{assigned.some(row => row.weight_g === null) && ' · вес неполный'}</summary>
      {assigned.length ? <ul>{assigned.map(row => <li key={row.id}>{row.name} · {weight(row.weight_g)}{data.trip.locked_ids.includes(row.id) && ' · закреплено'}
        {!!row.uses?.length && <ul>{row.uses.map((use, index) => <li key={index}>День {use.day}, {use.meal} · {weight(use.grams)}</li>)}</ul>}
      </li>)}</ul> : <p>Переносимых вещей пока нет.</p>}
    </details>}
    <div className="task-tools">
      <input type="search" aria-label="Поиск задач" placeholder="Вещь, продукт или имя" value={query} onChange={e=>search(e.target.value)}/>
      <select aria-label="Вид задачи" value={kind} onChange={e=>select(e.target.value)}><option value="">Все действия</option>
        {Object.entries(taskNames).map(([id,title])=><option key={id} value={id}>{title} · {scope.filter(t=>t.kind===id && (!pending||!t.done)).length}</option>)}</select>
      <label><input type="checkbox" checked={pending} onChange={e=>hideDone(e.target.checked)}/> Только невыполненные</label>
      <span aria-live="polite">Показано {tasks.length} из {scope.length}</span>
    </div>
    {!loaded && !loadError && <p role="status">Загружаем задачи…</p>}
    {loaded && !tasks.length && <p>Нет задач по выбранным условиям.</p>}
    {!!tasks.length && <ul className="workflow-list">{tasks.map(task => <li key={task.id}>
      <label><input type="checkbox" checked={task.done} disabled={disabled || busy || !task.can_update || loaded?.version !== data.trip.version} onChange={e => {
        const done = e.target.checked;
        void act(async () => { onChange(await request<Envelope>(path, 'POST', { version: data.trip.version, task_id: task.id, done })); });
      }} /><span>{taskNames[task.kind]} · {task.title}<small>{task.assignee_name || 'Исполнитель не назначен'}</small></span></label>
    </li>)}</ul>}
  </section>;
}

type HistoryItem = { id: string; actor: string; action: string; summary: string; created_at: string };
type ChangeValue = string | number | null | { ingredient_id: string; grams: number };
type Suggestion = {
  id: string; author: string; section: 'food' | 'equipment'; item_id: string; changes: Record<string, ChangeValue>;
  reason: string; status: string; can_decide: boolean; decision_comment: string; created_at: string;
};
const suggestionStatuses: Record<string, string> = {
  pending: 'На рассмотрении', accepted: 'Принято', rejected: 'Отклонено',
  needs_review: 'Исходная позиция изменилась', kit_edit_required: 'Правка доступна в параметрах комплекта',
};
const changeLabels: Record<string, string> = { title: 'Название', name: 'Название', cooking_minutes: 'Время готовки, мин', weight_g: 'Вес, г', ingredient_grams: 'Масса ингредиента на порцию' };

export function TripHistory({ data, disabled, onChange }: Props) {
  const { busy, error, act } = useAction();
  const [events, setEvents] = useState<HistoryItem[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [revision, setRevision] = useState(0);
  const [section, setSection] = useState<'food' | 'equipment'>('food');
  const [item, setItem] = useState('');
  const [field, setField] = useState('title');
  const [ingredient, setIngredient] = useState('');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [decision, setDecision] = useState<{ row: Suggestion; accept: boolean } | null>(null);
  const [comment, setComment] = useState('');
  const trip = data.trip;
  const path = `/trips/${trip.id}`;
  useEffect(() => {
    let active = true;
    void act(async () => {
      const [nextEvents, nextSuggestions] = await Promise.all([
        request<HistoryItem[]>(`${path}/history`), request<Suggestion[]>(`${path}/suggestions`),
      ]);
      if (active) { setEvents(nextEvents); setSuggestions(nextSuggestions); }
    });
    return () => { active = false; };
  }, [path, trip.version, revision]);
  const rows = section === 'food'
    ? trip.meals.map(m => ({ id: m.id, label: `День ${m.day} · ${m.title}` }))
    : trip.gear.filter(g => !g.equipment?.set_id).map(g => ({ id: g.id, label: g.name }));
  const portionChange = field === 'ingredient_grams';
  const numeric = field === 'cooking_minutes' || field === 'weight_g' || portionChange;
  const selectedMeal = trip.meals.find(meal => meal.id === item);
  return <div className="workflow-stack">
    <InlineError error={error} />
    {trip.status !== 'archived' && <section className="panel workflow-panel">
      <h2>Предложить правку</h2>
      <form onSubmit={e => { e.preventDefault(); void act(async () => {
        const proposed = portionChange ? { ingredient_id: ingredient, grams: Number(value) } : numeric ? Number(value) : value;
        await request(`${path}/suggestions`, 'POST', { version: trip.version, section, item_id: item, changes: { [field]: proposed }, reason });
        setReason(''); setValue(''); setRevision(n => n + 1);
      }); }}>
        <fieldset className="form-fields workflow-form" disabled={busy || disabled}>
          <div className="form-row">
            <label>Раздел<select value={section} onChange={e => {
              const next = e.target.value as 'food' | 'equipment';
              setSection(next); setField(next === 'food' ? 'title' : 'name'); setItem(''); setValue('');
            }}><option value="food">Питание</option><option value="equipment">Снаряжение</option></select></label>
            <label>Позиция<select required value={item} onChange={e => { setItem(e.target.value); setIngredient(''); }}><option value="">Выберите позицию</option>{rows.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}</select></label>
          </div>
          <div className="form-row"><label>Поле<select value={field} onChange={e => { setField(e.target.value); setValue(''); }}>
            {(section === 'food' ? ['title', 'cooking_minutes', 'ingredient_grams'] : ['name', 'weight_g']).map(key => <option key={key} value={key}>{changeLabels[key]}</option>)}
          </select></label>
          <label>Новое значение<input required type={numeric ? 'number' : 'text'} min={portionChange ? 0.001 : field === 'weight_g' ? 1 : 0} max={portionChange ? 5000 : field === 'weight_g' ? 100000 : 180} step={portionChange ? 'any' : 1} maxLength={120} value={value} onChange={e => setValue(e.target.value)} /></label></div>
          {portionChange && <label>Ингредиент<select required value={ingredient} onChange={e => setIngredient(e.target.value)}>
            <option value="">Выберите ингредиент</option>{selectedMeal?.ingredients.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select></label>}
          <label>Почему нужно изменить?<textarea required rows={2} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
          <button className="button primary" disabled={!rows.some(row => row.id === item)}>Предложить</button>
        </fieldset>
      </form>
    </section>}
    <section className="panel workflow-panel"><h2>Предложения группы</h2>
      {suggestions.length ? <ul className="workflow-list">{suggestions.map(row => <li key={row.id}>
        <strong>{row.author} · {suggestionStatuses[row.status]}</strong>
        <p>{row.reason}</p>
        <p>{Object.entries(row.changes).map(([key, val]) => {
          if (val && typeof val === 'object') {
            const name = trip.meals.find(meal => meal.id === row.item_id)?.ingredients.find(item => item.id === val.ingredient_id)?.name;
            return `${name ?? changeLabels[key]}: ${weight(val.grams)} на порцию`;
          }
          return `${changeLabels[key]}: ${val ?? 'не указано'}`;
        }).join(' · ')}</p>
        {row.decision_comment && <p>{row.decision_comment}</p>}
        {row.can_decide && ['pending', 'needs_review', 'kit_edit_required'].includes(row.status) && <div className="workflow-actions">
          <button className="button secondary" disabled={busy || disabled} onClick={() => { setComment(''); setDecision({ row, accept: false }); }}>Отклонить</button>
          <button className="button primary" disabled={busy || disabled || row.status !== 'pending'} onClick={() => { setComment(''); setDecision({ row, accept: true }); }}>Принять</button>
        </div>}
      </li>)}</ul> : <p>Предложений пока нет.</p>}
    </section>
    <section className="panel workflow-panel"><h2>История изменений</h2>
      {events.length ? <ul className="workflow-list">{events.map(row => <li key={row.id}><strong>{row.summary}</strong><small>{row.actor} · {new Date(row.created_at).toLocaleString('ru-RU')}</small></li>)}</ul> : <p>История пока пуста.</p>}
    </section>
    {decision && <Modal title={decision.accept ? 'Принять правку' : 'Отклонить правку'} close={() => { if (!busy) setDecision(null); }}>
      <form onSubmit={e => { e.preventDefault(); void act(async () => {
        onChange(await request<Envelope>(`${path}/suggestions/${decision.row.id}/decision`, 'POST', { version: trip.version, accept: decision.accept, comment }));
        setDecision(null); setRevision(n => n + 1);
      }); }}>
        <div className="form-fields"><label>Комментарий к решению<textarea rows={2} maxLength={500} value={comment} onChange={e => setComment(e.target.value)} /></label><InlineError error={error} /></div>
        <div className="modal-actions"><button type="button" className="button secondary" disabled={busy} onClick={() => setDecision(null)}>Отмена</button><button className="button primary" disabled={busy}>Подтвердить</button></div>
      </form>
    </Modal>}
  </div>;
}
