import { useEffect, useState } from 'react';
import { Modal } from './Editors';
import { ParticipantProfile } from './ParticipantProfile';
import { FoodSurvey, FoodSurveyReport } from './FoodSurvey';
import { foodTags } from './types';
import type { Envelope, Participant } from './types';
import { request } from './utils';
import './members.css';

const dutyLabels = {
  food_lead: 'Завпит',
  equipment_lead: 'Завснар',
  repair_lead: 'Ремонтник',
  medic: 'Медик',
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
type Member = { participant_id: string; role: 'organizer' | 'member'; duties: Duty[]; grants?: Section[]; email?: string | null };
type Roster = { members: Member[]; shared_sections: Section[] };
type AccessEnvelope = Envelope & { access: Envelope['access'] & { questionnaires_pending?: string[] } };
type Dialog = { kind: 'profile' | 'details' | 'member' | 'remove'; participantId: string } | { kind: 'shared' };
type Props = { data: AccessEnvelope; disabled?: boolean; onChange: (data: Envelope) => void; onLeave: () => void;
  view?: 'profiles' | 'preferences' | 'access'; };

export default function Members({ data, disabled = false, onChange, onLeave, view = 'profiles' }: Props) {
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

  return <section className="panel member-access-panel">
    <div className="panel-heading">
      <div><h2>{{ profiles: 'Профили участников', preferences: 'Пищевая анкета', access: 'Права участников' }[view]}</h2></div>
      {view === 'access' && organizer && roster && <button className="button secondary" disabled={locked} onClick={() => setDialog({ kind: 'shared' })}>Доступ для группы</button>}
    </div>
    {error && <p className="inline-error" role="alert">{error}</p>}
    <ul className="member-access-list">
      {trip.participants.filter(p => view !== 'preferences' || p.id === access.participant_id).map((p: QuestionnaireParticipant) => {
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
            {view === 'profiles' && (own || organizer) && <button className="button secondary" disabled={disabled}
              onClick={() => setDialog({ kind: 'details', participantId: p.id })}>{own ? 'Мой профиль' : 'Профиль'}</button>}
            {view === 'preferences' && own && <button className="button secondary" disabled={locked} onClick={() => setDialog({ kind: 'profile', participantId: p.id })}>Моя анкета</button>}
            {view === 'access' && organizer && linked && <button className="button secondary" disabled={locked} onClick={() => setDialog({ kind: 'member', participantId: p.id })}>Права</button>}
            {view === 'access' && (organizer || own) && <button className="button secondary" disabled={locked} onClick={() => setDialog({ kind: 'remove', participantId: p.id })}>{own ? 'Выйти из похода' : 'Исключить'}</button>}
          </div>
        </li>;
      })}
    </ul>
    {view === 'preferences' && access.can_read_food_answers && <FoodSurveyReport participants={trip.participants} />}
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

function Questionnaire({ person, path, version, close, accept }: DialogProps & { person: QuestionnaireParticipant }) {
  const [expected] = useState(version);
  const [draft, setDraft] = useState(() => ({
    gender: person.gender,
    base_weight_g: person.base_weight_g,
    exclusions: person.exclusions ?? [],
    preferences: person.preferences ?? [],
    preference_comment: person.preference_comment ?? '',
    food_answers: person.food_answers ?? {},
    questionnaire_complete: person.questionnaire_complete ?? false,
  }));
  const { busy, error, save } = useSave();
  function update(patch: Partial<typeof draft>) {
    setDraft(current => ({ ...current, questionnaire_complete: false, ...patch }));
  }
  function updatePreference(index: number, patch: Partial<Preference>) {
    update({ preferences: draft.preferences.map((preference, i) => index === i ? { ...preference, ...patch } : preference) });
  }
  return <Modal title={`Анкета · ${person.name}`} wide close={() => { if (!busy) close(); }}>
    <form onSubmit={event => { event.preventDefault(); void save(async () => accept(await request<Envelope>(path, 'PUT', { version: expected, ...draft }))); }}>
      <fieldset className="form-fields" disabled={busy}>
        <div className="form-row">
          <label>Пол<select value={draft.gender} onChange={event => update({ gender: event.target.value as Participant['gender'] })}>
            <option value="unspecified">Не указан</option><option value="female">Женщина</option><option value="male">Мужчина</option>
          </select></label>
          <label>Личный вес с водой, г<input type="number" min="0" max="100000" step="1" required value={draft.base_weight_g} onChange={event => update({ base_weight_g: Number(event.target.value) })} /></label>
        </div>
        <p>Анкету видят автор и ответственный за питание после отправки. Личный вес указан для справки.</p>
        <div><strong>Исключить категории продуктов</strong><div className="choice-chips">
          {foodTags.map(tag => <label className="choice" key={tag}><input type="checkbox" checked={draft.exclusions.includes(tag)} onChange={event => update({ exclusions: event.target.checked ? [...draft.exclusions, tag] : draft.exclusions.filter(item => item !== tag) })} />{tag}</label>)}
        </div></div>
        <FoodSurvey answers={draft.food_answers} update={food_answers => update({ food_answers })} />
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
        <label className="member-check"><input type="checkbox" checked={draft.questionnaire_complete} onChange={event => update({ questionnaire_complete: event.target.checked })} />Подтверждаю, что анкета заполнена и все ограничения указаны</label>
        {error && <p className="inline-error" role="alert">{error}</p>}
      </fieldset>
      <DialogActions busy={busy} close={close} />
    </form>
  </Modal>;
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
