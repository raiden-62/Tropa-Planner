import { describe, expect, it } from 'vitest';
import { EMPTY_TRACK, isNakarte, routeLink, serializeGpx, trackDistance } from './routeTrack';

describe('route map tracks', () => {
  it('sums segments without assigning a distance to the gap between them', () => {
    const segments = [
      [{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }],
      [{ lat: 0, lng: 10 }, { lat: 0, lng: 11 }],
    ];
    expect(trackDistance({ ...EMPTY_TRACK, segments })).toBeCloseTo(222.39, 2);
  });

  it('uses the shorter path when crossing the dateline', () => {
    expect(trackDistance({ ...EMPTY_TRACK, segments: [[{ lat: 0, lng: 179 }, { lat: 0, lng: -179 }]] }))
      .toBeCloseTo(222.39, 2);
  });

  it('preserves the full Nakarte fragment and checks the exact host', () => {
    const link = routeLink('https://nakarte.me/#m=13/67/33&nktl=track');
    expect(link?.hash).toBe('#m=13/67/33&nktl=track');
    expect(isNakarte(link!)).toBe(true);
    expect(isNakarte(routeLink('https://nakarte.me.example/')!)).toBe(false);
    expect(routeLink('javascript:alert(1)')).toBeNull();
  });

  it('exports separate GPX segments and escapes waypoint text', () => {
    const result = serializeGpx({
      segments: [[{ lat: 67, lng: 33, ele: 200 }, { lat: 68, lng: 35 }],
        [{ lat: 66, lng: 31 }, { lat: 65, lng: 32 }]],
      waypoints: [{ id: 'camp', stage_id: 'private-stage', name: 'Лагерь & <вода>', lat: 67, lng: 33 }],
    }, 'Тропа');
    expect(result.match(/<trkseg>/g)).toHaveLength(2);
    expect(result).toContain('<ele>200</ele>');
    expect(result).toContain('<name>Лагерь &amp; &lt;вода&gt;</name>');
    expect(result).not.toContain('private-stage');
  });
});
