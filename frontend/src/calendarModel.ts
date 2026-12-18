export type CalendarEntry = { id: string; title: string; start: string; end: string; label: string; kind: string; open: () => void };

export const localDate = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
export const dateLabel = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date(date).toLocaleDateString('ru-RU', { ...options, timeZone: 'UTC' });
const iso = (date: Date) => date.toISOString().slice(0, 10);
export const offsetDays = (date: string, days: number) => iso(new Date(Date.parse(date) + days * 86_400_000));
export const monday = (date: string) => offsetDays(date, -((new Date(date).getUTCDay() + 6) % 7));
export const monthStart = (date: string) => `${date.slice(0, 7)}-01`;
export function offsetMonths(date: string, months: number) {
  const first = new Date(monthStart(date));
  first.setUTCMonth(first.getUTCMonth() + months);
  return iso(first);
}

export function monthWeeks(date: string) {
  const weeks: string[] = [];
  const end = offsetMonths(date, 1);
  for (let week = monday(monthStart(date)); week < end; week = offsetDays(week, 7)) weeks.push(week);
  return weeks;
}

export function calendarWeek(start: string, entries: CalendarEntry[]) {
  const days = Array.from({ length: 7 }, (_, index) => offsetDays(start, index));
  const end = days[6];
  const ends: number[] = [];
  const spans = entries.filter(row => row.start <= end && row.end >= start)
    .sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end)).map(entry => {
      const first = entry.start <= start ? 0 : days.indexOf(entry.start);
      const last = entry.end >= end ? 6 : days.indexOf(entry.end);
      const available = ends.findIndex(previous => previous < first);
      const lane = available === -1 ? ends.length : available;
      ends[lane] = last;
      return { entry, column: first + 1, duration: last - first + 1, lane };
    });
  return { days, spans };
}
