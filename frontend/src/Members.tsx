import { useEffect, useState } from 'react';
import { Modal } from './Editors';
import { ParticipantProfile } from './ParticipantProfile';
import { FoodSurvey, FoodSurveyReport } from './FoodSurvey';
import { EditableGrid } from './EditableGrid';
import { ticketStatus } from './Tickets';
import type { GridColumn } from './gridModel';
import type { Envelope, Participant } from './types';
import { request } from './utils';
import './members.css';

const dutyLabels = {
  food_lead: 'Завпит',
  equipment_lead: 'Завснар',
  repair_lead: 'Реммастер',
  medic: 'Медик',
  finance: 'Финансист',
} as const;
const sectionLabels = {
  food: 'Питание, закупка и фасовка',
  equipment: 'Снаряжение и топливо',
  repair: 'Ремнабор',
  first_aid: 'Аптечка',
  distribution: 'Распределение груза',
} as const;
const ratingLabels = {
  love: 'Люблю', eat: 'Ем', dislike: 'Не очень люблю', untried: 'Не пробовал(а)', avoid: 'Не ем', allergy: 'Аллергия',
} as const;

type Duty = keyof typeof dutyLabels;
type Section = keyof typeof sectionLabels;
type Preference = { kind: 'product' | 'meal'; name: string; rating: keyof typeof ratingLabels };
type QuestionnaireParticipant = Participant & {
  preferences?: Preference[];
  preference_comment?: string;
  questionnaire_complete?: boolean;
};
type Member = { participant_id: string; role: 'organizer' | 'member'; duties: Duty[]; grants?: Section[]; permissions?: Section[]; email?: string | null };
type Roster = { members: Member[]; shared_sections: Section[] };
type AccessEnvelope = Envelope & { access: Envelope['access'] & { questionnaires_pending?: string[] } };
type Dialog = { kind: 'profile' | 'details' | 'member' | 'remove'; participantId: string } | { kind: 'shared' };
type Props = { initialReport?: boolean; onPending?: (state:boolean)=>void; data: AccessEnvelope; disabled?: boolean; onChange: (data: Envelope) => void; onLeave: () => void;
  view?: 'profiles' | 'preferences' | 'access'; onEditParticipant?: (participant: Participant) => void };

export default function Members({ data, initialReport, onPending, disabled = false, onChange, onLeave, view = 'profiles', onEditParticipant }: Props) {
  const { trip, access } = data;
  const organizer = access.role === 'organizer';
  const archived = (trip as typeof trip & { status?: string }).status === 'archived';
  const [roster, setRoster] = useState<Roster | null>(null);
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  useEffect(() => {
    let active = true;
    request<Roster>(`/trips/${trip.id}/members`).then(result => {
      if (active) { setRoster(result); setError(''); }
    }).catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [trip.id, trip.version]);

  const close = () => setDialog(null);
  const accept = (updated: Envelope) => { onChange(updated); close(); };
  const person = dialog && 'participantId' in dialog ? trip.participants.find(p => p.id === dialog.participantId) : undefined;
  const entry = person && roster?.members.find(member => member.participant_id === person.id);
  const locked = disabled || archived;
  const endpoint = `/trips/${trip.id}`;
  const [list, setList] = useState(false);
  const [report, setReport] = useState(!!initialReport);
  const [unsaved, setUnsaved] = useState(false);
  useEffect(()=>{
    onPending?.(unsaved);
    return ()=>onPending?.(false);
  },[unsaved,onPending]);
  const [selection, setSelection] = useState(access.participant_id);
  const rows = trip.participants.map((p, index) => ({
    ...p, index: index + 1, entry: roster?.members.find(member => member.participant_id === p.id),
  }));
  const selected = rows.find(row => row.id === selection);
  type RosterRow = typeof rows[number];
  const mayView = (row: RosterRow) => organizer || row.id === access.participant_id;
  const openRow = (row: RosterRow) => {
    if (view === 'profiles' && mayView(row) && !disabled) setDialog({ kind: 'details', participantId: row.id });
    if (view === 'access' && organizer && row.entry && !locked) setDialog({ kind: 'member', participantId: row.id });
  };
  const profileColumns: GridColumn<RosterRow>[] = [
    { id: 'index', label: '№', width: 52, pinned: true, computed: true, value: row => row.index },
    { id: 'name', label: 'ФИО', width: 195, pinned: true, value: row => row.name, activate: openRow },
    { id: 'birth-year', label: 'Год', width: 88, value: row => mayView(row) ? row.profile?.birth_year ?? null : null, activate: openRow },
    { id: 'phone', label: 'Телефон', width: 155, value: row => mayView(row) ? row.profile?.phone ?? null : null, activate: openRow },
    { id: 'role', label: 'Должность', width: 145, value: row => row.entry?.duties.length ? row.entry.duties.map(duty => dutyLabels[duty]).join(', ') : row.role },
    { id: 'email', label: 'Почта', width: 195, value: row => mayView(row) ? row.entry?.email ?? null : null },
    ...([['telegram', 'Telegram'], ['vk', 'ВКонтакте'], ['metro', 'Метро'], ['experience', 'Опыт']] as const)
      .map(([id, label]): GridColumn<RosterRow> => ({ id, label, width: 155, value: row => mayView(row) ? row.profile?.[id] ?? null : null, activate: openRow })),
    { id: 'contacts', label: 'Доверенные лица', width: 145, value: row => mayView(row) ? row.profile?.contacts.length ?? 0 : null, activate: openRow },
    { id: 'outbound', label: 'Туда', width: 220, value: row => mayView(row) ? ticketStatus(row, 'outbound') : null },
    { id: 'inbound', label: 'Обратно', width: 220, value: row => mayView(row) ? ticketStatus(row, 'inbound') : null },
  ];
  const accessColumns: GridColumn<RosterRow>[] = [
    { id: 'name', label: 'ФИО', width: 195, pinned: true, value: row => row.name, activate: openRow },
    { id: 'organizer', label: 'Организатор', width: 118, value: row => row.entry?.role === 'organizer', activate: openRow },
    ...(['food', 'equipment', 'repair', 'first_aid', 'distribution'] as Section[]).map((id): GridColumn<RosterRow> => ({
      id, label: sectionLabels[id], width: 140, activate: openRow,
      value: row => row.entry ? !!row.entry.permissions?.includes(id) : null,
    })),
  ];

  return <section className="panel member-access-panel">
    <div className="panel-heading">
      <div><h2>{{ profiles: 'Профили участников', preferences: 'Пищевая анкета', access: 'Права участников' }[view]}</h2></div>
      {view === 'access' && organizer && roster && <button className="button secondary" disabled={locked} onClick={() => setDialog({ kind: 'shared' })}>Доступ для группы</button>}
      {view !== 'preferences' && (view === 'profiles' || organizer) && <button className="button secondary" onClick={() => setList(!list)}>{list ? 'Таблица' : 'Список'}</button>}
    </div>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {view === 'preferences' && access.can_read_food_answers && <div className="segmented" aria-label="Вид пищевой анкеты">
      <button className={!report ? 'selected' : ''} aria-pressed={!report} onClick={() => setReport(false)}>Мои ответы</button>
      <button className={report ? 'selected' : ''} aria-pressed={report} onClick={() => {if(!unsaved || window.confirm('Открыть сводку без сохранения ответов?')) {setUnsaved(false);setReport(true);}}}>Сводка группы</button>
    </div>}
    {view !== 'preferences' && (view === 'profiles' || organizer) && !list && <>
      <EditableGrid label={view === 'profiles' ? 'Профили участников' : 'Права участников'}
        groups={[{ id: 'people', rows }]} columns={view === 'profiles' ? profileColumns : accessColumns}
        rowLabel={row => row.name} onSelectRow={setSelection} onChange={() => {}} emptyText="Участников нет." />
      <div className="toolbar">
        {view === 'profiles' && selected && selected.id === access.participant_id && onEditParticipant && <button className="button secondary"
          onClick={() => onEditParticipant(selected)}>Параметры · {selected.name}</button>}
        {selected && (view === 'profiles' ? mayView(selected) && !disabled : organizer && !!selected.entry && !locked) &&
          <button className="button secondary" onClick={() => openRow(selected)}>{view === 'profiles' ? 'Профиль' : 'Права'} · {selected.name}</button>}
        {view === 'profiles' && organizer && selected?.entry && selected.id !== access.participant_id && <button className="button secondary" disabled={locked} onClick={() => setDialog({ kind: 'member', participantId: selected.id })}>Должность</button>}
        {view === 'access' && selected && !locked && <button className="button secondary"
          onClick={() => setDialog({ kind: 'remove', participantId: selected.id })}>{selected.id === access.participant_id ? 'Выйти из похода' : 'Исключить'}</button>}
      </div>
    </>}
    {view === 'preferences' && !report && trip.participants.filter(p => p.id === access.participant_id).map(p =>
      <Questionnaire changed={setUnsaved} locked={locked} key={p.id + trip.version} person={p} version={trip.version} path={`${endpoint}/members/${p.id}/questionnaire`} close={close} accept={accept} />)}
    {(view !== 'preferences' && (list || (view === 'access' && !organizer))) && <ul className="member-access-list">
      {trip.participants.filter(p => (view !== 'access' || organizer) || p.id === access.participant_id).map((p: QuestionnaireParticipant) => {
        const linked = roster?.members.find(member => member.participant_id === p.id);
        const own = p.id === access.participant_id;
        const complete = own ? p.questionnaire_complete : !access.questionnaires_pending?.includes(p.id);
        const tags = [linked?.role === 'organizer' ? 'Организатор' : '', ...(linked?.duties.map(duty => dutyLabels[duty]) ?? [])].filter(Boolean);
        return <li key={p.id}>
          <div className="member-description"><strong>{p.name}{own && ' (вы)'}</strong>
            <span>{tags.length ? tags.join(' · ') : linked ? 'Участник' : p.role}</span>
            {(organizer || own) && <span>{complete ? 'Анкета подтверждена' : 'Анкета ожидает подтверждения'}</span>}
            {organizer && access.profiles_pending?.includes(p.id) && <span>Профиль не заполнен</span>}
          </div>
          <div className="member-actions">
            {view === 'profiles' && own && onEditParticipant && <button className="button secondary" onClick={() => onEditParticipant(p)}>Параметры</button>}
            {view === 'profiles' && (own || organizer) && <button className="button secondary" disabled={disabled}
              onClick={() => setDialog({ kind: 'details', participantId: p.id })}>{own ? 'Мой профиль' : 'Профиль'}</button>}
            {view === 'profiles' && organizer && linked && !own && <button className="button secondary" disabled={locked} onClick={() => setDialog({ kind: 'member', participantId: p.id })}>Должность</button>}
            {view === 'access' && organizer && linked && <button className="button secondary" disabled={locked} onClick={() => setDialog({ kind: 'member', participantId: p.id })}>Права</button>}
            {view === 'access' && (organizer || own) && <button className="button secondary" disabled={locked} onClick={() => setDialog({ kind: 'remove', participantId: p.id })}>{own ? 'Выйти из похода' : 'Исключить'}</button>}
          </div>
        </li>;
      })}
    </ul>}
    {view === 'preferences' && access.can_read_food_answers && report && <FoodSurveyReport participants={trip.participants} />}
    {dialog?.kind === 'profile' && person && <Questionnaire key={person.id} person={person} version={trip.version} path={`${endpoint}/members/${person.id}/questionnaire`} close={close} accept={accept} />}
    {dialog?.kind === 'details' && person && <ParticipantProfile key={person.id} person={person} tripId={trip.id} version={trip.version}
      email={entry?.email} editable={!locked && person.id === access.participant_id} close={close} onSaved={accept} />}
    {dialog?.kind === 'member' && person && entry && <MemberOptions key={person.id} person={person} entry={entry} version={trip.version} path={`${endpoint}/members/${person.id}`} close={close} accept={accept} />}
    {dialog?.kind === 'shared' && roster && <SharedOptions version={trip.version} path={`${endpoint}/member-access`} existing={roster.shared_sections} close={close} accept={accept} />}
    {dialog?.kind === 'remove' && person && <RemoveMember person={person} self={person.id === access.participant_id} version={trip.version} path={`${endpoint}/members/${person.id}/remove`} close={close} accept={accept} onLeave={onLeave} />}
  </section>;
}

type DialogProps = { version: number; path: string; close: () => void; accept: (data: Envelope) => void };

function useSave() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await task(); } catch (error) { setError(error instanceof Error ? error.message : 'Не удалось сохранить изменения'); }
    finally { setBusy(false); }
  }
  return { busy, error, save };
}

function DialogActions({ close, busy, title = 'Сохранить' }: { close: () => void; busy: boolean; title?: string }) {
  return <div className="modal-actions"><button className="button secondary" type="button" onClick={close} disabled={busy}>Отмена</button><button className="button primary" disabled={busy}>{title}</button></div>;
}

function Questionnaire({ person, path, version, accept, changed, locked }: DialogProps & { changed?:(dirty:boolean)=>void; locked?:boolean; person: QuestionnaireParticipant }) {
  const [expected] = useState(version);
  const [progress, setProgress] = useState({ answered: 0, total: 0 });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => ({
    gender: person.gender,
    base_weight_g: person.base_weight_g,
    exclusions: person.exclusions ?? [],
    preferences: person.preferences ?? [],
    preference_comment: person.preference_comment ?? '',
    food_answers: person.food_answers ?? {},
  }));
  const { busy, error, save } = useSave();
  function update(patch: Partial<typeof draft>) {
    changed?.(true);
    setDraft(current => ({ ...current, ...patch }));
  }
  const missing = progress.total - progress.answered;
  return <div className="inline-survey">
    <form onSubmit={event => {
      event.preventDefault();
      const submit = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'submit';
      if (editing || (submit && missing > 0 && !window.confirm(`Без ответа: ${missing}. Отправить анкету?`))) return;
      void save(async () => {
        const updated=await request<Envelope>(path, 'PUT', { version: expected, ...draft, questionnaire_complete: submit });
        changed?.(false);
        accept(updated);
      });
    }}>
      <fieldset className="form-fields" disabled={busy || locked}>
        <button type="button" className="button secondary" disabled={editing} onClick={()=>void save(async ()=>{
          const {details}=await request<{details:typeof draft & {version:number}}>('/account');
          if(!details.version) throw Error('Сначала сохраните данные в разделе «Мой профиль».');
          if(window.confirm('Заменить пищевые предпочтения в этой форме данными из профиля?')){
            const {food_answers,preferences,preference_comment,exclusions}=details;
            update({food_answers,preferences,preference_comment,exclusions});
          }
        })}>Загрузить из моего профиля</button>
        {!!draft.exclusions.length && <p>Исключены категории · {draft.exclusions.join(', ')}</p>}
        <FoodSurvey answers={draft.food_answers} update={food_answers => update({ food_answers })} onProgress={setProgress} onEditorActive={setEditing} />
        <Ratings draft={draft} update={update}/>
        {error && <p className="inline-error" role="alert">{error}</p>}
      </fieldset>
      <div className="modal-actions survey-actions">
        <small>Ответов {progress.answered} из {progress.total}</small>

        <button type="submit" className="button secondary" value="draft" disabled={locked || busy || editing}>Сохранить черновик</button>
        {!person.questionnaire_complete && <button type="submit" className="button primary" value="submit"
          disabled={locked || busy || editing || progress.total === 0}>Отправить</button>}
      </div>
    </form>
  </div>;
}

function selectOption<T>(values: T[], key: T, enabled: boolean) {
  return enabled ? [...values, key] : values.filter(value => value !== key);
}

function MemberOptions({ person, entry, path, version, close, accept }: DialogProps & { person: Participant; entry: Member }) {
  const [expected] = useState(version);
  const [role, setRole] = useState(entry.role);
  const [duties, setDuties] = useState(entry.duties);
  const [grants, setGrants] = useState(entry.grants ?? []);
  const { busy, error, save } = useSave();
  return <Modal title={`Права · ${person.name}`} close={() => { if (!busy) close(); }}>
    <form onSubmit={event => { event.preventDefault(); void save(async () => accept(await request<Envelope>(path, 'PUT', { version: expected, role, duties, grants }))); }}>
      <fieldset className="form-fields" disabled={busy}>
        <label>Роль<select value={role} onChange={event => setRole(event.target.value as Member['role'])}><option value="member">Участник</option><option value="organizer">Организатор</option></select></label>
        <fieldset className="member-check-group"><legend>Обязанности</legend>
          {(Object.keys(dutyLabels) as Duty[]).map(duty => <label className="member-check" key={duty}><input type="checkbox" checked={duties.includes(duty)} onChange={event => setDuties(selectOption(duties, duty, event.target.checked))} />{dutyLabels[duty]}</label>)}
        </fieldset>
        {duties.includes('medic') && !entry.duties.includes('medic') && <p>Медик получит доступ к отправленным медицинским анкетам этого похода. Открытия записываются в журнал.</p>}
        <fieldset className="member-check-group"><legend>Дополнительные права</legend>
          {(Object.keys(sectionLabels) as Section[]).map(section => <label className="member-check" key={section}><input type="checkbox" checked={grants.includes(section)} onChange={event => setGrants(selectOption(grants, section, event.target.checked))} />{sectionLabels[section]}</label>)}
        </fieldset>
        {error && <p className="inline-error" role="alert">{error}</p>}
      </fieldset>
      <DialogActions busy={busy} close={close} />
    </form>
  </Modal>;
}

function SharedOptions({ version, path, existing, close, accept }: DialogProps & { existing: Section[] }) {
  const [expected] = useState(version);
  const [sections, setSections] = useState(existing);
  const { busy, error, save } = useSave();
  return <Modal title="Доступ для группы" close={() => { if (!busy) close(); }}>
    <form onSubmit={event => { event.preventDefault(); void save(async () => accept(await request<Envelope>(path, 'PUT', { version: expected, sections }))); }}>
      <fieldset className="form-fields" disabled={busy}>
        <p>Выбранные разделы могут редактировать все участники этого похода.</p>
        {(Object.keys(sectionLabels) as Section[]).filter(section => section !== 'distribution').map(section => <label className="member-check" key={section}><input type="checkbox" checked={sections.includes(section)} onChange={event => setSections(selectOption(sections, section, event.target.checked))} />{sectionLabels[section]}</label>)}
        {error && <p className="inline-error" role="alert">{error}</p>}
      </fieldset>
      <DialogActions busy={busy} close={close} />
    </form>
  </Modal>;
}

function RemoveMember({ version, path, person, self, close, accept, onLeave }: DialogProps & { person: Participant; self: boolean; onLeave: () => void }) {
  const [expected] = useState(version);
  const [unassign, setUnassign] = useState(false);
  const { busy, error, save } = useSave();
  const title = self ? 'Выйти из похода' : `Исключить участника · ${person.name}`;
  return <Modal title={title} close={() => { if (!busy) close(); }}>
    <form onSubmit={event => {
      event.preventDefault();
      void save(async () => {
        const updated = await request<Envelope | null>(path, 'POST', { version: expected, unassign });
        if (updated) accept(updated); else { close(); onLeave(); }
      });
    }}>
      <fieldset className="form-fields" disabled={busy}>
        <p>Доступ к походу будет отозван, состав группы изменится. История действий сохранится.</p>
        <label className="member-check"><input type="checkbox" checked={unassign} onChange={event => setUnassign(event.target.checked)} />Оставить назначенный груз и задачи без исполнителя</label>
        {error && <p className="inline-error" role="alert">{error}</p>}
      </fieldset>
      <DialogActions busy={busy} close={close} title={self ? 'Выйти' : 'Исключить'} />
    </form>
  </Modal>;
}

type RatingsData = { preferences: Preference[]; preference_comment: string };
export function Ratings({draft,update}: {draft:RatingsData;update:(patch:Partial<RatingsData>)=>void}) {
  function updatePreference(index: number, patch: Partial<Preference>) {
    update({ preferences: draft.preferences.map((preference, i) => index === i ? { ...preference, ...patch } : preference) });
  }
  return <>
        <div className="member-preferences">
          <strong>Оценки продуктов и блюд</strong><p>Оценки «Не ем» и «Аллергия» исключают указанный продукт или блюдо из вашего меню.</p>
          {draft.preferences.map((preference, index) => <div className="member-preference-row" key={index}>
            <label>Тип<select value={preference.kind} onChange={event => updatePreference(index, { kind: event.target.value as Preference['kind'] })}><option value="product">Продукт</option><option value="meal">Блюдо</option></select></label>
            <label>Название<input required maxLength={120} value={preference.name} onChange={event => updatePreference(index, { name: event.target.value })} /></label>
            <label>Оценка<select value={preference.rating} onChange={event => updatePreference(index, { rating: event.target.value as Preference['rating'] })}>
              {(Object.keys(ratingLabels) as Preference['rating'][]).map(rating => <option key={rating} value={rating}>{ratingLabels[rating]}</option>)}
            </select></label>
            <button type="button" className="button secondary" onClick={() => update({ preferences: draft.preferences.filter((_, i) => i !== index) })}>Удалить</button>
          </div>)}
          <button type="button" className="button secondary" disabled={draft.preferences.length >= 100} onClick={() => update({ preferences: [...draft.preferences, { kind: 'product', name: '', rating: 'eat' }] })}>Добавить оценку</button>
        </div>
        <label>Комментарий к анкете<textarea rows={3} maxLength={1000} value={draft.preference_comment} onChange={event => update({ preference_comment: event.target.value })} /></label>
  </>;
}
