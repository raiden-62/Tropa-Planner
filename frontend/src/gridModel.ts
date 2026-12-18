export type GridRow = { id: string };
export type CellValue = string | number | boolean | null;
export type CellAddress = { rowId: string; columnId: string };
export type CellEdit = CellAddress & { value: CellValue };
export type CellConflict = CellEdit & { title: string; originalText: string; mineText: string; serverText: string; issue?: string };
export type GridIssue = { cell?: CellAddress; message: string };
export type GridOption = { value: string; label: string };

export type GridColumn<Row> = {
  id: string;
  label: string;
  width: number;
  pinned?: boolean;
  computed?: boolean;
  divider?: boolean;
  quickToggle?: boolean;
  quickInput?: (key: string) => boolean;
  activate?: (row: Row) => void;
  value: (row: Row) => CellValue;
  display?: (value: CellValue, row: Row) => string;
  tooltip?: (row: Row) => string;
  cellClass?: (row: Row) => string | undefined;
  inputText?: (value: CellValue, row: Row) => string;
  editor?: 'text' | 'number' | 'choice' | 'checkbox' | 'multiline' | 'date';
  canEdit?: (row: Row) => boolean;
  parse?: (text: string, row: Row) => CellValue;
  options?: (row: Row) => readonly GridOption[];
};

export const address = <Row extends GridRow>(row: Row, column: GridColumn<Row>): CellAddress => ({
  rowId: row.id, columnId: column.id,
});
export const cellKey = ({ rowId, columnId }: CellAddress) => JSON.stringify([rowId, columnId]);

export function cellPosition<Row extends GridRow>(rows: readonly Row[], columns: readonly GridColumn<Row>[], cell?: CellAddress) {
  const row = rows.findIndex(item => item.id === cell?.rowId);
  const column = columns.findIndex(item => item.id === cell?.columnId);
  return row < 0 || column < 0 ? null : { row, column };
}

export function editable<Row>(column: GridColumn<Row>, row: Row) {
  return !!column.parse && column.canEdit?.(row) !== false;
}

function clipboardField(value: string) {
  return /["\t\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

export function writeTSV(rows: readonly (readonly string[])[]): string {
  return rows.map(row => row.map(clipboardField).join('\t')).join('\n');
}

export function readTSV(text: string): string[][] {
  const rows: string[][] = [[]];
  let field = '';
  let quoted = false;
  let closed = false;
  let endedRow = false;

  for (let i = 0; i < text.length; i++) {
    const character = text[i];
    endedRow = false;
    if (quoted) {
      if (character !== '"') field += character;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (character === '\t' || character === '\n' || character === '\r') {
      rows[rows.length - 1].push(field);
      field = '';
      closed = false;
      if (character !== '\t') {
        if (character === '\r' && text[i + 1] === '\n') i++;
        rows.push([]);
        endedRow = true;
      }
    } else {
      if (closed) throw new Error('Проверьте кавычки в буфере обмена.');
      if (character === '"' && !field) quoted = true;
      else field += character;
    }
  }
  if (quoted) throw new Error('В буфере обмена есть незакрытая кавычка.');
  if (endedRow) rows.pop();
  else rows[rows.length - 1].push(field);
  if (rows.some(row => row.length !== rows[0].length)) {
    throw new Error('Выберите прямоугольный диапазон с одинаковым числом столбцов в каждой строке.');
  }
  return rows;
}

export function planGridEdit<Row extends GridRow>(
  rows: readonly Row[], columns: readonly GridColumn<Row>[], start: CellAddress, cells: readonly (readonly string[])[],
): { edits: CellEdit[]; issues: GridIssue[] } {
  const origin = cellPosition(rows, columns, start);
  if (!origin) return { edits: [], issues: [{ message: 'Выберите ячейку в таблице.' }] };
  if (origin.row + cells.length > rows.length || cells.some(row => origin.column + row.length > columns.length)) {
    return { edits: [], issues: [{ message: 'Диапазон выходит за пределы видимых строк или столбцов.' }] };
  }
  const edits: CellEdit[] = [];
  const issues: GridIssue[] = [];
  cells.forEach((values, offset) => {
    const row = rows[origin.row + offset];
    values.forEach((value, index) => {
      const column = columns[origin.column + index];
      const cell = address(row, column);
      if (!column.parse || !editable(column, row)) {
        issues.push({ cell, message: 'Ячейка доступна только для чтения.' });
        return;
      }
      try {
        const next = column.parse(value, row);
        if (column.value(row) !== next) edits.push({ ...cell, value: next });
      } catch (issue) {
        issues.push({ cell, message: issue instanceof Error ? issue.message : 'Проверьте значение.' });
      }
    });
  });
  return { edits: issues.length ? [] : edits, issues };
}

export function gridNumber(text: string, min: number, max: number, integer = false): number | null {
  if (!text.trim()) return null;
  const normalized = text.trim().replace(/[ \u00a0\u202f]+(?=\d{3}(?:[ \u00a0\u202f.,]|$))/g, '').replace(',', '.');
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)) throw new Error('Введите число.');
  const number = Number(normalized);
  if (number < min || number > max || (integer && !Number.isInteger(number))) {
    throw new Error(`Введите ${integer ? 'целое число ' : 'число '}от ${min} до ${max}.`);
  }
  return number;
}

export function gridDate(text: string): string | null {
  const value = text.trim();
  if (!value) return null;
  const date = value.replace(/^(\d{2})\.(\d{2})\.(\d{4})$/, '$3-$2-$1');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000') || Number.isNaN(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date) {
    throw new Error('Введите дату в формате ДД.ММ.ГГГГ.');
  }
  return date;
}
