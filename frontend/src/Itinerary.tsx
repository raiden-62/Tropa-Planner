import { lazy, Suspense, useState } from 'react';
import { EditableGrid } from './EditableGrid';
import { gridDate, gridNumber } from './gridModel';
import type { CellEdit, GridColumn } from './gridModel';
import { uid, type Trip } from './types';
import type { RouteBranch, RouteTrack } from './routeTrack';
import { synchronizeTrackStages } from './trackStages';
import type { TrackStageLink } from './trackStages';

const RouteMapEditor = lazy(() => import('./RouteMapEditor'));

export type Stage = {
  id: string; title: string; hiking: boolean; distance_source: 'km' | 'map' | 'track'; track_link?: TrackStageLink | null;
  start_date: string | null; end_date: string | null; start_time: string | null; end_time: string | null;
  distance_km: number | null; map_cm: number | null; ascent_m: number | null; descent_m: number | null;
  schedule: string; obstacles: string; alternative: string;
};
type RouteObstacle = { id: string; name: string; extent: 'local' | 'extended'; grade: string; count: number; points_each: number | null };
type RouteAssessment = {
  distance_km?: number | null; ascent_m?: number | null; descent_m?: number | null; methodology: string; category: string | null; autonomy_days: number | null; regional_factor: number | null;
  elevation_factor: number | null; overall_score: number | null; obstacles: RouteObstacle[];
};
export type Itinerary = { main_route: string; simplified_route: string; map_scale: number; stages: Stage[]; assessment?: RouteAssessment;
  map_tracks?: Partial<Record<RouteBranch, RouteTrack>> };

const empty: Itinerary = { main_route: '', simplified_route: '', map_scale: 1.05, stages: [] };
const numberText = (value: number | null) => value === null ? '—' : value.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
const emptyAssessment: RouteAssessment = { methodology: '', category: null, autonomy_days: null, regional_factor: null, elevation_factor: null, overall_score: null, obstacles: [] };
const stageTexts = [['schedule', 'Нитка этапа'], ['obstacles', 'Препятствия'], ['alternative', 'Упрощение']] as const;
const textField = (text: string, limit: number, required = false) => {
  const value = text.trim();
  if (required && !value) throw new Error('Введите название этапа.');
  if (value.length > limit) throw new Error(`Введите до ${limit} символов.`);
  return value;
};
const shortDate = (date: string | null) => date ? date.split('-').reverse().join('.') : '';

const obstacleTypes = ['Перевал','Вершина','Брод','Осыпь','Каньон','Болото','Переправа','Ледник','Траверс'];
function Classification({ value, editable, update: save, stages }: { stages: (Stage & {km: number | null})[]; value: RouteAssessment; editable: boolean; update: (value: RouteAssessment) => void }) {
  const hiking = stages.filter(s => s.hiking);
  const complete = hiking.length > 0 && hiking.every(s => s.km != null && s.ascent_m != null && s.descent_m != null);
  const update = (next: RouteAssessment) => {
    if (next.distance_km != null) {
      const points = next.distance_km + (next.ascent_m ?? 0)/100 + (next.descent_m ?? 0)/200 +
        next.obstacles.reduce((sum,o) => sum + o.count * (o.points_each ?? 0), 0);
      next.overall_score = Math.round(points*100)/100;
      next.category = ['I','II','III','IV','V','VI'][[100,150,200,250,300,350].filter(n => n <= points).length-1] ?? null;
    }
    save(next);
  };
  function transfer() {
    const names = hiking.flatMap(s => s.obstacles.split(/[;,\n]/)).map(n => n.trim()).filter(Boolean);
    const obstacles = value.obstacles.filter(o => !o.id.startsWith('stage_'));
    for (const [i,name] of names.entries()) {
      const old = value.obstacles.find(o => o.id === 'stage_'+i && o.name === name);
      obstacles.push(old ?? {id:'stage_'+i, name, extent:'local', grade:'', count:1, points_each:1});
    }
    if (obstacles.length > 80 || names.some(n => n.length > 120)) return window.alert('Можно перенести до 80 препятствий с названиями до 120 символов.');
    update({...value, methodology:'Пешая · предварительная', obstacles,
      distance_km: Math.round(hiking.reduce((n,s) => n+(s.km ?? 0),0)*10)/10,
      ascent_m:hiking.reduce((n,s) => n+(s.ascent_m ?? 0),0), descent_m:hiking.reduce((n,s) => n+(s.descent_m ?? 0),0)});
  }
  const score = value.obstacles.reduce((total, row) => total + (row.points_each ?? 0) * row.count, 0);
  const updateObstacle = (id: string, patch: Partial<RouteObstacle>) => update({
    ...value, obstacles: value.obstacles.map(row => row.id === id ? { ...row, ...patch } : row),
  });
  return <section className="panel padded">
    <h2>Категория маршрута</h2>
    {editable && <button className="button primary" disabled={!complete} onClick={transfer}>Перенести ходовые этапы и рассчитать</button>}
    {!complete && <p>Заполните километраж, подъём и спуск каждого ходового этапа. Для ровных участков укажите 0.</p>}
    <p>Предварительная шкала для планирования. За 1 км пути, 100 м подъёма или 200 м спуска начисляется 1 балл. Препятствия по умолчанию дают по 1 баллу, оценки можно изменить. Категории I–VI начинаются со 100 баллов с шагом 50. Для спортивной классификации эта шкала не применяется.</p>
    <datalist id="obstacle-list">{obstacleTypes.map(o => <option key={o}>{o}</option>)}</datalist>
    {value.distance_km != null && <div className="table-scroll"><table><thead><tr><th>Расстояние</th><th>Подъём</th><th>Спуск</th><th>Баллы</th><th>Категория</th></tr></thead><tbody><tr>
      <td>{value.distance_km} км</td><td>{value.ascent_m} м</td><td>{value.descent_m} м</td><td>{value.overall_score}</td><td>{value.category ?? 'Вне категории'}</td>
    </tr></tbody></table><p>После изменения этапов перенесите их повторно.</p></div>}
    {value.distance_km == null && <>
    <div className="toolbar">
      <label>Версия методики <input value={value.methodology} maxLength={120} readOnly={!editable} onChange={e => update({ ...value, methodology: e.target.value })} /></label>
      <label>Категория <select value={value.category ?? ''} disabled={!editable} onChange={e => update({ ...value, category: e.target.value || null })}>
        <option value="">Не указана</option>{['I', 'II', 'III', 'IV', 'V', 'VI'].map(category => <option key={category}>{category}</option>)}
      </select></label>
      {([
        ['autonomy_days', 'Дни автономности', 0, 30, 1], ['regional_factor', 'Коэффициент района', 0.001, 100, 'any'],
        ['elevation_factor', 'Коэффициент перепада высот', 0.001, 100, 'any'], ['overall_score', 'Оценка по методике', 0, 100000, 'any'],
      ] as const).map(([field, label, min, max, step]) => <label key={field}>{label} <input value={value[field] ?? ''}
        type="number" min={min} max={max} step={step} readOnly={!editable} onChange={e => {
          if (e.currentTarget.validity.valid) update({ ...value, [field]: e.target.value ? e.target.valueAsNumber : null });
        }} /></label>)}
    </div>
    </>}<div className="table-scroll"><table><thead><tr><th>Препятствие</th><th>Вид</th><th>Сложность</th><th>Количество</th><th>Баллы за единицу</th>
      {editable && <th><span className="sr-only">Действия</span></th>}</tr></thead>
      <tbody>{value.obstacles.map(row => <tr key={row.id}>
        <td><input list="obstacle-list" aria-label="Препятствие" maxLength={120} value={row.name} readOnly={!editable} onChange={e => updateObstacle(row.id, { name: e.target.value })} /></td>
        <td><select aria-label="Вид препятствия" value={row.extent} disabled={!editable} onChange={e => updateObstacle(row.id, { extent: e.target.value as RouteObstacle['extent'] })}>
          <option value="local">Локальное</option><option value="extended">Протяжённое</option>
        </select></td>
        <td><input aria-label="Сложность" maxLength={30} value={row.grade} readOnly={!editable} onChange={e => updateObstacle(row.id, { grade: e.target.value })} /></td>
        <td><input aria-label="Количество" type="number" min={1} max={500} step={1} value={row.count} readOnly={!editable} onChange={e => {
          if (e.currentTarget.validity.valid && e.target.value) updateObstacle(row.id, { count: e.target.valueAsNumber });
        }} /></td>
        <td><input aria-label="Баллы" type="number" min={0} max={10000} step="any" value={row.points_each ?? ''} readOnly={!editable} onChange={e => {
          if (e.currentTarget.validity.valid) updateObstacle(row.id, { points_each: e.target.value ? e.target.valueAsNumber : null });
        }} /></td>
        {editable && <td><button className="button secondary" onClick={() => update({ ...value, obstacles: value.obstacles.filter(item => item.id !== row.id) })}>Удалить</button></td>}
      </tr>)}</tbody>
    </table></div>
    <p>Сумма по препятствиям {numberText(score)}{value.obstacles.some(row => row.points_each === null) && ' · Есть позиции без баллов'}</p>
    {editable && <button className="button secondary" disabled={value.obstacles.length >= 80} onClick={() => update({
      ...value, obstacles: [...value.obstacles, { id: uid(), name: 'Препятствие', extent: 'local', grade: '', count: 1, points_each: null }],
    })}>Добавить препятствие</button>}
  </section>;
}

export function ItineraryEditor({ trip, editable, update, onEditorActive }: {
  trip: Trip; editable: boolean; update: (itinerary: Itinerary, automatic?: boolean) => void;
  onEditorActive?: (active: boolean) => void;
}) {
  const [view, setView] = useState<'schedule' | 'map' | 'category'>('schedule');
  const [listed, setListed] = useState(false);
  const [branch, setBranch] = useState<RouteBranch>('main_route');
  const [selected, setSelected] = useState('');
  const route = trip.itinerary ?? empty;
  const updateStage = (id: string, patch: Partial<Stage>) =>
    update({ ...route, stages: route.stages.map(stage => stage.id === id ? { ...stage, ...patch } : stage) });

  function removeStage(id: string) {
    if (!window.confirm('Удалить этап?')) return;
    const map_tracks = { ...route.map_tracks };
    for (const key of ['main_route', 'simplified_route'] as const) {
      const track = map_tracks[key];
      if (track) map_tracks[key] = { ...track, waypoints: track.waypoints.map(point =>
        point.stage_id === id ? { ...point, stage_id: null } : point) };
    }
    update({ ...route, map_tracks, stages: route.stages.filter(stage => stage.id !== id) });
  }

  const manualStages = route.stages.filter(stage => !stage.track_link);
  function move(id: string, targetId?: string) {
    if (!manualStages.some(stage => stage.id === id) || !manualStages.some(stage => stage.id === targetId) || id === targetId) return;
    const stages = route.stages.slice();
    const index = stages.findIndex(stage => stage.id === id);
    const next = stages.findIndex(stage => stage.id === targetId);
    const [stage] = stages.splice(index, 1);
    stages.splice(next, 0, stage);
    update({ ...route, stages });
  }

  const stageRows = route.stages.map(stage => {
    const distance = stage.distance_source === 'map' ? stage.map_cm === null ? null : stage.map_cm * route.map_scale : stage.distance_km;
    const km = distance === null ? null : Math.round(Number((distance * 10).toPrecision(14))) / 10;
    return { ...stage, km, equivalent: km === null || stage.ascent_m === null ? null : km + stage.ascent_m / 100 };
  });
  const rows = stageRows.filter(stage => !stage.track_link || stage.track_link.branch === branch);
  const totals = (items: typeof rows) => {
    const sum = (key: 'km' | 'equivalent' | 'ascent_m' | 'descent_m') => numberText(items.reduce((total, item) => total + (item[key] ?? 0), 0));
    const incomplete = items.filter(item => [item.km, item.equivalent, item.ascent_m, item.descent_m].includes(null)).length;
    return `${sum('km')} км · ${sum('equivalent')} экв. км · ↑ ${sum('ascent_m')} м · ↓ ${sum('descent_m')} м${incomplete ? ` · неполных этапов: ${incomplete}` : ''}`;
  };

  const columns: GridColumn<typeof rows[number]>[] = [
    { id: 'title', label: 'Этап', width: 215, pinned: true, value: row => row.title,
      canEdit: row => !row.track_link, parse: text => textField(text, 300, true) },
    ...([['start_date', 'Дата'], ['end_date', 'До']] as const).map(([field, label]): GridColumn<typeof rows[number]> => ({
      id: field, label, width: 142, editor: 'date', pinned: field === 'start_date', value: row => row[field],
      parse: gridDate, display: value => shortDate(value as string | null),
    })),
    { id: 'weekday', label: 'День', width: 70, computed: true, value: row => row.start_date ?
      new Date(row.start_date).toLocaleDateString('ru-RU', { weekday: 'short', timeZone: 'UTC' }) : null },
    { id: 'schedule', label: 'Нитка этапа', width: 192, editor: 'multiline', value: row => row.schedule, parse: text => textField(text, 2000) },
    { id: 'map_cm', label: 'По карте, см', width: 117, editor: 'number', value: row => row.map_cm,
      canEdit: row => editable && row.distance_source === 'map', parse: text => gridNumber(text, 0, 10000) },
    { id: 'distance_km', label: 'Км', width: 97, editor: 'number', value: row => row.distance_source === 'map' ? row.km : row.distance_km,
      canEdit: row => editable && row.distance_source === 'km', parse: text => gridNumber(text, 0, 10000),
      tooltip: row => row.distance_source === 'track' ? 'Расстояние по линии между путевыми точками'
        : row.distance_source === 'map' && row.map_cm != null ? `${row.map_cm} см × ${route.map_scale} км/см` : 'Расстояние, указанное вручную' },
    ...([['ascent_m', 'Подъём, м'], ['descent_m', 'Спуск, м']] as const).map(([field, label]): GridColumn<typeof rows[number]> => ({
      id: field, label, width: 110, editor: 'number', value: row => row[field], parse: text => gridNumber(text, 0, 100000, true),
    })),
    { id: 'equivalent', label: 'Экв. км', width: 104, computed: true, value: row => row.equivalent,
      tooltip: row => row.equivalent === null ? 'Заполните расстояние и подъём.' : `${numberText(row.km)} км + ${row.ascent_m} м ÷ 100` },
    ...stageTexts.slice(1).map(([field, label]): GridColumn<typeof rows[number]> => ({
      id: field, label, width: 192, editor: 'multiline', value: row => row[field], parse: text => textField(text, 2000),
    })),
  ];
  if (!editable) for (const column of columns) column.canEdit = () => false;

  function apply(edits: CellEdit[]) {
    const changes = new Map<string, Partial<Stage>>();
    for (const { rowId, columnId, value } of edits) {
      const patch = changes.get(rowId) ?? {};
      Object.assign(patch, { [columnId]: value });
      changes.set(rowId, patch);
    }
    const stages = route.stages.map(stage => ({ ...stage, ...changes.get(stage.id) }));
    const invalid = stages.find(stage => changes.has(stage.id) && stage.start_date && stage.end_date && stage.end_date < stage.start_date);
    if (invalid) throw new Error(`${invalid.title} · дата окончания раньше даты начала.`);
    update({ ...route, stages }, true);
  }

  return <section className="itinerary-workspace">
    <div className="segmented" aria-label="Вид маршрута">
      {([['schedule', 'Этапы'], ['map', 'Карта'], ['category', 'Категория']] as const).map(([id, label]) =>
        <button key={id} aria-pressed={view === id} className={view === id ? 'selected' : ''} onClick={() => setView(id)}>{label}</button>)}
    </div>
    {view === 'map' && <Suspense fallback={<p role="status">Загружаем карту…</p>}>
      <RouteMapEditor route={route} branch={branch} chooseBranch={next => { setBranch(next); setSelected(''); }} title={trip.title}
        selectedStage={selected}
        update={editable ? track => update(synchronizeTrackStages(route, branch, track)) : undefined} />
    </Suspense>}
    {view === 'category' && <Classification stages={stageRows.filter(stage => stage.track_link?.branch !== 'simplified_route')}
      value={route.assessment ?? emptyAssessment} editable={editable} update={assessment => update({ ...route, assessment })} />}
    {view === 'schedule' && <>
    <div className="toolbar">
      <label>Нитка <select value={branch} onChange={event => setBranch(event.target.value as typeof branch)}>
        <option value="main_route">Основная</option><option value="simplified_route">Упрощённая</option>
      </select></label>
      <label>Описание <textarea value={route[branch]} maxLength={4000} readOnly={!editable} onChange={e => update({ ...route, [branch]: e.target.value })} /></label>
      <label>Км на сантиметр карты <input type="number" step="any" min={0.001} max={100} value={route.map_scale} disabled={!editable} onChange={e => {
        if (e.currentTarget.validity.valid && e.target.valueAsNumber > 0) update({ ...route, map_scale: e.target.valueAsNumber });
      }} /></label>
      <button className="button secondary" onClick={() => setListed(!listed)}>{listed ? 'Таблица' : 'Хронология'}</button>
      {editable && <button className="button primary" disabled={route.stages.length >= 200} onClick={() => {
        const id = uid();
        update({ ...route, stages: [...route.stages, { id, title: 'Новый этап', hiking: true, distance_source: 'km',
          start_date: trip.start_date, end_date: null, start_time: null, end_time: null, distance_km: null,
          map_cm: null, ascent_m: null, descent_m: null, schedule: '', obstacles: '', alternative: '' }] });
        setSelected(id);
      }}>Добавить этап</button>}
    </div>
    {!listed && <EditableGrid label="Этапы маршрута" columns={columns} groups={[{ id: 'stages', rows }]}
      rowLabel={row => row.title} onChange={apply} onSelectRow={setSelected} onEditorActive={onEditorActive}
      emptyText="Добавьте первый этап маршрута." summary={<><span>Все этапы · {totals(rows)}</span>
        <span>Ходовые · {totals(rows.filter(row => row.hiking))}</span></>} />}
    {rows.map(stage => (listed || stage.id === selected) && <details className="panel padded" key={stage.id} open={!listed || undefined}
      onDragOver={event => { if (editable && !stage.track_link && event.dataTransfer.types.includes('application/tropa-stage')) event.preventDefault(); }}
      onDrop={event => { if (editable && !stage.track_link) { event.preventDefault(); move(event.dataTransfer.getData('application/tropa-stage'), stage.id); } }}>
      <summary draggable={editable && !stage.track_link} onDragStart={event => { event.dataTransfer.setData('application/tropa-stage', stage.id); }}>
        {shortDate(stage.start_date)} · {stage.title || 'Этап'} · {stage.hiking ? 'Ходовой' : 'Транспорт'} · {numberText(stage.km)} км
      </summary>
      <div className="toolbar">
        <label>Этап <input value={stage.title} maxLength={300} readOnly={!editable || !!stage.track_link} onChange={e => updateStage(stage.id, { title: e.target.value })} /></label>
        <label><input type="checkbox" checked={stage.hiking} disabled={!editable} onChange={e => updateStage(stage.id, { hiking: e.target.checked })} /> Ходовой этап</label>
        {(['start_date', 'start_time', 'end_date', 'end_time'] as const).map((field, position) => <label key={field}>
          {['Дата начала', 'Время начала', 'Дата конца', 'Время конца'][position]} <input type={field.endsWith('date') ? 'date' : 'time'} value={stage[field] ?? ''} readOnly={!editable} onChange={e => updateStage(stage.id, { [field]: e.target.value || null })} />
        </label>)}
      </div>
      <div className="toolbar">
        {stage.track_link ? <p>{stage.km == null ? 'Связь с треком требует проверки.' : 'Расстояние по треку'}</p>
          : <label>Источник расстояния <select value={stage.distance_source} disabled={!editable} onChange={e => updateStage(stage.id, { distance_source: e.target.value as 'km' | 'map' })}><option value="km">Километры</option><option value="map">Сантиметры по карте</option></select></label>}
        {([stage.distance_source === 'map' ? 'map_cm' : 'distance_km', 'ascent_m', 'descent_m'] as const).map((field, position) => <label key={field}>
          {[field === 'map_cm' ? 'По карте, см' : 'Расстояние, км', 'Подъём, м', 'Спуск, м'][position]} <input type="number" min={0} step={position ? 1 : 'any'} value={stage[field] ?? ''} readOnly={!editable || (!!stage.track_link && position === 0)} onChange={e => {
            if (e.currentTarget.validity.valid) updateStage(stage.id, { [field]: e.target.value ? e.target.valueAsNumber : null });
          }} />
        </label>)}
        <span>Экв. км {numberText(stage.equivalent)}</span>
      </div>
      {editable && <label>Добавить препятствие <select value="" onChange={e => updateStage(stage.id,{obstacles:[stage.obstacles,e.target.value].filter(Boolean).join('; ')})}>
        <option value="">Выберите тип…</option>{obstacleTypes.map(o => <option key={o}>{o}</option>)}</select></label>}
      <div className="toolbar">{(['schedule', 'obstacles', 'alternative'] as const).map((field, position) => <label key={field}>
        {['Расписание', 'Препятствия', 'Упрощение'][position]} <textarea value={stage[field]} maxLength={2000} readOnly={!editable} onChange={e => updateStage(stage.id, { [field]: e.target.value })} />
      </label>)}</div>
      <div className="toolbar">
        {stage.track_link && stage.km != null && <button className="button secondary" onClick={() => {
          setSelected(stage.id); setView('map');
        }}>Показать этап на карте</button>}
        {editable && !stage.track_link && <>
          <button className="button secondary" disabled={manualStages[0]?.id === stage.id} onClick={() => move(stage.id, manualStages[manualStages.findIndex(row => row.id === stage.id) - 1]?.id)}>Выше</button>
          <button className="button secondary" disabled={manualStages.at(-1)?.id === stage.id} onClick={() => move(stage.id, manualStages[manualStages.findIndex(row => row.id === stage.id) + 1]?.id)}>Ниже</button>
        </>}
        {editable && (!stage.track_link || stage.km == null) && <button className="button secondary" onClick={() => removeStage(stage.id)}>Удалить</button>}
      </div>
    </details>)}
    {listed && <><p>Все этапы · {totals(rows)}</p><p>Ходовые этапы · {totals(rows.filter(row => row.hiking))}</p></>}
    </>}
  </section>;
}
