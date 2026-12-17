import { useEffect, useState } from 'react';
import { uid } from './types';
import { request, weight } from './utils';

const states = { unchecked: 'Не проверено', ready: 'Есть', needed: 'Нужно собрать', missing: 'Отсутствует', skip: 'Не требуется' } as const;
type KitItem = {
  id: string; title: string; status: keyof typeof states; quantity: number; unit_weight_g: number | null;
  packed: boolean; note: string;
};
type Kit = { version: number; actual_weight_g: number | null; items: KitItem[] };
type Summary = { ready: number; total: number; weight_g: number; packed_g: number; unknown: number };
type KitView = { own: Kit | null; summary: Summary | null; group: (Summary & { name: string })[]; can_edit: boolean };

export function PersonalKit({ tripId }: { tripId: string }) {
  const [view, setView] = useState<KitView | null>(null);
  const [draft, setDraft] = useState<Kit | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const path = `/trips/${tripId}/personal-kit`;

  useEffect(() => {
    let active = true;
    request<KitView>(path).then(value => {
      if (active) { setView(value); setDraft(value.own); }
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [path]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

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
  return <section className="panel workflow-panel">
    <h2>Личные вещи</h2>
    {error && <p role="alert">{error}</p>}
    {view && !draft && <p>Личный список доступен участникам этого выезда.</p>}
    {draft && <form onSubmit={e => { e.preventDefault(); void save(draft); }}>
      <fieldset disabled={busy || !view?.can_edit}>
        <legend>Мой список</legend>
        <p>Готово {active.length} из {draft.items.filter(row => row.status !== 'skip').length} · Общий вес {weight(mass(active))}
          {' · В рюкзаке '}{weight(mass(active.filter(row => row.packed)))}
          {active.some(row => row.unit_weight_g === null) && ' · Вес части вещей неизвестен'}</p>
        <div className="table-scroll"><table><thead><tr><th>Вещь</th><th>Состояние</th><th>Кол-во</th><th>Вес единицы, г</th><th>В рюкзаке</th><th>Примечание</th><th><span className="sr-only">Действия</span></th></tr></thead>
          <tbody>{draft.items.map(row => <tr key={row.id}><td><input aria-label="Название вещи" required maxLength={120} value={row.title} onChange={e => update(row.id, { title: e.target.value })} /></td>
            <td><select aria-label={`Состояние: ${row.title}`} value={row.status} onChange={e => {
              const status = e.target.value as KitItem['status'];
              update(row.id, { status, packed: status === 'ready' && row.packed });
            }}>{Object.entries(states).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></td>
            <td><input aria-label={`Количество: ${row.title}`} type="number" min={1} max={999} required value={row.quantity} onChange={e => update(row.id, { quantity: Number(e.target.value) })} /></td>
            <td><input aria-label={`Вес единицы: ${row.title}`} type="number" min={0} max={100000} value={row.unit_weight_g ?? ''} onChange={e => update(row.id, { unit_weight_g: e.target.value ? Number(e.target.value) : null })} /></td>
            <td><input aria-label={`В рюкзаке: ${row.title}`} type="checkbox" disabled={row.status !== 'ready'} checked={row.packed} onChange={e => update(row.id, { packed: e.target.checked })} /></td>
            <td><input aria-label={`Примечание: ${row.title}`} maxLength={500} value={row.note} onChange={e => update(row.id, { note: e.target.value })} /></td>
            <td><button type="button" className="button secondary" onClick={() => {
              if (window.confirm(`Удалить вещь «${row.title}»?`)) edit({ ...draft, items: draft.items.filter(item => item.id !== row.id) });
            }}>Удалить</button></td></tr>)}</tbody>
        </table></div>
        <div className="toolbar">
          <label>Контрольный вес рюкзака, г <input type="number" min={0} max={100000} value={draft.actual_weight_g ?? ''} onChange={e => edit({
            ...draft, actual_weight_g: e.target.value ? Number(e.target.value) : null,
          })} /></label>
          <button type="button" className="button secondary" disabled={draft.items.length >= 120} onClick={() => edit({
            ...draft, items: [...draft.items, { id: uid(), title: '', status: 'unchecked', quantity: 1, unit_weight_g: null, packed: false, note: '' }],
          })}>Добавить вещь</button>
          <button className="button primary" disabled={!dirty}>Сохранить личный список</button>
        </div>
      </fieldset>
    </form>}
    {!!view?.group.length && <><h3>Готовность группы</h3><div className="table-scroll"><table>
      <thead><tr><th>Участник</th><th>Готово</th><th>Вес вещей</th><th>В рюкзаке</th><th>Без веса</th></tr></thead>
      <tbody>{view.group.map((row, i) => <tr key={i}><td>{row.name}</td><td>{row.ready} / {row.total}</td>
        <td>{weight(row.weight_g)}</td><td>{weight(row.packed_g)}</td><td>{row.unknown}</td></tr>)}</tbody>
    </table></div></>}
  </section>;
}
