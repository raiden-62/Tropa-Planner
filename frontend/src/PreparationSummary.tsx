import type { Envelope, View } from './types';

export function PreparationSummary({ data, open }: { data: Envelope; open: (view: View, gearFilter?: string) => void }) {
  const { access, trip, cargo } = data;
  const unknown = cargo.filter(item => item.kind === 'gear' && item.weight_g === null).length;
  const unassigned = cargo.filter(item => item.kind === 'gear' && !trip.assignments[item.id]).length;
  const unpackedFood = cargo.filter(item => item.kind === 'food' && !trip.assignments[item.id]).length;
  return <section className="panel workflow-panel">
    <h2>Готовность группы</h2>
    <div className="table-scroll"><table><thead><tr><th>Участник</th><th>Профиль</th><th>Питание</th></tr></thead>
      <tbody>{trip.participants.map(person => <tr key={person.id}><td>{person.name}</td>
        <td>{access.profiles_pending?.includes(person.id) ? 'Нужно заполнить' : 'Готов'}</td>
        <td>{access.questionnaires_pending?.includes(person.id) ? 'Ожидает отправки' : 'Отправлена'}</td>
      </tr>)}</tbody></table></div>
    <div className="workflow-actions">
      <button className="button secondary" onClick={() => open('participants')}>Открыть группу и приглашения</button>
      {unknown > 0 && <button className="button secondary" onClick={() => open('gear', 'Без веса')}>Вещи без веса · {unknown}</button>}
      {unassigned > 0 && <button className="button secondary" onClick={() => open('gear', 'Без несущего')}>Вещи без несущего · {unassigned}</button>}
      {unpackedFood > 0 && <button className="button secondary" onClick={() => open('food')}>Пакеты без несущего · {unpackedFood}</button>}
      <button className="button secondary" onClick={() => open('expenses')}>Расходы и черновики</button>
    </div>
  </section>;
}
