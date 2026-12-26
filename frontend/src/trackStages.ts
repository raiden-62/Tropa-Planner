import type { Itinerary, Stage } from './Itinerary';
import { pointDistance } from './routeTrack';
import type { MapPoint, RouteBranch, RouteTrack, Waypoint } from './routeTrack';
import { uid } from './types';

export type TrackStageLink = { branch: RouteBranch; from_id: string; to_id: string };
const maxOffsetKm = 0.1;
const similarOffsetKm = 0.01;
const separatePassKm = 0.05;
// Compare longitudes across the antimeridian in a local plane around the waypoint.
const longitudeDelta = (delta: number) => delta - 360 * Math.round(delta / 360);
const pairKey = (first: string, last: string) => [first, last].sort().join(':');

type Edge = { from: MapPoint; to: MapPoint; km: number; length: number; run: number; segment: number; index: number };
type Snap = { point: MapPoint; km: number; offset: number; edge: Edge };
type Stop = { waypoint: Waypoint; snap?: Snap; choices: Snap[] };
type Section = { from: Stop & { snap: Snap }; to: Stop & { snap: Snap }; km: number };

function trackEdges(track: RouteTrack): Edge[] {
  const edges: Edge[] = [];
  let run = 0;
  let km = 0;
  track.segments.forEach((segment, position) => {
    if (position && pointDistance(track.segments[position - 1].at(-1)!, segment[0]) > 0.001) run++;
    for (let index = 0; index + 1 < segment.length; index++) {
      const from = segment[index];
      const to = segment[index + 1];
      const length = pointDistance(from, to);
      if (length === 0) continue;
      edges.push({ from, to, km, length, run, segment: position, index });
      km += length;
    }
  });
  return edges;
}

function snapStop(waypoint: Waypoint, edges: Edge[]): Stop {
  const longitudeScale = Math.cos(waypoint.lat * Math.PI / 180);
  const candidates: Snap[] = [];
  for (const edge of edges) {
    const startLongitude = longitudeDelta(edge.from.lng - waypoint.lng);
    const longitudeSpan = longitudeDelta(edge.to.lng - edge.from.lng);
    const x = startLongitude * longitudeScale;
    const y = edge.from.lat - waypoint.lat;
    const dx = longitudeSpan * longitudeScale;
    const dy = edge.to.lat - edge.from.lat;
    const squared = dx * dx + dy * dy;
    const fraction = squared ? Math.max(0, Math.min(1, -(x * dx + y * dy) / squared)) : 0;
    const point = {
      lat: edge.from.lat + fraction * dy,
      lng: longitudeDelta(waypoint.lng + startLongitude + fraction * longitudeSpan),
    };
    const offset = pointDistance(point, waypoint);
    if (offset <= maxOffsetKm) candidates.push({ point, km: edge.km + fraction * edge.length, offset, edge });
  }
  candidates.sort((a, b) => a.offset - b.offset);
  const best = candidates[0];
  if (!best) return { waypoint, choices: [] };
  const choices: Snap[] = [];
  for (const candidate of candidates) {
    if (candidate.offset > best.offset + similarOffsetKm) break;
    if (choices.every(other => other.edge.run !== candidate.edge.run || Math.abs(other.km - candidate.km) >= separatePassKm)) {
      choices.push(candidate);
    }
  }
  choices.sort((a, b) => a.km - b.km);
  const hint = waypoint.snap_km;
  const snap = choices.length === 1 ? best : hint != null ? choices.reduce((closest, candidate) => {
    const difference = Math.abs(candidate.km - hint) - Math.abs(closest.km - hint);
    return difference < 0 || (difference === 0 && candidate.edge.segment === waypoint.snap_segment) ? candidate : closest;
  }) : undefined;
  return { waypoint, choices, snap };
}

export function trackBreakdown(track: RouteTrack) {
  const edges = trackEdges(track);
  const stops = track.waypoints.filter(waypoint => waypoint.stage_stop !== false).map(waypoint => snapStop(waypoint, edges));
  const ordered = stops.filter((stop): stop is Stop & { snap: Snap } => !!stop.snap).sort((a, b) =>
    a.snap.km - b.snap.km || a.snap.edge.run - b.snap.edge.run);
  const sections: Section[] = [];
  let gaps = 0;
  for (let index = 1; index < ordered.length; index++) {
    const from = ordered[index - 1];
    const to = ordered[index];
    if (from.snap.edge.run !== to.snap.edge.run) { gaps++; continue; }
    const km = to.snap.km - from.snap.km;
    if (km > 0.000001) sections.push({ from, to, km });
  }
  return { stops, sections, gaps };
}

function hasSchedule(stage: Stage) {
  return stage.start_date || stage.end_date || stage.start_time || stage.end_time || stage.schedule ||
    stage.obstacles || stage.alternative || stage.ascent_m != null || stage.descent_m != null || !stage.hiking;
}

export function synchronizeTrackStages(route: Itinerary, branch: RouteBranch, track: RouteTrack): Itinerary {
  const { sections } = trackBreakdown(track);
  const previous = new Map<string, Stage>();
  const otherStages = [];
  for (const stage of route.stages) {
    const link = stage.track_link;
    if (link?.branch === branch) previous.set(pairKey(link.from_id, link.to_id), stage);
    else otherStages.push(stage);
  }
  const linkedIds = new Set([track, ...Object.entries(route.map_tracks ?? {}).filter(([key]) => key !== branch).map(([, item]) => item)]
    .flatMap(item => item.waypoints.map(point => point.stage_id)));
  const survivingPairs = new Set(sections.map(({ from, to }) => pairKey(from.waypoint.id, to.waypoint.id)));
  const unresolved = Array.from(previous).filter(([key, stage]) =>
    !survivingPairs.has(key) && (hasSchedule(stage) || linkedIds.has(stage.id))).map(([, stage]) => ({ ...stage, distance_km: null }));
  const kept = sections.filter(({ from, to }) => previous.has(pairKey(from.waypoint.id, to.waypoint.id))).length;
  const capacity = Math.max(0, 200 - otherStages.length - unresolved.length - kept);
  let newStages = 0;
  const accepted = sections.filter(({ from, to }) =>
    previous.has(pairKey(from.waypoint.id, to.waypoint.id)) || newStages++ < capacity);
  const generated = accepted.map(({ from, to, km }): Stage => {
    const fromId = from.waypoint.id;
    const toId = to.waypoint.id;
    const existing = previous.get(pairKey(fromId, toId));
    return {
      ...(existing ?? {
        id: uid(), hiking: true, start_date: null, end_date: null, start_time: null, end_time: null,
        map_cm: null, ascent_m: null, descent_m: null, schedule: '', obstacles: '', alternative: '',
      }),
      title: `${from.waypoint.name} → ${to.waypoint.name}`,
      distance_source: 'track',
      distance_km: km <= 10000 ? Number(km.toFixed(5)) : null,
      track_link: { branch, from_id: fromId, to_id: toId },
    };
  });
  return { ...route, map_tracks: { ...route.map_tracks, [branch]: track }, stages: [...otherStages, ...generated, ...unresolved] };
}

export function stageTrackSegments(track: RouteTrack, stages: Stage[]): MapPoint[][] {
  const pairs = new Set(stages.flatMap(stage => stage.track_link && stage.distance_km != null
    ? [pairKey(stage.track_link.from_id, stage.track_link.to_id)] : []));
  if (!pairs.size) return [];
  return trackBreakdown(track).sections.flatMap(({ from, to }) => {
    if (!pairs.has(pairKey(from.waypoint.id, to.waypoint.id))) return [];
    const start = from.snap;
    const end = to.snap;
    return track.segments.slice(start.edge.segment, end.edge.segment + 1).map((segment, index) => {
      const isStart = index === 0;
      const isEnd = start.edge.segment + index === end.edge.segment;
      return [...(isStart ? [start.point] : []),
        ...segment.slice(isStart ? start.edge.index + 1 : 0, isEnd ? end.edge.index + 1 : segment.length),
        ...(isEnd ? [end.point] : [])];
    }).filter(segment => segment.length >= 2);
  });
}
