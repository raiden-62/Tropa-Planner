import { useCallback, useState } from 'react';
import { EditableGrid } from './EditableGrid';
import type { EquipmentSet, Part } from './EquipmentPlanning';
import { gridNumber } from './gridModel';
import type { CellEdit, GridColumn } from './gridModel';
import { uid } from './types';

const states = [{ value: '', label: 'Не указано' }, { value: 'all', label: 'Есть всё' },
  { value: 'partial', label: 'Есть частично' }, { value: 'none', label: 'Нет' }];
const text = (limit: number, required = false) => (entered: string) => {
  const clean = entered.trim();
  if (required && !clean) throw new Error('Укажите название позиции.');
  if (clean.length > limit) throw new Error(`Введите до ${limit} символов.`);
  return clean;
};
const availability = (part: Part) => part.availability ?? (part.found ? 'all' : '');
const partMass = (part: Part) => part.weight_g === null ? null : part.quantity * part.weight_g;

export function KitPartsGrid({ group, editable, update, onEditorActive }: {
  group: EquipmentSet; editable: boolean; update: (parts: Part[]) => void; onEditorActive?: (active: boolean) => void;
}) {
  const firstAid = group.category === 'Аптечка';
  const [selected, setSelected] = useState('');
  const [condensed, setCondensed] = useState(() => window.matchMedia('(max-width: 767px)').matches);
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [sources, setSources] = useState(2);
  const [error, setError] = useState('');
  const [inCell, setInCell] = useState(false);
  const editorChanged = useCallback((active: boolean) => { setInCell(active); onEditorActive?.(active); }, [onEditorActive]);
  const current = group.parts.find(part => part.id === selected) ?? group.parts[0];
  const sections = new Map<string, Part[]>();
  for (const part of group.parts) {
    const section = part.section || '';
    sections.set(section, [...(sections.get(section) ?? []), part]);
  }
  const groups = [...sections].map(([id, rows]) => ({ id, label: id || 'Без раздела', rows, collapsed: collapsed.includes(id) }));
  const total = group.parts.reduce((sum, part) => sum + (partMass(part) ?? 0), 0);
  const units = [...new Set(['шт.', 'компл.', 'м', 'упак.', ...group.parts.flatMap(part => part.unit ? [part.unit] : [])])];
  const position: GridColumn<Part> = { id: 'name', label: 'Позиция', width: condensed ? 148 : 215, pinned: true,
    value: row => row.name, parse: text(65, true) };
  const count: GridColumn<Part> = { id: 'quantity', label: 'Кол-во', width: 87, editor: 'number', value: row => row.quantity,
    parse: value => gridNumber(value, 1, 20, true) ?? 1 };
  const state: GridColumn<Part> = { id: 'availability', label: 'Наличие', width: 128, editor: 'choice', value: availability, options: () => states,
    display: value => states.find(option => option.value === value)?.label ?? '', parse: value => {
      const option = states.find(option => option.value === value || option.label === value);
      if (!option) throw new Error('Выберите наличие из списка.');
      return option.value;
    } };
  const assembled: GridColumn<Part> = { id: 'assembled', label: 'Собрано', width: 100, editor: 'checkbox', quickToggle: true,
    value: row => row.assembled ?? false, display: value => value ? '✓' : '', parse: value => {
      const entered = value.trim().toLocaleLowerCase('ru-RU');
      if (['', 'нет', '0'].includes(entered)) return false;
      if (['да', '✓', '1'].includes(entered)) return true;
      throw new Error('Укажите «Да» или «Нет».');
    } };
  const info = (id: 'usage' | 'instructions' | 'note' | 'purpose', label: string): GridColumn<Part> => ({
    id, label, width: 178, editor: 'multiline', value: row => row[id] ?? '', parse: text(500),
  });
  const commonColumns: GridColumn<Part>[] = [count,
    { id: 'unit', label: 'Ед.', width: 87, value: row => row.unit ?? '', options: () => units.map(unit => ({ value: unit, label: unit })), parse: text(30) },
    { id: 'weight_g', label: 'Вес ед., г', width: 103, editor: 'number', value: row => row.weight_g, parse: value => gridNumber(value, 1, 100000, true) },
    { id: 'mass', label: 'Итого, г', width: 94, computed: true, value: partMass,
      tooltip: row => row.weight_g === null ? 'Укажите вес единицы.' : `${row.quantity} × ${row.weight_g} г` },
  ];
  const sourceCount = Math.max(sources, ...group.parts.map(part => 1 + (part.extra_sources?.length ?? 0)));
  const columns: GridColumn<Part>[] = condensed ? [position, count, firstAid ? assembled : state] : [
    position,
    ...(firstAid ? [info('usage', 'Применение')] : []),
    ...commonColumns,
    ...(firstAid ? [info('instructions', 'Дозировка')] : [state, info('purpose', 'Назначение')]),
    info('note', 'Заметка'),
    { id: 'section', label: 'Раздел', width: 145, value: row => row.section ?? '', parse: text(65),
      options: () => [...sections.keys()].filter(Boolean).map(section => ({ value: section, label: section })) },
    ...(firstAid ? Array.from({ length: sourceCount }, (_, index): GridColumn<Part> => ({
      id: `source:${index}`, label: `Источник ${index + 1}`, width: 151, editor: 'multiline', parse: text(500),
      value: row => (index === 0 ? row.sources : row.extra_sources?.[index - 1]) ?? '',
    })) : []),
    ...(firstAid ? [assembled] : []),
  ];
  if (!editable) for (const column of columns) column.canEdit = () => false;

  function apply(edits: CellEdit[]) {
    const parts = structuredClone(group.parts);
    const byId = new Map(parts.map(part => [part.id, part]));
    for (const { rowId, columnId, value } of edits) {
      const part = byId.get(rowId);
      if (!part) continue;
      if (columnId === 'availability') {
        part.availability = (value || null) as Part['availability'];
        part.found = value === 'all';
      } else if (columnId.startsWith('source:')) {
        const index = Number(columnId.split(':')[1]);
        if (index === 0) part.sources = String(value);
        else {
          const slots = part.extra_sources ??= [];
          while (slots.length < index) slots.push('');
          slots[index - 1] = String(value);
        }
      } else {
        Object.assign(part, { [columnId]: value });
      }
    }
    update(parts);
  }

  function changeParts(parts: Part[]) {
    setError('');
    try { update(parts); } catch (issue) { setError(issue instanceof Error ? issue.message : 'Изменение не применено.'); }
  }

  return <>
    <div className="toolbar">
      <button className="button secondary" disabled={inCell} onClick={() => setCondensed(!condensed)}>{condensed ? 'Все поля' : 'Краткий вид'}</button>
      {firstAid && editable && !condensed && sourceCount < 8 &&
        <button className="button secondary" disabled={inCell} onClick={() => setSources(sourceCount + 1)}>Добавить источник</button>}
      {editable && <button className="button primary" disabled={inCell || group.parts.length >= 40} onClick={() => {
        const id = uid();
        changeParts([...group.parts, { id, name: 'Новая позиция', quantity: 1, weight_g: null, found: false, section: current?.section }]);
        setSelected(id);
        setCollapsed(previous => previous.filter(key => key !== (current?.section ?? '')));
      }}>Добавить позицию{current?.section ? ` · ${current.section}` : ''}</button>}
      {editable && current && <button className="button secondary" disabled={inCell} onClick={() => {
        if (window.confirm(`Удалить «${current.name}» и её назначения?`)) changeParts(group.parts.filter(part => part.id !== current.id));
      }}>Удалить · {current.name}</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    <EditableGrid label={group.name} groups={groups} columns={columns} onChange={apply} rowLabel={part => part.name} onSelectRow={setSelected}
      onEditorActive={editorChanged}
      onToggleGroup={id => setCollapsed(previous => previous.includes(id) ? previous.filter(key => key !== id) : [...previous, id])}
      emptyText="Пока нет позиций." summary={<><span>Известный вес · {total.toLocaleString('ru-RU')} г</span>
        {group.parts.some(part => part.weight_g === null) && <span>Есть позиции без веса</span>}</>} />
  </>;
}
