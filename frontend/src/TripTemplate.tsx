import { useState } from 'react';
import { Modal } from './Editors';
import { uid, type Envelope, type Trip } from './types';
import { request } from './utils';

export function TripTemplate({ trip, onCreated }: { trip: Trip; onCreated: (result: Envelope) => void }) {
  const [id, setId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sections, setSections] = useState({ route: true, gear: true, food: true });
  const stages = trip.itinerary?.stages.length ?? 0;
  const gear = trip.gear.filter(item => item.equipment?.source !== 'Расчёт топлива').length;
  const food = (trip.products?.length ?? 0) + (trip.recipes?.length ?? 0) + Object.keys(trip.food_norms ?? {}).length + (trip.food_mixtures?.length ?? 0);
  const close = () => { if (!busy) { setId(''); setError(''); } };
  return <>
    <button className="button secondary" onClick={() => { setId(uid()); setSections({ route: true, gear: true, food: true }); }}>Новый поход по этому шаблону</button>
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
        {([['route', 'Маршрут и этапы', stages], ['gear', 'Общее снаряжение', gear], ['food', 'Продукты, рецепты, смеси и нормы', food]] as const).map(([field, label, count]) =>
          <label className="choice" key={field}><input name={field} type="checkbox" checked={sections[field]}
            onChange={event => setSections({ ...sections, [field]: event.target.checked })} />{label} · {count}</label>)}
        <p>Будет скопировано позиций · {(sections.route ? stages : 0) + (sections.gear ? gear : 0) + (sections.food ? food : 0)}</p>
        {error && <p role="alert">{error}</p>}
      </fieldset>
      <div className="modal-actions"><button type="button" className="button secondary" onClick={close} disabled={busy}>Отмена</button><button className="button primary" disabled={busy}>Создать поход</button></div>
    </form></Modal>}
  </>;
}
