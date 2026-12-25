import { describe, expect, it } from 'vitest';
import { rebaseGearEdits, trackGearEdits } from './gearConflict';
import { applyGearChanges } from './gearGridModel';
import type { CellEdit } from './gridModel';
import type { Trip } from './types';

const rights = { gear: () => true, distribution: true };
const weightEdit = { rowId: 'tent', columnId: 'weight', value: 2500 };
const volumeEdit = { rowId: 'stove', columnId: 'volume', value: 3.5 };
function trip(): Trip {
  return {
    id: 'trip', schema_version: 2, version: 3, title: 'Летний поход', region: '', notes: '',
    start_date: '2027-07-01', end_date: '2027-07-02',
    gear: [
      { id: 'tent', name: 'Палатка', owner: 'Склад', category: 'Лагерь', weight_g: 2200, packed: false },
      { id: 'stove', name: 'Горелка', owner: 'Склад', category: 'Кухня', weight_g: 260, packed: false },
    ],
    participants: [{ id: 'p1', name: 'Лена К.', role: 'Участник', base_weight_g: 0, gender: 'unspecified', load_factor: 1 }],
    meals: [], food_packing: {}, distribution_hash: null, assignments: {}, locked_ids: [],
  };
}

describe('rebasing shared gear edits', () => {
  it('retains independent edits and identifies the original, local and server values for an overlap', () => {
    const base = trip();
    const batch = trackGearEdits(base, [weightEdit, volumeEdit]);
    const latest = trip();
    latest.version += 1;
    latest.gear[0].weight_g = 2150;
    latest.gear[1].owner = 'Лена К.';
    const { edits, conflicts } = rebaseGearEdits(latest, batch, rights);
    expect(edits).toEqual([volumeEdit]);
    expect(conflicts.map(change => [change.originalText, change.mineText, change.serverText])).toEqual([['2200', '2500', '2150']]);
    applyGearChanges(latest, edits);
    expect(latest.gear[1].owner).toEqual('Лена К.');
  });

  it('recognizes an already applied save and refuses to restore permission or a deleted row', () => {
    const base = trip();
    const batch = trackGearEdits(base, [weightEdit, volumeEdit]);
    const latest = trip();
    applyGearChanges(latest, [volumeEdit]);
    expect(rebaseGearEdits(latest, batch, { gear: () => false, distribution: false }).conflicts.map(row => row.issue))
      .toEqual(['Ячейка доступна только для чтения.']);
    latest.gear.shift();
    expect(rebaseGearEdits(latest, batch, rights).conflicts.map(row => row.issue))
      .toEqual(['Вещь удалена или больше недоступна.']);
  });

  it('keeps an unknown weight as the baseline through several edits and forgets a reverted change', () => {
    const base = trip();
    base.gear[0].weight_g = null;
    const first = trackGearEdits(base, [weightEdit]);
    applyGearChanges(base, [weightEdit]);
    const second = trackGearEdits(base, [{ ...weightEdit, value: 2600 }], first);
    expect(second.changes.map(change => [change.original, change.value])).toEqual([[null, 2600]]);
    const revert: CellEdit = { ...weightEdit, value: null };
    expect(trackGearEdits(base, [revert], second).changes).toEqual([]);
  });
});
