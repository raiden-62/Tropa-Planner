import { useState } from 'react';
import { Modal } from './Editors';
import { uid, type Envelope, type Trip } from './types';
import { request } from './utils';

export function TripTemplate({ trip, onCreated }: { trip: Trip; onCreated: (result: Envelope) => void }) {
  const [id, setId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const close = () => { if (!busy) { setId(''); setError(''); } };
  return <>
    <button className="button secondary" onClick={() => setId(uid())}>Новый поход по этому шаблону</button>
    {id && <Modal title="Новый поход по шаблону" close={close}><form onSubmit={async e => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      setBusy(true);
      setError('');
      try {
        const result = await request<Envelope>(`/trips/${trip.id}/copy`, 'POST', {
          id, title: form.get('title'), start_date: form.get('start'), end_date: form.get('end'),
          copy_route: form.has('route'), copy_gear: form.has('gear'), copy_food: form.has('food'),
        });
        setId('');
        onCreated(result);
      } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
    }}>
      <fieldset className="form-fields" disabled={busy}>
        <label>Название <input name="title" required maxLength={120} /></label>
        <div className="form-row">
          <label>Начало <input name="start" type="date" defaultValue={trip.start_date} required /></label>
          <label>Конец <input name="end" type="date" defaultValue={trip.end_date} required /></label>
        </div>
        <label className="choice"><input name="route" type="checkbox" defaultChecked />Маршрут и этапы</label>
        <label className="choice"><input name="gear" type="checkbox" defaultChecked />Список общего снаряжения</label>
        <label className="choice"><input name="food" type="checkbox" defaultChecked />Продукты, рецепты и нормы питания</label>
        {error && <p role="alert">{error}</p>}
      </fieldset>
      <div className="modal-actions"><button type="button" className="button secondary" onClick={close} disabled={busy}>Отмена</button><button className="button primary" disabled={busy}>Создать поход</button></div>
    </form></Modal>}
  </>;
}
