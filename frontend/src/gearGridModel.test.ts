import { describe, expect, it } from 'vitest';
import { applyGearChanges, gearColumns } from './gearGridModel';
import type { GearGridRow } from './gearGridModel';
import { address, planGridEdit, readTSV } from './gridModel';
import type { Participant, Trip } from './types';
import { getCargo } from './utils';

const participants: Participant[] = ['p1', 'p2'].map(id => ({
  id, name: id === 'p1' ? 'Лена К.' : 'Макс Р.', role: 'Участник',
  base_weight_g: 0, gender: 'unspecified', load_factor: 1,
}));
const rows: GearGridRow[] = [
  { id: 'tent', name: 'Палатка', owner: 'Склад', category: 'Лагерь', weight_g: 2200, packed: true, carrier: 'p1', received: false },
  { id: 'pot', name: 'Котелок', owner: 'Лена К.', category: 'Кухня', weight_g: 260, packed: true, carrier: 'p2', received: false },
];

function draft(): Trip {
  const gear = rows.map(({ carrier: _carrier, received: _received, ...item }) => item);
  return {
    id: 'trip', schema_version: 2, version: 3, title: 'Летний поход', region: '', notes: '',
    start_date: '2027-07-01', end_date: '2027-07-02', gear, participants, meals: [], food_packing: {},
    distribution_hash: null, assignments: { gear_tent: 'p1', gear_pot: 'p2' }, locked_ids: ['gear_tent'],
  };
}

describe('shared gear grid', () => {
  it('applies two rows of weight, volume and carrier edits to a single trip draft', () => {
    const columns = gearColumns(participants, { gear: () => true, distribution: true });
    const visible = columns.filter(column => ['weight', 'volume', 'carrier'].includes(column.id));
    const result = planGridEdit(rows, visible, address(rows[0], visible[0]), readTSV('2250\t8,5\t\n290\t2,5\tЛена К.'));
    expect(result.issues).toEqual([]);
    const trip = draft();
    applyGearChanges(trip, result.edits);
    expect(trip.gear.map(row => [row.weight_g, row.equipment?.volume_l, row.packed]))
      .toEqual([[2250, 8.5, false], [290, 2.5, false]]);
    expect(trip.assignments).toEqual({ gear_pot: 'p1' });
    expect(trip.locked_ids).toEqual([]);
  });

  it('rejects a paste that touches a protected kit row or an unavailable carrier', () => {
    const protectedRows = [rows[0], {
      ...rows[1], equipment: { kind: 'generic' as const, set_id: 'repair-kit' },
    }];
    const visible = (distribution: boolean, gear: Parameters<typeof gearColumns>[1]['gear']) =>
      gearColumns(participants, { gear, distribution }).filter(column => ['weight', 'volume', 'carrier'].includes(column.id));
    const columns = visible(true, () => true);
    expect(planGridEdit(protectedRows, columns, address(protectedRows[0], columns[0]), readTSV('2300\n300')).edits).toEqual([]);
    expect(planGridEdit(rows, columns, address(rows[0], columns[0]), readTSV('2300\t2\tНет в выезде')).edits).toEqual([]);
    const limited = visible(false, category => category === 'Лагерь');
    expect(planGridEdit(rows, limited, address(rows[0], limited[0]), readTSV('2300\n300')).edits).toEqual([]);
  });

  it('updates cargo mass when the correction factor changes', () => {
    const trip = draft();
    const columns = gearColumns(participants, { gear: () => true, distribution: true });
    const factor = columns.find(column => column.id === 'factor')!;
    const result = planGridEdit(rows, columns, address(rows[0], factor), readTSV('1,15'));
    expect(result.issues).toEqual([]);
    applyGearChanges(trip, result.edits);
    expect(getCargo(trip).map(item => item.weight_g)).toEqual([2530, 260]);
  });
});
