import { useState } from 'react';
import { Modal } from './Editors';
import { EditableGrid } from './EditableGrid';
import type { GridColumn } from './gridModel';
import type { Envelope, Participant } from './types';
import { request } from './utils';

const labels = { unknown: 'Не указано', planned: 'Планируется', bought: 'Куплен', unneeded: 'Не нужен' } as const;
type Ticket = { status: keyof typeof labels; note: string };
export type TicketPair = { outbound: Ticket; inbound: Ticket };
const empty: TicketPair = { outbound: { status: 'unknown', note: '' }, inbound: { status: 'unknown', note: '' } };
const directions = [['outbound', 'Туда'], ['inbound', 'Обратно']] as const;
export const ticketStatus = (person: Participant, direction: keyof TicketPair) => labels[person.tickets?.[direction]?.status ?? 'unknown'];

export function Tickets({ data, disabled, onChange }: { data: Envelope; disabled: boolean; onChange: (value: Envelope) => void }) {
  const [person, setPerson] = useState<Participant | null>(null);
  const [draft, setDraft] = useState<TicketPair>(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(data.access.participant_id);
  const trip = data.trip;
  const organizer = data.access.role === 'organizer';
  const roster = trip.participants.filter(row => organizer || row.id === data.access.participant_id);
  const locked = disabled || busy || trip.status === 'archived' || !!data.outings?.archived;
  const open = (row: Participant) => { if (!locked) { setError(''); setPerson(row); setDraft(row.tickets ?? empty); } };
  const columns: GridColumn<Participant>[] = [
    { id: 'name', label: 'Участник', width: 194, pinned: true, value: row => row.name, activate: open },
    ...directions.map(([id, label]): GridColumn<Participant> => ({
      id, label, width: 178, value: row => ticketStatus(row, id), tooltip: row => row.tickets?.[id]?.note ?? '', activate: open,
    })),
  ];
  const row = roster.find(item => item.id === selected) ?? roster[0];

  return <section className="panel workflow-panel">
    <h2>Билеты выезда</h2>
    <EditableGrid label="Билеты выезда" columns={columns} groups={roster.length ? [{ id: 'tickets', rows: roster }] : []}
      rowLabel={row => row.name} onSelectRow={setSelected} onChange={() => {}} emptyText="Ваше участие в этом выезде ещё не отмечено." />
    {row && <button className="button secondary" disabled={locked} onClick={() => open(row)}>Билеты · {row.name}</button>}
    {person && <Modal title={`Билеты · ${person.name}`} close={() => { if (!busy) setPerson(null); }}>
      <form onSubmit={async e => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
          onChange(await request<Envelope>(`/trips/${trip.id}/members/${person.id}/tickets`, 'PUT', { version: trip.version, tickets: draft }));
          setPerson(null);
        } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
      }}>
        <fieldset disabled={busy} className="form-fields">
          {directions.map(([id, label]) => <div key={id} className="form-row">
            <label>{label} <select value={draft[id].status} onChange={e => setDraft({ ...draft, [id]: { ...draft[id], status: e.target.value as Ticket['status'] } })}>
              {Object.entries(labels).map(([state, name]) => <option key={state} value={state}>{name}</option>)}
            </select></label>
            <label>Примечание <textarea maxLength={500} value={draft[id].note} onChange={e => setDraft({ ...draft, [id]: { ...draft[id], note: e.target.value } })} /></label>
          </div>)}
          {error && <p role="alert">{error}</p>}
        </fieldset>
        <div className="modal-actions"><button type="button" className="button secondary" disabled={busy} onClick={() => setPerson(null)}>Отмена</button>
          <button className="button primary" disabled={busy}>Сохранить</button></div>
      </form>
    </Modal>}
  </section>;
}
