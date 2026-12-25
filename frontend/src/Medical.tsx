import { useEffect, useState } from 'react';
import type { Envelope } from './types';
import { APIError, request } from './utils';

type Status = 'empty' | 'draft' | 'submitted';
type Form = { version: number; status: Status; answers: Record<string, string>; questions: Record<string, string> };
type StatusRow = { id: string; status: Status; can_read: boolean };
const labels: Record<Status, string> = { empty: 'Не начата', draft: 'Черновик', submitted: 'Отправлена' };
const questionGroups = [
  ['Документы', ['blood', 'policy', 'insurance']],
  ['Здоровье', ['conditions', 'injuries', 'hike_health', 'frostbite', 'dentist']],
  ['Препараты и аллергии', ['medication', 'allergies', 'intolerance', 'ineffective']],
  ['Помощь и аптечка', ['group_kit', 'personal_kit', 'first_aid']],
  ['Примечания', ['notes']],
] as const;

export function Medical({ data, onPending, applied, planDirty }: { planDirty:boolean; applied: (result: Envelope) => void; data: Envelope; onPending: (pending: boolean) => void }) {
  const [title, setTitle] = useState('');
  const self = data.access.participant_id;
  const [selected, setSelected] = useState(self);
  const [form, setForm] = useState<Form | null>(null);
  const [roster, setRoster] = useState<StatusRow[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [dirty, setDirty] = useState(false);
  const path = `/trips/${data.trip.id}/medical`;
  const editable = selected === self && data.trip.status !== 'archived';
  const name = (id: string) => data.trip.participants.find(person => person.id === id)?.name ?? 'Участник';
  const questions = Object.entries(form?.questions ?? {});
  const count = questions.filter(([id]) => form?.answers[id]?.trim()).length;

  useEffect(() => {
    onPending(dirty || busy);
    return () => onPending(false);
  }, [dirty, busy, onPending]);

  useEffect(() => {
    let active = true;
    request<StatusRow[]>(path).then(value => { if (active) setRoster(value); }).catch(e => {
      if (!active) return;
      if (e instanceof APIError && e.status === 404) setUnavailable(true);
      else setError(e.message);
    });
    return () => { active = false; };
  }, [path, data.trip.version]);

  useEffect(() => {
    let active = true;
    if (unavailable) return;
    if (selected !== self) setForm(null);
    request<Form>(`${path}/${selected}`).then(value => { if (active) setForm(value); })
      .catch(e => { if (active && (!(e instanceof APIError) || e.status !== 404 || selected !== self)) setError(e.message); });
    return () => { active = false; };
  }, [path, selected, self, unavailable, data.trip.version]);

  async function save(action: 'draft' | 'submit') {
    if (!form) return;
    const unanswered = Object.keys(form.questions).filter(id => !form.answers[id]?.trim()).length;
    if (action === 'submit' && unanswered && !window.confirm(`Без ответа: ${unanswered}. Отправить анкету?`)) return;
    setBusy(true);
    setError('');
    try {
      const saved = await request<Form>(`${path}/${selected}`, 'PUT', { version: form.version, action, answers: form.answers });
      setForm(saved);
      setDirty(false);
      setRoster(old => old.map(row => row.id === self ? { ...row, status: saved.status } : row));
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  async function change(remove?: string) {
    if (remove && !window.confirm('Удалить вопрос вместе с ответами всей группы?')) return;
    setBusy(true);
    try {
      applied(await request<Envelope>(path + '/questions/change', 'POST', { version: data.trip.version, ...(remove ? {remove} : {title}) }));
      setTitle('');
      setForm(await request<Form>(path + '/' + selected));
      setError('');
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  async function fill() {
    if(!form || !editable) return;
    setBusy(true);
    try {
      const {details}=await request<{details:{medical:Record<string,string>}}>('/account');
      const values=Object.entries(details.medical).filter(([id,text])=>id in form.questions && text.trim() && !form.answers[id]?.trim());
      if(!values.length){setError('В профиле нет ответов для незаполненных полей.'); return;}
      setForm({...form,answers:{...form.answers,...Object.fromEntries(values)}});
      setDirty(true);setError('');
    } catch(e){setError((e as Error).message)} finally{setBusy(false)}
  }

  function choose(id: string) {
    if (id === selected) return;
    if (dirty && !window.confirm('Открыть другую анкету без сохранения текущих ответов?')) return;
    setSelected(id);
    setForm(null);
    setDirty(false);
    setError('');
  }

  if (unavailable) return <section className="panel padded"><h2>Медицинская анкета</h2><p>Пока доступна в демонстрационном режиме. Используйте вымышленные ответы.</p></section>;
  return <section className="panel padded">
    <h2>Медицинская анкета</h2>
    <p>Черновик видите только вы. Отправленную анкету смогут прочитать руководитель и назначенный медик.</p>
    {roster.length > 0 && <div className="toolbar">
      <button className="button secondary" disabled={busy} onClick={() => choose(self)}>Моя анкета</button>
    </div>}
    {!!roster.some(row => row.id !== self) && <details className="panel padded"><summary>Статусы группы</summary>
      <ul className="workflow-list">{roster.filter(row => row.id !== self).map(row => <li key={row.id}>
        <span>{name(row.id)} · {labels[row.status]}</span>
        {row.can_read && <button className="button secondary" disabled={busy} onClick={() => choose(row.id)}>Открыть</button>}
      </li>)}</ul>
    </details>}
    {roster.length > 0 && form && data.trip.status !== 'archived' && <details><summary>Изменить вопросы</summary>
      {planDirty && <p>Сохраните изменения похода перед настройкой вопросов.</p>}
      <fieldset disabled={busy || dirty || planDirty} className="form-fields">
        {questions.map(([id,label]) => <div className="toolbar" key={id}>{label}<button className="button secondary" onClick={() => change(id)}>Убрать</button></div>)}
        <label>Новый вопрос<input value={title} maxLength={180} onChange={e => setTitle(e.target.value)} /></label>
        <button className="button secondary" disabled={!title.trim()} onClick={() => change()}>Добавить вопрос</button>
      </fieldset></details>}
    {error && <p role="alert">{error}</p>}
    {form && <fieldset className="form-fields" disabled={busy}>
      <legend>{name(selected)} · {labels[form.status]}</legend>
      {editable && <button type="button" className="button secondary" onClick={fill}>Заполнить пустые поля из моего профиля</button>}
      {questionGroups.filter(([,ids])=>ids.some(id=>id in form.questions)).map(([title, ids]) => <fieldset className="form-fields" key={title}>
        <legend>{title}</legend>
        {ids.filter(id => id in form.questions).map(id => <label key={id}>{form.questions[id]}
          <textarea value={form.answers[id] ?? ''} readOnly={!editable} maxLength={4000} rows={id === 'policy' ? 1 : 2}
            onChange={event => { setDirty(true); setForm({ ...form, answers: { ...form.answers, [id]: event.target.value } }); }} />
        </label>)}
      </fieldset>)}
      {questions.filter(([id]) => id.startsWith('custom_')).map(([id,label]) => <label key={id}>{label}
        <textarea readOnly={!editable} maxLength={4000} value={form.answers[id] ?? ''} onChange={e => { setDirty(true); setForm({...form, answers:{...form.answers,[id]:e.target.value}}); }} /></label>)}
      {editable && <div className="toolbar survey-actions">
        <small>Ответов {count} из {questions.length}</small>
        <button className="button secondary" disabled={!dirty} onClick={() => void save('draft')}>Сохранить черновик</button>
        {form.status !== 'submitted' && <button className="button primary" onClick={() => void save('submit')}>Отправить</button>}
      </div>}
    </fieldset>}
  </section>;
}
