import type { CellConflict, CellEdit, CellValue, GridColumn, GridOption } from './gridModel';
import { editable, gridDate } from './gridModel';

export type Expense = {
  id: string; version: number; plan_id: string; title: string; date: string | null;
  amount: number | null; payer: string | null; shares: Record<string, string>; names: Record<string, string>;
  can_edit: boolean; posted: boolean; charges: Record<string, number>;
};
export type Ledger = {
  entries: Expense[]; people: Record<string, string>; can_add: boolean; recorded: number; posted: number; draft: number;
  balances: Record<string, { name: string; paid: number; charged: number; balance: number }>;
};
export type ExpenseChange = Pick<Expense, 'id' | 'version' | 'title' | 'date' | 'payer' | 'amount' | 'shares'>;
type DisplayRow = Expense;

const rubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });
export const money = (kopecks: number | null) => kopecks === null ? '—' : rubles.format(kopecks / 100);
const plainAmount = (value: string) => value.trim().replace(/[\s\u00a0\u202f]+(?=\d{3}(?:[\s\u00a0\u202f.,]|$))/g, '').replace(',', '.').replace(/\s*₽$/, '');

export function readKopecks(text: string): number | null {
  const entered = plainAmount(text);
  if (!entered) return null;
  if (!/^\d+(?:\.\d{1,2})?$/.test(entered)) throw new Error('Введите сумму в рублях с точностью до двух знаков.');
  const kopecks = Math.round(Number(entered) * 100);
  if (!Number.isSafeInteger(kopecks) || kopecks < 1 || kopecks > 10_000_000_000) {
    throw new Error('Введите сумму от 0,01 до 100 000 000 ₽.');
  }
  return kopecks;
}

export function readShare(text: string): string | null {
  const value = plainAmount(text);
  if (!value) return null;
  if (!/^\d{1,6}(?:\.\d{1,4})?$/.test(value)) throw new Error('Введите долю с точностью до четырёх знаков.');
  const [whole, fraction = ''] = value.split('.');
  return `${Number(whole)}${fraction.replace(/0+$/, '') ? '.' + fraction.replace(/0+$/, '') : ''}`;
}

function shareUnits(value: string) {
  return BigInt(Math.round(Number(value) * 10_000));
}

function splitCost(amount: number, shares: Record<string, string>) {
  const weights = Object.entries(shares).map(([id, value]) => ({ id, units: shareUnits(value) })).filter(row => row.units > 0n);
  const total = weights.reduce((sum, row) => sum + row.units, 0n);
  if (!total) return {};
  const exact = weights.map(row => {
    const numerator = BigInt(amount) * row.units;
    return { id: row.id, whole: Number(numerator / total), remainder: numerator % total };
  });
  let pennies = amount - exact.reduce((sum, row) => sum + row.whole, 0);
  exact.sort((a, b) => a.remainder === b.remainder ? (a.id < b.id ? -1 : 1) : a.remainder > b.remainder ? -1 : 1);
  return Object.fromEntries(exact.map(row => [row.id, row.whole + (pennies-- > 0 ? 1 : 0)]));
}

export const expenseRowId = (row: Expense) => `${row.plan_id}/${row.id}`;

export function expenseChange(row: Expense): ExpenseChange {
  const { id, version, title, date, payer, amount, shares } = row;
  return { id, version, title, date, payer, amount, shares };
}

export function previewLedger(ledger: Ledger, drafts: readonly ExpenseChange[]): Ledger {
  if (!drafts.length) return ledger;
  const pending = new Map(drafts.map(row => [row.id, row]));
  const balances: Ledger['balances'] = {};
  let recorded = 0;
  let posted = 0;
  const entries = ledger.entries.map(existing => {
    const row = { ...existing, ...pending.get(existing.id) };
    const amount = row.amount ?? 0;
    recorded += amount;
    const charges = row.title && row.payer && amount ? splitCost(amount, row.shares) : {};
    if (row.payer && Object.keys(charges).length) {
      posted += amount;
      const balance = (id: string) => balances[id] ??= { name: ledger.people[id] ?? row.names[id] ?? id, paid: 0, charged: 0, balance: 0 };
      balance(row.payer).paid += amount;
      for (const [id, charge] of Object.entries(charges)) balance(id).charged += charge;
    }
    return { ...row, charges, posted: Object.keys(charges).length > 0 };
  });
  for (const balance of Object.values(balances)) balance.balance = balance.paid - balance.charged;
  return { ...ledger, entries, recorded, posted, draft: recorded - posted, balances };
}

export function applyExpenseGridEdits(ledger: Ledger, pending: readonly ExpenseChange[], edits: readonly CellEdit[]) {
  const originals = new Map(ledger.entries.map(row => [expenseRowId(row), row]));
  const byId = new Map(pending.map(row => [row.id, row]));
  for (const { rowId, columnId, value } of edits) {
    const original = originals.get(rowId);
    if (!original) continue;
    const row = byId.get(original.id) ?? expenseChange(original);
    const next = { ...row, shares: { ...row.shares } };
    if (columnId === 'title') next.title = String(value);
    else if (columnId === 'date') next.date = value === null ? null : String(value);
    else if (columnId === 'amount') next.amount = value === null ? null : Number(value);
    else if (columnId === 'payer') next.payer = value ? String(value) : null;
    else if (columnId.startsWith('share:')) {
      const id = columnId.slice(6);
      if (value === null) delete next.shares[id];
      else next.shares[id] = String(value);
    }
    byId.set(original.id, next);
  }
  return [...byId.values()].filter(row => {
    const original = ledger.entries.find(entry => entry.id === row.id);
    if (!original) return false;
    return original.title !== row.title || original.date !== row.date || original.amount !== row.amount ||
      original.payer !== row.payer || JSON.stringify(original.shares) !== JSON.stringify(row.shares);
  });
}

export function expenseColumns(
  people: Record<string, string>, names: Record<string, string>, outingNames: Map<string, string>,
  scope: { canEdit: boolean; organizer: boolean; ownId: string; charges: boolean },
): GridColumn<DisplayRow>[] {
  const edit = (row: DisplayRow) => scope.canEdit && row.can_edit;
  const payerOptions = (row: DisplayRow): GridOption[] => [{ value: '', label: 'Не указан' },
    ...Object.entries({ ...row.names, ...people }).filter(([id]) => id === scope.ownId || id === row.payer || scope.organizer && id in people)
      .map(([value, name]) => ({ value, label: Object.values(names).filter(other => other === name).length > 1 ? `${name} · ${value}` : name })),
  ];
  return [
    { id: 'outing', label: 'Выезд', width: 140, value: row => outingNames.get(row.plan_id) ?? 'Основной маршрут' },
    { id: 'date', label: 'Дата', width: 142, editor: 'date', value: row => row.date, canEdit: edit, parse: gridDate,
      display: value => value ? String(value).split('-').reverse().join('.') : '' },
    { id: 'title', label: 'Наименование', width: 200, pinned: true, value: row => row.title, canEdit: edit, parse: text => {
      if (text.trim().length > 160) throw new Error('Введите до 160 символов.');
      return text.trim();
    } },
    { id: 'amount', label: 'Сумма, ₽', width: 110, pinned: true, value: row => row.amount, canEdit: edit,
      editor: 'number', display: value => value === null ? '' : money(Number(value)), parse: readKopecks,
      inputText: value => value === null ? '' : String(Number(value) / 100).replace('.', ',') },
    { id: 'payer', label: 'Плательщик', width: 152, editor: 'choice', value: row => row.payer,
      canEdit: edit, options: payerOptions, display: (value, row) => value ? people[String(value)] ?? row.names[String(value)] ?? String(value) : '',
      parse: (text, row) => {
        const value = text.trim();
        if (!value || value === 'Не указан') return null;
        const options = payerOptions(row).filter(item => item.value === value || item.label === value);
        if (options.length !== 1) throw new Error('Выберите плательщика из списка.');
        return options[0].value;
      } },
    ...Object.entries(names).map(([id, name]): GridColumn<DisplayRow> => ({
      id: `share:${id}`, label: name, width: 112, editor: 'number', computed: scope.charges,
      canEdit: row => !scope.charges && edit(row) && id in people,
      value: row => scope.charges ? row.charges[id] ?? null : row.shares[id] ?? null,
      display: value => value === null ? '' : scope.charges ? money(Number(value)) : String(value).replace('.', ','),
      parse: readShare,
    })),
    { id: 'shareTotal', label: 'Σ долей', width: 104, computed: true,
      value: row => Object.values(row.shares).reduce((sum, share) => sum + Number(share), 0),
      display: value => Number(value).toLocaleString('ru-RU', { maximumFractionDigits: 4 }) },
    { id: 'costPerShare', label: '₽/долю', width: 105, computed: true,
      value: row => row.posted ? (row.amount ?? 0) / Object.values(row.shares).reduce((sum, share) => sum + Number(share), 0) : null,
      display: value => value === null ? '' : money(Number(value)) },
  ];
}

export function rebaseExpenseEdits(base: Ledger, pending: readonly ExpenseChange[], latest: Ledger, organizer: boolean, ownId: string) {
  const names = { ...Object.assign({}, ...base.entries.map(row => row.names), ...latest.entries.map(row => row.names)), ...latest.people } as Record<string, string>;
  const columns = expenseColumns(latest.people, names, new Map(), { canEdit: latest.can_add, organizer, ownId, charges: false });
  const edits: CellEdit[] = [];
  const conflicts: CellConflict[] = [];
  for (const draft of pending) {
    const original = base.entries.find(row => row.id === draft.id);
    if (!original) continue;
    const local = { ...original, ...draft };
    const server = latest.entries.find(row => row.id === draft.id);
    for (const column of columns.filter(column => !!column.parse)) {
      const read = (row: Expense) => {
        const value = column.value(row);
        return column.id.startsWith('share:') && value !== null ? readShare(String(value)) : value;
      };
      const before = read(original);
      const value = read(local);
      const current = server ? read(server) : null;
      if (before === value || (server && current === value)) continue;
      const edit = { rowId: expenseRowId(original), columnId: column.id, value };
      const display = (row: Expense, cell: CellValue) => cell === null || cell === '' ? '—' : column.display?.(cell, row) ?? String(cell);
      const problem = !server ? 'Покупка удалена.' : !editable(column, server) ? 'Ячейка больше недоступна.'
        : column.id === 'payer' && value !== null && !column.options?.(server).some(option => option.value === value)
          ? 'Плательщик больше недоступен.' : undefined;
      if (problem || before !== current) conflicts.push({
        ...edit, title: `${original.title || 'Черновик'} · ${column.label}`, originalText: display(original, before),
        mineText: display(local, value), serverText: server ? display(server, current) : '—', issue: problem,
      });
      else edits.push(edit);
    }
  }
  return { edits, conflicts };
}
