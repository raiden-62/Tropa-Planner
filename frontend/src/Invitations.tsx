import { useEffect, useState } from 'react';
import { Modal } from './Editors';
import type { Envelope, Trip } from './types';
import { request } from './utils';

type Invite = { id: string; participant_id: string | null; created_at: string; email: string | null; status: 'active' | 'used' | 'revoked' | 'declined' };
type InviteList = { invitations: Invite[]; linked_participant_ids: string[] };

export function Invitations({ trip, disabled }: { trip: Trip; disabled: boolean }) {
  const [data, setData] = useState<InviteList>({ invitations: [], linked_participant_ids: [] });
  const [participantId, setParticipantId] = useState<string | null>(null);
  const free = trip.participants.filter(p => !data.linked_participant_ids.includes(p.id));
  const [email, setEmail] = useState('');
  const [recipient, setRecipient] = useState<string | null>(null);
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const load = async () => setData(await request<InviteList>(`/trips/${trip.id}/invitations`));
  useEffect(() => { void load().catch(e => setError(e.message)).finally(() => setLoading(false)); }, [trip.id]);
  async function act(task: () => Promise<void>) {
    setBusy(true); setError('');
    try { await task(); } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось выполнить действие'); } finally { setBusy(false); }
  }
  return <section className="panel workflow-panel"><form onSubmit={e => { e.preventDefault(); if (disabled) return; void act(async () => {
    const created = await request<Invite & { token: string }>(`/trips/${trip.id}/invitations`, 'POST', { participant_id: participantId === '+' ? null : participantId || null, email: email.trim() || null });
    setRecipient(created.email);
    setLink(`${window.location.origin}/#invite=${created.token}`); setCopied(false); await load();
  }); }}><fieldset className="form-fields" disabled={busy || loading || disabled}>
    {!loading && free.length > 0 && <p className="form-help">В плане есть свободные места ({free.length}). Выберите место, чтобы сохранить груз и поручения. После вступления назначьте должность в составе группы.</p>}
    <label>Кого приглашаем<select required value={participantId ?? (free.length ? '' : '+')} onChange={e => { setParticipantId(e.target.value); setLink(''); setCopied(false); }}>
      {free.length > 0 && <option value="" disabled>Выберите место или добавьте человека</option>}
      {free.map(p => <option key={p.id} value={p.id}>{p.name} — занять место</option>)}
      <option value="+">Добавить нового участника · станет {trip.participants.length + 1} чел.</option></select></label>
    <label>Почта приглашённого (необязательно)<input type="email" maxLength={254} value={email} onChange={e => { setEmail(e.target.value); setLink(''); setCopied(false); }} /></label>
    <p className="form-help">Ссылка без срока действия. Её можно использовать один раз или отозвать. Приглашённый сможет просматривать и скачивать план.</p>
    <button className="button primary" type="submit">Создать ссылку</button>
    {link && recipient && <a className="button secondary" href={`mailto:${encodeURIComponent(recipient).replace('%40', '@')}?subject=${encodeURIComponent(`Приглашение в поход «${trip.title}»`)}&body=${encodeURIComponent(link)}`}>Открыть письмо</a>}
    {link && <><label>Ссылка-приглашение<input readOnly value={link} onFocus={e => e.target.select()} /></label><button className="button secondary" type="button" onClick={() => { void navigator.clipboard.writeText(link).then(() => setCopied(true)).catch(() => setError('Выделите и скопируйте ссылку вручную')); }}>{copied ? 'Скопировано' : 'Копировать ссылку'}</button><p className="form-help">Скопируйте ссылку сейчас: после закрытия окна она больше не отображается.</p></>}
  </fieldset></form>
    {loading && <p className="modal-intro">Загружаем приглашения…</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    <div className="invitation-list">{data.invitations.map(i => <div key={i.id}>
      <span>{trip.participants.find(p => p.id === i.participant_id)?.name || i.email || 'Новый участник'}
        {i.email && i.participant_id && <small>{i.email}</small>}
        <small>{new Date(i.created_at).toLocaleString('ru-RU')} · {{ active: 'Ожидает ответа', used: 'Иду', revoked: 'Отозвано', declined: 'Не иду' }[i.status]}</small></span>
      {(i.status === 'revoked' || i.status === 'declined') && <button className="button secondary" disabled={busy || disabled}
        onClick={() => { setParticipantId(i.participant_id && !data.linked_participant_ids.includes(i.participant_id) ? i.participant_id : '+'); setEmail(i.email ?? ''); setLink(''); }}>Заполнить повторно</button>}
      {i.status === 'active' && <button className="button secondary" disabled={busy || disabled} onClick={() => { void act(async () => {
        await request(`/trips/${trip.id}/invitations/${i.id}`, 'DELETE'); setLink(''); await load();
      }); }}>Отозвать</button>}
    </div>)}</div>
  </section>;
}

type Preview = { title: string; already_joined: boolean; declined: boolean; start_date: string; end_date: string; notes: string };

export function JoinInvitation({ token, close, joined, beforeAccept }: { token: string; close: () => void; joined: (data: Envelope) => void; beforeAccept: () => boolean }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { let active = true; request<Preview>('/invitations/preview', 'POST', { token }).then(data => { if (active) setPreview(data); }).catch(e => { if (active) setError(e.message); }); return () => { active = false; }; }, [token]);
  return <Modal title="Приглашение в поход" close={() => { if (!busy) close(); }}>
    <p className="modal-intro">{preview ? `«${preview.title}» · ${preview.start_date} — ${preview.end_date}` : error ? 'Не удалось открыть приглашение.' : 'Проверяем приглашение…'}</p>
    {preview?.notes && <p>{preview.notes}</p>}
    {preview?.declined && <p role="status">Приглашение отклонено.</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    <div className="modal-actions"><button className="button secondary" disabled={busy} onClick={close}>Закрыть</button>
    {preview && !preview.already_joined && !preview.declined && <button className="button secondary" disabled={busy} onClick={async () => {
      setBusy(true); setError('');
      try { await request('/invitations/decline', 'POST', { token }); setPreview({ ...preview, declined: true }); }
      catch (e) { setError((e as Error).message); }
      finally { setBusy(false); }
    }}>Не иду</button>}
    <button className="button primary" disabled={busy || !preview || preview.declined} onClick={async () => {
      if (!beforeAccept()) return;
      setBusy(true); setError(''); try { joined(await request<Envelope>('/invitations/accept', 'POST', { token })); } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось присоединиться'); } finally { setBusy(false); }
    }}>{busy ? 'Подождите…' : preview?.already_joined ? 'Открыть поход' : 'Иду'}</button></div>
  </Modal>;
}
