import { useState } from 'react';
import { Modal } from './Editors';
import { EditableGrid } from './EditableGrid';
import type { GridColumn } from './gridModel';
import type { Envelope, Participant } from './types';
import { request } from './utils';

type Ticket = { status: 'unknown' | 'planned' | 'bought' | 'unneeded'; note: string; carriage?: string; seat?: string };
export type TicketPair = { outbound: Ticket; inbound: Ticket };
const empty: TicketPair = { outbound: { status: 'unknown', note: '' }, inbound: { status: 'unknown', note: '' } };
const directions = [['outbound', 'Туда'], ['inbound', 'Обратно']] as const;
export const ticketStatus = (person: Participant, direction: keyof TicketPair) => {
  const ticket = person.tickets?.[direction];
  if (ticket?.status !== 'bought') return 'Не куплено';
  return ticket.carriage && ticket.seat ? `Вагон ${ticket.carriage} · место ${ticket.seat}` : 'Уточните вагон и место';
};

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
  const open = (row: Participant) => { if (!locked && row.id === data.access.participant_id) { setError(''); setPerson(row); setDraft(row.tickets ?? empty); } };
  const columns: GridColumn<Participant>[] = [
    { id: 'name', label: 'Участник', width: 194, pinned: true, value: row => row.name, activate: open },
    ...directions.map(([id, label]): GridColumn<Participant> => ({
      id, label, width: 230, value: row => ticketStatus(row, id), tooltip: row => row.tickets?.[id]?.note ?? '', activate: open,
    })),
  ];
  const row = roster.find(item => item.id === selected) ?? roster[0];

  return <section className="panel workflow-panel">
    <h2>Билеты выезда</h2>
    <EditableGrid label="Билеты выезда" columns={columns} groups={roster.length ? [{ id: 'tickets', rows: roster }] : []}
      rowLabel={row => row.name} onSelectRow={setSelected} onChange={() => {}} emptyText="Ваше участие в этом выезде ещё не отмечено." />
    {row && <button className="button secondary" disabled={locked || row.id !== data.access.participant_id} onClick={() => open(row)}>Билеты · {row.name}</button>}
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
          {directions.map(([id, label]) => {
            const ticket = draft[id];
            const update = (patch: Partial<Ticket>) => setDraft({...draft, [id]: {...ticket, ...patch}});
            return <div key={id} className="form-fields">
              <label>{label}<select value={ticket.status === 'bought' ? 'bought' : 'unknown'}
                onChange={e => update({ status: e.target.value === 'bought' ? 'bought' : 'unknown' })}>
                <option value="unknown">Не куплено</option><option value="bought">Куплено</option>
              </select></label>
              {ticket.status === 'bought' && <div className="form-row">
                {(['carriage','seat'] as const).map(field => <label key={field}>{field === 'carriage' ? 'Вагон' : 'Место'}
                  <input required inputMode="numeric" pattern="0*[1-9][0-9]*" title="Введите положительный номер" maxLength={3}
                    value={ticket[field] ?? ''} onChange={e => update({[field]: e.target.value})} />
                </label>)}
              </div>}
              {ticket.note && <small>{ticket.note}</small>}
            </div>;
          })}
          {error && <p role="alert">{error}</p>}
        </fieldset>
        <div className="modal-actions"><button type="button" className="button secondary" disabled={busy} onClick={() => setPerson(null)}>Отмена</button>
          <button className="button primary" disabled={busy}>Сохранить</button></div>
      </form>
    </Modal>}
  </section>;
}
