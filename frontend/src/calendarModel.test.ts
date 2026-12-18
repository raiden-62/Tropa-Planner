import { describe, expect, it } from 'vitest';
import { calendarWeek, monthWeeks } from './calendarModel';
import type { CalendarEntry } from './calendarModel';

describe('trip calendar', () => {
  it('keeps a multiday event continuous and clips its span to each Monday-to-Sunday week', () => {
    const make = (id: string, start: string, end: string): CalendarEntry => ({ id, start, end, kind: 'outing', title: id, label: '', open: () => {} });
    const items = [make('trip', '2027-07-10', '2027-07-12'), make('meeting', '2027-07-11', '2027-07-11')];
    const layout = (start: string) => calendarWeek(start, items).spans.map(({ entry, column, duration, lane }) => [entry.id, column, duration, lane]);
    expect(layout('2027-07-05')).toEqual([['trip', 6, 2, 0], ['meeting', 7, 1, 1]]);
    expect(layout('2027-07-12')).toEqual([['trip', 1, 1, 0]]);
    expect(monthWeeks('2027-07-14')).toEqual(['2027-06-28', '2027-07-05', '2027-07-12', '2027-07-19', '2027-07-26']);
  });
});
