import { useState } from 'react';
import { Modal } from './Editors';
import { eaterCount, shoppingRows } from './food';
import type { Trip } from './types';
import { download, getCargo, sharedTrip } from './utils';

type ExportKind = 'menu' | 'shopping' | 'packing' | 'personal';
const titles: Record<ExportKind, string> = {
  menu: 'Меню по дням', shopping: 'Список закупки', packing: 'Фасовка и груз', personal: 'Личный список',
};

function exportRows(trip: Trip, kind: ExportKind, personId: string): string[][] {
  const personName = (id?: string | null) => trip.participants.find(p => p.id === id)?.name ?? 'Не назначен';
  const amount = (grams?: number | null) => grams == null ? 'Неизвестно' : grams.toLocaleString('ru-RU', { maximumFractionDigits: 3, useGrouping: false });
  if (kind === 'menu') return [
    ['День', 'Приём пищи', 'Блюдо', 'Порций', 'Готовка, мин', 'Ингредиенты, г на порцию'],
    ...trip.meals.map(meal => [String(meal.day), meal.kind, meal.title, String(eaterCount(trip, meal)), String(meal.cooking_minutes),
      meal.ingredients.map(i => `${i.name}: ${amount(i.grams)}`).join(', ')]),
    ...(trip.skipped_meals ?? []).map(slot => [String(slot.day), slot.kind, 'Пропуск', '', '', '']),
  ];
  if (kind === 'shopping') return [
    ['Продукт', 'Расчётная потребность, г', 'Запас, г', 'Купить, г', 'Упаковок', 'Покупатель', 'Статус'],
    ...shoppingRows(trip).map(row => [row.name, amount(row.required_g), amount(row.in_stock_g), amount(row.purchase_g),
      row.package_count?.toString() ?? '—', personName(row.buyer_id), row.missing_g == null ? 'Уточнить запас' : row.missing_g === 0 ? 'Есть' : row.purchased ? 'Куплено' : 'Нужно купить']),
  ];
  return [
    ['Переносчик', 'Позиция', 'Вес, г', 'Тара, г', 'Фасовщик', 'Выдача по меню', 'Упаковано'],
    ...getCargo(trip).filter(item => kind !== 'personal' || trip.assignments[item.id] === personId).map(item => [
      personName(trip.assignments[item.id]), item.name, amount(item.weight_g), item.packaging_g == null ? '—' : amount(item.packaging_g),
      item.kind === 'food' ? personName(item.packer_id) : '—',
      item.uses?.map(use => `День ${use.day}, ${use.meal}: ${amount(use.grams)} г`).join(', ') || '—', item.packed ? 'Да' : 'Нет',
    ]),
  ];
}

function csvCell(value: string) {
  const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export default function TripExports({ trip, participantId, dirty, current, close }: {
  trip: Trip; participantId: string; dirty: boolean; current: boolean; close: () => void;
}) {
  const [kind, setKind] = useState<ExportKind>('personal');
  const [person, setPerson] = useState(participantId);
  const status = dirty ? 'Черновик с несохранёнными изменениями' : current ? 'Сохранённый план · распределение актуально' : 'Сохранённый черновик · требуется пересчёт';
  const generated = new Date().toLocaleString('ru-RU');
  const metadata = [['Поход', trip.title], ['Версия', String(trip.version)], ['Состояние', status], ['Сформировано', generated]];
  const rows = exportRows(trip, kind, person);
  return <Modal title="Экспорт плана" close={close} wide>
    <div className="form-fields export-controls">
      <label>Список<select value={kind} onChange={event => setKind(event.target.value as ExportKind)}>
        {Object.entries(titles).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      {kind === 'personal' && <label>Участник<select value={person} onChange={event => setPerson(event.target.value)}>
        {trip.participants.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>}
      <p className="form-help">{status} · версия {trip.version}</p>
      <div className="workflow-actions">
        <button className="button primary" onClick={() => download(`tropa-${kind}.csv`,
          '\ufeff' + [...metadata, [], ...rows].map(row => row.map(csvCell).join(';')).join('\r\n'), 'text/csv;charset=utf-8')}>Скачать CSV</button>
        <button className="button secondary" onClick={() => window.print()}>Печать / PDF</button>
        <button className="button secondary" onClick={() => download('tropa-plan.json', JSON.stringify({
          exported_at: new Date().toISOString(), draft: dirty || !current, trip: sharedTrip(trip),
        }, null, 2), 'application/json')}>Скачать JSON</button>
      </div>
    </div>
    <div className="export-sheet">
      <h2>{titles[kind]}</h2><p>{trip.title} · версия {trip.version}</p><p>{status} · {generated}</p>
      <div className="table-scroll"><table><thead><tr>{rows[0].map((cell, index) => <th key={index}>{cell}</th>)}</tr></thead>
        <tbody>{rows.slice(1).map((row, index) => <tr key={index}>{row.map((cell, i) => <td key={i}>{cell}</td>)}</tr>)}</tbody>
      </table></div>
    </div>
  </Modal>;
}
