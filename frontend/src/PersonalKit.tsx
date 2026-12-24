import { useEffect, useState } from 'react';
import { EditableGrid } from './EditableGrid';
import { gridNumber } from './gridModel';
import type { CellEdit, GridColumn } from './gridModel';
import { uid } from './types';
import { request, weight } from './utils';

const states = { unchecked: 'Не проверено', ready: 'Есть', needed: 'Нужно собрать', missing: 'Отсутствует', skip: 'Не требуется' } as const;
type KitItem = {
  id: string; title: string; status: keyof typeof states; quantity: number; unit_weight_g: number | null;
  packed: boolean; note: string;
};
type Kit = { version: number; actual_weight_g: number | null; items: KitItem[] };
type Summary = { ready: number; total: number; weight_g: number; packed_g: number; unknown: number };
type TemplateItem = { id: string; title: string; weekend: boolean; norm: string; purpose: string };
type SharedItem = Pick<KitItem, 'status' | 'quantity' | 'packed'> & { weight_g: number | null };
type KitView = { own: Kit | null; summary: Summary | null; group: (Summary & { id: string; name: string })[]; can_edit: boolean;
  template: TemplateItem[]; matrix: Record<string, Record<string, SharedItem>> };
const options = Object.entries(states).map(([value, label]) => ({ value, label }));
const customText = (limit: number, required = false) => (text: string) => {
  const clean = text.trim();
  if (required && !clean) throw new Error('Укажите название вещи.');
  if (clean.length > limit) throw new Error(`Введите до ${limit} символов.`);
  return clean;
};

export function PersonalKit({ tripId, organizer, onPending }: { tripId: string; organizer: boolean; onPending: (pending: boolean) => void }) {
  const [view, setView] = useState<KitView | null>(null);
  const [draft, setDraft] = useState<Kit | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [group, setGroup] = useState(organizer);
  const [statusOnly, setStatusOnly] = useState(false);
  const [unready, setUnready] = useState(false);
  const [listed, setListed] = useState(false);
  const [selected, setSelected] = useState('');
  const [editing, setEditing] = useState(false);
  const path = `/trips/${tripId}/personal-kit`;

  useEffect(() => {
    let active = true;
    request<KitView>(path).then(value => {
      if (active) { setView(value); setDraft(value.own); }
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [path]);

  useEffect(() => {
    onPending(dirty || editing);
    return () => onPending(false);
  }, [dirty, editing, onPending]);

  function edit(next: Kit) {
    setDraft(next);
    setDirty(true);
    setError('');
  }

  function update(id: string, patch: Partial<KitItem>) {
    if (draft) edit({ ...draft, items: draft.items.map(row => row.id === id ? { ...row, ...patch } : row) });
  }

  async function save(kit: Kit) {
    setBusy(true);
    setError('');
    try {
      const saved = await request<KitView>(path, 'PUT', kit);
      setView(saved);
      setDraft(saved.own);
      setDirty(false);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  const active = draft?.items.filter(row => row.status === 'ready') ?? [];
  const mass = (rows: KitItem[]) => rows.reduce((total, row) => total + (row.unit_weight_g ?? 0) * row.quantity, 0);
  const rows = draft?.items.filter(row => !unready || (row.status !== 'skip' && (row.status !== 'ready' || !row.packed))) ?? [];
  const current = rows.find(row => row.id === selected) ?? rows[0];
  const template = new Map((view?.template ?? []).map(row => [row.id, row]));
  const editable = !!view?.can_edit && !busy;
  const matrixColumns: GridColumn<TemplateItem>[] = [
    { id: 'title', label: 'Вещь', pinned: true, width: 184, value: row => row.title },
    { id: 'weekend', label: 'ПВД', width: 72, value: row => row.weekend },
    { id: 'norm', label: 'Норма', width: 100, value: row => row.norm },
    { id: 'purpose', label: 'Зачем', width: 155, value: row => row.purpose },
    ...(view?.group ?? []).flatMap(person => {
      const byId = view?.matrix[person.id] ?? {};
      const columns: GridColumn<TemplateItem>[] = [{ id: `${person.id}-status`, label: person.name, width: 150, divider: true,
        value: row => byId[row.id] ? states[byId[row.id].status] : null,
        tooltip: row => byId[row.id]?.packed ? 'В рюкзаке' : 'Без отметки об упаковке' }];
      if (!statusOnly) columns.push(
        { id: `${person.id}-count`, label: 'Кол-во', width: 83, value: row => byId[row.id]?.quantity ?? null },
        { id: `${person.id}-mass`, label: 'Масса, г', width: 101, computed: true, value: row => byId[row.id]?.weight_g ?? null },
      );
      return columns;
    }),
  ];
  const columns: GridColumn<KitItem>[] = [
    { id: 'title', label: 'Вещь', pinned: true, width: 184, canEdit: row => !row.id.startsWith('required_'), value: row => row.title, parse: customText(120, true) },
    { id: 'weekend', label: 'ПВД', width: 72, value: row => template.get(row.id)?.weekend ?? null },
    { id: 'norm', label: 'Норма', width: 100, value: row => template.get(row.id)?.norm ?? null },
    { id: 'purpose', label: 'Зачем', width: 155, value: row => template.get(row.id)?.purpose ?? null },
    { id: 'status', label: 'Статус', width: 155, editor: 'choice', value: row => row.status, options: row => options.filter(o => o.value !== 'skip' || !row.id.startsWith('required_')),
      display: value => states[value as KitItem['status']] },
    { id: 'note', label: 'Модель или заметка', width: 200, editor: 'multiline', value: row => row.note, parse: customText(500) },
    { id: 'quantity', label: 'Кол-во', width: 94, editor: 'number', value: row => row.quantity, parse: text => gridNumber(text, 1, 999, true) ?? 1 },
    { id: 'unit_weight_g', label: 'Вес ед., г', width: 104, editor: 'number', value: row => row.unit_weight_g, parse: text => gridNumber(text, 0, 100000, true) },
    { id: 'total', label: 'Масса, г', width: 100, computed: true, value: row => row.unit_weight_g === null ? null : row.quantity * row.unit_weight_g },
    { id: 'packed', label: 'В рюкзаке', width: 108, editor: 'checkbox', value: row => row.packed, canEdit: row => row.status === 'ready',
      parse: text => {
        const value = text.trim().toLocaleLowerCase('ru-RU');
        if (['', 'нет', '0'].includes(value)) return false;
        if (['да', '✓', '1'].includes(value)) return true;
        throw new Error('Укажите «Да» или «Нет».');
      } },
  ];
  if (!editable) for (const column of columns) column.canEdit = () => false;

  function apply(edits: CellEdit[]) {
    if (!draft) return;
    const items = structuredClone(draft.items);
    const byId = new Map(items.map(item => [item.id, item]));
    for (const change of edits) {
      const item = byId.get(change.rowId);
      if (item) Object.assign(item, { [change.columnId]: change.value });
    }
    for (const item of items) if (item.status !== 'ready') item.packed = false;
    edit({ ...draft, items });
  }

  return <section className="workflow-panel">
    {organizer && <div className="segmented" aria-label="Вид личного снаряжения">
      <button className={!group ? 'selected' : ''} aria-pressed={!group} onClick={() => setGroup(false)}>Мой список</button>
      <button className={group ? 'selected' : ''} aria-pressed={group} onClick={() => setGroup(true)}>Матрица группы</button>
    </div>}
    {error && <p role="alert">{error}</p>}
    {view && !draft && !group && <p>Личный список доступен участникам этого выезда.</p>}
    {draft && !group && <>
      <fieldset disabled={busy || !view?.can_edit}>
        <legend>Мой список</legend>
        <button className="button secondary" disabled={editing} onClick={async ()=>{
          setBusy(true);setError('');
          try {
            const {details}=await request<{details:{version:number;kit:Kit}}>('/account');
            if(!details.version)throw Error('Сначала сохраните личные вещи в профиле.');
            const next=new Map(draft.items.map(item=>[item.id,item]));
            for(const item of details.kit.items){
              const old=next.get(item.id);
              next.set(item.id,{...item,status:old?.status??'unchecked',packed:old?.packed??false});
            }
            if(next.size>200)throw Error('В списке больше 200 вещей. Сократите его перед загрузкой.');
            if(window.confirm('Добавить вещи из профиля и обновить названия, вес, количество и заметки совпадающих позиций? Отметки сборов сохранятся.')){
              edit({...draft,items:Array.from(next.values())});
            }
          } catch(e){setError((e as Error).message)} finally{setBusy(false)}
        }}>Загрузить из моего профиля</button>
        <p>Готово {active.length} из {draft.items.filter(row => row.status !== 'skip').length} · Общий вес {weight(mass(active))}
          {' · В рюкзаке '}{weight(mass(active.filter(row => row.packed)))}
          {active.some(row => row.unit_weight_g === null) && ' · Вес части вещей неизвестен'}</p>
      </fieldset>
      <div className="toolbar">
        <button className="button secondary" onClick={() => setListed(!listed)}>{listed ? 'Таблица' : 'Список'}</button>
        <label><input type="checkbox" checked={unready} onChange={event => setUnready(event.target.checked)} /> Ещё собрать</label>
      </div>
      {listed ? <ul className="workflow-list">{rows.map(row => <li key={row.id}><div>
            <strong>{row.title}</strong><small>{row.quantity} шт. · {weight(row.unit_weight_g === null ? null : row.unit_weight_g * row.quantity)}</small></div>
            <select aria-label={`Состояние: ${row.title}`} disabled={!editable} value={row.status} onChange={e => {
              const status = e.target.value as KitItem['status'];
              update(row.id, { status, packed: status === 'ready' && row.packed });
            }}>{options.filter(o => o.value !== 'skip' || !row.id.startsWith('required_')).map(({ value, label }) => <option key={value} value={value}>{label}</option>)}</select>
            <label><input type="checkbox" disabled={!editable || row.status !== 'ready'} checked={row.packed} onChange={e => update(row.id, { packed: e.target.checked })} /> В рюкзаке</label>
          </li>)}</ul> : <EditableGrid label="Моё личное снаряжение" groups={rows.length ? [{ id: 'personal', rows }] : []}
            columns={columns} onChange={apply} rowLabel={row => row.title} onSelectRow={setSelected} onEditorActive={setEditing} emptyText="В этом списке вещей нет." />}
        <div className="toolbar">
          <label>Контрольный вес рюкзака, г <input type="number" min={0} max={100000} disabled={!editable} value={draft.actual_weight_g ?? ''}
            onChange={e => { if (e.currentTarget.validity.valid) edit({ ...draft, actual_weight_g: e.target.value ? e.target.valueAsNumber : null }); }} /></label>
          <button type="button" className="button secondary" disabled={!editable || draft.items.length >= 120} onClick={() => {
            const id = uid();
            edit({ ...draft, items: [...draft.items, { id, title: 'Новая вещь', status: 'unchecked', quantity: 1, unit_weight_g: null, packed: false, note: '' }] });
            setSelected(id); setListed(false);
          }}>Добавить вещь</button>
          {!listed && current && !current.id.startsWith('required_') && editable && <button className="button secondary" onClick={() => {
            if (window.confirm(`Удалить вещь «${current.title}»?`)) edit({ ...draft, items: draft.items.filter(item => item.id !== current.id) });
          }}>Удалить · {current.title}</button>}
          <button className="button primary" disabled={!dirty || !editable || editing} onClick={() => void save(draft)}>Сохранить личный список</button>
        </div>
    </>}
    {group && !!view?.group.length && <>
      <div className="toolbar"><label><input type="checkbox" checked={statusOnly} onChange={event => setStatusOnly(event.target.checked)} /> Только статусы</label></div>
      <EditableGrid label="Матрица личных вещей" columns={matrixColumns} groups={view.template.length ? [{ id: 'template', rows: view.template }] : []}
        rowLabel={row => row.title} onChange={() => {}} emptyText="Список шаблона пуст." />
      <h3>Готовность группы</h3><div className="table-scroll"><table>
      <thead><tr><th>Участник</th><th>Готово</th><th>Вес вещей</th><th>В рюкзаке</th><th>Без веса</th></tr></thead>
      <tbody>{view.group.map((row, i) => <tr key={i}><td>{row.name}</td><td>{row.ready} / {row.total}</td>
        <td>{weight(row.weight_g)}</td><td>{weight(row.packed_g)}</td><td>{row.unknown}</td></tr>)}</tbody>
    </table></div></>}
  </section>;
}
