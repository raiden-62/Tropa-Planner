import { useState } from 'react';
import { Modal } from './Editors';
import { calendarWeek, dateLabel, localDate, monday, monthWeeks, offsetDays, offsetMonths } from './calendarModel';
import type { CalendarEntry } from './calendarModel';
import type { Envelope } from './types';
import { request } from './utils';
import './calendar.css';

const categories = {
  fixed: 'Обязательно', flexible: 'Дата обсуждается', choice: 'Один из двух', recommended: 'Желательно', optional: 'Обычное',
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
  const today = localDate(new Date());
  const [agenda, setAgenda] = useState(() => window.matchMedia('(max-width: 767px)').matches);
  const [date, setDate] = useState(trip.start_date);
  const [selected, setSelected] = useState('');
  const organizer = data.access.role === 'organizer';
  const locked = busy || disabled || trip.status === 'archived';
  const endpoint = `/trips/${trip.id}/calendar`;
  const event = trip.calendar?.find(item => item.id === selected);
  const outing = data.outings?.entries.find(item => item.id === selected);
  const entries: CalendarEntry[] = [
    ...(data.outings?.entries ?? []).map(outing => ({
      id: outing.id, start: outing.start_date, end: outing.end_date, title: outing.id === trip.id ? 'Основной маршрут' : outing.title,
      kind: 'outing', label: outing.status === 'archived' ? 'Архив' : 'Выезд', open: () => setSelected(outing.id),
    })),
    ...(trip.calendar ?? []).flatMap<CalendarEntry>(item => {
      const common = { title: item.title, label: categories[item.category], kind: item.category, open: () => setSelected(item.id) };
      return [{ ...common, id: item.id, start: item.start_on, end: item.end_on ?? item.start_on },
        ...(item.alternate_on ? [{ ...common, id: `${item.id}-alt`, start: item.alternate_on, end: item.alternate_on }] : [])];
    }),
  ];
  const week = calendarWeek(monday(date), entries);
  const begin = (start_on: string) => setDraft({ title: '', start_on, end_on: null, alternate_on: null, category: 'optional', description: '' });
  const caption = (day: string) => dateLabel(day, { day: 'numeric', month: 'long' });

  async function act(task: () => Promise<Envelope>, close = false) {
    setBusy(true);
    setError('');
    try {
      onChange(await task());
      if (close) setDraft(null);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  return <section className="trip-calendar">
    <div className="toolbar trip-calendar__controls">
      <button className="button secondary" aria-label={agenda ? 'Предыдущая неделя' : 'Предыдущий месяц'}
        onClick={() => setDate(agenda ? offsetDays(date, -7) : offsetMonths(date, -1))}>‹</button>
      <strong aria-live="polite">{agenda ? `${caption(week.days[0])} — ${caption(week.days[6])}` : dateLabel(date, { month: 'long', year: 'numeric' })}</strong>
      <button className="button secondary" aria-label={agenda ? 'Следующая неделя' : 'Следующий месяц'}
        onClick={() => setDate(agenda ? offsetDays(date, 7) : offsetMonths(date, 1))}>›</button>
      <button className="button secondary" onClick={() => setDate(today)}>Сегодня</button>
      <button className="button secondary" onClick={() => setAgenda(!agenda)}>{agenda ? 'Месяц' : 'Неделя'}</button>
      {organizer && <button className="button primary" disabled={locked} onClick={() => begin(date)}>Добавить событие</button>}
    </div>
    {agenda ? <div className="trip-calendar__agenda">{week.days.map((day, index) => <section key={day}>
      <h2>{dateLabel(day, { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
      {week.spans.filter(({ column, duration }) => index >= column - 1 && index < column - 1 + duration).map(({ entry }) =>
        <button key={entry.id} className="trip-calendar__event" data-kind={entry.kind} onClick={entry.open}>{entry.title} · {entry.label}</button>)}
      {organizer && <button className="button secondary" disabled={locked} onClick={() => begin(day)}>Добавить событие</button>}
    </section>)}</div> : <div className="trip-calendar__month">
      <div className="trip-calendar__weekdays">{['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map(label => <span key={label}>{label}</span>)}</div>
      {monthWeeks(date).map(start => {
        const { days, spans } = calendarWeek(start, entries);
        return <div key={start} className="trip-calendar__week">
          {days.map((day, index) => {
            const attributes = { className: 'trip-calendar__day', style: { gridColumn: index + 1 }, 'data-outside': day.slice(0, 7) !== date.slice(0, 7) };
            return organizer && !locked ? <button type="button" key={day} {...attributes} aria-label={`Добавить событие ${caption(day)}`}
              aria-current={day === today ? 'date' : undefined} onClick={() => begin(day)}>{Number(day.slice(-2))}</button>
              : <span key={day} {...attributes} aria-current={day === today ? 'date' : undefined}>{Number(day.slice(-2))}</span>;
          })}
          {spans.map(({ entry, column, duration, lane }) => <button key={entry.id} className="trip-calendar__event" data-kind={entry.kind}
            style={{ gridColumn: `${column} / span ${duration}`, gridRow: lane + 2 }} title={`${entry.title} · ${entry.label}`} onClick={entry.open}>
            {entry.title} · {entry.label}
          </button>)}
        </div>;
      })}
    </div>}
    {error && <p role="alert">{error}</p>}
    {draft && <Modal title={draft.id ? 'Изменить событие' : 'Новое событие'} close={() => { if (!busy) setDraft(null); }}><form onSubmit={e => {
      e.preventDefault();
      const { id, ...fields } = draft;
      void act(() => request<Envelope>(id ? `${endpoint}/${id}` : endpoint, id ? 'PUT' : 'POST', { version: trip.version, ...fields }), true);
    }}>
      <fieldset disabled={locked} className="form-fields">
        <div className="form-row">
          <label>Название <input required maxLength={160} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
          <label>Участие <select value={draft.category} onChange={e => {
            const category = e.target.value as EventSpec['category'];
            setDraft({ ...draft, category, alternate_on: category === 'choice' ? draft.alternate_on : null,
              end_on: category === 'choice' ? null : draft.end_on });
          }}>{Object.entries(categories).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        </div>
        <div className="form-row">
          <label>Начало <input type="date" required value={draft.start_on} onChange={e => setDraft({ ...draft, start_on: e.target.value })} /></label>
          {draft.category === 'choice'
            ? <label>Вторая дата <input type="date" required value={draft.alternate_on ?? ''} onChange={e => setDraft({ ...draft, alternate_on: e.target.value || null })} /></label>
            : <label>Окончание <input type="date" min={draft.start_on} value={draft.end_on ?? ''} onChange={e => setDraft({ ...draft, end_on: e.target.value || null })} /></label>}
        </div>
        <label>Описание <textarea maxLength={2000} value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} /></label>
        <div className="toolbar"><button className="button primary">Сохранить</button><button type="button" className="button secondary" onClick={() => setDraft(null)}>Отмена</button></div>
      </fieldset>
      {error && <p className="inline-error" role="alert">{error}</p>}
    </form></Modal>}
    {!draft && outing && <Modal title={outing.id === trip.id ? 'Основной маршрут' : outing.title} close={() => setSelected('')}>
      <p className="modal-intro">{caption(outing.start_date)} — {caption(outing.end_date)}</p>
      {outing.id !== trip.id && <div className="modal-actions"><button className="button primary" onClick={() => openOuting(outing.id)}>Открыть выезд</button></div>}
    </Modal>}
    {!draft && event && (() => {
      const attending = Object.values(event.responses);
      return <Modal title={event.title} close={() => { if (!busy) setSelected(''); }}><div className="form-fields">
        <p>{event.start_on}{event.end_on && ` — ${event.end_on}`}{event.alternate_on && ` или ${event.alternate_on}`} · {categories[event.category]}</p>
        {event.description && <p>{event.description}</p>}
        <small>Подтвердили {attending.filter(answer => answer !== 'declined').length} · Отказались {attending.filter(answer => answer === 'declined').length}</small>
        <ul>{trip.participants.map(person => <li key={person.id}>{person.name} · {{ primary: event.start_on, alternate: event.alternate_on ?? '', declined: 'Не придёт' }[event.responses[person.id]] ?? 'Без ответа'}</li>)}</ul>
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
        {error && <p role="alert">{error}</p>}
      </div></Modal>;
    })()}
  </section>;
}
