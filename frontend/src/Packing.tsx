import { useState } from 'react';
import { Modal } from './Editors';
import type { FoodPacking } from './foodTypes';
import type { Cargo, Trip } from './types';
import { daysCount, getCargo, productKey, weight } from './utils';

type Props = {
  trip: Trip;
  edit: (change: (trip: Trip) => void) => void;
  assign: (id: string, person: string) => void;
  toggle: (item: Cargo) => void;
  canEdit: boolean;
  canBalance: boolean;
  day: number;
  setDay: (day: number) => void;
};

export default function Packing({ trip, edit, assign, toggle, canEdit, canBalance, day, setDay }: Props) {
  const [selected, setSelected] = useState<Cargo | null>(null);
  const items = getCargo(trip).filter(item => item.kind === 'food');
  const activeDay = Math.min(day, daysCount(trip));
  const groups = [
    { title: 'Общие запасы', items: items.filter(item => item.scope === 'shared') },
    { title: 'Резерв', items: items.filter(item => item.scope === 'reserve') },
    { title: `Продукты на день ${activeDay}`, items: items.filter(item => item.scope === 'meal' && item.uses?.[0]?.day === activeDay) },
  ];

  function apply(item: Cargo, mode: Cargo['scope'], packing: FoodPacking) {
    const changeMode = item.scope !== mode && (mode === 'meal' || mode === 'shared');
    if (changeMode && !window.confirm('Изменение объединит или разделит упаковки этого продукта. Их назначения потребуется проверить.')) return;
    edit(draft => {
      if (!changeMode) {
        draft.food_packing[item.id] = packing;
        return;
      }
      const key = productKey(item.product!);
      for (const meal of draft.meals) {
        for (const ingredient of meal.ingredients) {
          if (productKey(ingredient.name) === key) ingredient.carry_mode = mode;
        }
      }
      for (const row of getCargo(draft)) {
        if (row.scope === mode && row.product && productKey(row.product) === key) {
          draft.food_packing[row.id] = { ...packing, portioned: false, handed_over: false, packed: false };
        }
      }
    });
    setSelected(null);
  }

  return <>
    <div className="day-tabs" aria-label="День раскладки">{Array.from({ length: daysCount(trip) }, (_, index) =>
      <button className={index + 1 === activeDay ? 'active' : ''} key={index} onClick={() => setDay(index + 1)}>День {index + 1}</button>)}</div>
    {groups.map(group => <section className="panel workflow-panel" key={group.title}>
      <h2>{group.title}</h2>
      {group.items.length ? <div className="table-scroll"><table><thead><tr>
        <th>Продукт</th><th>Содержимое и тара</th><th>Фасовщик</th><th>Переносчик</th><th>Готовность</th>
      </tr></thead><tbody>{group.items.map(item => <tr key={item.id}>
        <td><strong>{item.product}</strong>
          {!!item.uses?.length && <details className="stock-uses"><summary>Выдача по меню</summary><ul>{item.uses.map((use, index) =>
            <li key={index}>День {use.day}, {use.meal} · {weight(use.grams)}</li>)}</ul></details>}
          {canEdit && <button className="text-button" onClick={() => setSelected(item)}>Изменить упаковку</button>}
        </td>
        <td>{weight(item.content_g)} + {weight(item.packaging_g)}</td>
        <td>{trip.participants.find(person => person.id === item.packer_id)?.name ?? 'Не назначен'}</td>
        <td><select disabled={!canBalance} className="assignee-select" aria-label={`Переносчик: ${item.name}`} value={trip.assignments[item.id] ?? ''} onChange={e => assign(item.id, e.target.value)}>
          <option value="">Не назначен</option>{trip.participants.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select></td>
        <td><small>{item.portioned ? 'Расфасовано' : 'Ждёт фасовки'}</small><small>{item.handed_over ? 'Передано' : 'Ждёт передачи'}</small>
          <label className="packing-row"><input type="checkbox" checked={item.packed} disabled={!canBalance && !canEdit} onChange={() => toggle(item)} />Упаковано</label>
        </td>
      </tr>)}</tbody></table></div> : <p>Пока нет продуктов в этом разделе.</p>}
    </section>)}
    {canEdit && selected && <PackingEditor item={selected} trip={trip} close={() => setSelected(null)} submit={(mode, packing) => apply(selected, mode, packing)} />}
  </>;
}

function PackingEditor({ item, trip, close, submit }: {
  item: Cargo; trip: Trip; close: () => void; submit: (mode: Cargo['scope'], packing: FoodPacking) => void;
}) {
  const [mode, setMode] = useState(item.scope);
  const [packing, setPacking] = useState<FoodPacking>(() => ({
    packaging_g: item.packaging_g ?? 0, packer_id: item.packer_id, portioned: item.portioned,
    handed_over: item.handed_over, packed: item.packed,
  }));
  return <Modal title={item.product ?? 'Упаковка'} close={close}><form onSubmit={e => { e.preventDefault(); submit(mode, packing); }}>
    <div className="form-fields">
      {item.scope !== 'reserve' && <label>Как нести<select value={mode} onChange={e => setMode(e.target.value as Cargo['scope'])}>
        <option value="meal">Отдельно на каждый приём пищи</option><option value="shared">Общий запас на весь поход</option>
      </select></label>}
      <p>Содержимое упаковки: {weight(item.content_g)}</p>
      <label>Вес тары, г<input type="number" required min={0} max={2000} step={1} value={packing.packaging_g} onChange={e => setPacking({ ...packing, packaging_g: Number(e.target.value) })} /></label>
      <label>Фасовщик<select value={packing.packer_id ?? ''} onChange={e => setPacking({ ...packing, packer_id: e.target.value || null })}>
        <option value="">Не назначен</option>{trip.participants.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
      </select></label>
      <label className="food-check"><input type="checkbox" checked={packing.portioned ?? false} onChange={e => setPacking({ ...packing, portioned: e.target.checked })} />Расфасовано</label>
      <label className="food-check"><input type="checkbox" checked={packing.handed_over ?? false} onChange={e => setPacking({ ...packing, handed_over: e.target.checked })} />Передано переносчику</label>
    </div>
    <div className="modal-actions"><button type="button" className="button secondary" onClick={close}>Отмена</button><button className="button primary">Применить</button></div>
  </form></Modal>;
}
