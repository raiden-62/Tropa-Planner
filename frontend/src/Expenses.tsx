import { useEffect, useEffectEvent, useState } from 'react';
import { EditableGrid } from './EditableGrid';
import { Modal } from './Editors';
import { GridConflictDialog } from './GridConflictDialog';
import type { CellConflict, CellEdit } from './gridModel';
import {
  applyExpenseGridEdits, expenseColumns, expenseRowId, money, previewLedger, readKopecks, readShare, rebaseExpenseEdits,
} from './expenseGrid';
import type { Expense, ExpenseChange, Ledger } from './expenseGrid';
import { uid, type Envelope } from './types';
import { APIError, request } from './utils';
import './expenses.css';

type Props = { data: Envelope; onPending: (pending: boolean) => void; initialDrafts: boolean };
const timestamp = (date: Date) => date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

export function Expenses({ data, onPending, initialDrafts }: Props) {
  const [all, setAll] = useState(false);
  const [tab, setTab] = useState<'purchases' | 'balances' | 'transfers'>('purchases');
  const [charges, setCharges] = useState(false);
  const [draftsOnly, setDraftsOnly] = useState(initialDrafts);
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [pending, setPending] = useState<ExpenseChange[]>([]);
  const [undo, setUndo] = useState<ExpenseChange[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [draft, setDraft] = useState<Expense | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [conflict, setConflict] = useState<{ latest: Ledger; conflicts: CellConflict[]; edits: CellEdit[] } | null>(null);
  const path = `/trips/${data.trip.id}/expenses`;
  const organizer = data.access.role === 'organizer' || !!data.access.duties?.includes('finance');
  const ownId = data.access.participant_id;
  const canEdit = ledger?.can_add === true && !all && !data.outings?.archived;
  const unsaved = pending.length > 0 || !!draft || editing;

  useEffect(() => {
    let active = true;
    request<Ledger>(`${path}?all_outings=${all}`).then(result => { if (active) setLedger(result); })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [path, all, retry]);

  useEffect(() => {
    onPending(unsaved);
    return () => onPending(false);
  }, [onPending, unsaved]);

  async function saveGrid() {
    if (!ledger || !pending.length || !canEdit || busy || editing || conflict) return;
    setBusy(true);
    setError('');
    try {
      const saved = await request<Ledger>(`${path}/batch`, 'POST', { changes: pending });
      setLedger(saved);
      setPending([]);
      setUndo(null);
      setSavedAt(new Date());
    } catch (issue) {
      if (issue instanceof APIError && issue.status === 409) {
        try {
          const latest = await request<Ledger>(path);
          const result = rebaseExpenseEdits(ledger, pending, latest, organizer, ownId);
          if (result.conflicts.length) setConflict({ latest, ...result });
          else applyRebased(latest, result.edits);
        } catch (loadError) { setError((loadError as Error).message); }
      } else setError((issue as Error).message);
    } finally { setBusy(false); }
  }

  function applyRebased(latest: Ledger, edits: CellEdit[]) {
    setLedger(latest);
    setPending(applyExpenseGridEdits(latest, [], edits));
    setUndo(null);
    setConflict(null);
    setError('');
    if (!edits.length) setSavedAt(new Date());
  }

  const autoSave = useEffectEvent(saveGrid);
  useEffect(() => {
    if (!pending.length || !canEdit || busy || editing || error || conflict) return;
    const timer = window.setTimeout(autoSave, 650);
    return () => window.clearTimeout(timer);
  }, [pending, canEdit, busy, editing, error, conflict]);

  async function saveForm(form: FormData) {
    if (!draft || !ledger || busy || !canEdit) return;
    setError('');
    try {
      const shares = { ...draft.shares };
      for (const id of Object.keys(ledger.people)) {
        const share = readShare(String(form.get(`share-${id}`) ?? ''));
        if (share === null) delete shares[id];
        else shares[id] = share;
      }
      const amount = readKopecks(String(form.get('amount') ?? ''));
      setBusy(true);
      const saved = await request<Ledger>(`${path}/${draft.id}`, 'PUT', {
        version: draft.version, title: form.get('title'), date: form.get('date') || null,
        amount, payer: form.get('payer') || null, shares,
      });
      setLedger(saved);
      setSavedAt(new Date());
      setDraft(null);
    } catch (issue) { setError((issue as Error).message); } finally { setBusy(false); }
  }

  async function remove(row: Expense, fromCard = false) {
    if (busy || (!fromCard && unsaved) || !window.confirm(`Удалить расход «${row.title || 'Без названия'}»?`)) return;
    setBusy(true);
    setError('');
    try {
      await request(`${path}/${row.id}?version=${row.version}`, 'DELETE');
      setDraft(null);
      setLedger(await request<Ledger>(path));
      setSavedAt(new Date());
    } catch (issue) { setError((issue as Error).message); } finally { setBusy(false); }
  }

  const preview = ledger && previewLedger(ledger, pending);
  const people = ledger?.people ?? {};
  const names = { ...Object.assign({}, ...(ledger?.entries.map(row => row.names) ?? [])), ...people } as Record<string, string>;
  const outingNames = new Map(data.outings?.entries.map(row => [row.id, row.id === data.outings?.trip_id ? 'Основной маршрут' : row.title]));
  const rows = preview?.entries.filter(row => !draftsOnly || !row.posted) ?? [];
  const selected = rows.find(row => expenseRowId(row) === selectedId) ?? rows[0];
  const groups = [{ id: 'posted', label: 'Проведено' }, { id: 'draft', label: 'Черновики' }].flatMap(group => {
    const items = rows.filter(row => row.posted === (group.id === 'posted')).map(row => ({ ...row, id: expenseRowId(row) }));
    return items.length ? [{ ...group, rows: items }] : [];
  });
  const columns = expenseColumns(people, names, outingNames, { canEdit: canEdit && !busy, organizer, ownId, charges });

  return <section className="expense-workspace">
    <div className="toolbar">
      <div className="segmented" aria-label="Вкладки расходов">
        <button aria-pressed={tab === 'purchases'} className={tab === 'purchases' ? 'selected' : ''} disabled={editing} onClick={() => setTab('purchases')}>Покупки</button>
        <button aria-pressed={tab === 'balances'} className={tab === 'balances' ? 'selected' : ''} disabled={editing} onClick={() => setTab('balances')}>Балансы</button>
        <button className={tab === 'transfers' ? 'selected' : ''} disabled={editing} onClick={() => setTab('transfers')}>Кто кому переводит</button>
      </div>
      <label><input type="checkbox" checked={all} disabled={unsaved || busy} onChange={event => {
        setAll(event.target.checked); setLedger(null); setError(''); setSelectedId('');
      }} /> По всем выездам</label>
      {canEdit && !draft && <button className="button primary" disabled={busy || unsaved} onClick={() => setDraft({
        id: uid(), plan_id: data.trip.id, version: 0, title: '', date: null, amount: null, payer: ownId in people ? ownId : null,
        names: {}, shares: {}, charges: {}, posted: false, can_edit: true,
      })}>Добавить расход</button>}
    </div>
    {!draft && error && <div className="error-banner" role="alert">
      <span>{error}</span>
      {!ledger && <button className="button secondary" onClick={() => { setError(''); setRetry(value => value + 1); }}>Повторить загрузку</button>}
      {!!pending.length && <button className="button secondary" onClick={() => { void saveGrid(); }}>Повторить сохранение</button>}
    </div>}
    {preview && <p className="expense-workspace__totals" aria-live="polite">
      <span>Введено {money(preview.recorded)}</span><strong>Проведено {money(preview.posted)}</strong><span>Черновики {money(preview.draft)}</span>
      <span>{busy ? 'Сохраняем…' : pending.length ? error ? 'Не сохранено' : 'Есть изменения'
        : savedAt ? `Сохранено в ${timestamp(savedAt)}` : ''}</span>
    </p>}
    {preview && tab === 'purchases' && <>
      <div className="toolbar">
        <label><select aria-label="Единицы расчёта" value={charges ? 'money' : 'shares'} disabled={editing}
          onChange={event => setCharges(event.target.value === 'money')}>
          <option value="shares">Доли</option><option value="money">Начислено, ₽</option>
        </select></label>
        <label><input type="checkbox" checked={draftsOnly} disabled={editing} onChange={event => setDraftsOnly(event.target.checked)} /> Только черновики</label>
        {canEdit && selected?.can_edit && <div className="expense-workspace__desktop-actions">
          <button className="button secondary" disabled={busy || unsaved} onClick={() => { setError(''); setDraft(selected); }}>Карточка покупки</button>{' '}
          <button className="button secondary" disabled={busy || unsaved} onClick={() => { void remove(selected); }}>Удалить покупку</button>
        </div>}
      </div>
      <div>
        <EditableGrid label="Покупки" groups={groups} columns={columns} rowLabel={row => row.title || 'Черновик'}
          onSelectRow={setSelectedId} onEditorActive={setEditing} emptyText={draftsOnly ? 'Черновиков пока нет.' : 'Расходов пока нет.'}
          onUndo={undo && !busy ? () => { setPending(undo); setUndo(null); setError(''); } : undefined}
          onChange={edits => {
            if (!ledger || busy || !canEdit) return;
            setUndo(pending);
            setPending(applyExpenseGridEdits(ledger, pending, edits));
            setError('');
          }} />
      </div>
    </>}
    {preview && tab === 'transfers' && <Transfers rows={Object.values(preview.balances)} />}
    {preview && tab === 'balances' && <div className="table-scroll"><table>
      <thead><tr><th>Участник</th><th>Оплата</th><th>Начислено</th><th>Баланс</th></tr></thead>
      <tbody>{Object.entries(preview.balances).map(([id, row]) => <tr key={id}><td>{row.name}</td>
        <td>{money(row.paid)}</td><td>{money(row.charged)}</td><td>
          {row.balance > 0 ? 'Получить ' : row.balance < 0 ? 'Доплатить ' : ''}{money(Math.abs(row.balance))}
        </td></tr>)}</tbody>
    </table></div>}
    {conflict && <GridConflictDialog title="Изменения в расходах" conflicts={conflict.conflicts}
      onClose={() => { setConflict(null); setError('Расходы изменились на сервере. Черновик сохранён на экране.'); }}
      onApply={edits => applyRebased(conflict.latest, [...conflict.edits, ...edits])} />}
    {draft && <Modal title={draft.version ? 'Покупка' : 'Новая покупка'} close={() => { if (!busy) { setDraft(null); setError(''); } }}>
      <form onSubmit={event => { event.preventDefault(); void saveForm(new FormData(event.currentTarget)); }}>
        <fieldset className="form-fields" disabled={busy}>
          <label>Наименование <input name="title" defaultValue={draft.title} maxLength={160} /></label>
          <label>Дата <input name="date" type="date" defaultValue={draft.date ?? ''} /></label>
          <label>Сумма, ₽ <input name="amount" inputMode="decimal" defaultValue={draft.amount === null ? '' : String(draft.amount / 100).replace('.', ',')} /></label>
          <label>Плательщик <select name="payer" defaultValue={draft.payer ?? ''}>
            <option value="">Не указан</option>
            {Object.entries({ ...draft.names, ...people }).filter(([id]) => (organizer && id in people) || id === ownId || id === draft.payer)
              .map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select></label>
          <button type="button" className="button secondary" onClick={event => {
            const form = event.currentTarget.form;
            for (const id of Object.keys(people)) {
              const input = form?.elements.namedItem(`share-${id}`);
              if (input instanceof HTMLInputElement) input.value = '1';
            }
          }}>Поровну на всех</button>
          {Object.entries(people).map(([id, name]) => <label key={id}>{name} <input name={`share-${id}`} inputMode="decimal" placeholder="Доля" defaultValue={draft.shares[id] ?? ''} /></label>)}
          {error && <p role="alert">{error}</p>}
        </fieldset>
        <div className="modal-actions">
          {draft.version > 0 && <button className="button secondary" type="button" disabled={busy} onClick={() => { void remove(draft, true); }}>Удалить</button>}
          <button className="button primary" disabled={busy}>Сохранить</button>
        </div>
      </form>
    </Modal>}
  </section>;
}

function Transfers({rows}: {rows: {name:string; balance:number}[]}) {
  const receivers = rows.filter(r => r.balance > 0).map(r => ({...r}));
  const transfers = [];
  for (const payer of rows) {
    let debt = -payer.balance;
    for (const receiver of receivers) {
      const amount = Math.min(debt, receiver.balance);
      if (amount <= 0) continue;
      transfers.push(<tr key={transfers.length}><td>{payer.name}</td><td>{receiver.name}</td><td>{money(amount)}</td></tr>);
      debt -= amount;
      receiver.balance -= amount;
    }
  }
  return transfers.length ? <div className="table-scroll"><table><thead><tr><th>Отправитель</th><th>Получатель</th><th>Сумма</th></tr></thead>
    <tbody>{transfers}</tbody></table></div> : <p>Все рассчитались.</p>;
}
