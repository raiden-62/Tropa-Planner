import { useState } from 'react';
import { Backpack, Check, CookingPot, Pencil, Package, Users } from 'lucide-react';
import { Modal } from './Editors';
import type { Cargo, Trip } from './types';
import { daysCount, getCargo, productKey, weight } from './utils';

type Props = {
  readOnly: boolean;
  trip: Trip;
  edit: (change: (trip: Trip) => void) => void;
  assign: (id: string, person: string) => void;
  toggle: (item: Cargo) => void;
};

export default function Packing({ trip, edit, assign, toggle, readOnly }: Props) {
  const [day, setDay] = useState(1);
  const [selected, setSelected] = useState<Cargo | null>(null);
  const items = getCargo(trip).filter(i => i.kind === 'food');
  const shared = items.filter(i => i.scope === 'shared');
  const activeDay = Math.min(day, daysCount(trip));
  const daily = items.filter(i => i.scope === 'meal' && i.uses?.[0].day === activeDay);
  const recipient = (i: Cargo) => <select disabled={readOnly} className="assignee-select" aria-label={`Кто несёт: ${i.name}`} value={trip.assignments[i.id] || ''} onChange={e => assign(i.id, e.target.value)}><option value="">Не назначено</option>{trip.participants.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>;
  const row = (i: Cargo, common: boolean) => <tr key={i.id}>
    <td className="name-cell"><strong className="product-name">{i.product}</strong>{common ? <details className="stock-uses"><summary>Когда и сколько выдавать · {i.uses?.length} раз</summary><ul>{i.uses?.map((use, index) => <li key={index}><span>День {use.day} · {use.kind.toLowerCase()}<small>{use.meal}</small></span><b>{weight(use.grams)}</b></li>)}</ul></details> : <span className="product-context">{i.uses?.[0].kind} · {i.uses?.[0].meal}</span>}</td>
    <td className="weight-cell">{weight(i.content_g!)}<small className="tare-note">+ {i.packaging_g} г тары</small></td>
    <td>{recipient(i)}</td>
    <td className="align-center"><input disabled={readOnly} type="checkbox" aria-label={`Упаковано: ${i.name}`} checked={i.packed} onChange={() => toggle(i)} /></td>
    <td>{!readOnly && <button className="icon-button" aria-label={`Упаковка: ${i.name}`} onClick={() => setSelected(i)}><Pencil size={15} /></button>}</td>
  </tr>;
  const table = (list: Cargo[], common: boolean) => <div className="panel table-panel"><div className="table-scroll"><table><thead><tr><th>Продукт</th><th className="align-right">Количество</th><th>Кто несёт</th><th className="align-center">Упаковано</th><th><span className="sr-only">Изменить упаковку</span></th></tr></thead><tbody>{list.map(i => row(i, common))}</tbody></table></div>{!list.length && <div className="packing-empty">{common ? 'Нет общих запасов. Выберите этот способ переноски у ингредиента в меню.' : 'Нет отдельных продуктов на этот день.'}</div>}</div>;
  return <>
    <div className="info-note packing-explanation"><Backpack size={19} /><p>Блюдо не привязано к одному рюкзаку: крупа, мясо и другие ингредиенты могут быть у разных участников. Общие запасы несут целиком и выдают из них нужное количество на каждый приём пищи.</p></div>
    <div className="section-heading"><div><h2><Package size={19} />Общие запасы на поход</h2><p>Одна упаковка продукта, один переносчик, расход на несколько приёмов пищи.</p></div><span className="count-badge">{shared.length} запасов</span></div>
    {table(shared, true)}
    <div className="section-heading"><div><h2><CookingPot size={19} />Продукты по приёмам пищи</h2><p>Каждая строка распределяется отдельно, даже если продукты относятся к одному блюду.</p></div></div>
    <div className="day-tabs" aria-label="День раскладки">{Array.from({ length: daysCount(trip) }, (_, i) => <button className={activeDay === i + 1 ? 'active' : ''} key={i} onClick={() => setDay(i + 1)}>День {i + 1}</button>)}</div>
    {table(daily, false)}
    {selected && <PackingEditor item={selected} close={() => setSelected(null)} submit={(mode, tare) => {
      edit(t => {
        if (mode !== selected.scope) {
          for (const m of t.meals) for (const i of m.ingredients) if (productKey(i.name) === productKey(selected.product!)) i.carry_mode = mode;
          const changed = getCargo(t).filter(i => i.kind === 'food' && productKey(i.product!) === productKey(selected.product!));
          for (const i of changed) t.food_packing[i.id] = { packaging_g: tare, packed: false };
        } else t.food_packing[selected.id] = { packaging_g: tare, packed: tare === selected.packaging_g && selected.packed };
      });
      setSelected(null);
    }} />}
  </>;
}

function PackingEditor({ item, close, submit }: { item: Cargo; close: () => void; submit: (mode: 'meal' | 'shared', tare: number) => void }) {
  const [mode, setMode] = useState<'meal' | 'shared'>(item.scope!);
  const [tare, setTare] = useState(item.packaging_g!);
  return <Modal title={item.product!} close={close}><form onSubmit={e => { e.preventDefault(); submit(mode, tare); }}><div className="form-fields">
    <label>Как нести<select value={mode} onChange={e => { const next = e.target.value as 'meal' | 'shared'; setMode(next); setTare(next === 'shared' ? 15 : 5); }}><option value="meal">Отдельно на каждый приём пищи</option><option value="shared">Общий запас на весь поход</option></select></label>
    <p className="form-help">При смене способа переноски будут объединены или разделены все вхождения этого продукта в меню. Их потребуется заново распределить и проверить упаковку.</p>
    <label>{mode === 'shared' ? 'Вес тары общего запаса, г' : 'Вес тары отдельной упаковки, г'}<input type="number" min={0} max={2000} step={1} required value={tare} onChange={e => setTare(Number(e.target.value))} /></label>
    <div className="coefficient-note"><span><Users size={15} />Количество продукта на группу</span><strong>{weight(item.content_g!)}</strong></div>
    <p className="form-help">Для общего запаса показывается расход по каждому приёму пищи. Вес в распределении включает продукт и тару один раз.</p>
  </div><div className="modal-actions"><button type="button" className="button secondary" onClick={close}>Отмена</button><button className="button primary"><Check size={16} />Применить</button></div></form></Modal>;
}
