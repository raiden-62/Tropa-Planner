import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { divIcon, latLng, latLngBounds, map as leafletMap, marker, polyline, tileLayer } from 'leaflet';
import type { LatLng, LeafletMouseEvent, Map as LeafletMap, Marker, PM, Polyline } from 'leaflet';
import '@geoman-io/leaflet-geoman-free';
import 'leaflet/dist/leaflet.css';
import '@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css';
import './routeMap.css';
import { MAX_TRACK_POINTS, MAX_TRACK_SEGMENTS, MAX_WAYPOINTS, trackPointCount } from './routeTrack';
import type { MapPoint, RouteTrack, Waypoint } from './routeTrack';
import { uid } from './types';

type Mode = 'draw' | 'edit' | 'pin';
const pointPosition = (point: MapPoint) => latLng(point.lat, point.lng, point.ele ?? undefined);
const fromPosition = (position: LatLng): MapPoint => ({
  lat: Number(position.lat.toFixed(7)), lng: Number(position.wrap().lng.toFixed(7)),
  ...(position.alt === undefined ? {} : { ele: position.alt }),
});

function fitTrack(map: LeafletMap, track: RouteTrack, focus?: readonly string[]) {
  const pins = track.waypoints.filter(point => point.stage_id && focus?.includes(point.stage_id));
  const points = pins.length ? pins : [...track.segments.flat(), ...track.waypoints];
  if (points.length) map.fitBounds(latLngBounds(points.map(pointPosition)), { maxZoom: 15, padding: [24, 24] });
  return points.length > 0;
}

export default function RouteCanvas({ track, change, focus }: {
  track: RouteTrack; change?: (next: RouteTrack) => void; focus?: readonly string[];
}) {
  const container = useRef<HTMLDivElement>(null);
  const lines = useRef<Polyline[]>([]);
  const markers = useRef<Marker[]>([]);
  const positioned = useRef(false);
  const [map, setMap] = useState<LeafletMap | null>(null);
  const [mode, setMode] = useState<Mode | null>(null);
  const [revision, resetLayers] = useState(0);
  const [error, setError] = useState('');
  const editable = !!change;
  const updateTrack = useEffectEvent((next: RouteTrack) => change?.(next));
  const moveWaypoint = useEffectEvent((point: Waypoint, position: LatLng) => {
    updateTrack({ ...track, waypoints: track.waypoints.map(item => item.id === point.id
      ? { ...point, ...fromPosition(position), ele: null } : item) });
  });
  const addSegment = useEffectEvent((segment: MapPoint[]) => {
    if (segment.length >= 2 && segment.length + trackPointCount(track) <= MAX_TRACK_POINTS && track.segments.length < MAX_TRACK_SEGMENTS) {
      updateTrack({ ...track, segments: [...track.segments, segment] });
    } else {
      setError('Отрезок должен содержать минимум две точки. На нитке допускается до 12 000 точек трека.');
    }
    setMode(null);
  });
  const addPin = useEffectEvent((position: LatLng) => {
    if (track.waypoints.length < MAX_WAYPOINTS) {
      updateTrack({ ...track, waypoints: [...track.waypoints, {
        ...fromPosition(position), id: uid(), name: `Точка ${track.waypoints.length + 1}`, stage_id: null,
      }] });
    }
    setMode(null);
  });

  useEffect(() => {
    if (!container.current) return;
    const instance = leafletMap(container.current, { preferCanvas: true }).setView([55, 37], 3);
    instance.pm.setGlobalOptions({ finishOnEnter: true });
    tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
    }).addTo(instance);
    const observer = new ResizeObserver(() => instance.invalidateSize({ pan: false }));
    observer.observe(container.current);
    setMap(instance);
    return () => { observer.disconnect(); instance.remove(); positioned.current = false; };
  }, []);

  useEffect(() => {
    if (!map) return;
    if (!positioned.current) positioned.current = fitTrack(map, track, focus);
    const paths = track.segments.map(segment => polyline(segment.map(pointPosition), {
      color: '#236044', weight: 4, interactive: editable,
    }).addTo(map));
    const pins = track.waypoints.filter(point => !focus || (point.stage_id != null && focus.includes(point.stage_id)));
    const mapPins = pins.map(point => {
      const icon = divIcon({ className: 'route-map-pin', iconSize: [18, 18], iconAnchor: [9, 9] });
      const tooltip = document.createElement('span');
      tooltip.textContent = point.name;
      const pin = marker(pointPosition(point), { icon, title: point.name, alt: point.name, draggable: editable, pmIgnore: true })
        .bindTooltip(tooltip).addTo(map);
      if (editable) pin.on('dragend', () => moveWaypoint(point, pin.getLatLng()));
      return pin;
    });
    lines.current = paths;
    markers.current = mapPins;
    return () => {
      paths.forEach(line => { line.pm.disable(); line.remove(); });
      mapPins.forEach(pin => pin.remove());
    };
  }, [map, track, editable, focus, revision]);

  useEffect(() => {
    if (!map || !editable || !mode) return;
    const paths = lines.current;
    const pins = markers.current;
    pins.forEach(pin => pin.dragging?.disable());
    const created: PM.CreateEventHandler = event => {
      if (event.shape !== 'Line') return;
      const segment = (event.layer as Polyline).getLatLngs() as LatLng[];
      event.layer.remove();
      addSegment(segment.map(fromPosition));
    };
    const clicked = (event: LeafletMouseEvent) => addPin(event.latlng);
    if (mode === 'draw') {
      map.on('pm:create', created);
      map.pm.enableDraw('Line', { snappable: false });
    } else if (mode === 'edit') {
      paths.forEach(line => line.pm.enable({ snappable: false, limitMarkersToCount: 24, removeLayerBelowMinVertexCount: false }));
    } else {
      map.on('click', clicked);
    }
    return () => {
      if (mode === 'draw') { map.off('pm:create', created); map.pm.disableDraw('Line'); }
      if (mode === 'edit') paths.forEach(line => line.pm.disable());
      if (mode === 'pin') map.off('click', clicked);
      pins.forEach(pin => pin.dragging?.enable());
    };
  }, [map, editable, mode, revision, track]);

  function finishEditing() {
    if (!change) return;
    const next = { ...track, segments: lines.current.map(line => (line.getLatLngs() as LatLng[]).map(fromPosition)) };
    if (trackPointCount(next) > MAX_TRACK_POINTS) {
      setError('На нитке может быть не более 12 000 точек трека.');
      return;
    }
    change(next);
    setMode(null);
    setError('');
  }

  const begin = (next: Mode) => { setError(''); setMode(next); };
  return <div className="route-map">
    <div ref={container} className="route-map-canvas" role="region" aria-label="Карта маршрута" />
    <div className="toolbar">
      {!mode && (track.segments.length > 0 || track.waypoints.length > 0) && <button className="button secondary"
        onClick={() => { if (map) fitTrack(map, track); }}>Показать весь маршрут</button>}
      {editable && !mode && <>
        <button className="button secondary" onClick={() => begin('draw')}
          disabled={!map || trackPointCount(track) >= MAX_TRACK_POINTS - 1 || track.segments.length >= MAX_TRACK_SEGMENTS}>Нарисовать отрезок</button>
        <button className="button secondary" onClick={() => begin('edit')}
          disabled={!map || !track.segments.length}>Редактировать линию</button>
        <button className="button secondary" onClick={() => begin('pin')}
          disabled={!map || track.waypoints.length >= MAX_WAYPOINTS}>Добавить путевую точку</button>
      </>}
      {editable && mode === 'edit' && <button className="button primary" onClick={finishEditing}>Применить линию</button>}
      {editable && mode && <button className="button secondary" onClick={() => {
        setMode(null);
        if (mode === 'edit') resetLayers(value => value + 1);
        setError('');
      }}>Отменить действие</button>}
    </div>
    {mode === 'draw' && <p role="status">Нажимайте вдоль пути. Повторно нажмите на последнюю точку или нажмите Enter, чтобы завершить отрезок.</p>}
    {mode === 'edit' && <p role="status">Перетащите точки линии. Нажмите на среднюю точку отрезка, чтобы добавить вершину.</p>}
    {mode === 'pin' && <p role="status">Нажмите на карте там, где хотите поставить путевую точку.</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
  </div>;
}
