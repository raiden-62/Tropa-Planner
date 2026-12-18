import { describe, expect, it } from 'vitest';
import { applyExpenseGridEdits, expenseColumns, previewLedger, readKopecks, rebaseExpenseEdits } from './expenseGrid';
import type { Expense, Ledger } from './expenseGrid';
import { planGridEdit, readTSV } from './gridModel';

const row: Expense = {
  id: 'a', version: 1, plan_id: 'p', title: 'Продукты', date: null, payer: 'a', amount: 100000,
  shares: { a: '1', b: '1', c: '0.5' }, names: { a: 'Лена', b: 'Макс', c: 'Ира' },
  can_edit: true, posted: true, charges: { a: 40000, b: 40000, c: 20000 },
};
const ledger: Ledger = {
  entries: [row], people: row.names, balances: {}, can_add: true, posted: 100000, recorded: 100000, draft: 0,
};

describe('expense grid', () => {
  it('parses ruble amounts copied from formatted cells and previews exact kopeck balances', () => {
    expect(readKopecks('1 250,50 ₽')).toEqual(125050);
    const pending = applyExpenseGridEdits(ledger, [], [
      { rowId: 'p/a', columnId: 'amount', value: 10000 },
      { rowId: 'p/a', columnId: 'share:c', value: '1' },
    ]);
    const preview = previewLedger(ledger, pending);
    expect(preview.entries[0].charges).toEqual({ a: 3334, b: 3333, c: 3333 });
    expect(preview.balances.a.balance).toEqual(6666);
  });

  it('keeps unavailable fields read-only and stores a zero share separately from a blank cell', () => {
    const scope = { canEdit: true, organizer: false, ownId: 'a', charges: false };
    const columns = expenseColumns(row.names, row.names, new Map(), scope);
    const inputs = [{ ...row, id: 'p/a' }];
    const result = planGridEdit(inputs, columns, { rowId: 'p/a', columnId: 'share:b' }, readTSV('0\t'));
    expect(result.issues).toEqual([]);
    expect(applyExpenseGridEdits(ledger, [], result.edits)[0].shares).toEqual({ a: '1', b: '0' });
    expect(planGridEdit(inputs, columns, { rowId: 'p/a', columnId: 'payer' }, [['Макс']]).edits).toEqual([]);
    const readonly = expenseColumns(row.names, row.names, new Map(), { ...scope, charges: true });
    expect(planGridEdit(inputs, readonly, { rowId: 'p/a', columnId: 'share:b' }, [['1']]).edits).toEqual([]);
  });

  it('rebases independent edits and reports overlapping shares before saving again', () => {
    const pending = applyExpenseGridEdits(ledger, [], [
      { rowId: 'p/a', columnId: 'title', value: 'Сухари' }, { rowId: 'p/a', columnId: 'share:b', value: '2' },
    ]);
    const latest = { ...ledger, entries: [{ ...row, version: 2, amount: 90000, shares: { ...row.shares, b: '3.000' } }] };
    const { edits, conflicts } = rebaseExpenseEdits(ledger, pending, latest, true, 'a');
    expect(edits).toEqual([{ rowId: 'p/a', columnId: 'title', value: 'Сухари' }]);
    expect(conflicts.map(change => [change.columnId, change.originalText, change.mineText, change.serverText])).toEqual([['share:b', '1', '2', '3']]);
    expect(applyExpenseGridEdits(latest, [], edits)[0]).toEqual({
      id: 'a', version: 2, title: 'Сухари', date: null, payer: 'a', amount: 90000, shares: { ...row.shares, b: '3.000' },
    });
    const removed = rebaseExpenseEdits(ledger, pending, { ...latest, entries: [] }, true, 'a');
    expect(removed.edits).toEqual([]);
    expect(removed.conflicts.map(change => change.issue)).toEqual(['Покупка удалена.', 'Покупка удалена.']);
  });
});
