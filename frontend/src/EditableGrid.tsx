import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ClipboardEvent, KeyboardEvent, PointerEvent } from 'react';
import {
  address, cellKey, cellPosition, editable, gridDate, planGridEdit, readTSV, writeTSV,
} from './gridModel';
import type { CellAddress, CellEdit, GridColumn, GridIssue, GridRow } from './gridModel';
import './grid.css';

type Selection = { anchor: CellAddress; focus: CellAddress };
type Editor = { cell: CellAddress; text: string; mobile: boolean };
type RowGroup<Row> = { id: string; label?: string; rows: Row[]; collapsed?: boolean };
type Props<Row> = {
  label: string;
  groups: RowGroup<Row>[];
  columns: readonly GridColumn<Row>[];
  rowLabel: (row: Row) => string;
  onToggleGroup?: (id: string) => void;
  onSelectRow?: (id: string) => void;
  onSelectCell?: (cell: CellAddress) => void;
  onEditorActive?: (active: boolean) => void;
  onChange: (edits: CellEdit[]) => void;
  onUndo?: () => void;
  emptyText: string;
  summary?: React.ReactNode;
};

function cellText<Row>(column: GridColumn<Row>, row: Row) {
  const value = column.value(row);
  if (column.display) return column.display(value, row);
  if (typeof value === 'boolean') return value ? 'Да' : 'Нет';
  return String(value ?? '');
}

export function EditableGrid<Row extends GridRow>({
  label, groups, columns, rowLabel, onToggleGroup, onSelectRow, onSelectCell, onEditorActive, onChange, onUndo, emptyText, summary,
}: Props<Row>) {
  const [selected, setSelected] = useState<Selection | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [issues, setIssues] = useState<GridIssue[]>([]);
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  const resizing = useRef<{ id: string; start: number; width: number } | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLTableSectionElement>(null);
  const cells = useRef(new Map<string, HTMLTableCellElement>());
  const mouseAnchor = useRef<CellAddress | null>(null);
  const inputRef = useRef<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null>(null);
  const nextFocus = useRef<CellAddress | null>(null);
  const mobileDialog = useRef<HTMLDialogElement>(null);
  const descriptionId = useId();
  const editorId = useId();
  const rows = groups.flatMap(group => group.collapsed ? [] : group.rows);
  const widths = columns.map(column => columnWidths[column.id] ?? column.width);
  const pinned = new Map<string, number>();
  let pinnedWidth = 0;
  const explicitPins = columns.some(column => column.pinned);
  columns.forEach((column, index) => {
    if (explicitPins ? column.pinned : index === 0) {
      pinned.set(column.id, pinnedWidth);
      pinnedWidth += widths[index];
    }
  });
  const first = rows.length && columns.length ? address(rows[0], columns[0]) : undefined;
  const activeCell = cellPosition(rows, columns, selected?.focus) ? selected!.focus : first;
  const focusPosition = cellPosition(rows, columns, activeCell);
  const anchorPosition = cellPosition(rows, columns, selected?.anchor) ?? focusPosition;
  const range = focusPosition && anchorPosition ? {
    top: Math.min(focusPosition.row, anchorPosition.row), bottom: Math.max(focusPosition.row, anchorPosition.row),
    left: Math.min(focusPosition.column, anchorPosition.column), right: Math.max(focusPosition.column, anchorPosition.column),
  } : null;
  const editorPosition = cellPosition(rows, columns, editor?.cell);
  const editorOpen = !!editorPosition;
  const hasEditableCells = rows.some(row => columns.some(column => editable(column, row)));

  useEffect(() => {
    if (!editorOpen) return;
    onEditorActive?.(true);
    return () => onEditorActive?.(false);
  }, [editorOpen, onEditorActive]);

  useEffect(() => {
    if (editor && !editorOpen) setEditor(null);
  }, [editor, editorOpen]);

  function focusCell(cell: CellAddress) {
    const element = cells.current.get(cellKey(cell));
    const viewport = container.current;
    if (!element || !viewport) return;
    element.focus({ preventScroll: true });
    const box = viewport.getBoundingClientRect();
    const bounds = element.getBoundingClientRect();
    const top = box.top + (header.current?.offsetHeight ?? 0);
    if (bounds.top < top) viewport.scrollTop += bounds.top - top;
    else if (bounds.bottom > box.top + viewport.clientHeight) viewport.scrollTop += bounds.bottom - (box.top + viewport.clientHeight);

    if (pinned.has(cell.columnId)) return;
    const left = box.left + pinnedWidth;
    const right = box.left + viewport.clientWidth;
    if (bounds.left < left) viewport.scrollLeft += bounds.left - left;
    else if (bounds.right > right) viewport.scrollLeft += bounds.right - right;
  }

  useLayoutEffect(() => {
    if (nextFocus.current) {
      const cell = nextFocus.current;
      nextFocus.current = null;
      if (cells.current.has(cellKey(cell))) focusCell(cell);
      else if (activeCell) focusCell(activeCell);
      else container.current?.focus({ preventScroll: true });
    }
  });

  const openCellKey = editor && editorPosition ? cellKey(editor.cell) : null;
  useLayoutEffect(() => {
    if (!openCellKey) return;
    const dialog = mobileDialog.current;
    if (dialog && !dialog.open) dialog.showModal();
    inputRef.current?.focus();
    if (inputRef.current instanceof HTMLInputElement || inputRef.current instanceof HTMLTextAreaElement) {
      inputRef.current.setSelectionRange(inputRef.current.value.length, inputRef.current.value.length);
    }
    return () => { if (dialog?.open) dialog.close(); };
  }, [openCellKey]);

  function select(cell: CellAddress, extend = false) {
    setSelected({ anchor: extend ? selected?.anchor ?? activeCell ?? cell : cell, focus: cell });
    onSelectRow?.(cell.rowId);
    onSelectCell?.(cell);
    focusCell(cell);
  }

  function submit(start: CellAddress, values: readonly (readonly string[])[]) {
    const result = planGridEdit(rows, columns, start, values);
    setIssues(result.issues);
    if (result.issues.length) return false;
    if (result.edits.length) {
      try { onChange(result.edits); }
      catch (issue) {
        setIssues([{ cell: start, message: issue instanceof Error ? issue.message : 'Изменение не применено.' }]);
        return false;
      }
    }
    return true;
  }

  function startEditor(cell: CellAddress, initial?: string) {
    const position = cellPosition(rows, columns, cell);
    if (!position) return;
    const column = columns[position.column];
    const row = rows[position.row];
    if (!editable(column, row)) return;
    if (column.editor === 'checkbox') {
      submit(cell, [[column.value(row) ? 'Нет' : 'Да']]);
      return;
    }
    setIssues([]);
    setSelected({ anchor: cell, focus: cell });
    const raw = column.value(row);
    const value = column.inputText?.(raw, row) ?? (column.editor === 'choice' ? String(raw ?? '') : cellText(column, row));
    setEditor({ cell, text: initial ?? value, mobile: window.matchMedia('(max-width: 767px)').matches });
  }

  function closeEditor(destination?: CellAddress) {
    if (!editor) return;
    const cell = destination ?? editor.cell;
    setEditor(null);
    setSelected({ anchor: cell, focus: cell });
    onSelectRow?.(cell.rowId);
    onSelectCell?.(cell);
    nextFocus.current = cell;
  }

  function confirmEditor(destination?: CellAddress) {
    if (!editor || !submit(editor.cell, [[editor.text]])) return false;
    closeEditor(destination);
    return true;
  }

  function offsetCell(row: number, column: number) {
    return address(rows[Math.max(0, Math.min(row, rows.length - 1))], columns[Math.max(0, Math.min(column, columns.length - 1))]);
  }

  function tabCell(row: number, column: number, backwards: boolean) {
    const index = row * columns.length + column + (backwards ? -1 : 1);
    return index < 0 || index >= rows.length * columns.length ? undefined
      : address(rows[Math.floor(index / columns.length)], columns[index % columns.length]);
  }

  function handleKeys(event: KeyboardEvent<HTMLTableCellElement>) {
    if (!activeCell || !focusPosition || event.target !== event.currentTarget || editor) return;
    const { row, column } = focusPosition;
    const shortcut = event.ctrlKey || event.metaKey;
    if (shortcut && event.key.toLowerCase() === 'z' && !event.shiftKey && onUndo) {
      event.preventDefault();
      onUndo();
      setIssues([]);
      return;
    }
    const delta = ({ ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] } as Record<string, number[]>)[event.key];
    if (delta || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const target = delta ? offsetCell(row + delta[0], column + delta[1])
        : offsetCell(shortcut ? event.key === 'Home' ? 0 : rows.length - 1 : row, event.key === 'Home' ? 0 : columns.length - 1);
      select(target, event.shiftKey);
    } else if (event.key === 'Tab') {
      const target = tabCell(row, column, event.shiftKey);
      if (target) { event.preventDefault(); select(target); }
    } else if (event.key === 'Enter' || event.key === 'F2' || (event.key === ' ' && columns[column].editor === 'checkbox')) {
      event.preventDefault();
      if (event.key === 'Enter' && columns[column].activate) columns[column].activate?.(rows[row]);
      else startEditor(activeCell);
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && range && hasEditableCells) {
      event.preventDefault();
      submit(address(rows[range.top], columns[range.left]), Array.from({ length: range.bottom - range.top + 1 },
        () => Array<string>(range.right - range.left + 1).fill('')));
    } else if (!shortcut && !event.altKey && !event.nativeEvent.isComposing && columns[column].quickInput?.(event.key) && editable(columns[column], rows[row])) {
      event.preventDefault();
      submit(activeCell, [[event.key]]);
    } else if (!shortcut && !event.altKey && !event.nativeEvent.isComposing && event.key.length === 1 &&
      columns[column].editor !== 'choice' && columns[column].editor !== 'checkbox' && editable(columns[column], rows[row])) {
      event.preventDefault();
      startEditor(activeCell, event.key);
    }
  }

  function copy(event: ClipboardEvent<HTMLTableElement>) {
    if (!range || editor || !(event.target instanceof HTMLTableCellElement)) return;
    const text = writeTSV(rows.slice(range.top, range.bottom + 1).map(row =>
      columns.slice(range.left, range.right + 1).map(column => cellText(column, row))));
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
  }

  function paste(event: ClipboardEvent<HTMLTableElement>) {
    if (!range || editor || !(event.target instanceof HTMLTableCellElement) || !event.clipboardData.types.includes('text/plain')) return;
    event.preventDefault();
    try {
      submit(address(rows[range.top], columns[range.left]), readTSV(event.clipboardData.getData('text/plain')));
    } catch (issue) {
      setIssues([{ message: issue instanceof Error ? issue.message : 'Не удалось прочитать буфер обмена.' }]);
    }
  }

  function point(event: PointerEvent<HTMLTableCellElement>, cell: CellAddress) {
    if (event.pointerType === 'touch') return;
    if (event.button !== 0) return;
    event.preventDefault();
    if (editor) { confirmEditor(cell); return; }
    mouseAnchor.current = event.shiftKey ? selected?.anchor ?? activeCell ?? cell : cell;
    select(cell, event.shiftKey);
  }

  function resize(id: string, width: number) {
    setColumnWidths(previous => ({ ...previous, [id]: Math.max(80, Math.min(600, width)) }));
  }

  function editorForm(mobile: boolean) {
    if (!editor || !editorPosition) return null;
    const column = columns[editorPosition.column];
    const row = rows[editorPosition.row];
    const title = `${rowLabel(row)} · ${column.label}`;
    let calendarDate = '';
    if (column.editor === 'date') {
      try { calendarDate = gridDate(editor.text) ?? ''; } catch { /* The text field can hold an unfinished date. */ }
    }
    const accept = (up = false) => confirmEditor(offsetCell(editorPosition.row + (mobile ? 0 : up ? -1 : 1), editorPosition.column));
    return <div className={`work-grid__editor${column.editor === 'multiline' ? ' work-grid__editor--multiline' : ''}`} onPointerDown={event => event.stopPropagation()} onKeyDown={event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setIssues([]);
        closeEditor();
      } else if (event.key === 'Tab' && !mobile) {
        const toDatePicker = column.editor === 'date' && !event.shiftKey && event.target === inputRef.current;
        const fromDatePicker = column.editor === 'date' && event.shiftKey && event.target instanceof HTMLInputElement && event.target.type === 'date';
        if (!toDatePicker && !fromDatePicker) {
          event.preventDefault();
          confirmEditor(tabCell(editorPosition.row, editorPosition.column, event.shiftKey));
        }
      } else if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement) &&
        (column.editor !== 'multiline' || event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        accept(event.shiftKey);
      }
      event.stopPropagation();
    }}>
      <label id={mobile ? editorId : undefined} htmlFor={`${editorId}-field`} className={mobile ? undefined : 'sr-only'}>{title}</label>
      {column.editor === 'choice' ?
        <select ref={node => { inputRef.current = node; }} id={`${editorId}-field`} value={editor.text}
          onChange={event => setEditor({ ...editor, text: event.target.value })}>
          {column.options?.(row).map(option => <option value={option.value} key={option.value}>{option.label}</option>)}
        </select>
        : column.editor === 'multiline' ? <textarea ref={node => { inputRef.current = node; }} id={`${editorId}-field`}
          value={editor.text} onChange={event => setEditor({ ...editor, text: event.target.value })} />
        : <input ref={node => { inputRef.current = node; }} id={`${editorId}-field`} type="text"
          inputMode={column.editor === 'number' ? 'decimal' : 'text'} value={editor.text}
          onChange={event => setEditor({ ...editor, text: event.target.value })}
          placeholder={column.editor === 'date' ? 'ДД.ММ.ГГГГ' : undefined}
          list={column.options ? `${editorId}-options` : undefined} />}
      {column.editor === 'date' && <input type="date" className="work-grid__date" aria-label={`${column.label} · календарь`} value={calendarDate}
        onChange={event => setEditor({ ...editor, text: event.target.value.split('-').reverse().join('.') })} />}
      {column.options && column.editor !== 'choice' && <datalist id={`${editorId}-options`}>
        {column.options(row).map(option => <option value={option.value} key={option.value} />)}
      </datalist>}
      {mobile && issues.length > 0 && <p role="alert">{issues[0].message}</p>}
      <button className="work-grid__confirm" type="button" aria-label="Готово" onClick={() => accept()}>{mobile ? 'Готово' : '✓'}</button>
      {mobile && <button className="button secondary" type="button" onClick={() => { setIssues([]); closeEditor(); }}>Отмена</button>}
    </div>;
  }

  const marked = new Set(issues.flatMap(issue => issue.cell ? [cellKey(issue.cell)] : []));
  const indices = new Map(rows.map((row, index) => [row.id, index]));
  return <section className="work-grid">
    {hasEditableCells && <div className="work-grid__commands">
      <span className="work-grid__hint" id={descriptionId}>Enter или F2 — правка, Shift и стрелки — диапазон</span>
      {onUndo && <button className="button secondary" onClick={() => {
        onUndo();
        setIssues([]);
        if (activeCell) nextFocus.current = activeCell;
      }}>Отменить правку</button>}
    </div>}
    {issues.length > 0 && <ul className="work-grid__issues" role="alert">
      {issues.slice(0, 12).map((issue, index) => {
        const row = rows.find(item => item.id === issue.cell?.rowId);
        const column = columns.find(item => item.id === issue.cell?.columnId);
        return <li key={index}>{row && column && `${rowLabel(row)} · ${column.label}: `}{issue.message}</li>;
      })}
      {issues.length > 12 && <li>Ещё ошибок: {issues.length - 12}</li>}
    </ul>}
    <div className="work-grid__viewport" ref={container} tabIndex={-1}>
      <table role="grid" aria-label={label} aria-describedby={hasEditableCells ? descriptionId : undefined}
        style={{ width: widths.reduce((total, width) => total + width, 0) }}
        aria-multiselectable="true" onCopy={copy} onPaste={paste} onPointerUp={() => { mouseAnchor.current = null; }}>
        <colgroup>{columns.map((column, index) => <col key={column.id} style={{ width: widths[index] }} />)}</colgroup>
        <thead ref={header}><tr>{columns.map((column, index) => <th scope="col" key={column.id}
          className={`${pinned.has(column.id) ? 'work-grid__pinned' : ''}${column.divider ? ' work-grid__divider' : ''}`} style={{ left: pinned.get(column.id) }}>
          {column.label}{column.computed && <span className="work-grid__formula" aria-label="Расчётное поле"> ƒ</span>}
          <button type="button" className="work-grid__resize" aria-label={`Ширина столбца «${column.label}»`}
            onPointerDown={event => {
              if (event.button !== 0) return;
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              resizing.current = { id: column.id, start: event.clientX, width: widths[index] };
            }}
            onPointerMove={event => {
              const drag = resizing.current;
              if (drag?.id === column.id) resize(column.id, drag.width + event.clientX - drag.start);
            }}
            onLostPointerCapture={() => { resizing.current = null; }}
            onKeyDown={event => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
              event.preventDefault();
              resize(column.id, widths[index] + (event.key === 'ArrowLeft' ? -12 : 12));
            }} />
        </th>)}</tr></thead>
        <tbody>
          {groups.map(group => <Fragment key={group.id}>
            {group.label && <tr className="work-grid__group"><th colSpan={columns.length} scope="rowgroup">
              <button type="button" aria-expanded={!group.collapsed} onClick={() => {
                if (!editor || confirmEditor()) onToggleGroup?.(group.id);
              }}>{group.collapsed ? '▸' : '▾'} {group.label} · {group.rows.length}</button>
            </th></tr>}
            {!group.collapsed && group.rows.map(row => <tr key={row.id}>{columns.map((column, index) => {
              const cell = address(row, column);
              const key = cellKey(cell);
              const rowIndex = indices.get(row.id)!;
              const inRange = !!range && rowIndex >= range.top && rowIndex <= range.bottom && index >= range.left && index <= range.right;
              const focused = !!activeCell && cellKey(activeCell) === key;
              const value = cellText(column, row);
              return <td key={column.id} role="gridcell" tabIndex={focused ? 0 : -1} aria-selected={inRange}
                aria-readonly={!editable(column, row)} aria-invalid={marked.has(key) || undefined}
                aria-label={`${rowLabel(row)}, ${column.label}, ${value || 'не указано'}`}
                title={column.tooltip?.(row)}
                style={{ left: pinned.get(column.id) }}
                className={`work-grid__cell${column.editor === 'number' ? ' work-grid__cell--number' : ''}${pinned.has(column.id) ? ' work-grid__pinned' : ''}${column.computed ? ' work-grid__computed' : ''}${column.divider ? ' work-grid__divider' : ''}${column.cellClass ? ` ${column.cellClass(row) ?? ''}` : ''}`}
                ref={node => { if (node) cells.current.set(key, node); else cells.current.delete(key); }}
                onKeyDown={handleKeys} onPointerDown={event => point(event, cell)}
                onPointerEnter={event => {
                  if (mouseAnchor.current && event.buttons === 1 && !editor) {
                    setSelected({ anchor: mouseAnchor.current, focus: cell });
                    onSelectRow?.(cell.rowId);
                    onSelectCell?.(cell);
                    focusCell(cell);
                  }
                }}
                onClick={event => {
                  if (event.target !== event.currentTarget && (event.target as HTMLElement).closest('.work-grid__editor')) return;
                  if (!editor && (event.nativeEvent as globalThis.PointerEvent).pointerType === 'touch') {
                    select(cell);
                    startEditor(cell);
                  }
                }}
                onDoubleClick={() => { if (!editor) startEditor(cell); }}>
                {editor && openCellKey === key && !editor.mobile ? editorForm(false)
                  : column.quickToggle && editable(column, row) ? <button className="work-grid__toggle" type="button" tabIndex={-1}
                    aria-label={`${rowLabel(row)}, ${column.label}`} aria-pressed={column.value(row) === true}
                    onClick={event => { event.stopPropagation(); select(cell); startEditor(cell); }}>
                    {value || '—'}
                  </button>
                    : <span title={value || undefined}>{value || '—'}</span>}
              </td>;
            })}</tr>)}
          </Fragment>)}
          {!groups.length && <tr><td className="work-grid__empty" colSpan={columns.length}>{emptyText}</td></tr>}
        </tbody>
      </table>
    </div>
    {summary && <div className="work-grid__summary">{summary}</div>}
    {editor?.mobile && editorPosition && <dialog className="work-grid__sheet" ref={mobileDialog} aria-labelledby={editorId}
      onCancel={event => { event.preventDefault(); setIssues([]); closeEditor(); }}>{editorForm(true)}</dialog>}
  </section>;
}
