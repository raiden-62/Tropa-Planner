import { describe, expect, it } from 'vitest';
import { address, gridNumber, planGridEdit, readTSV, writeTSV } from './gridModel';
import type { GridColumn } from './gridModel';

const rows = [
  { id: 'tent', name: 'Палатка', weight: 1500, volume: 8, locked: false },
  { id: 'stove', name: 'Горелка', weight: 250, volume: 2, locked: true },
  { id: 'pot', name: 'Котелок', weight: 360, volume: 4, locked: false },
];
type Row = typeof rows[number];
const columns: GridColumn<Row>[] = [
  { id: 'name', label: 'Вещь', value: row => row.name, width: 240 },
  { id: 'weight', label: 'Вес', value: row => row.weight, width: 100, canEdit: row => !row.locked,
    parse: text => gridNumber(text, 1, 100000, true) },
  { id: 'volume', label: 'Объём', value: row => row.volume, width: 100, parse: text => gridNumber(text, 0.001, 200) },
];

describe('shared grid edits', () => {
  it('round-trips tabs, multiline content, and escaped quotes as literal data', () => {
    const values = [['один\tдва', 'С надписью "Склад"'], ['строка\nвторая строка', '=SUM(A1)']];
    expect(readTSV(writeTSV(values))).toEqual(values);
    expect(readTSV('1\t2\r\n3\t\r\n')).toEqual([['1', '2'], ['3', '']]);
  });

  it('validates the whole rectangle before emitting any edits', () => {
    const visible = [rows[0], rows[2]];
    const start = address(visible[0], columns[1]);
    const result = planGridEdit(visible, columns, start, readTSV('2100\t8,5\n370\t6'));
    expect(result.issues).toEqual([]);
    expect(result.edits).toEqual([
      { rowId: 'tent', columnId: 'weight', value: 2100 },
      { rowId: 'tent', columnId: 'volume', value: 8.5 },
      { rowId: 'pot', columnId: 'weight', value: 370 },
      { rowId: 'pot', columnId: 'volume', value: 6 },
    ]);
    expect(planGridEdit(visible, columns, start, readTSV('2100\t8,5\nошибка\t6')).edits).toEqual([]);
    expect(planGridEdit(rows, columns, start, readTSV('2100\t8,5\n370\t6')).edits).toEqual([]);
  });

  it('rejects attempts to replace computed or out-of-range values and can clear an optional cell', () => {
    expect(planGridEdit(rows, columns, address(rows[0], columns[0]), [['Иное', '130']]).edits).toEqual([]);
    expect(planGridEdit(rows, columns, address(rows[2], columns[2]), [['1', '2']]).edits).toEqual([]);
    expect(planGridEdit(rows, columns, address(rows[2], columns[2]), [['']]).edits)
      .toEqual([{ rowId: 'pot', columnId: 'volume', value: null }]);
  });
});
