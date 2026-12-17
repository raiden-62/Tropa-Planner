import type { Cargo, Trip } from './types';
import { loadFactor, weight } from './utils';

export default function LoadBreakdown({ trip, cargo }: { trip: Trip; cargo: Cargo[] }) {
  const totals = new Map(trip.participants.map(person => [person.id, { food: 0, gear: 0, unknown: false }]));
  const knownWeight = cargo.reduce((sum, item) => sum + (item.weight_g ?? 0), 0);
  const unassigned = cargo.reduce((sum, item) => sum + (trip.assignments[item.id] ? 0 : item.weight_g ?? 0), 0);
  const factors = trip.participants.reduce((sum, person) => sum + loadFactor(person), 0);
  for (const row of cargo) {
    const load = totals.get(trip.assignments[row.id]);
    if (!load) continue;
    if (row.weight_g == null) load.unknown = true;
    else load[row.kind] += row.weight_g;
  }
  return <section className="panel workflow-panel">
    <h2>Нагрузка по участникам</h2>
    <p>Без назначения {weight(unassigned)}{cargo.some(item => item.weight_g == null) && ' · Предварительные итоги: есть вещи без веса'}</p>
    <div className="table-scroll"><table>
      <thead><tr><th>Участник</th><th>Личный вес</th><th>Продукты</th><th>Снаряжение</th><th>Общий груз</th><th>Цель</th><th>Отклонение</th></tr></thead>
      <tbody>{trip.participants.map(person => {
        const { food, gear, unknown } = totals.get(person.id)!;
        const total = food + gear;
        const target = factors ? Math.round(knownWeight * loadFactor(person) / factors) : null;
        const difference = target == null || unknown ? null : total - target;
        return <tr key={person.id}><td>{person.name} <small>× {loadFactor(person).toLocaleString('ru-RU')}</small></td>
          <td>{weight(person.base_weight_g)}</td><td>{weight(food)}</td><td>{weight(gear)}{unknown && ' + неизвестно'}</td>
          <td>{weight(total)}{unknown && ' + неизвестно'}</td><td>{target == null ? '—' : weight(target)}</td>
          <td>{difference == null ? '—' : `${difference > 0 ? 'Перегруз ' : difference < 0 ? 'Резерв ' : ''}${weight(Math.abs(difference))}`}</td></tr>;
      })}</tbody>
    </table></div>
  </section>;
}
