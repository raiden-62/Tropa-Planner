import { uid, type Trip } from './types';

type Stage = {
  id: string; title: string; hiking: boolean; distance_source: 'km' | 'map';
  start_date: string | null; end_date: string | null; start_time: string | null; end_time: string | null;
  distance_km: number | null; map_cm: number | null; ascent_m: number | null; descent_m: number | null;
  schedule: string; obstacles: string; alternative: string;
};
export type Itinerary = { main_route: string; simplified_route: string; map_scale: number; stages: Stage[] };

const empty: Itinerary = { main_route: '', simplified_route: '', map_scale: 1.05, stages: [] };
const numberText = (value: number | null) => value === null ? '—' : value.toLocaleString('ru-RU', { maximumFractionDigits: 2 });

export function ItineraryEditor({ trip, editable, update }: { trip: Trip; editable: boolean; update: (itinerary: Itinerary) => void }) {
  const route = trip.itinerary ?? empty;
  const updateStage = (index: number, patch: Partial<Stage>) =>
    update({ ...route, stages: route.stages.map((stage, i) => i === index ? { ...stage, ...patch } : stage) });

  function move(index: number, offset: number) {
    const stages = route.stages.slice();
    [stages[index], stages[index + offset]] = [stages[index + offset], stages[index]];
    update({ ...route, stages });
  }

  const rows = route.stages.map(stage => {
    const distance = stage.distance_source === 'map' ? stage.map_cm === null ? null : stage.map_cm * route.map_scale : stage.distance_km;
    const km = distance === null ? null : Math.round((distance + Number.EPSILON) * 10) / 10;
    return { ...stage, km, equivalent: km === null || stage.ascent_m === null ? null : km + stage.ascent_m / 100 };
  });
  const totals = (items: typeof rows) => {
    const sum = (key: 'km' | 'equivalent' | 'ascent_m' | 'descent_m') => numberText(items.reduce((total, item) => total + (item[key] ?? 0), 0));
    const incomplete = items.filter(item => [item.km, item.ascent_m, item.descent_m].includes(null)).length;
    return `${sum('km')} км · ${sum('equivalent')} экв. км · ↑ ${sum('ascent_m')} м · ↓ ${sum('descent_m')} м${incomplete ? ` · неполных этапов: ${incomplete}` : ''}`;
  };

  return <section className="panel padded">
    <h2>График маршрута</h2>
    {trip.route_url && <a href={trip.route_url} target="_blank" rel="noreferrer">Открыть карту</a>}
    <div className="toolbar">
      <label>Основная нитка <textarea value={route.main_route} maxLength={4000} readOnly={!editable} onChange={e => update({ ...route, main_route: e.target.value })} /></label>
      <label>Упрощённая нитка <textarea value={route.simplified_route} maxLength={4000} readOnly={!editable} onChange={e => update({ ...route, simplified_route: e.target.value })} /></label>
      <label>Км на сантиметр карты <input type="number" step="any" min={0.001} max={100} value={route.map_scale} disabled={!editable} onChange={e => {
        if (e.currentTarget.validity.valid && e.target.valueAsNumber > 0) update({ ...route, map_scale: e.target.valueAsNumber });
      }} /></label>
    </div>
    {rows.map((stage, index) => <details className="panel padded" key={stage.id}>
      <summary>{index + 1}. {stage.title || 'Этап'} · {stage.hiking ? 'Ходовой' : 'Транспорт'} · {numberText(stage.km)} км</summary>
      <div className="toolbar">
        <label>Этап <input value={stage.title} maxLength={300} readOnly={!editable} onChange={e => updateStage(index, { title: e.target.value })} /></label>
        <label><input type="checkbox" checked={stage.hiking} disabled={!editable} onChange={e => updateStage(index, { hiking: e.target.checked })} /> Ходовой этап</label>
        {(['start_date', 'start_time', 'end_date', 'end_time'] as const).map((field, position) => <label key={field}>
          {['Дата начала', 'Время начала', 'Дата конца', 'Время конца'][position]} <input type={field.endsWith('date') ? 'date' : 'time'} value={stage[field] ?? ''} readOnly={!editable} onChange={e => updateStage(index, { [field]: e.target.value || null })} />
        </label>)}
      </div>
      <div className="toolbar">
        <label>Источник расстояния <select value={stage.distance_source} disabled={!editable} onChange={e => updateStage(index, { distance_source: e.target.value as Stage['distance_source'] })}><option value="km">Километры</option><option value="map">Сантиметры по карте</option></select></label>
        {([stage.distance_source === 'map' ? 'map_cm' : 'distance_km', 'ascent_m', 'descent_m'] as const).map((field, position) => <label key={field}>
          {[field === 'map_cm' ? 'По карте, см' : 'Расстояние, км', 'Подъём, м', 'Спуск, м'][position]} <input type="number" min={0} step={position ? 1 : 'any'} value={stage[field] ?? ''} readOnly={!editable} onChange={e => {
            if (e.currentTarget.validity.valid) updateStage(index, { [field]: e.target.value ? e.target.valueAsNumber : null });
          }} />
        </label>)}
        <span>Экв. км {numberText(stage.equivalent)}</span>
      </div>
      <div className="toolbar">{(['schedule', 'obstacles', 'alternative'] as const).map((field, position) => <label key={field}>
        {['Расписание', 'Препятствия', 'Упрощение'][position]} <textarea value={stage[field]} maxLength={2000} readOnly={!editable} onChange={e => updateStage(index, { [field]: e.target.value })} />
      </label>)}</div>
      {editable && <div className="toolbar">
        <button className="button secondary" disabled={index === 0} onClick={() => move(index, -1)}>Выше</button>
        <button className="button secondary" disabled={index === rows.length - 1} onClick={() => move(index, 1)}>Ниже</button>
        <button className="button secondary" onClick={() => { if (window.confirm('Удалить этап?')) update({ ...route, stages: route.stages.filter(item => item.id !== stage.id) }); }}>Удалить</button>
      </div>}
    </details>)}
    <p>Все этапы · {totals(rows)}</p>
    <p>Ходовые этапы · {totals(rows.filter(row => row.hiking))}</p>
    {editable && <button className="button primary" disabled={rows.length >= 200} onClick={() => update({
      ...route, stages: [...route.stages, { id: uid(), title: 'Новый этап', hiking: true, distance_source: 'km',
        start_date: trip.start_date, end_date: null, start_time: null, end_time: null, distance_km: null,
        map_cm: null, ascent_m: null, descent_m: null, schedule: '', obstacles: '', alternative: '' }],
    })}>Добавить этап</button>}
  </section>;
}
