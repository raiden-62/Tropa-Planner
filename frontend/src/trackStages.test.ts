import { describe, expect, it } from 'vitest';
import type { Itinerary } from './Itinerary';
import type { RouteTrack, Waypoint } from './routeTrack';
import { stageTrackSegments, synchronizeTrackStages, trackBreakdown } from './trackStages';

const waypoint = (id: string, lng: number, lat = 0): Waypoint => ({ id, name: id, lat, lng, stage_id: null });
const base: Itinerary = { stages: [], map_scale: 1, main_route: '', simplified_route: '' };
const track: RouteTrack = {
  segments: [[{ lat: 0, lng: 0 }, { lat: 0, lng: 0.02 }, { lat: 0, lng: 0.05 }]],
  waypoints: [waypoint('Финиш', 0.05), waypoint('Старт', 0), waypoint('Стоянка', 0.03, 0.0002)],
};

describe('stages between map waypoints', () => {
  it('projects onto an edge, sorts along the line, and clips the highlighted stage', () => {
    const preview = trackBreakdown(track);
    expect(preview.sections.map(section => section.from.waypoint.name)).toEqual(['Старт', 'Стоянка']);
    expect(preview.sections[0].km).toBeCloseTo(3.33585, 4);
    expect(preview.sections[1].km).toBeCloseTo(2.2239, 4);
    const route = synchronizeTrackStages(base, 'main_route', track);
    expect(route.stages.map(stage => stage.title)).toEqual(['Старт → Стоянка', 'Стоянка → Финиш']);
    const [path] = stageTrackSegments(track, [route.stages[0]]);
    expect(path).toHaveLength(3);
    expect(path.at(-1)?.lat).toBe(0);
    expect(path.at(-1)?.lng).toBeCloseTo(0.03, 7);
  });

  it('requires a choice for separate passes of the same location and omits markers off the line', () => {
    const crossing: RouteTrack = {
      segments: [[{ lat: 0, lng: -0.02 }, { lat: 0, lng: 0.02 }, { lat: 0.02, lng: 0.02 },
        { lat: 0, lng: -0.02 }]],
      waypoints: [waypoint('cross', -0.02), waypoint('far', 0.04, 0.04),
        { ...waypoint('water', 0), stage_stop: false }],
    };
    const { stops } = trackBreakdown(crossing);
    expect(stops).toHaveLength(2);
    expect(stops[0].choices).toHaveLength(2);
    expect(stops[0].snap).toBeUndefined();
    expect(stops[1].choices).toEqual([]);
    crossing.waypoints[0].snap_km = stops[0].choices[1].km;
    expect(trackBreakdown(crossing).stops[0].snap?.km).toEqual(stops[0].choices[1].km);
  });

  it('does not make a stage across disconnected lines', () => {
    const broken: RouteTrack = {
      segments: [[{ lat: 0, lng: 0 }, { lat: 0, lng: 0.01 }],
        [{ lat: 0, lng: 0.02 }, { lat: 0, lng: 0.03 }]],
      waypoints: [waypoint('first', 0), waypoint('second', 0.03)],
    };
    expect(trackBreakdown(broken)).toMatchObject({ gaps: 1, sections: [] });
  });

  it('retains the same stage metadata when a track changes and keeps scheduled stages needing repair', () => {
    const initial = synchronizeTrackStages(base, 'main_route', track);
    initial.stages[0].start_date = '2027-07-17';
    initial.stages[0].schedule = 'Переход до лагеря';
    const taller: RouteTrack = { ...track, segments: [[{ lat: 0, lng: 0 }, { lat: 0.01, lng: 0.015 }, { lat: 0, lng: 0.03 }, { lat: 0, lng: 0.05 }]] };
    const refreshed = synchronizeTrackStages(initial, 'main_route', taller);
    expect(refreshed.stages[0]).toMatchObject({ id: initial.stages[0].id, start_date: '2027-07-17', schedule: 'Переход до лагеря' });
    expect(refreshed.stages[0].distance_km).toBeGreaterThan(initial.stages[0].distance_km!);
    const removed = synchronizeTrackStages(refreshed, 'main_route', { ...taller, waypoints: track.waypoints.slice(0, 2) });
    expect(removed.stages).toHaveLength(2);
    expect(removed.stages[1]).toMatchObject({ id: initial.stages[0].id, distance_km: null, start_date: '2027-07-17' });
  });
});
