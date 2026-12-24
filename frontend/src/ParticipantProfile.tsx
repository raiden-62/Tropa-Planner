import { useState } from 'react';
import { Modal } from './Editors';
import type { Envelope, Participant } from './types';
import { request } from './utils';

export type Profile = {
  first_name: string; last_name: string; patronymic: string; birth_date: string | null; birth_year: number | null;
  phone: string; telegram: string; vk: string; metro: string; experience: string;
  contacts: { name: string; phone: string }[];
};
export const empty: Profile = {
  first_name: '', last_name: '', patronymic: '', birth_date: null, birth_year: null, phone: '', telegram: '', vk: '', metro: '', experience: '', contacts: [],
};
const fields = [
  ['last_name', 'Фамилия', 50], ['first_name', 'Имя', 50], ['patronymic', 'Отчество', 50],
  ['phone', 'Телефон', 60], ['telegram', 'Telegram', 120], ['vk', 'ВКонтакте', 120], ['metro', 'Станция метро', 120],
] as const;

export function ParticipantProfile({ person, tripId, version, email, editable, onSaved, close }: {
  person: Pick<Participant, 'id' | 'name' | 'profile'>; tripId: string; version: number; email?: string | null; editable: boolean;
  onSaved: (result: Envelope) => void; close: () => void;
}) {
  const [profile, setProfile] = useState<Profile>(person.profile ?? empty);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  return <Modal title={`Профиль · ${person.name}`} close={() => { if (!busy) close(); }}>
    <form onSubmit={async e => {
      e.preventDefault();
      if (!editable) return;
      setBusy(true);
      setError('');
      try {
        onSaved(await request<Envelope>(`/trips/${tripId}/members/${person.id}/profile`, 'PUT', { version, profile }));
      } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
    }}>
      <fieldset className="form-fields" disabled={busy}>
        {editable && <button type="button" className="button secondary" onClick={async ()=>{
          setBusy(true);setError('');
          try {
            const saved=await request<Partial<Profile>>('/profile');
            if(!Object.keys(saved).length){setError('Сначала заполните данные в разделе «Мой профиль».');return;}
            if(window.confirm('Заменить контактные данные в этой форме данными из профиля?'))setProfile({...empty,...saved});
          } catch(e){setError((e as Error).message)} finally{setBusy(false)}
        }}>Загрузить из моего профиля</button>}
        <ContactFields profile={profile} setProfile={setProfile} email={email} editable={editable}/>
        {error && <p role="alert">{error}</p>}
      </fieldset>
      <div className="modal-actions"><button type="button" className="button secondary" disabled={busy} onClick={close}>Закрыть</button>
        {editable && <button className="button primary" disabled={busy}>Сохранить</button>}</div>
    </form>
  </Modal>;
}

export function ContactFields({profile,setProfile,email,editable}: {
  profile:Profile; setProfile:(value:Profile)=>void; email?:string|null; editable:boolean;
}) {
  return <>
        {email && <label>Почта аккаунта <input type="email" value={email} readOnly /></label>}
        {fields.map(([key, label, limit]) => <label key={key}>{label} <input maxLength={limit} value={profile[key]}
          type={key === 'phone' ? 'tel' : 'text'} readOnly={!editable} onChange={e => setProfile({ ...profile, [key]: e.target.value })} /></label>)}
        <div className="form-row">
          <label>Дата рождения <input type="date" value={profile.birth_date ?? ''} readOnly={!editable}
            onChange={e => setProfile({ ...profile, birth_date: e.target.value || null, birth_year: e.target.value ? Number(e.target.value.slice(0, 4)) : profile.birth_year })} /></label>
          <label>Год рождения <input type="number" min={1900} max={new Date().getFullYear()} value={profile.birth_year ?? ''} readOnly={!editable || !!profile.birth_date}
            onChange={e => setProfile({ ...profile, birth_year: e.target.value ? Number(e.target.value) : null })} /></label>
        </div>
        <label>Туристский опыт <textarea maxLength={2000} value={profile.experience} readOnly={!editable}
          onChange={e => setProfile({ ...profile, experience: e.target.value })} /></label>
        <h3>Доверенные контакты</h3>
        {profile.contacts.map((contact, index) => <div className="form-row" key={index}>
          <label>Имя <input maxLength={100} value={contact.name} readOnly={!editable}
            onChange={e => setProfile({ ...profile, contacts: profile.contacts.map((row, i) => i === index ? { ...row, name: e.target.value } : row) })} /></label>
          <label>Телефон <input type="tel" maxLength={60} value={contact.phone} readOnly={!editable}
            onChange={e => setProfile({ ...profile, contacts: profile.contacts.map((row, i) => i === index ? { ...row, phone: e.target.value } : row) })} /></label>
          {editable && <button className="button secondary" type="button" onClick={() => setProfile({
            ...profile, contacts: profile.contacts.filter((_, i) => index !== i),
          })}>Убрать контакт</button>}
        </div>)}
        {editable && <button className="button secondary" type="button" disabled={profile.contacts.length >= 6} onClick={() => setProfile({
          ...profile, contacts: [...profile.contacts, { name: '', phone: '' }],
        })}>Добавить контакт</button>}
  </>;
}
