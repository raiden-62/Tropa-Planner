import { useEffect, useState } from 'react';
import { uid, type Envelope } from './types';
import { request } from './utils';

type Expense = {
  id: string; version: number; plan_id: string; title: string; date: string | null;
  amount: number | null; payer: string | null; shares: Record<string, string>; names: Record<string, string>;
  can_edit: boolean; posted: boolean; charges: Record<string, number>;
};
type Ledger = {
  entries: Expense[]; people: Record<string, string>; can_add: boolean; recorded: number; posted: number; draft: number;
  balances: Record<string, { name: string; paid: number; charged: number; balance: number }>;
};
const rubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });
const money = (kopecks: number | null) => kopecks === null ? '—' : rubles.format(kopecks / 100);

export function Expenses({ data }: { data: Envelope }) {
  const [all, setAll] = useState(false);
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [draft, setDraft] = useState<Expense | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const path = `/trips/${data.trip.id}/expenses`;
  const organizer = data.access.role === 'organizer';
  const ownId = data.access.participant_id;
  const canEdit = ledger?.can_add === true && !all && !data.outings?.archived;

  useEffect(() => {
    let active = true;
    request<Ledger>(`${path}?all_outings=${all}`).then(result => { if (active) setLedger(result); })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [path, all]);

  async function save(form: FormData) {
    if (!draft || !ledger) return;
    const entered = String(form.get('amount') ?? '').trim().replace(',', '.');
    if (entered && !/^\d+(\.\d{1,2})?$/.test(entered)) {
      setError('Введите сумму в рублях с точностью до двух знаков.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const shares = { ...draft.shares };
      for (const id of Object.keys(ledger.people)) {
        const amount = String(form.get(`share-${id}`) ?? '').trim().replace(',', '.');
        if (amount) shares[id] = amount;
        else delete shares[id];
      }
      const saved = await request<Ledger>(`${path}/${draft.id}`, 'PUT', {
        version: draft.version, title: form.get('title'), date: form.get('date') || null,
        amount: entered ? Math.round(Number(entered) * 100) : null, payer: form.get('payer') || null, shares,
      });
      setLedger(saved);
      setDraft(null);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  async function remove(row: Expense) {
    if (!window.confirm('Удалить расход?')) return;
    setBusy(true);
    setError('');
    try {
      await request(`${path}/${row.id}?version=${row.version}`, 'DELETE');
      setLedger(await request<Ledger>(path));
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  const persons = ledger?.people ?? {};
  return <section className="panel padded">
    <div className="toolbar">
      <h2>Расходы</h2>
      <label><input type="checkbox" checked={all} disabled={!!draft || busy} onChange={e => { setAll(e.target.checked); setLedger(null); setError(''); }} /> По всем выездам</label>
      {canEdit && !draft && <button className="button primary" disabled={busy} onClick={() => setDraft({
        id: uid(), plan_id: data.trip.id, version: 0, title: '', date: null, amount: null, payer: ownId in persons ? ownId : null,
        names: {}, shares: {}, charges: {}, posted: false, can_edit: true,
      })}>Добавить расход</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {draft && <form key={draft.id} onSubmit={e => { e.preventDefault(); void save(new FormData(e.currentTarget)); }}>
      <fieldset disabled={busy}>
        <legend>{draft.version ? 'Изменить расход' : 'Новый расход'}</legend>
        <div className="toolbar">
          <label>Наименование <input name="title" defaultValue={draft.title} maxLength={160} /></label>
          <label>Дата <input name="date" type="date" defaultValue={draft.date ?? ''} /></label>
          <label>Сумма, ₽ <input name="amount" inputMode="decimal" defaultValue={draft.amount === null ? '' : String(draft.amount / 100).replace('.', ',')} /></label>
          <label>Плательщик <select name="payer" defaultValue={draft.payer ?? ''}>
            <option value="">Не указан</option>
            {Object.entries({ ...draft.names, ...persons }).filter(([id]) => (organizer && id in persons) || id === ownId || id === draft.payer)
              .map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select></label>
        </div>
        <div className="toolbar">
          <button type="button" className="button secondary" onClick={e => {
            const form = e.currentTarget.form;
            for (const id of Object.keys(persons)) {
              const input = form?.elements.namedItem(`share-${id}`);
              if (input instanceof HTMLInputElement) input.value = '1';
            }
          }}>Поровну на всех</button>
          {Object.entries(persons).map(([id, name]) => <label key={id}>{name} <input name={`share-${id}`} inputMode="decimal" placeholder="Доля" defaultValue={draft.shares[id] ?? ''} /></label>)}
        </div>
        <div className="toolbar"><button className="button primary">Сохранить</button><button type="button" className="button secondary" onClick={() => setDraft(null)}>Отмена</button></div>
      </fieldset>
    </form>}
    {ledger && <>
      <p>Введено {money(ledger.recorded)} · Проведено {money(ledger.posted)} · Черновики {money(ledger.draft)}</p>
      <div className="table-scroll"><table><thead><tr><th>Дата</th><th>Наименование</th><th>Плательщик</th><th>Сумма</th><th>Начисления</th><th>Состояние</th>{canEdit && <th>Действия</th>}</tr></thead>
        <tbody>{ledger.entries.map(row => <tr key={`${row.plan_id}/${row.id}`}>
          <td>{row.date ?? '—'}</td><td>{row.title || 'Без названия'}{all && <small> · {data.outings?.entries.find(entry => entry.id === row.plan_id)?.title}</small>}</td>
          <td>{row.payer ? persons[row.payer] ?? row.names[row.payer] : '—'}</td><td>{money(row.amount)}</td>
          <td>{Object.entries(row.charges).map(([id, charge]) => <div key={id}>{persons[id] ?? row.names[id]} · {money(charge)}</div>)}</td>
          <td>{row.posted ? 'Проведено' : 'Черновик'}</td>
          {canEdit && <td>{row.can_edit && !draft && <><button className="button secondary" disabled={busy} onClick={() => setDraft(row)}>Изменить</button>{' '}<button className="button secondary" disabled={busy} onClick={() => void remove(row)}>Удалить</button></>}</td>}
        </tr>)}</tbody></table></div>
      {!ledger.entries.length && <p>Расходов пока нет.</p>}
      {!!Object.keys(ledger.balances).length && <><h3>Балансы</h3><div className="table-scroll"><table><thead><tr><th>Участник</th><th>Заплатил</th><th>Начислено</th><th>Баланс</th></tr></thead>
        <tbody>{Object.entries(ledger.balances).map(([id, row]) => <tr key={id}><td>{row.name}</td><td>{money(row.paid)}</td><td>{money(row.charged)}</td><td>
          {row.balance > 0 ? 'Получить ' : row.balance < 0 ? 'Доплатить ' : ''}{money(Math.abs(row.balance))}
        </td></tr>)}</tbody></table></div></>}
    </>}
  </section>;
}
