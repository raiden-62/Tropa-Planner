import { useEffect, useState } from 'react';
import type { Envelope } from './types';
import { APIError, request } from './utils';

type Status = 'empty' | 'draft' | 'submitted';
type Form = { version: number; status: Status; answers: Record<string, string>; questions: Record<string, string> };
type StatusRow = { id: string; status: Status; can_read: boolean };
const labels: Record<Status, string> = { empty: 'Не начата', draft: 'Черновик', submitted: 'Отправлена' };

export function Medical({ data }: { data: Envelope }) {
  const self = data.access.participant_id;
  const [selected, setSelected] = useState(self);
  const [form, setForm] = useState<Form | null>(null);
  const [roster, setRoster] = useState<StatusRow[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const path = `/trips/${data.trip.id}/medical`;
  const editable = selected === self && data.trip.status !== 'archived';
  const name = (id: string) => data.trip.participants.find(person => person.id === id)?.name ?? 'Участник';

  useEffect(() => {
    let active = true;
    request<StatusRow[]>(path).then(value => { if (active) setRoster(value); }).catch(e => {
      if (!active) return;
      if (e instanceof APIError && e.status === 404) setUnavailable(true);
      else setError(e.message);
    });
    return () => { active = false; };
  }, [path]);

  useEffect(() => {
    let active = true;
    if (unavailable) return;
    request<Form>(`${path}/${selected}`).then(value => { if (active) setForm(value); })
      .catch(e => { if (active && (!(e instanceof APIError) || e.status !== 404 || selected !== self)) setError(e.message); });
    return () => { active = false; };
  }, [path, selected, self, unavailable]);

  async function save(action: 'draft' | 'submit') {
    if (!form) return;
    const unanswered = Object.keys(form.questions).filter(id => !form.answers[id]?.trim()).length;
    if (action === 'submit' && unanswered && !window.confirm(`Без ответа: ${unanswered}. Отправить анкету?`)) return;
    setBusy(true);
    setError('');
    try {
      const saved = await request<Form>(`${path}/${selected}`, 'PUT', { version: form.version, action, answers: form.answers });
      setForm(saved);
      setRoster(old => old.map(row => row.id === self ? { ...row, status: saved.status } : row));
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  function choose(id: string) {
    if (id === selected) return;
    setSelected(id);
    setForm(null);
    setError('');
  }

  if (unavailable) return <section className="panel padded"><h2>Медицинская анкета</h2><p>Пока доступна в демонстрационном режиме. Используйте вымышленные ответы.</p></section>;
  return <section className="panel padded">
    <h2>Медицинская анкета</h2>
    <p>Учебная анкета. Вводите вымышленные ответы. Отправленные ответы доступны автору и назначенному медику похода.</p>
    {roster.length > 0 && <div className="toolbar">
      <button className="button secondary" disabled={busy} onClick={() => choose(self)}>Моя анкета</button>
      {roster.filter(row => row.id !== self).map(row => row.can_read
        ? <button className="button secondary" disabled={busy} key={row.id} onClick={() => choose(row.id)}>{name(row.id)} · {labels[row.status]}</button>
        : <span key={row.id}>{name(row.id)} · {labels[row.status]}</span>)}
    </div>}
    {error && <p role="alert">{error}</p>}
    {form && <fieldset className="form-fields" disabled={busy}>
      <legend>{name(selected)} · {labels[form.status]}</legend>
      {Object.entries(form.questions).map(([id, label]) => <label key={id}>{label}
        {id === 'policy'
          ? <input value={form.answers[id] ?? ''} readOnly={!editable} maxLength={4000} onChange={e => setForm({ ...form, answers: { ...form.answers, [id]: e.target.value } })} />
          : <textarea value={form.answers[id] ?? ''} readOnly={!editable} maxLength={4000} rows={2} onChange={e => setForm({ ...form, answers: { ...form.answers, [id]: e.target.value } })} />}
      </label>)}
      {editable && <div className="toolbar">
        <button className="button secondary" onClick={() => void save('draft')}>Сохранить черновик</button>
        {form.status !== 'submitted' && <button className="button primary" onClick={() => void save('submit')}>Отправить</button>}
      </div>}
    </fieldset>}
  </section>;
}
