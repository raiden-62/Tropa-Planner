import { useState } from 'react';
import type { Envelope, Trip } from './types';
import { request } from './utils';

export function OutingForm({ trip, onCreated }: { trip: Trip; onCreated: (result: Envelope) => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  if (!open) return <button className="button secondary" onClick={() => setOpen(true)}>Добавить выезд</button>;
  return <form className="panel padded" onSubmit={async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError('');
    try {
      const result = await request<Envelope>(`/trips/${trip.id}/outings`, 'POST', {
        title: form.get('title'), start_date: form.get('start'), end_date: form.get('end'),
        participant_ids: form.getAll('participant'),
      });
      setOpen(false);
      onCreated(result);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }}>
    <fieldset disabled={saving}>
      <legend>Новый выезд</legend>
      <div className="toolbar">
        <label>Название <input name="title" required maxLength={100} /></label>
        <label>Начало <input name="start" type="date" defaultValue={trip.start_date} required /></label>
        <label>Конец <input name="end" type="date" defaultValue={trip.start_date} required /></label>
      </div>
      <div className="toolbar">{trip.participants.map(person => <label key={person.id}>
        <input type="checkbox" name="participant" value={person.id} defaultChecked /> {person.name}
      </label>)}</div>
      {error && <p role="alert">{error}</p>}
      <button className="button primary">Создать выезд</button>{' '}
      <button className="button secondary" type="button" onClick={() => setOpen(false)}>Отмена</button>
    </fieldset>
  </form>;
}
