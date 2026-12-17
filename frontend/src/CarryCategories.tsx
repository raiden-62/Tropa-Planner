import { defaultCarryCategories, uid, type Trip } from './types';

export function CarryCategories({ trip, update }: { trip: Trip; update: (change: (draft: Trip) => void) => void }) {
  const rows = trip.carry_categories ?? defaultCarryCategories;
  return <details className="panel padded">
    <summary>Категории переноски</summary>
    {rows.map(category => <div className="toolbar" key={category.id}>
      <label>Название <input maxLength={80} value={category.name} onChange={e => {
        const name = e.target.value;
        update(draft => { draft.carry_categories = rows.map(row => row.id === category.id ? { ...row, name } : row); });
      }} /></label>
      <label>Коэффициент <input type="number" step="any" min={0.01} max={3} value={category.factor} onChange={e => {
        const factor = e.target.valueAsNumber;
        if (factor >= 0.01 && factor <= 3) update(draft => {
          draft.carry_categories = rows.map(row => row.id === category.id ? { ...row, factor } : row);
        });
      }} /></label>
      <button className="button secondary" disabled={rows.length === 1 || trip.participants.some(person => person.load_category === category.id)}
        onClick={() => update(draft => { draft.carry_categories = rows.filter(row => row.id !== category.id); })}>Удалить</button>
    </div>)}
    <button className="button secondary" disabled={rows.length === 20} onClick={() => update(draft => {
      draft.carry_categories = [...rows, { id: uid(), name: 'Новая категория', factor: 1 }];
    })}>Добавить категорию</button>
    {trip.participants.map(person => <div className="toolbar" key={person.id}><label>{person.name}{' '}
      <select value={person.load_category ?? rows[0].id} onChange={e => {
        const category = e.target.value;
        update(draft => { draft.participants = draft.participants.map(item => item.id === person.id ? { ...item, load_category: category } : item); });
      }}>
        {rows.map(row => <option key={row.id} value={row.id}>{row.name} · × {row.factor.toLocaleString('ru-RU')}</option>)}
      </select></label>
    </div>)}
  </details>;
}
