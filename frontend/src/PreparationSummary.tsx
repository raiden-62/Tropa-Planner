import { useEffect, useState } from 'react';
import { CheckCircle2, CircleDashed } from 'lucide-react';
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
  const checks: {label:string; view:View; done:(r:Row)=>boolean; text:(r:Row)=>string}[] = [
    {label:'Профиль',view:'participants',done:r=>r.profile,text:r=>r.profile?'Готов':'Заполнить'},
    {label:'Питание',view:'preferences',done:r=>r.food==='submitted',text:r=>status[r.food]},
    {label:'Меданкета',view:'medical',done:r=>r.medical==='submitted',text:r=>r.medical?status[r.medical]:'—'},
    {label:'Вещи',view:'personal-kit',done:r=>r.kit.done===r.kit.total,text:r=>progress(r.kit)},
    {label:'Дела',view:'preparation',done:r=>r.todos.done===r.todos.total,text:r=>progress(r.todos)},
  ];
  const [pending,setPending] = useState(false);
  const visible = rows.filter(r=>!pending || checks.some(c=>!c.done(r) && c.text(r)!=='—'));
  return <section className="panel workflow-panel preparation-summary">
    <div className="roster-head"><h2>{organizer ? 'Готовность группы' : 'Моя подготовка'}</h2>
      {organizer && <label><input type="checkbox" checked={pending} onChange={e=>setPending(e.target.checked)}/> Только с пропусками</label>}
    </div>
    {error && <p role="alert">{error} <button className="button secondary" onClick={() => setRetry(number => number + 1)}>Повторить</button></p>}
    {summary && !visible.length && <p>{pending?'Нет участников с пропусками.':'Ваше участие в выезде ещё не отмечено.'}</p>}
    {organizer && !!visible.length && <div className="roster-labels"><span>Участник</span>{checks.map(c=><span key={c.view}>{c.label}</span>)}</div>}
    {visible.map(r=><div key={r.id} className={organizer?'roster-line':'roster-self'}>
      {organizer && <strong>{r.name}</strong>}
      {checks.map(c=>{
        const complete = c.done(r);
        const Icon=complete ? CheckCircle2 : CircleDashed;
        const text=c.text(r);
        return <button key={c.view} className={complete?'done':''} title={c.label+' · '+text} disabled={text==='—'}
          onClick={()=>{
            if(own && c.view==='preparation') document.getElementById('my-todos')?.scrollIntoView({block:'start'});
            else open(c.view, organizer && c.view==='preferences' && access.can_read_food_answers?'Сводка':'');
          }}>
          <span>{c.label}</span>
          <b><Icon size={16}/>{text}</b>
        </button>;
      })}
    </div>)}
    {organizer && <div className="workflow-actions">
      <button className="button secondary" onClick={() => open('participants')}>Открыть состав</button>
      {unknown > 0 && <button className="button secondary" onClick={() => open('gear', 'Без веса')}>Вещи без веса · {unknown}</button>}
      {unassigned > 0 && <button className="button secondary" onClick={() => open('gear', 'Без несущего')}>Вещи без несущего · {unassigned}</button>}
      {unpackedFood > 0 && <button className="button secondary" onClick={() => open('food', 'Без назначения')}>Пакеты без несущего · {unpackedFood}</button>}
      {!!summary?.draft_expenses && <button className="button secondary" onClick={() => open('expenses', 'Черновики')}>Черновики расходов · {summary.draft_expenses}</button>}
    </div>}
  </section>;
}
