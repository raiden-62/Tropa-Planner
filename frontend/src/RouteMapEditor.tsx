import { useState } from 'react';
import RouteCanvas from './RouteCanvas';
import { EMPTY_TRACK, isNakarte, parseGpx, routeLink, serializeGpx, trackDistance } from './routeTrack';
import type { RouteBranch, RouteTrack, Waypoint } from './routeTrack';
import type { Itinerary } from './Itinerary';
import { download } from './utils';

const distance = (km: number) => `${km.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} км`;

export default function RouteMapEditor({ route, branch, chooseBranch, url, title, update, updateUrl }: {
  route: Itinerary; branch: RouteBranch; chooseBranch: (branch: RouteBranch) => void; url: string | null;
  title: string; update?: (track: RouteTrack) => void; updateUrl?: (url: string | null) => void;
}) {
  const [linkDraft, setLinkDraft] = useState(url ?? '');
  const [linkError, setLinkError] = useState('');
  const [importError, setImportError] = useState('');
  const [reading, setReading] = useState(false);
  const [viewport, resetViewport] = useState(0);
  const track = route.map_tracks?.[branch] ?? EMPTY_TRACK;
  const link = routeLink(url);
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
    {updateUrl && <form className="route-map-heading" onSubmit={event => {
      event.preventDefault();
      const raw = linkDraft.trim();
      const parsed = routeLink(raw);
      if (raw && !parsed) { setLinkError('Введите ссылку, начинающуюся с http:// или https://.'); return; }
      updateUrl(raw || null);
      setLinkError('');
    }}>
      <label>Ссылка на карту (nakarte.me или другой сервис)
        <input type="url" maxLength={2083} value={linkDraft} onChange={event => setLinkDraft(event.target.value)} />
      </label>
      <button className="button secondary" type="submit" disabled={linkDraft.trim() === (url ?? '')}>Применить ссылку</button>
    </form>}
    {linkError && <p className="inline-error" role="alert">{linkError}</p>}
    <div className="toolbar">
      <label>Нитка <select value={branch} disabled={reading} onChange={event => { setImportError(''); chooseBranch(event.target.value as RouteBranch); }}>
        <option value="main_route">Основная</option>
        <option value="simplified_route">Упрощённая</option>
      </select></label>
      {link && <a className="button secondary" href={link.href} target="_blank" rel="noreferrer">
        {isNakarte(link) ? 'Открыть в nakarte.me' : 'Открыть карту'}
      </a>}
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
    <RouteCanvas key={`${branch}-${viewport}`} track={track} change={reading ? undefined : update} />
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
      <ul>{track.waypoints.map(point => <li key={point.id} className="toolbar">
        {update ? <>
          <label>Название <input maxLength={120} defaultValue={point.name} disabled={reading}
            onBlur={event => {
              const value = event.target.value.trim() || point.name;
              event.target.value = value;
              if (value !== point.name) editWaypoint(point.id, { name: value });
            }} /></label>
          <label>Этап <select disabled={reading} value={point.stage_id ?? ''} onChange={event => editWaypoint(point.id, { stage_id: event.target.value || null })}>
            <option value="">Не привязан</option>
            {route.stages.map(stage => <option key={stage.id} value={stage.id}>{stage.title}</option>)}
          </select></label>
          <button className="button secondary" disabled={reading} onClick={() =>
            update({ ...track, waypoints: track.waypoints.filter(item => item.id !== point.id) })}>Удалить точку</button>
        </> : <span>{point.name}{point.stage_id && ` · ${route.stages.find(stage => stage.id === point.stage_id)?.title ?? ''}`}</span>}
      </li>)}</ul>
    </details>}
  </section>;
}
