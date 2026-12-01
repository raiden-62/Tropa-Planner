import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { categories, foodTags, roles, uid } from './types';
import { defaultShared } from './utils';
import type { Gear, Meal, Participant, Trip } from './types';

export function Modal({ title, children, close, wide = false }: { title: string; children: ReactNode; close: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = ref.current!; dialog.showModal(); return () => dialog.close(); }, []);
  return <dialog ref={ref} className={`modal ${wide ? 'modal-wide' : ''}`} aria-labelledby="modal-title" onCancel={e => { e.preventDefault(); close(); }}>
    <div className="modal-head"><h2 id="modal-title">{title}</h2><button type="button" className="icon-button" aria-label="Закрыть окно" onClick={close}><X size={20} /></button></div>
    {children}
  </dialog>;
}

function Actions({ close, busy, text = 'Готово' }: { close: () => void; busy?: boolean; text?: string }) {
  return <div className="modal-actions"><button className="button secondary" type="button" onClick={close} disabled={busy}>Отмена</button><button className="button primary" disabled={busy}>{busy ? 'Подождите…' : text}</button></div>;
}

export function TripEditor({ trip, close, submit, busy, error }: { trip: Trip | null; close: () => void; submit: (trip: Trip) => void; busy: boolean; error?: string }) {
  const [draft, set] = useState<Trip>(() => trip ? structuredClone(trip) : {
    schema_version: 2, id: uid(), version: 0, title: '', region: '', start_date: new Date().toISOString().slice(0, 10), end_date: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10),
    notes: '', participants: [{ id: uid(), name: 'Организатор', role: 'Организатор', base_weight_g: 6000, gender: 'unspecified', load_factor: 1, exclusions: [] }],
    meals: [], gear: [], assignments: {}, locked_ids: [], distribution_hash: null, food_packing: {},
  });
  const [validation, setValidation] = useState('');
  return <Modal title={trip ? 'Настройки похода' : 'Новый поход'} close={close}>
    <form onSubmit={e => { e.preventDefault(); const days = (Date.parse(draft.end_date) - Date.parse(draft.start_date)) / 86400000 + 1; if (days < 1 || days > 30) { setValidation('Выберите даты в пределах 1–30 дней'); return; } submit({ ...draft, meals: draft.meals.filter(m => m.day <= days) }); }}>
      <fieldset disabled={busy} className="form-fields">
        <label>Название<input autoFocus required maxLength={120} value={draft.title} onChange={e => set({ ...draft, title: e.target.value })} placeholder="Например, выходные на Ладоге" /></label>
        <label>Район похода<input maxLength={160} value={draft.region} onChange={e => set({ ...draft, region: e.target.value })} placeholder="Где будем идти" /></label>
        <div className="form-row"><label>Начало<input required type="date" value={draft.start_date} onChange={e => set({ ...draft, start_date: e.target.value })} /></label><label>Окончание<input required type="date" value={draft.end_date} onChange={e => set({ ...draft, end_date: e.target.value })} /></label></div>
        <label>Заметка<textarea rows={3} maxLength={2000} value={draft.notes} onChange={e => set({ ...draft, notes: e.target.value })} placeholder="Особенности маршрута и подготовки" /></label>
        {trip && <p className="form-help">При сокращении похода блюда за пределами новых дат будут удалены. При увеличении добавьте питание для новых дней или составьте меню заново.</p>}
        {(validation || error) && <p className="inline-error" role="alert">{validation || error}</p>}
      </fieldset><Actions close={close} busy={busy} text={trip ? 'Применить' : 'Создать поход'} />
    </form>
  </Modal>;
}

export function ParticipantEditor({ participant, close, submit, remove }: { participant: Participant | null; close: () => void; submit: (p: Participant) => void; remove: () => void }) {
  const [p, set] = useState<Participant>(() => participant ? structuredClone(participant) : { id: uid(), name: '', role: 'Участник', base_weight_g: 6000, gender: 'unspecified', load_factor: 1, exclusions: [] });
  return <Modal title={participant ? 'Участник похода' : 'Добавить участника'} close={close}>
    <form onSubmit={e => { e.preventDefault(); submit(p); }}><div className="form-fields">
      <label>Имя<input autoFocus required maxLength={80} value={p.name} onChange={e => set({ ...p, name: e.target.value })} placeholder="Как зовут участника" /></label>
      <label>Обязанность в группе<select value={p.role} onChange={e => set({ ...p, role: e.target.value as Participant['role'] })}>{roles.map(r => <option key={r}>{r}</option>)}</select></label>
      <label>Пол<select value={p.gender} onChange={e => { const gender = e.target.value as Participant['gender']; set({ ...p, gender, load_factor: gender === 'female' ? 0.7 : 1 }); }}><option value="unspecified">Не указан</option><option value="male">Мужчина</option><option value="female">Женщина</option></select></label>
      <div className="coefficient-note"><span>Коэффициент общей нагрузки</span><strong>× {p.gender === 'female' ? '0,7' : '1'}</strong></div>
      <p className="form-help">Для женщины автоматически 0,7, для остальных — 1. Порции у всех одинаковые.</p>
      <label>Личные вещи и вода, кг<input type="number" min={0} max={100} step={0.1} required value={p.base_weight_g / 1000} onChange={e => set({ ...p, base_weight_g: Math.round(Number(e.target.value) * 1000) })} /></label>
      <p className="form-help">Личный вес показан для справки и не влияет на распределение общего груза.</p>
      <div><span className="field-label">Исключить из общего меню</span><div className="choice-chips">{foodTags.map(tag => <label key={tag} className={(p.exclusions || []).includes(tag) ? 'choice selected' : 'choice'}><input type="checkbox" checked={(p.exclusions || []).includes(tag)} onChange={e => set({ ...p, exclusions: e.target.checked ? [...(p.exclusions || []), tag] : (p.exclusions || []).filter(x => x !== tag) })} />{tag}</label>)}</div></div>
      <p className="form-help">В прототипе исключения любого участника применяются ко всему общему меню.</p>
      {participant && <button type="button" className="text-button danger" onClick={remove}><Trash2 size={15} />Удалить из группы</button>}
    </div><Actions close={close} /></form>
  </Modal>;
}

export function GearEditor({ gear, close, submit, remove }: { gear: Gear | null; close: () => void; submit: (g: Gear) => void; remove: () => void }) {
  const [g, set] = useState<Gear>(() => gear ? { ...gear } : { id: uid(), name: '', category: 'Лагерь', weight_g: 500, owner: 'Общее', packed: false });
  return <Modal title={gear ? 'Изменить снаряжение' : 'Добавить вещь'} close={close}><form onSubmit={e => { e.preventDefault(); submit(g); }}><div className="form-fields">
    <label>Название<input autoFocus required maxLength={120} value={g.name} onChange={e => set({ ...g, name: e.target.value })} placeholder="Например, тент палатки" /></label>
    <div className="form-row"><label>Категория<select value={g.category} onChange={e => set({ ...g, category: e.target.value as Gear['category'] })}>{categories.map(c => <option key={c}>{c}</option>)}</select></label><label>Вес с тарой, г<input type="number" min={1} max={100000} step={1} required value={g.weight_g} onChange={e => set({ ...g, weight_g: Number(e.target.value) })} /></label></div>
    <label>Владелец<input maxLength={80} value={g.owner} onChange={e => set({ ...g, owner: e.target.value })} placeholder="Участник, клуб или общее" /></label>
    <p className="form-help">Добавляйте каждую переносимую часть отдельно. Для баллона укажите полный вес вместе с тарой.</p>
    {gear && <button type="button" className="text-button danger" onClick={remove}><Trash2 size={15} />Удалить вещь</button>}
  </div><Actions close={close} /></form></Modal>;
}

export function MealEditor({ meal, day, close, submit, remove }: { meal: Meal | null; day: number; close: () => void; submit: (m: Meal) => void; remove: () => void }) {
  const [m, set] = useState<Meal>(() => meal ? structuredClone(meal) : { id: uid(), day, kind: 'Завтрак', title: '', cooking_minutes: 10, ingredients: [{ id: uid(), name: '', grams: 80, kcal_per_100: 350, tags: [], carry_mode: 'meal' }] });
  return <Modal title={meal ? 'Изменить блюдо' : 'Добавить приём пищи'} close={close} wide><form onSubmit={e => { e.preventDefault(); submit(m); }}><div className="form-fields">
    <div className="form-row"><label>Название блюда<input autoFocus required maxLength={120} value={m.title} onChange={e => set({ ...m, title: e.target.value })} placeholder="Что будем готовить" /></label><label>Приём пищи<select value={m.kind} onChange={e => set({ ...m, kind: e.target.value as Meal['kind'] })}>{['Завтрак', 'Обед', 'Ужин', 'Перекус'].map(k => <option key={k}>{k}</option>)}</select></label></div>
    <div className="ingredient-heading"><h3>Ингредиенты на одну порцию</h3><span>День {m.day}</span></div>
    {m.ingredients.map((i, index) => <div className="ingredient-editor" key={i.id}>
      <div className="ingredient-fields"><label>Продукт<input required maxLength={80} value={i.name} onChange={e => set({ ...m, ingredients: m.ingredients.map((x, j) => j === index ? { ...x, name: e.target.value, carry_mode: defaultShared(e.target.value) ? 'shared' : 'meal' } : x) })} /></label><label>Граммы<input type="number" required min={1} max={5000} step={1} value={i.grams} onChange={e => set({ ...m, ingredients: m.ingredients.map((x, j) => j === index ? { ...x, grams: Number(e.target.value) } : x) })} /></label><label>Ккал / 100 г<input type="number" required min={0} max={1000} step={1} value={i.kcal_per_100} onChange={e => set({ ...m, ingredients: m.ingredients.map((x, j) => j === index ? { ...x, kcal_per_100: Number(e.target.value) } : x) })} /></label><button type="button" className="icon-button" disabled={m.ingredients.length === 1} aria-label={`Удалить ${i.name || 'ингредиент'}`} onClick={() => set({ ...m, ingredients: m.ingredients.filter((_, j) => j !== index) })}><X size={16} /></button></div>
      <label className="carry-mode-label">Как нести<select value={i.carry_mode} onChange={e => set({ ...m, ingredients: m.ingredients.map((x, j) => j === index ? { ...x, carry_mode: e.target.value as 'meal' | 'shared' } : x) })}><option value="meal">Отдельно на этот приём пищи</option><option value="shared">Общий запас на весь поход</option></select></label>
      <div className="small-chips"><span>Содержит:</span>{foodTags.map(tag => <label className="mini-choice" key={tag}><input type="checkbox" checked={i.tags.includes(tag)} onChange={e => set({ ...m, ingredients: m.ingredients.map((x, j) => j === index ? { ...x, tags: e.target.checked ? [...x.tags, tag] : x.tags.filter(t => t !== tag) } : x) })} />{tag}</label>)}</div>
    </div>)}
    <button type="button" className="text-button" onClick={() => set({ ...m, ingredients: [...m.ingredients, { id: uid(), name: '', grams: 50, kcal_per_100: 300, tags: [], carry_mode: 'meal' }] })}><Plus size={15} />Ещё ингредиент</button>
    <label>Приготовление, минут<input type="number" required min={0} max={180} value={m.cooking_minutes} onChange={e => set({ ...m, cooking_minutes: Number(e.target.value) })} /></label>
    <p className="form-help">В меню указаны одинаковые нормы на человека. Ингредиенты распределяются по отдельности; вес их тары задаётся во вкладке «Раскладка».</p>
    {meal && <button type="button" className="text-button danger" onClick={remove}><Trash2 size={15} />Удалить приём пищи</button>}
  </div><Actions close={close} /></form></Modal>;
}
