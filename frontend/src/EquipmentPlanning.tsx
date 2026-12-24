import { useState } from 'react';
import { Modal } from './Editors';
import { KitPartsGrid } from './KitPartsGrid';
import { categories, uid } from './types';
import type { Gear, Trip } from './types';
import { request, weight } from './utils';
import './equipment.css';

type Category = typeof categories[number];
type SetCategory = 'Лагерь' | 'Ремнабор' | 'Аптечка';
type Kind = 'generic' | 'tent' | 'stove' | 'pot' | 'fuel';
type Specs = { kind: Kind; seats?: number | null; volume_l?: number | null; connection?: string; fuel_g?: number | null; equipment_type?: string };
export type GearDetails = Specs & { source?: string; found?: boolean; offer_id?: string | null; offer_unit?: number | null; set_id?: string | null; part_name?: string | null };
export type EquipmentOffer = Specs & { id: string; owner_id: string; name: string; category: Category; quantity: number; weight_g: number | null; notes: string };
export type Part = {
  id: string; name: string; quantity: number; weight_g: number | null; found: boolean;
  unit?: string; availability?: 'all' | 'partial' | 'none' | null; sources?: string; note?: string;
  extra_sources?: string[]; section?: string; purpose?: string;
  usage?: string; instructions?: string; assembled?: boolean | null;
};
export type EquipmentSet = { id: string; name: string; category: SetCategory; carry_mode: 'whole' | 'parts'; owner: string; source: string; seats: number | null; whole_weight_g: number | null; parts: Part[]; required_parts: string[]; repair_for: string[]; confirmed: boolean };
export type EquipmentRules = { pot_l_per_person: number; require_repair: boolean; require_first_aid: boolean; tent_template: string[]; repair_template: string[]; first_aid_template: string[] };
export type FuelPlan = { mode: 'disabled' | 'menu' | 'manual'; water_l: number | null; drinks_l: number; grams_per_l: number | null; extended_g: number; reserve_factor: number; cylinder_g: number | null; cylinder_weight_g: number | null; connection: string; confirmed_full_count: number | null; source: string };
type Issue = { code: string; message: string; blocking: boolean };
export type EquipmentReport = { seats: number; required_seats: number; issues: Issue[]; fuel: {
  water_l: number | null; required_g: number | null; available_g: number | null; full_needed: number | null; additional_weight_g: number | null; source: string; issues: Issue[];
} };

const calculatedSource = 'Расчёт топлива';
const setCategories: SetCategory[] = ['Лагерь', 'Ремнабор', 'Аптечка'];
const setNames: Record<SetCategory, string> = { 'Лагерь': 'Палатка', 'Ремнабор': 'Ремонтный набор', 'Аптечка': 'Групповая аптечка' };
const kinds: Record<Kind, string> = { generic: 'Другое', tent: 'Палатка', stove: 'Горелка', pot: 'Посуда для нагрева', fuel: 'Газовый баллон' };
const initialRules: EquipmentRules = {
  pot_l_per_person: 0.5,
  require_repair: true,
  require_first_aid: true,
  tent_template: ['Тент', 'Внутренняя палатка', 'Дуги и колышки'],
  repair_template: ['Мультитул', 'Ремонтная лента', 'Запасные элементы'],
  first_aid_template: ['Перевязочные материалы', 'Перчатки', 'Пластыри'],
};
const initialFuel: FuelPlan = {
  mode: 'disabled', water_l: null, drinks_l: 0, grams_per_l: null, extended_g: 0,
  reserve_factor: 1.2, cylinder_g: null, cylinder_weight_g: null, connection: '', confirmed_full_count: null, source: '',
};
const mass = (value: number | null) => value === null ? 'Неизвестен' : weight(value);
const numeric = (value: string) => value === '' ? null : Number(value);
const labels = (value: string) => value.split('\n').map(line => line.trim()).filter(Boolean);
const countUnit = (name: string, index: number, quantity: number) => quantity > 1 ? `${name} · ${index}` : name;

function offerGear(offer: EquipmentOffer, index: number, owner: string): Gear {
  const { kind, seats, volume_l, connection, fuel_g, equipment_type } = offer;
  return {
    id: `offer_${offer.id}_${index}`, name: countUnit(offer.name, index, offer.quantity), category: offer.category,
    weight_g: offer.weight_g, owner, packed: false,
    equipment: { kind, seats, volume_l, connection, fuel_g, equipment_type, source: 'Предложение участника', offer_id: offer.id, offer_unit: index, found: true },
  };
}

function setRows(group: EquipmentSet, previous: Gear[]): Gear[] {
  const details: GearDetails = { kind: 'generic', source: group.source, set_id: group.id, found: group.parts.length > 0 && group.parts.every(part => part.found) };
  const base = { category: group.category, owner: group.owner, packed: false };
  let units: Gear[];
  if (group.carry_mode === 'whole') {
    let whole = group.whole_weight_g;
    if (whole === null && group.parts.length && group.parts.every(part => part.weight_g !== null)) {
      const subtotal = group.parts.reduce((sum, part) => sum + (part.weight_g ?? 0) * part.quantity, 0);
      whole = subtotal <= 100000 ? subtotal : null;
    }
    units = [{ ...base, id: `set_${group.id}`, name: group.name, weight_g: whole, equipment: details }];
  } else {
    units = group.parts.flatMap(part => Array.from({ length: part.quantity }, (_, index) => ({
      ...base, id: `set_${group.id}_${part.id}_${index + 1}`, name: `${group.name} · ${countUnit(part.name, index + 1, part.quantity)}`,
      weight_g: part.weight_g, equipment: { ...details, part_name: part.name, found: part.found },
    })));
  }
  return units.map(unit => {
    const old = previous.find(row => row.id === unit.id);
    const unchanged = old?.name === unit.name && old.weight_g === unit.weight_g && old.equipment?.found === unit.equipment?.found;
    return old ? { ...unit, packed: unchanged && old.packed,
      holder: old.returned_on ? unit.owner : old.holder, returned_on: old.returned_on } : unit;
  });
}

function SpecFields({ value, change }: { value: Specs; change: (value: Specs) => void }) {
  return <>
    <label>Назначение<select value={value.kind} onChange={event => change({ kind: event.target.value as Kind, equipment_type: value.equipment_type })}>
      {Object.entries(kinds).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select></label>
    {value.kind === 'tent' && <NumberField label="Спальных мест" value={value.seats ?? null} step={1} min={1} max={40} change={seats => change({ ...value, seats })} />}
    {value.kind === 'pot' && <NumberField label="Полезный объём, л" value={value.volume_l ?? null} min={0.01} max={200} change={volume_l => change({ ...value, volume_l })} />}
    {(value.kind === 'stove' || value.kind === 'fuel') && <label>Тип соединения<input placeholder="Например, резьбовое EN 417" maxLength={80} value={value.connection || ''} onChange={event => change({ ...value, connection: event.target.value })} /></label>}
    {value.kind === 'fuel' && <NumberField label="Остаток газа, г" value={value.fuel_g ?? null} min={0} max={10000} change={fuel_g => change({ ...value, fuel_g })} />}
    <label>Тип снаряжения для связи с ремнабором<input maxLength={65} value={value.equipment_type || ''} onChange={event => change({ ...value, equipment_type: event.target.value })} /></label>
  </>;
}

function NumberField({ label, value, change, min, max, step = 'any', required = false }: { label: string; value: number | null; change: (value: number | null) => void; min: number; max: number; step?: number | 'any'; required?: boolean }) {
  return <label>{label}<input type="number" value={value ?? ''} min={min} max={max} step={step} required={required} onChange={event => change(numeric(event.target.value))} /></label>;
}

function Controls({ close, submit = 'Применить' }: { close: () => void; submit?: string }) {
  return <div className="modal-actions"><button type="button" className="button secondary" onClick={close}>Отмена</button><button type="submit" className="button primary">{submit}</button></div>;
}

function OfferEditor({ offer, trip, canManageGear, close, save }: { offer: EquipmentOffer; trip: Trip; canManageGear: boolean; close: () => void; save: (offer: EquipmentOffer) => void }) {
  const [draft, setDraft] = useState(offer);
  const [error, setError] = useState('');
  const minQuantity = Math.max(1, ...trip.gear.filter(item => item.equipment?.offer_id === draft.id).map(item => item.equipment?.offer_unit ?? 0));
  return <Modal title="Предложение снаряжения" close={close} wide><form onSubmit={event => {
    event.preventDefault();
    if (draft.weight_g !== null && draft.fuel_g != null && draft.fuel_g >= draft.weight_g) { setError('Масса газа должна быть меньше массы баллона с тарой.'); return; }
    save({ ...draft, name: draft.name.trim() });
  }}><div className="form-fields">
    <label>Название<input autoFocus required maxLength={95} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
    {canManageGear && <label>Владелец<select value={draft.owner_id} onChange={event => setDraft({ ...draft, owner_id: event.target.value })}>
      {trip.participants.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
    </select></label>}
    <div className="form-row"><label>Категория<select value={draft.category} onChange={event => setDraft({ ...draft, category: event.target.value as Category })}>{categories.map(category => <option key={category}>{category}</option>)}</select></label>
      <NumberField label="Количество" value={draft.quantity} min={minQuantity} max={100} step={1} required change={quantity => setDraft({ ...draft, quantity: quantity ?? 1 })} />
    </div>
    <NumberField label="Масса одного экземпляра, г" value={draft.weight_g} min={1} max={100000} step={1} change={weight_g => setDraft({ ...draft, weight_g })} />
    <SpecFields value={draft} change={specs => setDraft({ ...draft, seats: null, volume_l: null, connection: '', fuel_g: null, ...specs })} />
    <label>Примечание<textarea maxLength={500} value={draft.notes} onChange={event => setDraft({ ...draft, notes: event.target.value })} /></label>
    {error && <p className="error-banner" role="alert">{error}</p>}
  </div><Controls close={close} /></form></Modal>;
}

function GearDetailsEditor({ gear, close, save }: { gear: Gear; close: () => void; save: (details: GearDetails) => void }) {
  const [draft, setDraft] = useState<GearDetails>(gear.equipment ?? { kind: 'generic', found: true });
  const [error, setError] = useState('');
  return <Modal title={`Характеристики · ${gear.name}`} close={close}><form onSubmit={event => {
    event.preventDefault();
    if (gear.weight_g !== null && draft.fuel_g != null && draft.fuel_g >= gear.weight_g) { setError('Масса газа должна быть меньше массы баллона с тарой.'); return; }
    save(draft);
  }}><div className="form-fields">
    <SpecFields value={draft} change={specs => setDraft({ ...draft, seats: null, volume_l: null, connection: '', fuel_g: null, ...specs })} />
    <label>Источник получения<input maxLength={120} value={draft.source || ''} onChange={event => setDraft({ ...draft, source: event.target.value })} /></label>
    <label className="equipment-check"><input type="checkbox" checked={draft.found !== false} onChange={event => setDraft({ ...draft, found: event.target.checked })} />Вещь найдена</label>
    {error && <p className="error-banner" role="alert">{error}</p>}
  </div><Controls close={close} /></form></Modal>;
}

function SetEditor({ group, canConfirm, limit, close, save }: { group: EquipmentSet; canConfirm: boolean; limit: number; close: () => void; save: (group: EquipmentSet) => void }) {
  const [draft, setDraft] = useState(group);
  const [error, setError] = useState('');
  const change = (patch: Partial<EquipmentSet>) => setDraft(current => ({ ...current, ...patch, confirmed: false }));
  const updatePart = (id: string, patch: Partial<Part>) => change({ parts: draft.parts.map(part => part.id === id ? { ...part, ...patch } : part) });
  return <Modal title="Состав комплекта" close={close} wide><form onSubmit={event => {
    event.preventDefault();
    if (draft.name.trim().length === 0 || draft.parts.some(part => !part.name.trim())) { setError('Заполните названия комплекта и частей.'); return; }
    if (draft.required_parts.some(part => part.length > 65) || draft.repair_for.some(part => part.length > 65)) { setError('Названия в списках должны содержать не более 65 символов.'); return; }
    if (draft.required_parts.length > 40 || draft.repair_for.length > 30) { setError('Допустимо до 40 обязательных частей и до 30 типов снаряжения.'); return; }
    if (draft.parts.reduce((sum, part) => sum + part.quantity, 0) > 100 || setRows(draft, []).length > limit) { setError('Слишком много переносимых частей для одного комплекта или для плана похода.'); return; }
    save({ ...draft, name: draft.name.trim(), parts: draft.parts.map(part => ({ ...part, name: part.name.trim() })) });
  }}><div className="form-fields">
    <label>Название<input autoFocus required maxLength={50} value={draft.name} onChange={event => change({ name: event.target.value })} /></label>
    <div className="form-row">
      <label>Владелец<input maxLength={80} value={draft.owner} onChange={event => change({ owner: event.target.value })} /></label>
      <label>Источник получения<input maxLength={120} value={draft.source} onChange={event => change({ source: event.target.value })} /></label>
    </div>
    <label>Способ переноски<select value={draft.carry_mode} onChange={event => change({ carry_mode: event.target.value as EquipmentSet['carry_mode'] })}><option value="parts">Распределить по частям</option><option value="whole">Нести одним комплектом</option></select></label>
    {draft.category === 'Лагерь' && <NumberField label="Спальных мест" value={draft.seats} min={1} max={40} step={1} change={seats => change({ seats })} />}
    {draft.carry_mode === 'whole' && <NumberField label="Измеренная масса целого комплекта, г" value={draft.whole_weight_g} min={1} max={100000} step={1} change={whole_weight_g => change({ whole_weight_g })} />}
    {draft.carry_mode === 'whole' && <p className="form-help">Если общая масса не указана, суммируются записанные массы частей. В распределение попадёт одна строка.</p>}
    <ListField label="Обязательные части, по одной в строке" value={draft.required_parts} change={required_parts => change({ required_parts })} />
    {draft.category === 'Ремнабор' && <ListField label="Типы обслуживаемого снаряжения, по одному в строке" value={draft.repair_for} change={repair_for => change({ repair_for })} />}
    <div className="equipment-parts">
      {draft.parts.map(part => <div key={part.id} className="ingredient-editor equipment-part">
        <label>Часть<input required maxLength={65} value={part.name} onChange={event => updatePart(part.id, { name: event.target.value })} /></label>
        <div className="form-row"><NumberField label="Количество" value={part.quantity} min={1} max={20} step={1} required change={quantity => updatePart(part.id, { quantity: quantity ?? 1 })} />
          <NumberField label="Масса одной части, г" value={part.weight_g} min={1} max={100000} step={1} change={weight_g => updatePart(part.id, { weight_g })} /></div>
        {draft.category !== 'Лагерь' && <div className="form-row">
          <label>Единица<input maxLength={30} value={part.unit ?? ''} onChange={e => updatePart(part.id, { unit: e.target.value })} /></label>
          <label>Источники<input maxLength={500} value={part.sources ?? ''} onChange={e => updatePart(part.id, { sources: e.target.value })} /></label>
          <label>Примечание<input maxLength={500} value={part.note ?? ''} onChange={e => updatePart(part.id, { note: e.target.value })} /></label>
        </div>}
        {draft.category === 'Аптечка' && <div className="form-row">
          <label>Применение<textarea maxLength={500} value={part.usage ?? ''} onChange={e => updatePart(part.id, { usage: e.target.value })} /></label>
          <label>Дозировка из карточки<textarea maxLength={500} value={part.instructions ?? ''} onChange={e => updatePart(part.id, { instructions: e.target.value })} /></label>
          <label className="equipment-check"><input type="checkbox" checked={part.assembled ?? false} onChange={e => updatePart(part.id, { assembled: e.target.checked })} />Собрано</label>
        </div>}
        <div className="equipment-actions">{draft.category === 'Лагерь'
          ? <label className="equipment-check"><input type="checkbox" checked={part.found} onChange={event => updatePart(part.id, { found: event.target.checked })} />Найдено</label>
          : <label>Наличие <select value={part.availability ?? (part.found ? 'all' : '')} onChange={e => {
            const availability = (e.target.value || null) as Part['availability'];
            updatePart(part.id, { availability, found: availability === 'all' });
          }}>
            <option value="">Не указано</option><option value="all">Есть всё</option><option value="partial">Есть частично</option><option value="none">Нет</option>
          </select></label>}
          <button type="button" className="text-button danger" onClick={() => change({ parts: draft.parts.filter(row => row.id !== part.id) })}>Удалить часть</button></div>
      </div>)}
    </div>
    <button type="button" className="button secondary" disabled={draft.parts.length >= 40} onClick={() => change({ parts: [...draft.parts, { id: uid(), name: '', weight_g: null, quantity: 1, found: false }] })}>Добавить часть</button>
    {draft.category !== 'Лагерь' && canConfirm && <label className="equipment-check"><input type="checkbox" checked={draft.confirmed} onChange={event => setDraft({ ...draft, confirmed: event.target.checked })} />Подтверждаю состав набора</label>}
    {error && <p className="error-banner" role="alert">{error}</p>}
  </div><Controls close={close} /></form></Modal>;
}

function ListField({ label, value, change }: { label: string; value: string[]; change: (value: string[]) => void }) {
  const [text, setText] = useState(value.join('\n'));
  return <label>{label}<textarea rows={3} value={text} onChange={event => { setText(event.target.value); change(labels(event.target.value)); }} /></label>;
}

function RulesEditor({ rules, close, save }: { rules: EquipmentRules; close: () => void; save: (rules: EquipmentRules) => void }) {
  const [draft, setDraft] = useState(rules);
  const [error, setError] = useState('');
  return <Modal title="Правила комплектации" close={close}><form onSubmit={event => {
    event.preventDefault();
    if ([draft.tent_template, draft.repair_template, draft.first_aid_template].some(template => template.length > 40 || template.some(part => part.length > 65))) {
      setError('Шаблон допускает до 40 частей, название до 65 символов.'); return;
    }
    save(draft);
  }}><div className="form-fields">
    <NumberField label="Объём посуды на человека, л" value={draft.pot_l_per_person} min={0} max={5} required change={pot_l_per_person => setDraft({ ...draft, pot_l_per_person: pot_l_per_person ?? 0 })} />
    <label className="equipment-check"><input type="checkbox" checked={draft.require_repair} onChange={event => setDraft({ ...draft, require_repair: event.target.checked })} />Проверять наличие ремнабора</label>
    <label className="equipment-check"><input type="checkbox" checked={draft.require_first_aid} onChange={event => setDraft({ ...draft, require_first_aid: event.target.checked })} />Проверять наличие аптечки</label>
    <ListField label="Шаблон палатки" value={draft.tent_template} change={tent_template => setDraft({ ...draft, tent_template })} />
    <ListField label="Шаблон ремнабора" value={draft.repair_template} change={repair_template => setDraft({ ...draft, repair_template })} />
    <ListField label="Шаблон аптечки" value={draft.first_aid_template} change={first_aid_template => setDraft({ ...draft, first_aid_template })} />
    <p className="form-help">Шаблоны применяются к новым комплектам. Состав уже добавленных комплектов меняется отдельно.</p>
    {error && <p className="error-banner" role="alert">{error}</p>}
  </div><Controls close={close} /></form></Modal>;
}

function FuelEditor({ fuel, close, save }: { fuel: FuelPlan; close: () => void; save: (fuel: FuelPlan) => void }) {
  const [draft, setDraft] = useState(fuel);
  const [error, setError] = useState('');
  const set = (patch: Partial<FuelPlan>) => setDraft(current => ({ ...current, ...patch }));
  return <Modal title="Исходные данные для топлива" close={close} wide><form onSubmit={event => {
    event.preventDefault();
    if (draft.cylinder_g !== null && draft.cylinder_weight_g !== null && draft.cylinder_g >= draft.cylinder_weight_g) { setError('Полная масса баллона должна включать газ и тару.'); return; }
    save(draft);
  }}><div className="form-fields">
    <label>Источник объёма воды<select value={draft.mode} onChange={event => set({ mode: event.target.value as FuelPlan['mode'] })}>
      <option value="disabled">Расчёт выключен</option><option value="menu">Объём из горячих блюд</option><option value="manual">Ввести объём вручную</option>
    </select></label>
    {draft.mode !== 'disabled' && <>
      <div className="form-row">
        {draft.mode === 'manual' && <NumberField label="Вода для блюд за поход, л" value={draft.water_l} min={0} max={100000} change={water_l => set({ water_l })} />}
        <NumberField label="Вода для напитков за поход, л" value={draft.drinks_l} min={0} max={10000} change={drinks_l => set({ drinks_l: drinks_l ?? 0 })} />
      </div>
      <div className="form-row"><NumberField label="Расход газа на литр, г" value={draft.grams_per_l} min={0.01} max={1000} change={grams_per_l => set({ grams_per_l })} />
        <NumberField label="Дополнительный газ на готовку, г" value={draft.extended_g} min={0} max={100000} change={extended_g => set({ extended_g: extended_g ?? 0 })} /></div>
      <NumberField label="Коэффициент запаса" value={draft.reserve_factor} min={1} max={5} required change={reserve_factor => set({ reserve_factor: reserve_factor ?? 1 })} />
      <div className="form-row"><NumberField label="Газ в полном баллоне, г" value={draft.cylinder_g} min={0.01} max={10000} change={cylinder_g => set({ cylinder_g })} />
        <NumberField label="Полный вес баллона с тарой, г" value={draft.cylinder_weight_g} min={1} max={100000} step={1} change={cylinder_weight_g => set({ cylinder_weight_g })} /></div>
      <label>Тип соединения полного баллона<input placeholder="Должен совпадать с горелкой" maxLength={80} value={draft.connection} onChange={event => set({ connection: event.target.value })} /></label>
      <NumberField label="Подтверждённое число новых баллонов (при ручном выборе)" value={draft.confirmed_full_count} min={0} max={100} step={1} change={confirmed_full_count => set({ confirmed_full_count })} />
      <label>Источник нормы расхода<input maxLength={200} value={draft.source} onChange={event => set({ source: event.target.value })} placeholder="Задано пользователем" /></label>
    </>}
    {error && <p className="error-banner" role="alert">{error}</p>}
  </div><Controls close={close} /></form></Modal>;
}

type Props = {
  trip: Trip; report?: EquipmentReport; edit: (change: (trip: Trip) => void, affectsBalance?: boolean) => void;
  participantId?: string; canOffer: boolean; canManageGear: boolean; canManageRepair: boolean; canManageFirstAid: boolean; canConfirm: boolean;
  kitCategory?: 'Ремнабор' | 'Аптечка';
  onEditorActive?: (active: boolean) => void;
  editGrid?: Props['edit'];
};
type Panel = 'offers' | 'sets' | 'fuel' | 'check';
type Editor = { kind: 'offer'; value: EquipmentOffer } | { kind: 'set'; value: EquipmentSet } | { kind: 'details'; value: Gear } | { kind: 'rules' } | { kind: 'fuel' };

export default function EquipmentPlanning({ trip, report, edit, participantId, canOffer, canManageGear, canManageRepair, canManageFirstAid, canConfirm, kitCategory, onEditorActive, editGrid }: Props) {
  const [panel, setPanel] = useState<Panel>(kitCategory ? 'sets' : 'check');
  const [editor, setEditor] = useState<Editor>();
  const [preview, setPreview] = useState<{ report: EquipmentReport; fuel_units: Gear[] | null; source: Trip }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const activePreview = preview?.source === trip ? preview : undefined;
  const displayedReport = activePreview?.report ?? report;
  const offers = trip.equipment_offers ?? [];
  const groups = trip.equipment_sets ?? [];
  const rules = trip.equipment_rules ?? initialRules;
  const fuel = trip.fuel_plan ?? initialFuel;
  const canEditOffer = (offer: EquipmentOffer) => canManageGear || (canOffer && participantId === offer.owner_id);
  const canEditCategory = (category: Category) => category === 'Ремнабор' ? canManageRepair : category === 'Аптечка' ? canManageFirstAid : canManageGear;
  const selectedOf = (offer: EquipmentOffer) => trip.gear.filter(item => item.equipment?.offer_id === offer.id);
  const exit = () => setEditor(undefined);

  function addSet(category: SetCategory) {
    const parts = category === 'Лагерь' ? rules.tent_template : category === 'Ремнабор' ? rules.repair_template : rules.first_aid_template;
    setEditor({ kind: 'set', value: {
      id: uid(), name: setNames[category], category, carry_mode: 'parts', owner: 'Общее', source: '', seats: null, whole_weight_g: null,
      parts: parts.map(name => ({ id: uid(), name, quantity: 1, weight_g: null, found: false })), required_parts: parts, repair_for: [], confirmed: false,
    } });
  }

  function saveSet(group: EquipmentSet, save = edit) {
    save(draft => {
      const existing = (draft.equipment_sets ?? []).find(row => row.id === group.id);
      draft.equipment_sets = existing ? (draft.equipment_sets ?? []).map(row => row.id === group.id ? group : row) : [...(draft.equipment_sets ?? []), group];
      const next = setRows(group, draft.gear);
      const nextIds = new Set(next.map(row => row.id));
      for (const old of draft.gear.filter(row => row.equipment?.set_id === group.id && !nextIds.has(row.id))) {
        delete draft.assignments[`gear_${old.id}`];
        draft.locked_ids = draft.locked_ids.filter(id => id !== `gear_${old.id}`);
      }
      draft.gear = [...draft.gear.filter(row => row.equipment?.set_id !== group.id), ...next];
    });
    exit();
  }

  function applyKitParts(group: EquipmentSet, parts: Part[]) {
    if (!canEditCategory(group.category)) return;
    const updated = { ...group, parts, confirmed: false };
    const outside = trip.gear.filter(row => row.equipment?.set_id !== group.id).length;
    if (parts.reduce((sum, part) => sum + part.quantity, 0) > 100 || setRows(updated, []).length + outside > 500) {
      throw new Error('Слишком много переносимых частей для комплекта или для плана похода.');
    }
    saveSet(updated, editGrid);
  }

  function clearUnits(draft: Trip, filter: (row: Gear) => boolean) {
    const removed = new Set(draft.gear.filter(filter).map(row => `gear_${row.id}`));
    draft.gear = draft.gear.filter(row => !filter(row));
    draft.locked_ids = draft.locked_ids.filter(id => !removed.has(id));
    for (const id of removed) delete draft.assignments[id];
  }

  async function calculate() {
    setError(''); setBusy(true);
    try {
      const draft = structuredClone(trip);
      for (const person of draft.participants) delete person.exclusions_hidden;
      const value = await request<{ report: EquipmentReport; fuel_units: Gear[] | null }>(`/trips/${trip.id}/equipment/preview`, 'POST', draft);
      setPreview({ ...value, source: trip });
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Не удалось рассчитать комплектацию.'); }
    finally { setBusy(false); }
  }

  return <section className="equipment-planning">
    {!kitCategory && <><div className="section-heading"><div><h2>Комплектация</h2><p>Проверьте, что группе хватит снаряжения для выбранного меню и ночёвок.</p></div></div>
    <div className="segmented equipment-tabs" aria-label="Разделы комплектации">
      {([['check', 'Проверка'], ['offers', 'Имущество группы'], ['sets', 'Палатки и наборы'], ['fuel', 'Топливо']] as const).map(([id, label]) =>
        <button key={id} className={panel === id ? 'selected' : ''} aria-pressed={panel === id} onClick={() => setPanel(id)}>{label}</button>)}
    </div></>}
    {panel === 'check' && <section className="panel equipment-panel">
      <div className="equipment-actions"><h3>Проверка снаряжения</h3>{canManageGear && <><button className="button secondary" onClick={() => setEditor({ kind: 'rules' })}>Правила и шаблоны</button><button className="button secondary" onClick={() => { void calculate(); }} disabled={busy}>Проверить черновик</button></>}</div>
      {displayedReport && <><p>Подтверждённые места для сна · {displayedReport.seats} из {displayedReport.required_seats}</p>
        <Issues issues={displayedReport.issues} /></>}
      <h3>Характеристики отдельных вещей</h3>
      <ul className="equipment-rows">{trip.gear.filter(item => !item.equipment?.set_id && item.equipment?.source !== calculatedSource).map(item =>
        <li key={item.id}><div><strong>{item.name}</strong><span>{item.equipment?.found === false ? 'Нужно найти' : 'Найдено'} · {item.equipment?.source || 'Источник не указан'} · {kinds[item.equipment?.kind ?? 'generic']}</span></div>
          {canEditCategory(item.category) && <button className="button secondary" onClick={() => setEditor({ kind: 'details', value: item })}>Характеристики</button>}
        </li>)}</ul>
    </section>}
    {panel === 'offers' && <section className="panel equipment-panel">
      <div className="equipment-actions"><h3>Вещи, доступные группе</h3>{(canOffer || canManageGear) && (participantId || trip.participants[0]) && <button className="button primary" disabled={offers.length >= 500} onClick={() => setEditor({ kind: 'offer', value: {
        id: uid(), owner_id: participantId ?? trip.participants[0].id, name: '', category: 'Другое', kind: 'generic', quantity: 1, weight_g: null, notes: '',
      } })}>Предложить вещь</button>}</div>
      <p>Владелец может предложить вещь. Переносчик назначается отдельно после включения в план.</p>
      {!offers.length && <p>Пока предложений нет.</p>}
      <ul className="equipment-rows">{offers.map(offer => {
        const selected = selectedOf(offer);
        const owner = trip.participants.find(person => person.id === offer.owner_id)?.name ?? offer.owner_id;
        const next = Array.from({ length: offer.quantity }, (_, index) => index + 1).find(index => !selected.some(item => item.equipment?.offer_unit === index));
        return <li key={offer.id}><div><strong>{offer.name}</strong><span>{owner} · {offer.category} · {mass(offer.weight_g)} за шт. · в плане {selected.length} из {offer.quantity}</span>{offer.notes && <span>{offer.notes}</span>}</div>
          <div className="equipment-actions">
            {canEditOffer(offer) && <button className="button secondary" onClick={() => setEditor({ kind: 'offer', value: offer })}>Изменить</button>}
            {canEditOffer(offer) && !selected.length && <button className="button secondary" onClick={() => edit(draft => { draft.equipment_offers = (draft.equipment_offers ?? []).filter(row => row.id !== offer.id); }, false)}>Удалить</button>}
            {canManageGear && next && canEditCategory(offer.category) && <button className="button secondary" disabled={trip.gear.length >= 500} onClick={() => edit(draft => { draft.gear.push(offerGear(offer, next, owner)); })}>Включить экземпляр</button>}
            {canManageGear && selected.length > 0 && canEditCategory(offer.category) && <button className="button secondary" onClick={() => {
              if (window.confirm('Убрать выбранные экземпляры и их назначения из плана?')) edit(draft => clearUnits(draft, row => row.equipment?.offer_id === offer.id));
            }}>Убрать из плана</button>}
          </div>
        </li>;
      })}</ul>
    </section>}
    {panel === 'sets' && <section className="panel equipment-panel">
      <div className="equipment-actions"><h3>{kitCategory ?? 'Палатки, ремнаборы и аптечки'}</h3>{setCategories.filter(category => (!kitCategory || category === kitCategory) && canEditCategory(category)).map(category =>
        <button className="button secondary" key={category} disabled={groups.length >= 80} onClick={() => addSet(category)}>Добавить · {category === 'Лагерь' ? 'Палатка' : category}</button>)}</div>
      {kitCategory && trip.gear.filter(g=>g.category===kitCategory && !g.equipment?.set_id).map(g=>
        <div className="equipment-actions" key={g.id}>
          <div><strong>{g.name}</strong> · {weight(g.weight_g)} · {trip.participants.find(p=>p.id===trip.assignments['gear_'+g.id])?.name ?? 'Без назначения'}
          <p>В общем грузе одной позицией. Состав не расписан.</p></div>
          {canEditCategory(g.category) && <button className="button secondary" onClick={()=>setEditor({kind:'details',value:g})}>Характеристики</button>}
        </div>)}
      {!groups.some(group => !kitCategory || group.category === kitCategory) && <p>{kitCategory ? 'Комплектов с перечнем содержимого пока нет.' : 'Комплекты пока отсутствуют.'}</p>}
      {kitCategory ? groups.filter(group => group.category === kitCategory).map(group => <section key={group.id} className="workflow-panel">
        <div className="equipment-actions"><h3>{group.name}</h3>
          {canEditCategory(group.category) && <button className="button secondary" onClick={() => setEditor({ kind: 'set', value: group })}>Параметры комплекта</button>}
        </div>
        <KitPartsGrid group={group} editable={canEditCategory(group.category)} update={parts => applyKitParts(group, parts)}
          onEditorActive={onEditorActive} />
      </section>) : <ul className="equipment-rows">{groups.map(group => <li key={group.id}>
        <div><strong>{group.name}</strong><span>{group.carry_mode === 'whole' ? 'Несём целиком' : 'Несём по частям'} · {group.parts.reduce((count, part) => count + part.quantity, 0)} частей · {group.category === 'Лагерь' ? `${group.seats ?? '?'} мест` : group.confirmed ? 'Состав подтверждён' : 'Нужно подтверждение'}</span>
          <span>{group.parts.map(part => `${part.name}${part.quantity > 1 ? ` × ${part.quantity}` : ''}${part.availability === 'partial' ? ' (есть частично)' : !part.found ? ' (нужно найти)' : ''}`).join(', ') || 'Состав пока не указан'}</span></div>
        {(canEditCategory(group.category) || canConfirm) && <div className="equipment-actions"><button className="button secondary" onClick={() => setEditor({ kind: 'set', value: group })}>Состав</button>
          {canEditCategory(group.category) && <button className="button secondary" onClick={() => {
            if (window.confirm('Удалить комплект, его части и назначения переносчиков?')) edit(draft => {
              draft.equipment_sets = (draft.equipment_sets ?? []).filter(row => row.id !== group.id); clearUnits(draft, row => row.equipment?.set_id === group.id);
            });
          }}>Удалить</button>}</div>}
      </li>)}</ul>}
    </section>}
    {panel === 'fuel' && <section className="panel equipment-panel">
      <div className="equipment-actions"><h3>Расчёт топлива</h3>{canManageGear && <><button className="button secondary" onClick={() => setEditor({ kind: 'fuel' })}>Исходные данные</button><button className="button secondary" disabled={busy || fuel.mode === 'disabled'} onClick={() => { void calculate(); }}>Рассчитать</button></>}</div>
      {fuel.mode === 'disabled' ? <p>Расчёт выключен. Для оценки выберите источник объёма воды и задайте исходные нормы.</p> : <>
        <p>Вода {fuel.mode === 'manual' ? 'введена вручную' : 'по горячим блюдам'} · норма {fuel.grams_per_l ?? 'не указана'} г/л · запас × {fuel.reserve_factor} · источник: {fuel.source || 'задано пользователем'}</p>
        {displayedReport && <><div className="equipment-results">
          <div>Нагрев<strong>{displayedReport.fuel.water_l ?? '—'} л</strong></div><div>Потребность<strong>{displayedReport.fuel.required_g ?? '—'} г</strong></div>
          <div>Есть газа<strong>{displayedReport.fuel.available_g ?? '—'} г</strong></div><div>Новых баллонов<strong>{displayedReport.fuel.full_needed ?? '—'}</strong></div>
          <div>Новые баллоны с тарой<strong>{displayedReport.fuel.additional_weight_g ?? '—'} г</strong></div>
        </div><Issues issues={displayedReport.fuel.issues} /></>}
        {canManageGear && activePreview?.fuel_units && <button className="button primary" onClick={() => {
          const next = activePreview.fuel_units ?? [];
          const previous = trip.gear.filter(row => row.equipment?.source === calculatedSource);
          if (previous.some(row => trip.assignments[`gear_${row.id}`]) && !window.confirm('Заменить расчётные баллоны и сбросить их назначения?')) return;
          edit(draft => { clearUnits(draft, row => row.equipment?.source === calculatedSource); draft.gear.push(...next); }); setPreview(undefined);
        }}>Применить к снаряжению</button>}
      </>}
    </section>}
    {error && <p className="error-banner" role="alert">{error}</p>}
    {editor?.kind === 'offer' && <OfferEditor offer={editor.value} trip={trip} canManageGear={canManageGear} close={exit} save={offer => {
      edit(draft => {
        const rows = draft.equipment_offers ?? [];
        draft.equipment_offers = rows.some(row => row.id === offer.id) ? rows.map(row => row.id === offer.id ? offer : row) : [...rows, offer];
      }, false); exit();
    }} />}
    {editor?.kind === 'details' && <GearDetailsEditor gear={editor.value} close={exit} save={equipment => {
      const id = editor.value.id;
      edit(draft => { draft.gear = draft.gear.map(row => row.id === id ? { ...row, equipment, packed: equipment.found !== false && row.packed } : row); }); exit();
    }} />}
    {editor?.kind === 'set' && <SetEditor group={editor.value} canConfirm={canConfirm} limit={500 - trip.gear.filter(row => row.equipment?.set_id !== editor.value.id).length} close={exit} save={saveSet} />}
    {editor?.kind === 'rules' && <RulesEditor rules={rules} close={exit} save={equipment_rules => { edit(draft => { draft.equipment_rules = equipment_rules; }, false); exit(); }} />}
    {editor?.kind === 'fuel' && <FuelEditor fuel={fuel} close={exit} save={fuel_plan => {
      edit(draft => {
        draft.fuel_plan = fuel_plan;
        if (fuel_plan.mode === 'disabled') clearUnits(draft, row => row.equipment?.source === calculatedSource);
      }); exit();
    }} />}
  </section>;
}

function Issues({ issues }: { issues: Issue[] }) {
  if (!issues.length) return <p>Замечаний нет.</p>;
  return <ul className="equipment-issues">{issues.map((issue, index) => <li key={`${issue.code}-${index}`}><strong>{issue.blocking ? 'Нужно проверить' : 'Предупреждение'}</strong> · {issue.message}</li>)}</ul>;
}
