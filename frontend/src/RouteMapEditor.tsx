import { useMemo, useState } from 'react';
import RouteCanvas from './RouteCanvas';
import { EMPTY_TRACK, parseGpx, serializeGpx, trackDistance } from './routeTrack';
import type { RouteBranch, RouteTrack, Waypoint } from './routeTrack';
import type { Itinerary } from './Itinerary';
import { download } from './utils';
import { stageTrackSegments, trackBreakdown } from './trackStages';

const distance = (km: number) => `${km.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} км`;

export default function RouteMapEditor({ route, branch, chooseBranch, title, selectedStage, update }: {
  route: Itinerary; branch: RouteBranch; chooseBranch: (branch: RouteBranch) => void;
  title: string; selectedStage: string; update?: (track: RouteTrack) => void;
}) {
  const [importError, setImportError] = useState('');
  const [reading, setReading] = useState(false);
  const [viewport, resetViewport] = useState(0);
  const track = route.map_tracks?.[branch] ?? EMPTY_TRACK;
  const { stops, sections, gaps } = useMemo(() => trackBreakdown(track), [track]);
  const highlighted = useMemo(() => stageTrackSegments(track, route.stages.filter(stage =>
    stage.id === selectedStage && stage.track_link?.branch === branch)), [track, route.stages, selectedStage, branch]);
  const mappedCount = route.stages.filter(stage => stage.track_link?.branch === branch && stage.distance_km != null).length;
  const hasTrack = !!(track.segments.length || track.waypoints.length);

  async function importTrack(file?: File) {
    if (!file || !update) return;
    setReading(true);
    setImportError('');
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('Размер GPX не должен превышать 5 МБ.');
      const imported = parseGpx(await file.text());
      if (hasTrack && !window.confirm('Заменить линию и путевые точки выбранной нитки данными из GPX?')) return;
      update(imported);
      resetViewport(value => value + 1);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : 'Не удалось прочитать GPX.');
    } finally {
      setReading(false);
    }
  }

  const editWaypoint = (id: string, patch: Partial<Waypoint>) =>
    update?.({ ...track, waypoints: track.waypoints.map(point => point.id === id ? { ...point, ...patch } : point) });

  return <section className="panel padded">
    <div className="toolbar">
      <label>Нитка <select value={branch} disabled={reading} onChange={event => { setImportError(''); chooseBranch(event.target.value as RouteBranch); }}>
        <option value="main_route">Основная</option>
        <option value="simplified_route">Упрощённая</option>
      </select></label>
      {update && <label>Импорт GPX <input type="file" accept=".gpx,application/gpx+xml" disabled={reading} onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        void importTrack(file);
      }} /></label>}
      {hasTrack && <button className="button secondary" onClick={() =>
        download('tropa-route.gpx', serializeGpx(track, title), 'application/gpx+xml;charset=utf-8')}>Скачать GPX</button>}
    </div>
    {importError && <p className="inline-error" role="alert">{importError}</p>}
    {route[branch] && <p>{route[branch]}</p>}
    <RouteCanvas key={`${branch}-${viewport}`} track={track} highlight={highlighted} change={reading ? undefined : update} />
    {update && sections.length > 0 && mappedCount === 0 && route.stages.length < 200 &&
      <button className="button secondary" onClick={() => update(track)} disabled={reading}>Сформировать этапы по точкам</button>}
    {gaps > 0 && <p className="form-help">Между некоторыми путевыми точками есть разрыв линии. Соедините отрезки, чтобы построить этапы.</p>}
    {sections.length > mappedCount && route.stages.length >= 200 && <p className="form-help">Достигнут предел в 200 этапов на поход.</p>}
    {!!track.segments.length && <details>
      <summary>Отрезки · {distance(trackDistance(track))} по линии</summary>
      <ol>{track.segments.map((segment, index) => <li key={index}>
        {distance(trackDistance({ ...EMPTY_TRACK, segments: [segment] }))}
        {update && <button className="button secondary" disabled={reading} onClick={() => update({
          ...track, segments: track.segments.filter((_, position) => position !== index),
        })}>Удалить отрезок {index + 1}</button>}
      </li>)}</ol>
    </details>}
    {!!track.waypoints.length && <details className="route-map-waypoints" open>
      <summary>Путевые точки</summary>
      <p className="form-help">Точки для этапов упорядочиваются по расстоянию вдоль линии. Точки без привязки не участвуют.</p>
      <ul>{track.waypoints.map(point => {
        const stop = stops.find(item => item.waypoint.id === point.id);
        const status = stop?.snap ? `${distance(stop.snap.km)} от начала`
          : stop?.choices.length ? 'Укажите нужный участок линии.'
          : 'Поставьте точку в пределах 100 м от линии.';
        return <li key={point.id} className="toolbar">
        {update ? <>
          <label>Название <input maxLength={120} defaultValue={point.name} disabled={reading}
            onBlur={event => {
              const value = event.target.value.trim() || point.name;
              event.target.value = value;
              if (value !== point.name) editWaypoint(point.id, { name: value });
            }} /></label>
          <label><input type="checkbox" checked={point.stage_stop !== false} disabled={reading}
            onChange={event => editWaypoint(point.id, { stage_stop: event.target.checked })} /> Точка для этапов</label>
          {!!stop && <span>{status}</span>}
          {stop && stop.choices.length > 1 && <label>Участок линии
            <select disabled={reading} value={stop.snap ? stop.choices.indexOf(stop.snap) : ''} onChange={event => {
              const choice = event.target.value === '' ? undefined : stop.choices[Number(event.target.value)];
              editWaypoint(point.id, { snap_km: choice?.km ?? null, snap_segment: choice?.edge.segment ?? null });
            }}>
              <option value="">Выберите по расстоянию</option>
              {stop.choices.map((choice, index) => <option value={index} key={`${choice.km}-${choice.edge.run}`}>
                {distance(choice.km)} от начала · отрезок {choice.edge.segment + 1}
              </option>)}
            </select>
          </label>}
          {point.stage_stop === false && <label>Отметка на этапе <select disabled={reading} value={point.stage_id ?? ''} onChange={event => editWaypoint(point.id, { stage_id: event.target.value || null })}>
            <option value="">Не привязан</option>
            {route.stages.filter(stage => !stage.track_link || stage.track_link.branch === branch)
              .map(stage => <option key={stage.id} value={stage.id}>{stage.title}</option>)}
          </select></label>}
          <button className="button secondary" disabled={reading} onClick={() =>
            update({ ...track, waypoints: track.waypoints.filter(item => item.id !== point.id) })}>Удалить точку</button>
        </> : <span>{point.name}{stop && ` · ${status}`}</span>}
      </li>;
      })}</ul>
    </details>}
  </section>;
}
