import { gridNumber } from './gridModel';
import type { CellEdit, GridColumn, GridOption } from './gridModel';
import type { Gear, Participant, Trip } from './types';

export type GearGridRow = Gear & { carrier: string; received: boolean };
export type GearGridRights = { gear: (category: Gear['category']) => boolean; distribution: boolean };

export const generatedGear = (gear: Gear) =>
  !!(gear.equipment?.set_id || gear.equipment?.offer_id || gear.equipment?.source === 'Расчёт топлива');

const label = (text: string, limit: number, required = false) => {
  const clean = text.trim();
  if (required && !clean) throw new Error('Укажите название вещи.');
  if (clean.length > limit) throw new Error(`Введите не более ${limit} символов.`);
  return clean;
};

function yesNo(text: string) {
  const value = text.trim().toLowerCase();
  if (['да', '1', '✓'].includes(value)) return true;
  if (['нет', '0', ''].includes(value)) return false;
  throw new Error('Введите «Да» или «Нет».');
}

function dateValue(text: string) {
  const value = text.trim();
  if (!value) return null;
  const date = value.replace(/^(\d{2})\.(\d{2})\.(\d{4})$/, '$3-$2-$1');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000') || Number.isNaN(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date) {
    throw new Error('Введите дату в формате ДД.ММ.ГГГГ.');
  }
  return date;
}

function participantOptions(people: readonly Participant[]): GridOption[] {
  return people.map((person, index) => {
    const sameName = people.filter(other => other.name === person.name).length > 1;
    return { value: person.id, label: sameName ? `${person.name} · №${index + 1}` : person.name };
  });
}

export function gearRows(trip: Trip): GearGridRow[] {
  const handoffs = new Set(trip.handoffs);
  return trip.gear.map(row => ({
    ...row, carrier: trip.assignments[`gear_${row.id}`] ?? '',
    received: !row.returned_on && handoffs.has(`gear_${row.id}`),
  }));
}

export function gearColumns(people: readonly Participant[], rights: GearGridRights): GridColumn<GearGridRow>[] {
  const participants = participantOptions(people);
  const names = new Map(participants.map(option => [option.value, option.label]));
  const namesAsText = () => [...new Set(people.map(person => person.name))].map(name => ({ value: name, label: name }));
  const manage = (row: GearGridRow) => rights.gear(row.category);
  const editableDefinition = (row: GearGridRow) => manage(row) && !generatedGear(row);
  return [
    { id: 'name', label: 'Вещь', width: 240, value: row => row.name, canEdit: editableDefinition,
      parse: text => label(text, 120, true) },
    { id: 'owner', label: 'Владелец', width: 150, value: row => row.owner, canEdit: editableDefinition,
      parse: text => label(text, 80), options: namesAsText },
    { id: 'weight', label: 'Вес, г', width: 104, editor: 'number', value: row => row.weight_g, canEdit: editableDefinition,
      parse: (text, row) => {
        const value = gridNumber(text, 1, 100000, true);
        if (value !== null && row.equipment?.fuel_g != null && value <= row.equipment.fuel_g) {
          throw new Error('Вес баллона должен быть больше массы газа.');
        }
        return value;
      } },
    { id: 'volume', label: 'Объём, л', width: 104, editor: 'number', value: row => row.equipment?.volume_l ?? null,
      canEdit: editableDefinition,
      parse: text => {
        const value = gridNumber(text, 0, 200);
        if (value === 0) throw new Error('Объём должен быть больше нуля.');
        return value;
      } },
    { id: 'carrier', label: 'Несёт', width: 154, editor: 'choice', value: row => row.carrier,
      display: value => names.get(String(value)) ?? '',
      canEdit: row => rights.distribution && !row.in_reserve,
      options: () => [{ label: 'Без назначения', value: '' }, ...participants],
      parse: text => {
        const value = text.trim();
        if (!value || value === 'Без назначения') return '';
        const option = participants.find(person => person.value === value || person.label.toLowerCase() === value.toLowerCase());
        if (!option) throw new Error('Выберите участника выезда. При совпадении имён укажите номер.');
        return option.value;
      } },
    { id: 'received', label: 'На руках', width: 100, value: row => row.received, display: value => value ? 'Да' : 'Нет' },
    { id: 'holder', label: 'Где сейчас', width: 150, value: row => row.holder ?? '', options: namesAsText,
      canEdit: row => manage(row) && !row.returned_on, parse: text => label(text, 80) },
    { id: 'returned', label: 'Дата возврата', width: 132, value: row => row.returned_on ?? null, canEdit: manage,
      display: value => value ? String(value).split('-').reverse().join('.') : '', parse: dateValue },
    { id: 'packed', label: 'В рюкзаке', width: 110, editor: 'checkbox', value: row => row.packed, parse: yesNo,
      canEdit: row => !row.in_reserve && (rights.distribution || manage(row)) },
  ];
}

export function applyGearChanges(trip: Trip, edits: readonly CellEdit[]) {
  const gear = new Map(trip.gear.map(row => [row.id, row]));
  for (const { rowId, columnId, value } of edits) {
    const row = gear.get(rowId);
    if (!row) continue;
    const cargoId = `gear_${rowId}`;
    switch (columnId) {
      case 'name':
        row.name = String(value);
        break;
      case 'owner':
        row.owner = String(value);
        if (row.returned_on) row.holder = row.owner;
        break;
      case 'weight':
        row.weight_g = value === null ? null : Number(value);
        row.packed = false;
        break;
      case 'volume':
        row.equipment = { ...row.equipment, kind: row.equipment?.kind ?? 'generic', volume_l: value === null ? null : Number(value) };
        break;
      case 'carrier':
        if (value) trip.assignments[cargoId] = String(value);
        else {
          delete trip.assignments[cargoId];
          trip.locked_ids = trip.locked_ids.filter(id => id !== cargoId);
        }
        row.packed = false;
        break;
      case 'holder':
        row.holder = String(value);
        break;
      case 'returned':
        row.returned_on = value === null ? null : String(value);
        if (row.returned_on) row.holder = row.owner;
        break;
      case 'packed':
        row.packed = value === true;
        break;
    }
  }
}
