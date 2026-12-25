import { uid } from './types';

export type MapPoint = { lat: number; lng: number; ele?: number | null };
export type Waypoint = MapPoint & { id: string; name: string; stage_id: string | null };
export type RouteTrack = { segments: MapPoint[][]; waypoints: Waypoint[] };
export type RouteBranch = 'main_route' | 'simplified_route';

export const MAX_TRACK_POINTS = 12000;
export const MAX_TRACK_SEGMENTS = 200;
export const MAX_WAYPOINTS = 200;
export const EMPTY_TRACK: RouteTrack = { segments: [], waypoints: [] };
export const trackPointCount = (track: RouteTrack) => track.segments.reduce((count, segment) => count + segment.length, 0);

export function trackDistance(track: RouteTrack): number {
  const radians = Math.PI / 180;
  return track.segments.reduce((total, segment) => total + segment.reduce((km, point, index) => {
    if (!index) return km;
    const previous = segment[index - 1];
    const arc = Math.sin((point.lat - previous.lat) * radians / 2) ** 2
      + Math.cos(point.lat * radians) * Math.cos(previous.lat * radians)
        * Math.sin((point.lng - previous.lng) * radians / 2) ** 2;
    return km + 2 * 6371.0088 * Math.asin(Math.sqrt(Math.min(1, arc)));
  }, 0), 0);
}

export function routeLink(raw: string | null | undefined): URL | null {
  try {
    if (!raw) return null;
    const url = new URL(raw);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export function isNakarte(url: URL): boolean {
  return url.hostname === 'nakarte.me' || url.hostname === 'www.nakarte.me';
}

const children = (element: Element, name: string) => Array.from(element.children).filter(child => child.localName === name);

function gpxPoint(element: Element): MapPoint {
  const latitude = element.getAttribute('lat')?.trim();
  const longitude = element.getAttribute('lon')?.trim();
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!latitude || !longitude || !Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180) {
    throw new Error('В GPX найдена точка с некорректными координатами.');
  }
  const elevation = children(element, 'ele')[0]?.textContent?.trim();
  const ele = Number(elevation);
  return { lat: Number(lat.toFixed(7)), lng: Number(lng.toFixed(7)),
    ...(elevation && Number.isFinite(ele) && Math.abs(ele) <= 100000 ? { ele } : {}) };
}

export function parseGpx(text: string): RouteTrack {
  if (/<!DOCTYPE/i.test(text)) throw new Error('GPX с объявлением DOCTYPE не поддерживается.');
  const document = new DOMParser().parseFromString(text, 'application/xml');
  const root = document.documentElement;
  if (root.localName !== 'gpx' || document.getElementsByTagNameNS('*', 'parsererror').length) {
    throw new Error('Не удалось прочитать GPX. Выберите корректный файл.');
  }
  const segments = [
    ...children(root, 'trk').flatMap(track => children(track, 'trkseg').map(segment => children(segment, 'trkpt'))),
    ...children(root, 'rte').map(route => children(route, 'rtept')),
  ].filter(segment => segment.length >= 2).map(segment => segment.map(gpxPoint));
  const waypoints = children(root, 'wpt').map((point, index) => ({
    ...gpxPoint(point), id: uid(), stage_id: null,
    name: children(point, 'name')[0]?.textContent?.trim().slice(0, 120) || `Точка ${index + 1}`,
  }));
  const result = { segments, waypoints };
  if (!segments.length && !waypoints.length) throw new Error('В GPX нет линий или путевых точек.');
  if (segments.length > MAX_TRACK_SEGMENTS || trackPointCount(result) > MAX_TRACK_POINTS || waypoints.length > MAX_WAYPOINTS) {
    throw new Error('В GPX слишком много данных: максимум 200 отрезков, 12 000 точек трека и 200 путевых точек.');
  }
  return result;
}

const escapeXml = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
const attributes = ({ lat, lng }: MapPoint) => `lat="${lat}" lon="${lng}"`;
const elevationXml = ({ ele }: MapPoint) => ele == null ? '' : `<ele>${ele}</ele>`;

export function serializeGpx(track: RouteTrack, title: string): string {
  const waypoints = track.waypoints.map(point =>
    `<wpt ${attributes(point)}>${elevationXml(point)}<name>${escapeXml(point.name)}</name></wpt>`).join('\n');
  const segments = track.segments.map(segment =>
    `<trkseg>\n${segment.map(point => `<trkpt ${attributes(point)}>${elevationXml(point)}</trkpt>`).join('\n')}\n</trkseg>`).join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Tropa Planner" xmlns="http://www.topografix.com/GPX/1/1">',
    waypoints,
    segments ? `<trk><name>${escapeXml(title)}</name>\n${segments}\n</trk>` : '',
    '</gpx>',
  ].filter(Boolean).join('\n');
}
