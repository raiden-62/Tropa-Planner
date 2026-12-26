import { OutingForm, OutingRoster } from './Outings';
import { ItineraryEditor } from './Itinerary';
import { Expenses } from './Expenses';
import { CarryCategories } from './CarryCategories';
import { AccountProfile } from './AccountProfile';
import { Medical } from './Medical';
import { Todos } from './Todos';
import { PersonalKit } from './PersonalKit';
import { TripTemplate } from './TripTemplate';
import { TripCalendar } from './TripCalendar';
import { Tickets } from './Tickets';
import { PreparationSummary } from './PreparationSummary';
import { GearWorkspace } from './GearWorkspace';
import { applyGearChanges, generatedGear } from './gearGridModel';
import { GridConflictDialog } from './GridConflictDialog';
import { rebaseGearEdits, reverseGearEdits, trackGearEdits } from './gearConflict';
import type { GearConflict, GearDraft } from './gearConflict';
import type { CellEdit } from './gridModel';
import { useEffect, useEffectEvent, useState } from 'react';
import { ArrowDownToLine, Backpack, Check, ChevronRight, CircleCheck, CookingPot, LockKeyhole, Mountain, Plus, RefreshCw, Scale, Settings2, Tent, UnlockKeyhole, X } from 'lucide-react';
import { FieldBook, TripBriefing } from './FieldBook';
import { sectionLabel, WorkspaceNavigation } from './WorkspaceNavigation';
import type { LucideIcon } from 'lucide-react';
import { GearEditor, ParticipantEditor, TripEditor } from './Editors';
import { categories, defaultCarryCategories } from './types';
import EquipmentPlanning from './EquipmentPlanning';
import FoodPlanning from './FoodPlanning';
import Members from './Members';
import LoadBreakdown from './LoadBreakdown';
import PlanOptions from './PlanOptions';
import MealProposal from './MealProposal';
import { PersonalTasks, TripHistory, TripReadiness } from './PlannerWorkflow';
import TripExports from './TripExports';
import AccountGate, { Reauthenticate } from './Auth';
import { Invitations, JoinInvitation } from './Invitations';
import type { AccountSession, Cargo, Envelope, Gear, Participant, Permission, Trip, TripBrief, View } from './types';
import { APIError, balanceKey, dateRange, daysCount, gearWeight, getCargo, menuWarnings, request, setCSRF, weight } from './utils';

function EditButton({ allowed, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { allowed: boolean }) {
  return allowed ? <button {...props} /> : null;
}

const gearPermission = (category: Gear['category']): Permission =>
  category === 'Ремнабор' ? 'repair' : category === 'Аптечка' ? 'first_aid' : 'equipment';
function Empty({ icon: Icon, title, text, action }: { icon: LucideIcon; title: string; text: string; action?: React.ReactNode }) {
  return <div className="empty"><span className="empty-icon"><Icon size={28} strokeWidth={1.4} /></span><h3>{title}</h3><p>{text}</p>{action}</div>;
}
export default function App() {
  return <AccountGate>{(session, signedOut) => <Workspace session={session} signedOut={signedOut} />}</AccountGate>;
}

function Workspace({ session, signedOut }: { session: AccountSession; signedOut: () => void }) {
  const [data, setData] = useState<Envelope | null>(null);
  const [trips, setTrips] = useState<TripBrief[]>([]);
  const [view, setView] = useState<View>('overview');
  const [viewFilter, setViewFilter] = useState('');
  const [participantTab, setParticipantTab] = useState<'roster' | 'tickets' | 'invites'>('roster');
  const [settingsTab, setSettingsTab] = useState<'trip' | 'access' | 'templates'>('trip');
  const [dirty, setDirty] = useState(false);
  const [sectionPending, setSectionPending] = useState(false);
  const [gridDraft, setGridDraft] = useState<GearDraft | null>(null);
  const [autoGridSave, setAutoGridSave] = useState(false);
  const [gridInputActive, setGridInputActive] = useState(false);
  const [gridUndo, setGridUndo] = useState<{
    before: Envelope; after: Envelope; wasDirty: boolean; previousDraft: GearDraft | null; previousAuto: boolean; reverse: CellEdit[];
  } | null>(null);
  const [savedGridUndo, setSavedGridUndo] = useState<{ planId: string; version: number; reverse: CellEdit[] } | null>(null);
  const [gearConflict, setGearConflict] = useState<{ latest: Envelope; conflicts: GearConflict[]; edits: CellEdit[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [modal, setModal] = useState<'account' | 'new' | 'settings' | 'participant' | 'gear' | 'generate' | 'distribute' | 'gear_only' | 'food_only' | 'food_balance' | 'equipment' | 'ai_meals' | 'export' | null>(null);
  const [expired, setExpired] = useState(false);
  const [inviteToken, setInviteToken] = useState(() => window.location.hash.startsWith('#invite=') ? window.location.hash.slice(8) : '');
  const [loaded, setLoaded] = useState(false);
  const [person, setPerson] = useState<Participant | null>(null);
  const [gear, setGear] = useState<Gear | null>(null);
  const [filter, setFilter] = useState('Все');
  const [search, setSearch] = useState('');
  const [cargoFilter, setCargoFilter] = useState('Все');
  const [selectedPerson, setSelectedPerson] = useState('all');

  useEffect(() => {
    let active = true;
    request<TripBrief[]>('/trips').then(async list => {
      if (!active) return;
      setTrips(list);
      if (list.length) {
        const result = await request<Envelope>(`/trips/${list[0].id}`);
        if (active) {
          setData(result);
          if (result.access.role === 'member') setView('preparation');
        }
      }
    }).catch(e => { if (active) setError(e.message); }).finally(() => { if (active) setLoaded(true); });
    return () => { active = false; };
  }, []);
  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(''), 4500); return () => clearTimeout(t); } }, [toast]);
  useEffect(() => { const fn = (e: BeforeUnloadEvent) => { if (dirty || sectionPending) e.preventDefault(); }; window.addEventListener('beforeunload', fn); return () => window.removeEventListener('beforeunload', fn); }, [dirty, sectionPending]);
  useEffect(() => {
    const expire = () => setExpired(true);
    const hash = () => { if (window.location.hash.startsWith('#invite=')) setInviteToken(window.location.hash.slice(8)); };
    window.addEventListener('session-expired', expire); window.addEventListener('hashchange', hash);
    return () => { window.removeEventListener('session-expired', expire); window.removeEventListener('hashchange', hash); };
  }, []);

  const trip = data?.trip;
  const groupId = data?.outings?.trip_id ?? trip?.id;
  const isOuting = groupId !== trip?.id;
  const active = !!trip && trip.status !== 'archived' && !data?.outings?.archived;
  const canEdit = active && data?.access.role === 'organizer';
  const may = (permission: Permission) => active && (canEdit || data?.access.permissions?.includes(permission) === true);
  const roleNames:Record<string,string> = {equipment_lead:'Завснар',food_lead:'Завпит',repair_lead:'Реммастер',medic:'Медик',finance:'Финансист'};
  const duties = data?.access.duties?.map(key=>roleNames[key]).filter(Boolean) ?? [];
  const roleLabel = data?.access.role==='organizer' ? 'Организатор' : duties.join(' · ') || 'Участник';
  const canBalance = may('distribution');
  const roleLinks: View[] = [];
  if (may('food')) roleLinks.push('preferences', 'food', 'norms');
  if (may('equipment')) roleLinks.push('gear');
  if (canBalance) roleLinks.push('balance');
  if (may('repair')) roleLinks.push('repair');
  if (may('first_aid')) roleLinks.push('first-aid');
  if (data?.access.duties?.includes('medic')) roleLinks.push('medical');
  if (data?.access.duties?.includes('finance')) roleLinks.push('expenses');
  const editOwners: Partial<Record<View, string>> = {
    route: 'руководитель', calendar: 'руководитель', repair: 'реммастер или руководитель',
    'first-aid': 'медик или руководитель', food: 'завпит или руководитель',
    norms: 'завпит или руководитель', catalog: 'завпит или руководитель',
  };
  const editOwner = editOwners[view];
  const canGear = (category: Gear['category']) => may(gearPermission(category));
  const items = trip ? getCargo(trip) : [];
  const days = trip ? daysCount(trip) : 0;
  const shownCargo = items.filter(i => (cargoFilter === 'Все' || (cargoFilter === 'Продукты' ? i.kind === 'food' : i.kind === 'gear')) && (selectedPerson === 'all' || (selectedPerson === 'none' ? !trip?.assignments[i.id] : trip?.assignments[i.id] === selectedPerson)));
  const assignedAll = trip && items.length > 0 && items.every(i => trip.participants.some(p => p.id === trip.assignments[i.id]));
  const distributionValid = !!(trip?.distribution_hash && data?.summary.distribution_valid && assignedAll);
  const warnings = trip ? dirty && canEdit ? menuWarnings(trip) : data?.summary.warnings ?? [] : [];

  function edit(change: (draft: Trip) => void, affectsBalance = true, gearEdits?: CellEdit[], automatic = false) {
    if (!data || !active || busy) return;
    const next = structuredClone(data.trip); change(next);
    const factors = new Map((next.carry_categories ?? defaultCarryCategories).map(row => [row.id, row.factor]));
    next.participants = next.participants.map(p => ({ ...p, load_factor: factors.get(p.load_category ?? '') ?? p.load_factor }));
    const ids = new Set(getCargo(next).map(i => i.id));
    next.assignments = Object.fromEntries(Object.entries(next.assignments).filter(([id, pid]) => ids.has(id) && next.participants.some(p => p.id === pid)));
    next.locked_ids = next.locked_ids.filter(id => ids.has(id) && next.assignments[id]);
    next.food_packing = Object.fromEntries(Object.entries(next.food_packing).filter(([id]) => ids.has(id)));
    next.handoffs = next.handoffs?.filter(id => ids.has(id));
    const previous = new Map(getCargo(data.trip).map(i => [i.id, i]));
    for (const item of getCargo(next)) {
      const old = previous.get(item.id);
      if (item.kind === 'food' && next.food_packing[item.id] && old && (old.weight_g !== item.weight_g || JSON.stringify(old.uses) !== JSON.stringify(item.uses))) next.food_packing[item.id].packed = false;
      if (item.kind === 'gear' && old && data.trip.assignments[item.id] !== next.assignments[item.id]) {
        const g = next.gear.find(g => `gear_${g.id}` === item.id); if (g) g.packed = false;
      }
    }
    affectsBalance = affectsBalance && balanceKey(next) !== balanceKey(data.trip);
    if (affectsBalance) next.distribution_hash = null;
    const updated = { ...data, trip: next, summary: { ...data.summary, distribution_valid: affectsBalance ? false : data.summary.distribution_valid } };
    setGridUndo(gearEdits ? {
      before: data, after: updated, wasDirty: dirty, previousDraft: gridDraft, previousAuto: autoGridSave,
      reverse: reverseGearEdits(data.trip, next, gearEdits),
    } : null);
    setSavedGridUndo(null);
    setGridDraft(gearEdits && (!dirty || gridDraft?.tripId === data.trip.id)
      ? trackGearEdits(data.trip, gearEdits, dirty ? gridDraft : null) : null);
    setAutoGridSave(automatic && (!dirty || autoGridSave));
    setData(updated);
    setDirty(true); setError('');
  }
  const saveGridChange = (change: (draft: Trip) => void, affectsBalance = true) => edit(change, affectsBalance, undefined, true);
  async function run(task: () => Promise<void>) {
    setBusy(true); setError('');
    try { await task(); } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось выполнить действие'); } finally { setBusy(false); }
  }
  const close = () => { if (!busy) setModal(null); };
  const navigate = (v: View, filter = '') => {
    if (v !== view && sectionPending && !window.confirm('В этом разделе есть несохранённые правки. Перейти без сохранения?')) return;
    if (v === 'participants') setParticipantTab(filter === 'invites' ? 'invites' : filter === 'tickets' ? 'tickets' : 'roster');
    if (v === 'balance') { setSelectedPerson(filter || 'all'); setCargoFilter('Все'); }
    setView(v);
    setViewFilter(filter);
  };
  useEffect(() => {
    window.scrollTo(0,0);
    document.querySelector<HTMLElement>('.page-heading h1')?.focus({preventScroll:true});
  }, [view, trip?.id]);
  const updateList = (t: Trip) => setTrips(old => [
    { id: t.id, title: t.title, region: t.region, start_date: t.start_date, status: t.status },
    ...old.filter(x => x.id !== t.id),
  ]);
  function applySaved(result: Envelope, updateSidebar = true) {
    setData(result);
    setGridUndo(null);
    setSavedGridUndo(null);
    setGridDraft(null);
    setAutoGridSave(false);
    setDirty(false);
    setError('');
    setSaveFailed(false);
    setSavedAt(new Date());
    if (updateSidebar && (!result.outings || result.outings.trip_id === result.trip.id)) updateList(result.trip);
  }

  async function submitTrip(trip: Trip, quiet = false, reverse?: CellEdit[]) {
    const payload = structuredClone(trip);
    for (const person of payload.participants) delete person.exclusions_hidden;
    const saved = await request<Envelope>(`/trips/${trip.id}`, 'PUT', payload);
    applySaved(saved);
    if (reverse?.length) setSavedGridUndo({ planId: saved.trip.id, version: saved.trip.version, reverse });
    if (!quiet) setToast('Изменения сохранены');
  }

  async function saveRebasedGear(latest: Envelope, edits: CellEdit[]) {
    if (!edits.length) {
      applySaved(latest);
      return;
    }
    const draft = structuredClone(latest.trip);
    applyGearChanges(draft, edits);
    const affectsBalance = balanceKey(draft) !== balanceKey(latest.trip);
    if (affectsBalance) draft.distribution_hash = null;
    setGridUndo(null);
    setGridDraft(trackGearEdits(latest.trip, edits));
    setData({ ...latest, trip: draft, summary: { ...latest.summary, distribution_valid: !affectsBalance && latest.summary.distribution_valid } });
    setDirty(true);
    await submitTrip(draft);
  }

  function runSave(task: () => Promise<void>) {
    void run(async () => {
      setSaving(true);
      setSaveFailed(false);
      try { await task(); } catch (issue) { setSaveFailed(true); throw issue; }
      finally { setSaving(false); }
    });
  }

  function save(quiet = false) {
    if (!trip || !active || busy || !dirty || gridInputActive) return;
    runSave(async () => {
      try { await submitTrip(trip, quiet, gridUndo?.after === data ? gridUndo.reverse : undefined); }
      catch (issue) {
        if (!(issue instanceof APIError && issue.status === 409) || gridDraft?.tripId !== trip.id || !gridDraft.changes.length) {
          throw issue;
        }
        const latest = await request<Envelope>(`/trips/${trip.id}`);
        const allowed = (permission: Permission) => latest.trip.status !== 'archived' && !latest.outings?.archived &&
          (latest.access.role === 'organizer' || latest.access.permissions?.includes(permission) === true);
        const result = rebaseGearEdits(latest.trip, gridDraft, {
          gear: category => allowed(gearPermission(category)), distribution: allowed('distribution'),
        });
        if (result.conflicts.length) setGearConflict({ latest, ...result });
        else await saveRebasedGear(latest, result.edits);
      }
    });
  }
  const autoSave = useEffectEvent(() => save(true));
  useEffect(() => {
    const gearDraft = !!gridDraft?.changes.length && gridDraft.tripId === trip?.id;
    if (!active || !dirty || !(gearDraft || autoGridSave) ||
      gridInputActive || busy || saveFailed || gearConflict || modal || expired || inviteToken) return;
    const timer = window.setTimeout(autoSave, 650);
    return () => window.clearTimeout(timer);
  }, [active, dirty, gridDraft, autoGridSave, trip, gridInputActive, busy, saveFailed, gearConflict, modal, expired, inviteToken]);

  const canUndoGrid = active && !busy && (gridUndo?.after === data ||
    !dirty && !!trip && savedGridUndo?.planId === trip.id && savedGridUndo.version === trip.version);

  function undoGrid() {
    if (!canUndoGrid) return;
    if (gridUndo?.after === data) {
      setData(gridUndo.before);
      setGridUndo(null);
      setGridDraft(gridUndo.previousDraft);
      setAutoGridSave(gridUndo.previousAuto);
      setDirty(gridUndo.wasDirty);
      setError('');
      setSaveFailed(false);
    } else if (trip && savedGridUndo) {
      runSave(async () => {
        const draft = structuredClone(trip);
        applyGearChanges(draft, savedGridUndo.reverse);
        if (balanceKey(draft) !== balanceKey(trip)) draft.distribution_hash = null;
        try { await submitTrip(draft, true); }
        catch (issue) {
          if (issue instanceof APIError && issue.status === 409) {
            setSavedGridUndo(null);
            throw new Error('План изменился после сохранения. Отмена недоступна.');
          }
          throw issue;
        }
      });
    }
  }
  function receiveGear(row: Gear, done: boolean) {
    if (!trip || !active || dirty || busy) return;
    void run(async () => {
      applySaved(await request<Envelope>(`/trips/${trip.id}/tasks`, 'POST', {
        version: trip.version, task_id: `handoff:gear_${row.id}`, done,
      }));
    });
  }
  function switchTrip(id: string, nextView?: View) {
    if ((dirty || sectionPending) && !window.confirm('Есть несохранённые изменения. Перейти к другому походу без их сохранения?')) return;
    void run(async () => { const result = await request<Envelope>(`/trips/${id}`); applySaved(result, false); setSavedAt(null); setSelectedPerson('all'); setParticipantTab('roster'); setSettingsTab('trip'); setViewFilter(''); setView(nextView ?? (result.access.role === 'member' ? 'preparation' : 'overview')); });
  }
  function togglePacked(item: Cargo) {
    edit(draft => {
      if (item.kind === 'gear') {
        const row = draft.gear.find(g => `gear_${g.id}` === item.id);
        if (row && (canGear(row.category) || canBalance)) row.packed = !item.packed;
      } else if (may('food') || canBalance) {
        draft.food_packing[item.id] = { ...draft.food_packing[item.id], packaging_g: item.packaging_g ?? 0, packed: !item.packed };
      }
    }, false);
  }
  function removeCargo(id: string, change: (t: Trip) => void) {
    if (!window.confirm('Удалить эту позицию из плана?')) return;
    edit(t => { change(t); delete t.assignments[id]; t.locked_ids = t.locked_ids.filter(x => x !== id); }); setModal(null);
  }
  function assign(id: string, participantId: string) {
    if (!trip || !canBalance) return;
    edit(t => { if (participantId) t.assignments[id] = participantId; else { delete t.assignments[id]; t.locked_ids = t.locked_ids.filter(x => x !== id); } }, trip.locked_ids.includes(id) || !participantId);
  }
  function openProposal(kind: 'generate' | 'distribute' | 'gear_only' | 'food_only' | 'food_balance' | 'equipment' | 'ai_meals') {
    if (dirty) {
      setError('Сохраните изменения перед расчётом, чтобы сравнить варианты с текущим планом.');
      return;
    }
    setModal(kind);
  }
  function afterDeparture() {
    setData(null);
    setDirty(false);
    setModal(null);
    setView('overview');
    void run(async () => {
      const list = await request<TripBrief[]>('/trips');
      setTrips(list);
      if (list.length) setData(await request<Envelope>(`/trips/${list[0].id}`));
    });
  }

  function clearInvitation() { setInviteToken(''); window.history.replaceState(null, '', window.location.pathname + window.location.search); }
  async function refresh() {
    if (dirty && !window.confirm('Обновить план и убрать несохранённые правки? Сначала можно скачать их через экспорт.')) return;
    await run(async () => {
      const list = await request<TripBrief[]>('/trips'); setTrips(list);
      const id = list.some(t => t.id === groupId) ? trip!.id : list[0]?.id;
      if (id) applySaved(await request<Envelope>(`/trips/${id}`), false);
      else { setData(null); setDirty(false); setAutoGridSave(false); setGridDraft(null); }
    });
  }
  function logout() {
    if ((dirty || sectionPending) && !window.confirm('Выйти без сохранения правок?')) return;
    void run(async () => { try { await request('/auth/logout', 'POST'); } catch (e) { if (!(e instanceof APIError) || e.status !== 401) throw e; } signedOut(); });
  }

  const groupTitle = trips.find(item => item.id === groupId)?.title ?? trip?.title;
  const outingLabel = isOuting ? trip?.title : 'Основной маршрут';
  const date = new Date(Date.now() + (trip?.utc_offset_minutes ?? -new Date().getTimezoneOffset()) * 60000);
  const today = [date.getUTCFullYear(), String(date.getUTCMonth() + 1).padStart(2, '0'), String(date.getUTCDate()).padStart(2, '0')].join('-');
  const nextEvent = [
    ...(trip?.calendar ?? []).map(event => ({ title: event.title, start: event.start_on, end: event.end_on ?? event.start_on })),
    ...(data?.outings?.entries ?? []).filter(entry => entry.status !== 'archived')
      .map(entry => ({ title: entry.id === groupId ? 'Основной маршрут' : entry.title, start: entry.start_date, end: entry.end_date })),
  ].filter(event => event.end >= today).sort((a, b) => a.start.localeCompare(b.start))[0];

  return <div className="app-shell workspace-shell">
    <WorkspaceNavigation view={view} navigate={navigate} trips={trips}
      groupId={groupId} onTrip={switchTrip} busy={busy} session={session} logout={logout} profile={() => setModal('account')}
      onCreate={() => {
        if (!(dirty || sectionPending) || window.confirm('Создать поход без сохранения текущих правок?')) setModal('new');
      }} />
    <main className="main">
      <header className="topbar">
        <div className="breadcrumbs">
          {trip && <><span className="workspace-role">{roleLabel}</span><span className="breadcrumb-trip">{groupTitle}</span><ChevronRight size={14} />
            <span className="breadcrumb-outing">{outingLabel}</span><ChevronRight size={14} /></>}
          <strong>{sectionLabel(view)}</strong>
        </div>
        <div className="topbar-end">
          {data?.outings && data.outings.entries.length > 1 && <select aria-label="Выбрать выезд" value={trip?.id}
            onChange={event => switchTrip(event.target.value, view)} disabled={busy}>
            {data.outings.entries.map(entry => <option key={entry.id} value={entry.id}>
              {entry.id === groupId ? 'Основной маршрут' : entry.title}{entry.status === 'archived' ? ' · архив' : ''}
            </option>)}
          </select>}
          <span aria-live="polite" className={`save-state ${dirty || sectionPending ? 'unsaved' : ''}`}><span />
            {saving ? 'Сохраняем…' : dirty ? saveFailed ? 'Не сохранено' : 'Есть изменения'
              : sectionPending ? 'Есть изменения' : savedAt ? `Сохранено в ${savedAt.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}` : 'Всё сохранено'}
          </span>
          <button className="button secondary" aria-label="Обновить" disabled={busy || sectionPending} onClick={() => { void refresh(); }}><RefreshCw size={15} /><span>Обновить</span></button>
        </div>
      </header>
      <div className="page-content">
        {error && <div className="error-banner" role="alert"><span>{error}</span><button className="icon-button" onClick={() => setError('')} aria-label="Закрыть сообщение"><X size={17} /></button></div>}
        {!trip ? <div className="loading-panel"><Mountain size={44} strokeWidth={1.2} /><h2>{error ? 'Не удалось загрузить походы' : loaded ? 'Начнём новый поход?' : 'Прокладываем тропу…'}</h2>{loaded && !error && <><p>Создайте поход или откройте ссылку-приглашение от организатора.</p><button className="button primary" onClick={() => setModal('new')}>Создать поход</button></>}{error && <button className="button primary" onClick={() => window.location.reload()}>Повторить подключение</button>}</div> : <>
          <div className="page-heading">
            <div><h1 tabIndex={-1}>{view === 'overview' ? trip.title : sectionLabel(view)}</h1>
              <p>{view === 'overview' && trip.region && `${trip.region} · `}{dateRange(trip)} · {days} дн. · {trip.participants.length} чел.</p>
            </div>
            <div className="heading-actions">
              <button className="button secondary export-button" onClick={() => setModal('export')}><ArrowDownToLine size={16} /><span>Экспорт</span></button>
              <EditButton allowed={active && dirty} className="button primary" onClick={() => save()} disabled={!dirty || busy || gridInputActive}
                title={gridInputActive ? 'Завершите ввод в ячейке' : undefined}><Check size={17} />{saving ? 'Сохраняем…' : saveFailed ? 'Повторить' : 'Сохранить'}</EditButton>
            </div>
          </div>
          {!active && <div className="access-notice" role="status">Архивный поход доступен для просмотра.</div>}
          {active && !canEdit && editOwner && !roleLinks.includes(view) && !(view === 'catalog' && may('food')) &&
            <div className="access-notice">Изменять этот раздел может {editOwner}.</div>}
          <fieldset className="workspace" disabled={busy}>
            {view === 'day' && data && <FieldBook key={trip.id} data={{...data,cargo:items}} today={today} go={navigate}/>}
            {view === 'overview' && data && <div className="trip-overview" key={trip.id}>
              {canEdit && !isOuting && <div className="workflow-actions prep-shortcuts">
                <button className="button secondary" onClick={()=>navigate('participants','invites')}>Пригласить участников</button>
                <button className="button secondary" onClick={()=>navigate('route')}>Заполнить маршрут</button>
                <button className="button secondary" onClick={()=>navigate('gear')}>Проверить снаряжение</button>
                <button className="button secondary" onClick={()=>navigate('food')}>Проверить меню</button>
                <button className="button secondary" onClick={()=>setModal('settings')}>Изменить даты и условия</button>
              </div>}
              <TripBriefing data={{...data,cargo:items}} today={today} go={navigate} event={nextEvent}/>
              <div className="overview-work">
              <TripReadiness data={data} disabled={dirty || busy} onChange={applySaved} onDelete={afterDeparture} go={navigate}/>
              {data && <PreparationSummary key={trip.id} data={data} open={(target, filter) => {
                if (target === 'gear' && filter) { setFilter(filter); setSearch(''); }
                navigate(target, filter);
              }} />}
              <section className="panel workflow-panel"><h2>Условия похода</h2>
                <p>{trip.overnights ?? days - 1} ночёвок · {
                  { spring: 'Весна', summer: 'Лето', autumn: 'Осень', winter: 'Зима', unspecified: 'Сезон не указан' }[trip.season ?? 'unspecified']
                } · {{ all: 'Нагрев в любые приёмы пищи', breakfast_dinner: 'Горячие завтраки и ужины', none: 'Меню без нагрева' }[trip.hot_meals ?? 'all']}</p>
                {trip.conditions && <p>{trip.conditions}</p>}
                {trip.route_url && /^https?:\/\//i.test(trip.route_url) && <a href={trip.route_url} target="_blank" rel="noreferrer">Открыть маршрут</a>}
              </section>
              </div>
            </div>}
            {view === 'settings' && <>
              <div className="segmented" aria-label="Разделы настроек">
                {([['trip', 'Поход'], ['access', 'Права'], ...(data?.access.role === 'organizer' && !isOuting ? [['templates', 'Шаблоны'] as const] : [])] as const)
                  .map(([id, label]) => <button key={id} className={settingsTab === id ? 'selected' : ''} aria-pressed={settingsTab === id}
                    onClick={() => setSettingsTab(id)}>{label}</button>)}
              </div>
              {settingsTab === 'trip' && data && <section className="panel workflow-panel role-panel">
                <h2>{session.user.name} · {roleLabel}</h2>
                <p>{trip.title} · {dateRange(trip)} · {trip.participants.length} чел.</p>
                {trip.notes && <p>{trip.notes}</p>}
                <div className="workflow-actions">
                  <button className="button secondary" onClick={()=>setModal('account')}>Мой профиль</button>
                  <button className="button secondary" onClick={()=>navigate('preparation')}>Подготовка</button>
                  {([['equipment','gear'],['distribution','balance'],['food','food'],['repair','repair'],['first_aid','first-aid']] as const).map(([right,v])=>may(right) && <button className="button secondary" key={v} onClick={()=>navigate(v)}>{sectionLabel(v)}</button>)}
                  {(canEdit || data.access.duties?.includes('finance')) && <button className="button secondary" onClick={()=>navigate('expenses')}>Расходы</button>}
                  {(canEdit || data.access.duties?.includes('medic')) && <button className="button secondary" onClick={()=>navigate('medical')}>Меданкеты группы</button>}
                </div>
                {!canEdit && <p>Параметры похода и должности меняет организатор.</p>}
              </section>}
              {settingsTab === 'trip' && <div className="toolbar">
                <EditButton allowed={canEdit} className="button primary" onClick={() => setModal('settings')}><Settings2 size={17} />Параметры похода</EditButton>
                {canEdit && !isOuting && !dirty && !busy && <OutingForm key={trip.id} trip={trip} onCreated={applySaved} />}
              </div>}
              {settingsTab === 'trip' && canEdit && <CarryCategories trip={trip} update={edit} />}
              {settingsTab === 'access' && data && (isOuting
                ? <button className="button secondary" onClick={() => groupId && switchTrip(groupId, 'settings')}>Права в основном походе</button>
                : <Members key={trip.id} view="access" data={data} disabled={dirty || busy} onChange={applySaved} onLeave={afterDeparture} />)}
              {settingsTab === 'templates' && canEdit && !isOuting && (dirty || busy
                ? <p>Сохраните изменения перед копированием.</p>
                : <div className="toolbar"><TripTemplate key={`template-${trip.id}`} trip={trip} onCreated={applySaved} /></div>)}
            </>}
            {view === 'participants' && data && <>
              <div className="toolbar">
                <div className="segmented" aria-label="Разделы участников">
                  {([['roster', 'Состав'], ['tickets', 'Билеты'], ...(data.access.role === 'organizer' && !isOuting ? [['invites', 'Приглашения'] as const] : [])] as const)
                    .map(([id, label]) => <button key={id} className={participantTab === id ? 'selected' : ''} aria-pressed={participantTab === id}
                      onClick={() => setParticipantTab(id)}>{label}</button>)}
                </div>
                {canEdit && !isOuting && participantTab !== 'invites' &&
                  <button className="button primary" onClick={() => setParticipantTab('invites')}>Пригласить</button>}
              </div>
              {participantTab === 'roster' && <>
                {isOuting ? <section className="panel workflow-panel"><ul className="workflow-list">
                  {trip.participants.map(participant => <li key={participant.id}>{participant.name} · {participant.role}</li>)}
                </ul></section> : <>
                  <EditButton allowed={canEdit} className="button secondary" disabled={trip.participants.length >= 40}
                    onClick={() => { setPerson(null); setModal('participant'); }}><Plus size={17} />Добавить участника</EditButton>
                  <Members key={trip.id} data={data} disabled={dirty || busy} onChange={applySaved} onLeave={afterDeparture}
                    onEditParticipant={canEdit ? participant => { setPerson(participant); setModal('participant'); } : undefined} />
                </>}
                {canEdit && groupId && isOuting && !dirty && !busy &&
                  <OutingRoster key={trip.id} trip={trip} groupId={groupId} onSaved={applySaved} />}
              </>}
              {participantTab === 'tickets' && <Tickets key={trip.id} data={data} disabled={dirty || busy} onChange={applySaved} />}
              {participantTab === 'invites' && data.access.role === 'organizer' && !isOuting &&
                <Invitations key={trip.id} trip={trip} disabled={dirty || busy || !canEdit} />}
            </>}
            {view === 'route' && <ItineraryEditor key={trip.id} trip={trip} editable={!!canEdit} onEditorActive={setGridInputActive}
              update={(itinerary, automatic) => edit(draft => { draft.itinerary = itinerary; }, false, undefined, automatic)} />}
            {view === 'calendar' && data && (isOuting
              ? <div className="panel padded"><button className="button secondary" onClick={() => groupId && switchTrip(groupId, 'calendar')}>Открыть календарь похода</button></div>
              : <TripCalendar key={trip.id} data={data} disabled={dirty || busy} onChange={applySaved} openOuting={switchTrip} />)}
            {view === 'expenses' && data && <Expenses key={trip.id} data={data} onPending={setSectionPending} initialDrafts={viewFilter === 'Черновики'} />}
            {view === 'medical' && data && (isOuting
              ? <div className="panel padded"><button className="button secondary" onClick={() => groupId && switchTrip(groupId, 'medical')}>Открыть основной поход</button></div>
              : <Medical key={trip.id} data={data} applied={applySaved} onPending={setSectionPending} planDirty={dirty} />)}
            {view === 'preferences' && data && (isOuting
              ? <button className="button secondary" onClick={() => groupId && switchTrip(groupId, 'preferences')}>Предпочтения в основном походе</button>
              : <Members key={trip.id} view="preferences" initialReport={viewFilter === 'Сводка'} onPending={setSectionPending} data={data} disabled={dirty || busy} onChange={applySaved} onLeave={afterDeparture} />)}
            {(view === 'food' || view === 'catalog' || view === 'norms') && <FoodPlanning key={`${trip.id}-${view}`}
              initialView={view === 'food' ? viewFilter ? 'packing' : 'menu' : view} initialUnassigned={viewFilter === 'Без назначения'}
              trip={trip} edit={edit} editGrid={saveGridChange} onEditorActive={setGridInputActive} canEdit={may('food')} canBalance={canBalance}
              generate={may('food') || canBalance ? include => openProposal(include ? 'food_balance' : 'food_only') : undefined} assign={assign} toggle={togglePacked}
              proposeMenu={may('food') ? () => openProposal('ai_meals') : undefined}
              mixtures={data?.mixtures} preparationTask={(canEdit || (active && duties.length > 0)) && !dirty && !busy ? async title => {
                applySaved(await request<Envelope>(`/trips/${trip.id}/todos`, 'POST', { version: trip.version, title }));
              } : undefined}
              splitPackage={!dirty && !busy ? async (item, grams, carrier) => {
                applySaved(await request<Envelope>(`/trips/${trip.id}/food/split`, 'POST', {
                  version: trip.version, package_id: item.id, grams, carrier_id: carrier,
                }));
              } : undefined} />}
            {view === 'tasks' && data && <Todos key={trip.id} data={data} disabled={dirty || busy} onChange={applySaved} />}
            {view === 'personal-kit' && canEdit && <section className="panel padded">
              <h2>Обязательно для каждого</h2>
              {Object.entries(trip.kit_requirements ?? {}).map(([id,title]) => <div key={id} className="toolbar">{title}
                <button className="button secondary" disabled={sectionPending} onClick={() => edit(t => {delete t.kit_requirements?.[id];}, false)}>Убрать</button></div>)}
              <form className="toolbar" onSubmit={e => {e.preventDefault(); const field=e.currentTarget.elements.namedItem('item') as HTMLInputElement;
                const title=field.value.trim(); if(title) edit(t => {t.kit_requirements={...t.kit_requirements,['required_'+crypto.randomUUID()]:title};}, false); field.value='';}}>
                <input name="item" aria-label="Обязательная вещь" placeholder="Например, гамаши" required maxLength={120}/><button disabled={sectionPending} className="button secondary">Добавить всем</button>
              </form></section>}
            {view === 'personal-kit' && dirty && <p>Сохраните изменения похода, чтобы обновить списки группы.</p>}
            {view === 'personal-kit' && <PersonalKit key={trip.id + trip.version} tripId={trip.id} organizer={data?.access.role === 'organizer'} onPending={setSectionPending} />}
            {view === 'preparation' && data && <div key={trip.id}>
              {active && !canEdit && roleLinks.length > 0 && <div className="workflow-actions prep-shortcuts">
                <strong>{roleLabel}</strong>
                {roleLinks.map(v => <button key={v} className="button secondary" onClick={()=>navigate(v)}>{sectionLabel(v)}</button>)}
              </div>}
              <PreparationSummary data={data} own open={navigate} />
              <div className="workflow-actions prep-shortcuts"><button className="button secondary" onClick={()=>setModal('account')}>Мой профиль</button>
                <button className="button secondary" onClick={()=>{navigate('participants','tickets')}}>Мои билеты</button>
                <button className="button secondary" onClick={()=>navigate('balance',data.access.participant_id)}>Мой груз</button></div>
              <div id="my-todos"><Todos data={data} disabled={dirty || busy} onChange={applySaved} mine={!canEdit} /></div>
              <PersonalTasks data={data} disabled={dirty || busy || !!data.outings?.archived} onChange={applySaved} />
            </div>}
            {view === 'history' && data && <TripHistory key={trip.id} data={data} disabled={dirty || busy} onChange={applySaved} />}
            {(view === 'repair' || view === 'first-aid') && <EquipmentPlanning key={`${trip.id}-${view}`} trip={trip}
              kitCategory={view === 'repair' ? 'Ремнабор' : 'Аптечка'} edit={edit} participantId={data?.access.participant_id} canOffer={false}
              canManageGear={may('equipment')} canManageRepair={may('repair')} canManageFirstAid={may('first_aid')} canConfirm={!!canEdit}
              onEditorActive={setGridInputActive} editGrid={saveGridChange} />}
            {view === 'gear' && <>
              <GearWorkspace key={trip.id+"-gear"} trip={trip} cargo={items} participantId={data?.access.participant_id}
                canGear={category => !busy && canGear(category)} canBalance={canBalance && !busy} active={active && !busy}
                dirty={dirty} filter={filter} search={search} onFilter={setFilter} onSearch={setSearch}
                onEditorActive={setGridInputActive} onEdit={edits => edit(draft => applyGearChanges(draft, edits), true, edits)}
                onUndo={canUndoGrid ? undoGrid : undefined}
                onDetails={item => { setGear(item); setModal('gear'); }}
                onAdd={categories.some(canGear) ? () => { setGear(null); setModal('gear'); } : undefined}
                onSuggest={may('equipment') ? () => openProposal('equipment') : undefined}
                onReceive={receiveGear} />
              <details className="gear-workspace__load"><summary>Комплекты, предложения и топливо</summary>
                <EquipmentPlanning key={trip.id+"-sets"} trip={trip} report={dirty ? undefined : data?.equipment} edit={edit}
                  participantId={data?.access.participant_id} canOffer={active} canManageGear={may('equipment')}
                  canManageRepair={may('repair')} canManageFirstAid={may('first_aid')} canConfirm={!!canEdit} />
              </details>
            </>}
            {view === 'balance' && <><div className="balance-toolbar"><div><span className={`state-pill ${distributionValid ? 'good' : 'waiting'}`}>{distributionValid ? <CircleCheck size={14} /> : <RefreshCw size={14} />}{distributionValid ? 'Распределение актуально' : 'Требуется пересчёт'}</span><p>{!canBalance ? 'Выберите своё имя, чтобы увидеть свой груз. Назначения меняет завснар или руководитель.' : distributionValid ? 'Можно перенести вещи вручную и закрепить удачные назначения.' : 'Рассчитайте нагрузку после изменения участников, меню или снаряжения.'}</p></div><EditButton allowed={canBalance} className="button primary" onClick={() => openProposal('distribute')}><RefreshCw size={16} />Распределить вес</EditButton><EditButton allowed={canBalance} className="button secondary" onClick={() => openProposal('gear_only')}>Без учёта продуктов</EditButton></div><div className="balance-settings"><span><Scale size={18} />Распределяем только общий груз</span><span className="muted">Коэффициенты категорий влияют только на переноску · порции одинаковые</span></div>
              <details className="load-drawer"><summary>Вес по участникам</summary><LoadBreakdown trip={trip} cargo={items} /></details>
              <div className="section-heading"><div><h2>Кто что несёт</h2><p>Закреплённые назначения сохраняются при пересчёте.</p></div><span className="count-badge">{shownCargo.length} из {items.length} · {weight(shownCargo.reduce((sum,row)=>sum+(row.weight_g??0),0))}{shownCargo.some(row=>row.weight_g==null) && ' + неизвестный вес'}</span></div><div className="toolbar"><div className="category-tabs compact">{['Все', 'Снаряжение', 'Продукты'].map(c => <button key={c} className={cargoFilter === c ? 'active' : ''} onClick={() => setCargoFilter(c)}>{c}</button>)}</div><select aria-label="Фильтр по участнику" value={selectedPerson} onChange={e => setSelectedPerson(e.target.value)}><option value="all">Все участники</option><option value="none">Не назначено</option>{trip.participants.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div><section className="panel table-panel"><div className="table-scroll"><table><thead><tr><th>Что берём</th><th className="align-right">Вес</th><th>Кто несёт</th><th className="align-center">Закрепить</th><th className="align-center">В рюкзаке</th></tr></thead><tbody>{shownCargo.map(i => <tr key={i.id}><td className="name-cell"><span className={`cargo-symbol ${i.kind === 'food' ? 'sand' : 'sage'}`}>{i.kind === 'food' ? <CookingPot size={14} /> : <Tent size={14} />}</span>{i.name}</td><td className="weight-cell">{weight(i.weight_g)}</td><td><select disabled={!canBalance} className="assignee-select" aria-label={`Кто несёт: ${i.name}`} value={trip.assignments[i.id] || ''} onChange={e => assign(i.id, e.target.value)}><option value="">Не назначено</option>{trip.participants.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></td><td className="align-center"><EditButton allowed={canBalance} className={`icon-button lock-button ${trip.locked_ids.includes(i.id) ? 'locked' : ''}`} aria-label={`${trip.locked_ids.includes(i.id) ? 'Открепить' : 'Закрепить'}: ${i.name}`} disabled={!trip.assignments[i.id]} aria-pressed={trip.locked_ids.includes(i.id)} onClick={() => edit(t => { t.locked_ids = t.locked_ids.includes(i.id) ? t.locked_ids.filter(x => x !== i.id) : [...t.locked_ids, i.id]; })}>{trip.locked_ids.includes(i.id) ? <LockKeyhole size={16} /> : <UnlockKeyhole size={16} />}</EditButton></td><td className="align-center"><input disabled={!canBalance} type="checkbox" aria-label={`В рюкзаке: ${i.name}`} checked={i.packed} onChange={() => togglePacked(i)} /></td></tr>)}</tbody></table></div>{!!items.length && !shownCargo.length && <p className="padded">По выбранным условиям груза нет. <button className="button secondary" onClick={()=>{setSelectedPerson('all');setCargoFilter('Все')}}>Сбросить фильтры</button></p>}{!items.length && <Empty icon={Backpack} title="Пока нечего распределять" text="Сначала составьте меню или добавьте снаряжение." />}</section></>}
          </fieldset>
          {!!warnings.length && <div className="plan-warnings"><strong>На что обратить внимание</strong>{warnings.map(w => <p key={w}>{w}</p>)}</div>}
        </>}
      </div>
    </main>
    {inviteToken && loaded && !expired && <JoinInvitation token={inviteToken} close={clearInvitation} beforeAccept={() => !dirty || window.confirm('Открыть поход из приглашения без сохранения текущих правок? Сначала можно скачать их через экспорт.')} joined={result => { setData(result); updateList(result.trip); setDirty(false); setModal(null); setView(result.access.role === 'member' ? 'preparation' : 'overview'); clearInvitation(); }} />}
    {modal === 'account' && <AccountProfile data={data} session={session} close={close} />}
    {expired && <Reauthenticate session={session} restored={result => { setCSRF(result.csrf_token); setExpired(false); setError('Сессия восстановлена. Повторите действие.'); }} />}
    {gearConflict && !expired && <GridConflictDialog title="Изменения в снаряжении" conflicts={gearConflict.conflicts}
      onClose={() => { setGearConflict(null); setError('План изменился на сервере. Черновик сохранён на экране.'); setSaveFailed(true); }}
      onApply={edits => {
        const { latest, edits: independent } = gearConflict;
        setGearConflict(null);
        runSave(() => saveRebasedGear(latest, [...independent, ...edits]));
      }} />}
    {toast && <div className="toast" role="status"><CircleCheck size={18} />{toast}<button className="icon-button" aria-label="Закрыть уведомление" onClick={() => setToast('')}><X size={15} /></button></div>}
    {(modal === 'new' || (modal === 'settings' && canEdit)) && <TripEditor trip={modal === 'settings' ? trip || null : null} close={close} busy={busy} error={error} submit={(draft, base) => { if (modal === 'new') void run(async () => { draft.participants[0].name = session.user.name; const result = await request<Envelope>(base ? '/trips?starter=true' : '/trips', 'POST', draft); setData(result); setDirty(false); updateList(result.trip); setModal(null); setView('overview'); setToast(base ? 'Поход создан. Пригласите людей на свободные места и назначьте должности.' : 'Поход создан. Начните с участников.'); }); else { edit(t => { Object.assign(t, draft); }); setModal(null); } }} />}
    {canEdit && modal === 'participant' && trip && <ParticipantEditor participant={person} carryCategories={trip.carry_categories ?? defaultCarryCategories} close={close} submit={participant => {
      edit(draft => {
        draft.participants = person ? draft.participants.map(row => row.id === participant.id ? participant : row) : [...draft.participants, participant];
      });
      setModal(null);
    }} />}
    {active && modal === 'gear' && <GearEditor allowedCategories={categories.filter(canGear)} gear={gear} trackingOnly={!!gear && generatedGear(gear)} close={close} submit={g => { edit(t => { t.gear = gear ? t.gear.map(x => x.id === g.id ? { ...g, packed: gearWeight(gear) === gearWeight(g) ? g.packed : false } : x) : [...t.gear, g]; }); setModal(null); }} remove={() => gear && removeCargo(`gear_${gear.id}`, t => { t.gear = t.gear.filter(x => x.id !== gear.id); })} />}
    {trip && (modal === 'generate' || modal === 'distribute' || modal === 'gear_only' || modal === 'food_only' || modal === 'food_balance' || modal === 'equipment') && <PlanOptions trip={trip} kind={modal === 'generate' ? 'generation' : modal === 'distribute' ? 'distribution' : modal} close={close} applied={result => {
      applySaved(result);
      setModal(null);
      setToast('Предложение применено и сохранено');
    }} />}
    {trip && modal === 'ai_meals' && <MealProposal trip={trip} close={close} applied={result => {
      applySaved(result);
      setModal(null);
      setToast('Черновик меню применён и сохранён');
    }} />}
    {modal === 'export' && trip && data && <TripExports trip={trip} participantId={data.access.participant_id} dirty={dirty} current={distributionValid} close={close} />}
  </div>;
}
