import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Trash2, X } from 'lucide-react';
import { foodTags, roles, uid } from './types';
import type { Gear, HotMeals, Participant, Season, Trip } from './types';
import { resizeMenu } from './foodPeriod';
import { daysCount, getCargo, weight } from './utils';

export function Modal({ title, children, close, wide = false }: { title: string; children: ReactNode; close: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={ref} className={`modal ${wide ? 'modal-wide' : ''}`} aria-labelledby={titleId} onCancel={e => { e.preventDefault(); close(); }}>
    <div className="modal-head"><h2 id={titleId}>{title}</h2><button type="button" className="icon-button" aria-label="Закрыть окно" onClick={close}><X size={20} /></button></div>
    {children}
  </dialog>;
}

function Actions({ close, busy, text = 'Готово' }: { close: () => void; busy?: boolean; text?: string }) {
  return <div className="modal-actions"><button className="button secondary" type="button" onClick={close} disabled={busy}>Отмена</button><button className="button primary" disabled={busy}>{busy ? 'Подождите…' : text}</button></div>;
}

function summerEnd(start: string) {
  return start ? new Date(Date.parse(start) + 2 * 86400000).toISOString().slice(0, 10) : '';
}

export function TripEditor({ trip, close, submit, busy, error }: { trip: Trip | null; close: () => void; submit: (trip: Trip, base?: boolean) => void; busy: boolean; error?: string }) {
  const [baseTrip, setBaseTrip] = useState(!trip);
  const today = new Date().toISOString().slice(0, 10);
  const year = Number(today.slice(0, 4)) + (today.slice(5) > '08-29' ? 1 : 0);
  const start = today.slice(5) >= '06-01' && today.slice(5) <= '08-29' ? today : year + '-07-16';
  const [draft, set] = useState<Trip>(() => trip ? structuredClone(trip) : {
    schema_version: 2, id: uid(), version: 0, title: 'Летний поход · 3 дня', region: '',
    start_date:start, end_date:summerEnd(start), season:'summer', overnights:2, hot_meals:'breakfast_dinner',
    notes: '', participants: [{ id: uid(), name: 'Организатор', role: 'Организатор', base_weight_g: 6000, gender: 'unspecified', load_factor: 1, exclusions: [] }],
    meals: [], gear: [], assignments: {}, locked_ids: [], distribution_hash: null, food_packing: {},
  });
  const [validation, setValidation] = useState('');
  const other = useRef<Trip | null>(null);
  function chooseTemplate(base: boolean) {
    if (base === baseTrip) return;
    const next = other.current ?? {...draft, title:'', region:'', start_date:today, end_date:summerEnd(today),
      season: 'unspecified' as const, overnights:null, hot_meals:'all' as const, conditions:'', notes:'', route_url:null};
    other.current = draft;
    set(next);
    setBaseTrip(base);
    setValidation('');
  }
  const [shiftStages, setShiftStages] = useState(true);
  return <Modal title={trip ? 'Настройки похода' : 'Новый поход'} close={close}>
    <form onSubmit={e => {
      e.preventDefault();
      const days = (Date.parse(draft.end_date) - Date.parse(draft.start_date)) / 86400000 + 1;
      if (days < 1 || days > 30) { setValidation('Выберите даты в пределах 1–30 дней'); return; }
      if (draft.overnights != null && draft.overnights >= days) { setValidation('Число ночёвок должно быть меньше длительности похода'); return; }
      if (draft.route_url && !/^https?:\/\//i.test(draft.route_url)) { setValidation('Укажите ссылку, начинающуюся с http:// или https://'); return; }
      const resized = resizeMenu(draft, days);
      if (trip && days !== daysCount(trip)) {
        const mass = (plan: Trip) => weight(getCargo(plan).filter(row => row.kind === 'food').reduce((total, row) => total + (row.weight_g ?? 0), 0));
        if (!window.confirm(`Вес еды: ${mass(trip)} → ${mass(resized)}. Дни вне периода останутся в резерве. Применить даты?`)) return;
      }
      if (trip && resized.itinerary && shiftStages && trip.start_date !== resized.start_date) {
        const offset = Date.parse(resized.start_date) - Date.parse(trip.start_date);
        const shift = (value: string | null) => value ? new Date(Date.parse(value) + offset).toISOString().slice(0, 10) : null;
        resized.itinerary.stages = resized.itinerary.stages.map(stage => ({
          ...stage, start_date: shift(stage.start_date), end_date: shift(stage.end_date),
        }));
      }
      submit(resized, baseTrip);
    }}>
      <fieldset disabled={busy} className="form-fields">
        {!trip && <>
          <div className="segmented" aria-label="Способ создания">
            {[true,false].map(base => <button key={String(base)} type="button" aria-pressed={base === baseTrip}
              className={base === baseTrip ? 'selected' : ''} onClick={() => chooseTemplate(base)}>
              {base ? 'По шаблону' : 'С нуля'}</button>)}
          </div>
          <p className="form-help">{baseTrip
            ? 'Лето · 3 дня · 7 человек. Уже есть меню, палатки, кухня, аптечка, ремнабор и распределение груза. Всё можно изменить после создания.'
            : 'Начните с названия и дат. Участников, снаряжение и меню можно добавить позже.'}</p>
        </>}
        <label>Название<input autoFocus required maxLength={120} value={draft.title} onChange={e => set({ ...draft, title: e.target.value })} placeholder="Например, летний поход" /></label>
        <label>Район похода<input maxLength={160} value={draft.region} onChange={e => set({ ...draft, region: e.target.value })} placeholder="Где будем идти" /></label>
        <div className="form-row"><label>Начало<input required type="date" value={draft.start_date} onChange={e => set({ ...draft, start_date: e.target.value, end_date: baseTrip ? summerEnd(e.target.value) : draft.end_date })} /></label><label>Окончание<input readOnly={baseTrip} required type="date" value={draft.end_date} onChange={e => set({ ...draft, end_date: e.target.value })} /></label></div>
        {trip && draft.start_date !== trip.start_date && <label className="choice"><input type="checkbox" checked={shiftStages} onChange={e => setShiftStages(e.target.checked)} />Сдвинуть даты этапов вместе с меню</label>}
        <details open={!!trip}><summary style={{cursor:'pointer', fontWeight:600}}>Условия, маршрут и заметки</summary>
        <div className="form-fields">
        <div className="form-row">
          <label>Ночёвки<input readOnly={baseTrip} type="number" min={0} max={29} step={1} placeholder="По длительности похода" value={draft.overnights ?? ''} onChange={e => set({ ...draft, overnights: e.target.value === '' ? null : Number(e.target.value) })} /></label>
          <label>Сезон<select disabled={baseTrip} value={draft.season ?? 'unspecified'} onChange={e => set({ ...draft, season: e.target.value as Season })}><option value="unspecified">Не указан</option><option value="spring">Весна</option><option value="summer">Лето</option><option value="autumn">Осень</option><option value="winter">Зима</option></select></label>
        </div>
        <label>Горячее питание<select disabled={baseTrip} value={draft.hot_meals ?? 'all'} onChange={e => set({ ...draft, hot_meals: e.target.value as HotMeals })}><option value="all">Любые приёмы пищи</option><option value="breakfast_dinner">Завтрак и ужин</option><option value="none">Без приготовления</option></select></label>
        <label>Ожидаемые условия<textarea rows={2} maxLength={1000} value={draft.conditions ?? ''} onChange={e => set({ ...draft, conditions: e.target.value })} /></label>
        <label>Ссылка на маршрут<input type="url" maxLength={2083} value={draft.route_url ?? ''} onChange={e => set({ ...draft, route_url: e.target.value || null })} /></label>
        <label>Заметка<textarea rows={3} maxLength={2000} value={draft.notes} onChange={e => set({ ...draft, notes: e.target.value })} placeholder="Особенности маршрута и подготовки" /></label>
        <label>Смещение от UTC, минут<input type="number" min={-720} max={840} value={draft.utc_offset_minutes ?? 180}
          onChange={e => set({ ...draft, utc_offset_minutes: Number(e.target.value) })} /></label>
        </div></details>
        {trip && <p className="form-help">При сокращении периода меню и связанные назначения остаются в резерве. При расширении прежние дни восстанавливаются.</p>}
        {(validation || error) && <p className="inline-error" role="alert">{validation || error}</p>}
      </fieldset><Actions close={close} busy={busy} text={trip ? 'Применить' : 'Создать поход'} />
    </form>
  </Modal>;
}

export function ParticipantEditor({ participant, carryCategories, close, submit }: { participant: Participant | null; carryCategories: NonNullable<Trip['carry_categories']>; close: () => void; submit: (p: Participant) => void }) {
  const [p, set] = useState<Participant>(() => participant ? structuredClone(participant) : { id: uid(), name: '', role: 'Участник', base_weight_g: 6000, gender: 'unspecified', load_factor: carryCategories[0].factor, load_category: carryCategories[0].id, exclusions: [] });
  return <Modal title={participant ? 'Участник похода' : 'Добавить участника'} close={close}>
    <form onSubmit={e => { e.preventDefault(); submit(p); }}><div className="form-fields">
      <label>Имя<input autoFocus required maxLength={80} value={p.name} onChange={e => set({ ...p, name: e.target.value })} placeholder="Как зовут участника" /></label>
      <label>Обязанность в группе<select value={p.role} onChange={e => set({ ...p, role: e.target.value as Participant['role'] })}>{roles.map(r => <option key={r}>{r}</option>)}</select></label>
      <label>Пол<select value={p.gender} onChange={e => set({ ...p, gender: e.target.value as Participant['gender'] })}><option value="unspecified">Не указан</option><option value="male">Мужчина</option><option value="female">Женщина</option></select></label>
      <label>Категория переноски<select value={p.load_category ?? carryCategories[0].id} onChange={e => set({ ...p, load_category: e.target.value })}>
        {carryCategories.map(category => <option key={category.id} value={category.id}>{category.name} · × {category.factor.toLocaleString('ru-RU')}</option>)}
      </select></label>
      <label>Личные вещи и вода, кг<input type="number" min={0} max={100} step={0.1} required value={p.base_weight_g / 1000} onChange={e => set({ ...p, base_weight_g: Math.round(Number(e.target.value) * 1000) })} /></label>
      <p className="form-help">Личный вес показан для справки и не влияет на распределение общего груза.</p>
      <div><span className="field-label">Исключить из общего меню</span><div className="choice-chips">{foodTags.map(tag => <label key={tag} className={(p.exclusions || []).includes(tag) ? 'choice selected' : 'choice'}><input type="checkbox" checked={(p.exclusions || []).includes(tag)} onChange={e => set({ ...p, exclusions: e.target.checked ? [...(p.exclusions || []), tag] : (p.exclusions || []).filter(x => x !== tag) })} />{tag}</label>)}</div></div>
      <p className="form-help">Исключения учитываются для блюд, которые ест этот участник.</p>
    </div><Actions close={close} /></form>
  </Modal>;
}

export function GearEditor({ gear, allowedCategories, close, submit, remove, trackingOnly = false }: {
  gear: Gear | null; allowedCategories: readonly Gear['category'][]; close: () => void; submit: (g: Gear) => void; remove: () => void; trackingOnly?: boolean;
}) {
  const [g, set] = useState<Gear>(() => gear ? { ...gear } : { id: uid(), name: '', category: allowedCategories[0] ?? 'Другое', weight_g: null, owner: 'Общее', packed: false });
  return <Modal title={trackingOnly ? `Держатель · ${g.name}` : gear ? 'Изменить снаряжение' : 'Добавить вещь'} close={close}><form onSubmit={e => { e.preventDefault(); submit(g); }}><div className="form-fields">
    {!trackingOnly && <>
    <label>Название<input autoFocus required maxLength={120} value={g.name} onChange={e => set({ ...g, name: e.target.value })} placeholder="Например, тент палатки" /></label>
    <label>Описание<textarea maxLength={1000} value={g.description ?? ''} onChange={e => set({ ...g, description: e.target.value })} /></label>
    <div className="form-row"><label>Категория<select value={g.category} onChange={e => set({ ...g, category: e.target.value as Gear['category'] })}>{allowedCategories.map(c => <option key={c}>{c}</option>)}</select></label><label>Вес с тарой, г<input type="number" min={1} max={100000} step={1} placeholder="Неизвестно" value={g.weight_g ?? ''} onChange={e => set({ ...g, weight_g: e.target.value === '' ? null : Number(e.target.value) })} /></label></div>
    <label>Коэффициент веса<input type="number" min={0.001} max={10} step="any" placeholder="1" value={g.weight_factor ?? ''}
      onChange={e => set({ ...g, weight_factor: e.target.value ? e.target.valueAsNumber : undefined })} /></label>
    <label>Владелец<input maxLength={80} value={g.owner} onChange={e => set({ ...g, owner: e.target.value })} placeholder="Участник, клуб или общее" /></label>
    </>}
    <label>У кого сейчас<input maxLength={80} value={g.returned_on ? g.owner : g.holder ?? ''} readOnly={!!g.returned_on} onChange={e => set({ ...g, holder: e.target.value })} /></label>
    <label>Дата возврата<input type="date" value={g.returned_on ?? ''} onChange={e => set({ ...g, returned_on: e.target.value || null, holder: e.target.value ? g.owner : g.holder })} /></label>
    {!trackingOnly && <><label className="choice"><input type="checkbox" checked={g.in_reserve ?? false} onChange={e => {
      set({ ...g, in_reserve: e.target.checked, packed: e.target.checked ? false : g.packed });
    }} />В резерве</label>
    <p className="form-help">Добавляйте каждую переносимую часть отдельно. Для баллона укажите полный вес вместе с тарой.</p>
    {gear && <button type="button" className="text-button danger" onClick={remove}><Trash2 size={15} />Удалить вещь</button>}</>}
  </div><Actions close={close} /></form></Modal>;
}
