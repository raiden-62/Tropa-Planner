import { cellKey, editable } from './gridModel';
import type { CellEdit, CellValue, GridColumn } from './gridModel';
import { gearColumns, gearRows } from './gearGridModel';
import type { GearGridRights, GearGridRow } from './gearGridModel';
import type { Trip } from './types';

type GearChange = CellEdit & { original: CellValue; title: string; originalText: string; mineText: string };
export type GearDraft = { tripId: string; changes: GearChange[] };
export type GearConflict = GearChange & { serverText: string; issue?: string };

const editableGear = { gear: () => true, distribution: true };

function show(value: CellValue, column: GridColumn<GearGridRow>, row: GearGridRow) {
  if (value === null || value === '') return '—';
  return column.display?.(value, row) || (typeof value === 'boolean' ? value ? 'Да' : 'Нет' : String(value));
}

export function trackGearEdits(trip: Trip, edits: readonly CellEdit[], prior?: GearDraft | null): GearDraft {
  const changes = new Map(prior?.changes.map(change => [cellKey(change), change]));
  const rows = new Map(gearRows(trip).map(row => [row.id, row]));
  const columns = new Map(gearColumns(trip.participants, editableGear).map(column => [column.id, column]));
  for (const edit of edits) {
    const row = rows.get(edit.rowId);
    const column = columns.get(edit.columnId);
    if (!row || !column) continue;
    const key = cellKey(edit);
    const previous = changes.get(key);
    const original = previous ? previous.original : column.value(row);
    if (edit.value === original) changes.delete(key);
    else changes.set(key, {
      ...edit, original, title: `${row.name} · ${column.label}`,
      originalText: previous?.originalText ?? show(original, column, row),
      mineText: show(edit.value, column, row),
    });
  }
  return { tripId: trip.id, changes: [...changes.values()] };
}

export function reverseGearEdits(before: Trip, after: Trip, edits: readonly CellEdit[]): CellEdit[] {
  const reverse = trackGearEdits(before, edits).changes.map(({ rowId, columnId, original }) => ({ rowId, columnId, value: original }));
  const touched = new Set(edits.map(edit => edit.rowId));
  const afterRows = new Map(after.gear.map(row => [row.id, row]));
  for (const row of before.gear.filter(item => touched.has(item.id))) {
    const current = afterRows.get(row.id);
    if (!current) continue;
    if (row.holder !== current.holder) reverse.push({ rowId: row.id, columnId: 'holder', value: row.holder ?? '' });
    if (row.packed !== current.packed) reverse.push({ rowId: row.id, columnId: 'packed', value: row.packed });
  }
  return reverse;
}

export function rebaseGearEdits(trip: Trip, batch: GearDraft, rights: GearGridRights) {
  const rows = new Map(gearRows(trip).map(row => [row.id, row]));
  const columns = new Map(gearColumns(trip.participants, rights).map(column => [column.id, column]));
  const edits: CellEdit[] = [];
  const conflicts: GearConflict[] = [];
  for (const change of batch.changes) {
    const row = rows.get(change.rowId);
    const column = columns.get(change.columnId);
    if (!row || !column) {
      conflicts.push({ ...change, serverText: '—', issue: 'Вещь удалена или больше недоступна.' });
      continue;
    }
    const current = column.value(row);
    if (change.value === current) continue;
    const serverText = show(current, column, row);
    if (!column.parse || !editable(column, row)) {
      conflicts.push({ ...change, serverText, issue: 'Ячейка доступна только для чтения.' });
      continue;
    }
    const value = change.value;
    const input = typeof value === 'boolean' ? value ? 'Да' : 'Нет' : String(value ?? '');
    try {
      column.parse(input, row);
    } catch (issue) {
      conflicts.push({ ...change, serverText, issue: issue instanceof Error ? issue.message : 'Значение больше недоступно.' });
      continue;
    }
    if (current !== change.original) conflicts.push({ ...change, serverText });
    else edits.push({ rowId: change.rowId, columnId: change.columnId, value });
  }
  return { edits, conflicts };
}
