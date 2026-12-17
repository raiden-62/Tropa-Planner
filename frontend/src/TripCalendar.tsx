import { useState } from 'react';
import type { Envelope } from './types';
import { request } from './utils';

const categories = {
  fixed: 'Обязательно, дата фиксирована', flexible: 'Обязательно, дату можно перенести',
  choice: 'Один из двух дней', recommended: 'Крайне желательно', optional: 'Обычное',
} as const;
type Attendance = 'primary' | 'alternate' | 'declined';
type EventSpec = {
  title: string; start_on: string; end_on: string | null; alternate_on: string | null;
  category: keyof typeof categories; description: string;
};
export type CalendarEvent = EventSpec & { id: string; responses: Record<string, Attendance> };

export function TripCalendar({ data, disabled, onChange, openOuting }: {
  data: Envelope; disabled: boolean; onChange: (result: Envelope) => void; openOuting: (id: string) => void;
}) {
  const [draft, setDraft] = useState<(EventSpec & { id?: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const trip = data.trip;
  const organizer = data.access.role === 'organizer';
  const locked = busy || disabled || trip.status === 'archived';
  const endpoint = `/trips/${trip.id}/calendar`;

  async function act(task: () => Promise<Envelope>, close = false) {
    setBusy(true);
    setError('');
    try {
      onChange(await task());
      if (close) setDraft(null);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  return <section className="panel workflow-panel">
    <h2>Календарь похода</h2>
    <ul className="workflow-list">{data.outings?.entries.map(entry => <li key={entry.id}>
      <span>{entry.start_date} — {entry.end_date} · {entry.id === trip.id ? 'Основной маршрут' : entry.title}</span>
      {entry.id !== trip.id && <button className="button secondary" onClick={() => openOuting(entry.id)}>Открыть выезд</button>}
    </li>)}</ul>
    {organizer && !draft && <button className="button secondary" disabled={locked} onClick={() => setDraft({
      title: '', start_on: trip.start_date, end_on: null, alternate_on: null, category: 'optional', description: '',
    })}>Добавить встречу или тренировку</button>}
    {error && <p role="alert">{error}</p>}
    {draft && <form onSubmit={e => {
      e.preventDefault();
      const { id, ...fields } = draft;
      void act(() => request<Envelope>(id ? `${endpoint}/${id}` : endpoint, id ? 'PUT' : 'POST', { version: trip.version, ...fields }), true);
    }}>
      <fieldset disabled={locked} className="form-fields">
        <legend>{draft.id ? 'Изменить событие' : 'Новое событие'}</legend>
        <div className="form-row">
          <label>Название <input required maxLength={160} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
          <label>Участие <select value={draft.category} onChange={e => {
            const category = e.target.value as EventSpec['category'];
            setDraft({ ...draft, category, alternate_on: category === 'choice' ? draft.alternate_on : null });
          }}>{Object.entries(categories).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        </div>
        <div className="form-row">
          <label>Начало <input type="date" required value={draft.start_on} onChange={e => setDraft({ ...draft, start_on: e.target.value })} /></label>
          {draft.category === 'choice'
            ? <label>Вторая дата <input type="date" required value={draft.alternate_on ?? ''} onChange={e => setDraft({ ...draft, alternate_on: e.target.value || null })} /></label>
            : <label>Окончание <input type="date" value={draft.end_on ?? ''} onChange={e => setDraft({ ...draft, end_on: e.target.value || null })} /></label>}
        </div>
        <label>Описание <textarea maxLength={2000} value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} /></label>
        <div className="toolbar"><button className="button primary">Сохранить</button><button type="button" className="button secondary" onClick={() => setDraft(null)}>Отмена</button></div>
      </fieldset>
    </form>}
    <ul className="workflow-list">{[...trip.calendar ?? []].sort((a, b) => a.start_on.localeCompare(b.start_on)).map(event => {
      const attending = Object.values(event.responses);
      return <li key={event.id}><div>
        <strong>{event.title}</strong><small>{event.start_on}{event.end_on && ` — ${event.end_on}`}{event.alternate_on && ` или ${event.alternate_on}`} · {categories[event.category]}</small>
        {event.description && <p>{event.description}</p>}
        <small>Подтвердили {attending.filter(answer => answer !== 'declined').length} · Отказались {attending.filter(answer => answer === 'declined').length}</small>
      </div>
        <select aria-label={`Участие: ${event.title}`} disabled={locked || !!draft} value={event.responses[data.access.participant_id] ?? ''} onChange={e => {
          const attending = e.target.value || null;
          void act(() => request<Envelope>(`${endpoint}/${event.id}/attendance`, 'POST', { version: trip.version, attending }));
        }}>
          <option value="">Не отвечено</option><option value="primary">{event.alternate_on ? event.start_on : 'Приду'}</option>
          {event.alternate_on && <option value="alternate">{event.alternate_on}</option>}<option value="declined">Не приду</option>
        </select>
        {organizer && !draft && <div>
          <button className="button secondary" disabled={locked} onClick={() => {
            const { id, title, start_on, end_on, alternate_on, category, description } = event;
            setDraft({ id, title, start_on, end_on, alternate_on, category, description });
          }}>Изменить</button>{' '}
          <button className="button secondary" disabled={locked} onClick={() => {
            if (window.confirm('Удалить событие?')) void act(() => request<Envelope>(`${endpoint}/${event.id}?version=${trip.version}`, 'DELETE'));
          }}>Удалить</button>
        </div>}
      </li>;
    })}</ul>
  </section>;
}
