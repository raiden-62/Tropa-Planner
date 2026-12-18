import { OutingForm, OutingRoster } from './Outings';
import { ItineraryEditor } from './Itinerary';
import { Expenses } from './Expenses';
import { CarryCategories } from './CarryCategories';
import { Medical } from './Medical';
import { Todos } from './Todos';
import { PersonalKit } from './PersonalKit';
import { TripTemplate } from './TripTemplate';
import { TripCalendar } from './TripCalendar';
import { Tickets } from './Tickets';
import { PreparationSummary } from './PreparationSummary';
import { GearWorkspace } from './GearWorkspace';
import { applyGearChanges, generatedGear } from './gearGridModel';
import { GearConflictDialog } from './GearConflictDialog';
import { rebaseGearEdits, trackGearEdits } from './gearConflict';
import type { GearConflict, GearDraft } from './gearConflict';
import type { CellEdit } from './gridModel';
import { useEffect, useEffectEvent, useState } from 'react';
import { ArrowDownToLine, ArrowRight, ArrowUpRight, Backpack, CalendarDays, Check, ChevronDown, ChevronRight, CircleCheck, ClipboardList, Compass, CookingPot, Footprints, History, LayoutDashboard, Leaf, LockKeyhole, MapPin, Menu, Mountain, Pencil, Plus, RefreshCw, Scale, Settings2, Tent, UnlockKeyhole, Users, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { GearEditor, ParticipantEditor, TripEditor } from './Editors';
import { categories, defaultCarryCategories } from './types';
import EquipmentPlanning from './EquipmentPlanning';
import FoodPlanning from './FoodPlanning';
import Members from './Members';
import LoadBreakdown from './LoadBreakdown';
import PlanOptions from './PlanOptions';
import { PersonalTasks, TripHistory, TripReadiness } from './PlannerWorkflow';
import TripExports from './TripExports';
import AccountGate, { Reauthenticate } from './Auth';
import { Invitations, JoinInvitation } from './Invitations';
import type { AccountSession, Cargo, Envelope, Gear, Participant, Permission, Trip, TripBrief, View } from './types';
import { APIError, balanceKey, dateRange, daysCount, getCargo, kg, loadFactor, menuWarnings, request, setCSRF, weight } from './utils';

function EditButton({ allowed, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { allowed: boolean }) {
  return allowed ? <button {...props} /> : null;
}

const navigation: { id: View; label: string; icon: LucideIcon }[] = [
  { id: 'overview', label: 'Обзор похода', icon: LayoutDashboard }, { id: 'participants', label: 'Участники', icon: Users },
  { id: 'route', label: 'Маршрут', icon: MapPin },
  { id: 'calendar', label: 'Календарь', icon: CalendarDays },
  { id: 'expenses', label: 'Расходы', icon: ClipboardList },
  { id: 'medical', label: 'Меданкета', icon: ClipboardList },
  { id: 'tasks', label: 'Моя подготовка', icon: ClipboardList }, { id: 'history', label: 'Изменения', icon: History },
  { id: 'food', label: 'Питание', icon: CookingPot }, { id: 'gear', label: 'Общее снаряжение', icon: Tent }, { id: 'balance', label: 'Распределение', icon: Scale },
];
const palette = ['sage', 'peach', 'lilac', 'blue', 'sand', 'rose'];
const gearPermission = (category: Gear['category']): Permission =>
  category === 'Ремнабор' ? 'repair' : category === 'Аптечка' ? 'first_aid' : 'equipment';
function Avatar({ person, index = 0, small = false }: { person: Participant; index?: number; small?: boolean }) {
  return <span className={`avatar ${palette[index % palette.length]} ${small ? 'small' : ''}`} title={person.name}>{person.name.split(' ').map(s => s[0]).slice(0, 2).join('')}</span>;
}
function Empty({ icon: Icon, title, text, action }: { icon: LucideIcon; title: string; text: string; action?: React.ReactNode }) {
  return <div className="empty"><span className="empty-icon"><Icon size={28} strokeWidth={1.4} /></span><h3>{title}</h3><p>{text}</p>{action}</div>;
}
function Topography() {
  return <svg className="topography" viewBox="0 0 560 320" aria-hidden="true">
    {Array.from({ length: 14 }, (_, i) => <path key={i} d={`M ${-100 + i * 7} ${270 + i * 15} C ${30 + i * 3} ${70 - i * 10}, ${160 + i * 8} ${420 + i * 5}, ${260 + i * 10} ${180 - i * 8} S ${490 + i * 5} ${220 + i * 10}, ${610 + i * 4} ${-30 + i * 15}`} fill="none" stroke="currentColor" opacity={0.14 + i * 0.012} />)}
    <path d="M 170 239 C 210 230 179 172 243 168 S 285 94 343 105 S 395 82 412 49" className="route-line" />
    <circle cx="170" cy="239" r="8" fill="#e0e8c8" /><circle cx="170" cy="239" r="3" fill="#284b3a" />
    <circle cx="279" cy="145" r="6" fill="#e0e8c8" /><circle cx="412" cy="49" r="8" fill="#e0e8c8" /><circle cx="412" cy="49" r="3" fill="#284b3a" />
    <text x="142" y="270">СТАРТ</text><text x="300" y="153">ПЕРЕВАЛ</text><text x="431" y="54">ЛАГЕРЬ</text>
    <path d="m438 248 9-25 9 25-9-5z" fill="none" stroke="#d6dfc2" strokeWidth="1.3" /><text x="443" y="212">N</text>
  </svg>;
}

export default function App() {
  return <AccountGate>{(session, signedOut) => <Workspace session={session} signedOut={signedOut} />}</AccountGate>;
}

function Workspace({ session, signedOut }: { session: AccountSession; signedOut: () => void }) {
  const [data, setData] = useState<Envelope | null>(null);
  const [trips, setTrips] = useState<TripBrief[]>([]);
  const [view, setView] = useState<View>('overview');
  const [dirty, setDirty] = useState(false);
  const [sectionPending, setSectionPending] = useState(false);
  const [gridDraft, setGridDraft] = useState<GearDraft | null>(null);
  const [gridInputActive, setGridInputActive] = useState(false);
  const [gridUndo, setGridUndo] = useState<{
    before: Envelope; after: Envelope; wasDirty: boolean; previousDraft: GearDraft | null; reverse: CellEdit[];
  } | null>(null);
  const [savedGridUndo, setSavedGridUndo] = useState<{ planId: string; version: number; reverse: CellEdit[] } | null>(null);
  const [gearConflict, setGearConflict] = useState<{ latest: Envelope; conflicts: GearConflict[]; edits: CellEdit[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [mobileNav, setMobileNav] = useState(false);
  const [modal, setModal] = useState<'new' | 'settings' | 'participant' | 'gear' | 'generate' | 'distribute' | 'export' | 'invite' | null>(null);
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
          if (result.access.role === 'member') setView('tasks');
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
  const canBalance = may('distribution');
  const canGear = (category: Gear['category']) => may(gearPermission(category));
  const items = trip ? getCargo(trip) : [];
  const days = trip ? daysCount(trip) : 0;
  const total = items.reduce((s, i) => s + (i.weight_g ?? 0), 0);
  const packed = items.filter(i => i.packed).length;
  const loads = Object.fromEntries((trip?.participants || []).map(p => [p.id, items.filter(i => trip?.assignments[i.id] === p.id).reduce((s, i) => s + (i.weight_g ?? 0), 0)]));
  const assignedAll = trip && items.length > 0 && items.every(i => trip.participants.some(p => p.id === trip.assignments[i.id]));
  const distributionValid = !!(trip?.distribution_hash && data?.summary.distribution_valid && assignedAll);
  const unknownWeights = items.some(item => item.weight_g == null);
  const progress = items.length ? Math.round(packed / items.length * 100) : 0;
  const warnings = trip ? dirty && canEdit ? menuWarnings(trip) : data?.summary.warnings ?? [] : [];

  function edit(change: (draft: Trip) => void, affectsBalance = true, gearEdits?: CellEdit[]) {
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
      before: data, after: updated, wasDirty: dirty, previousDraft: gridDraft,
      reverse: trackGearEdits(data.trip, gearEdits).changes.map(({ rowId, columnId, original }) => ({ rowId, columnId, value: original })),
    } : null);
    setSavedGridUndo(null);
    setGridDraft(gearEdits && (!dirty || gridDraft?.tripId === data.trip.id)
      ? trackGearEdits(data.trip, gearEdits, dirty ? gridDraft : null) : null);
    setData(updated);
    setDirty(true); setError('');
  }
  async function run(task: () => Promise<void>) {
    setBusy(true); setError('');
    try { await task(); } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось выполнить действие'); } finally { setBusy(false); }
  }
  const close = () => { if (!busy) setModal(null); };
  const navigate = (v: View) => {
    if (v !== view && sectionPending && !window.confirm('В этом разделе есть несохранённые правки. Перейти без сохранения?')) return;
    setView(v);
    setMobileNav(false);
  };
  const updateList = (t: Trip) => setTrips(old => [
    { id: t.id, title: t.title, region: t.region, start_date: t.start_date, status: t.status },
    ...old.filter(x => x.id !== t.id),
  ]);
  function applySaved(result: Envelope, updateSidebar = true) {
    setData(result);
    setGridUndo(null);
    setSavedGridUndo(null);
    setGridDraft(null);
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
  const autoSaveGear = useEffectEvent(() => save(true));
  useEffect(() => {
    if (!active || !dirty || !gridDraft?.changes.length || gridDraft.tripId !== trip?.id ||
      gridInputActive || busy || saveFailed || gearConflict || modal || expired || inviteToken) return;
    const timer = window.setTimeout(autoSaveGear, 650);
    return () => window.clearTimeout(timer);
  }, [active, dirty, gridDraft, trip?.id, gridInputActive, busy, saveFailed, gearConflict, modal, expired, inviteToken]);

  const canUndoGrid = active && !busy && (gridUndo?.after === data ||
    !dirty && !!trip && savedGridUndo?.planId === trip.id && savedGridUndo.version === trip.version);

  function undoGrid() {
    if (!canUndoGrid) return;
    if (gridUndo?.after === data) {
      setData(gridUndo.before);
      setGridUndo(null);
      setGridDraft(gridUndo.previousDraft);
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
  function switchTrip(id: string, nextView: View = 'overview') {
    if ((dirty || sectionPending) && !window.confirm('Есть несохранённые изменения. Перейти к другому походу без их сохранения?')) return;
    void run(async () => { const result = await request<Envelope>(`/trips/${id}`); applySaved(result, false); setSavedAt(null); setSelectedPerson('all'); setView(nextView); });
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
  function openProposal(kind: 'generate' | 'distribute') {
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
      setData(id ? await request<Envelope>(`/trips/${id}`) : null); setDirty(false);
    });
  }
  function logout() {
    if ((dirty || sectionPending) && !window.confirm('Выйти без сохранения правок?')) return;
    void run(async () => { try { await request('/auth/logout', 'POST'); } catch (e) { if (!(e instanceof APIError) || e.status !== 401) throw e; } signedOut(); });
  }

  return <div className="app-shell">
    {mobileNav && <button className="nav-scrim" aria-label="Закрыть навигацию" onClick={() => setMobileNav(false)} />}
    <aside className={`sidebar ${mobileNav ? 'open' : ''}`}>
      <a className="brand" href="#" onClick={e => { e.preventDefault(); navigate('overview'); }}><span className="brand-symbol"><Mountain size={26} strokeWidth={1.7} /></span><span>тропа<span className="brand-dot">.</span></span></a>
      <div className="workspace-label">ВАШЕ ПРОСТРАНСТВО</div>
      <div className="trip-select"><Compass size={18} /><select aria-label="Выбрать поход" value={groupId || ''} onChange={e => switchTrip(e.target.value)} disabled={busy}>{trips.map(t => <option value={t.id} key={t.id}>{t.title}{t.status === 'archived' ? ' · архив' : ''}</option>)}</select><ChevronDown size={14} /></div>
      {data?.outings && data.outings.entries.length > 1 && <div className="trip-select">
        <select aria-label="Выбрать выезд" value={trip?.id} onChange={e => switchTrip(e.target.value, view)} disabled={busy}>
          {data.outings.entries.map(entry => <option key={entry.id} value={entry.id}>{entry.id === groupId ? 'Основной маршрут' : entry.title}{entry.status === 'archived' ? ' · архив' : ''}</option>)}
        </select>
      </div>}
      <nav aria-label="Разделы похода">{navigation.map(({ id, label, icon: Icon }) => <button key={id} className={`nav-link ${view === id ? 'active' : ''}`} onClick={() => navigate(id)}><Icon size={19} strokeWidth={1.7} /><span>{label}</span>{id === 'participants' && trip && <small>{trip.participants.length}</small>}</button>)}</nav>
      <button className="new-trip" onClick={() => { if (!dirty || window.confirm('Перед созданием нового похода сохраните текущий. Продолжить без сохранения?')) setModal('new'); }} disabled={busy}><Plus size={17} />Новый поход</button>
      <div className="sidebar-bottom"><div className="account-controls"><strong>{session.user.name}</strong><span>{session.user.email}</span><button className="button secondary" disabled={busy} onClick={logout}>Выйти</button></div><div className="sidebar-note"><span className="tiny-mountain"><Tent size={24} strokeWidth={1.3} /></span><p>Меньше суеты.<br /><strong>Больше приключений.</strong></p><span className="note-line" /></div><div className="prototype-label"><span className="online-dot" />Локальный прототип <small>v0.2</small></div></div>
    </aside>
    <main className="main">
      <header className="topbar"><div className="breadcrumbs"><button className="icon-button mobile-menu" aria-label="Открыть навигацию" onClick={() => setMobileNav(true)}><Menu size={21} /></button><span className="breadcrumb-root">Мои походы</span><ChevronRight size={14} /><strong>{navigation.find(n => n.id === view)?.label}</strong></div><div className="topbar-end"><span className={`save-state ${dirty ? 'unsaved' : ''}`}><span />{saving ? 'Сохраняем…' : dirty ? saveFailed ? 'Не сохранено' : 'Есть изменения'
          : savedAt ? `Сохранено в ${savedAt.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}` : 'Всё сохранено'}</span><button className="button secondary" disabled={busy} onClick={() => { void refresh(); }}><RefreshCw size={15} />Обновить</button></div></header>
      <div className="page-content">
        {view === 'overview' && trip && !isOuting && !dirty && !busy && <div className="toolbar">
          {canEdit && <OutingForm key={trip.id} trip={trip} onCreated={applySaved} />}
          {data?.access.role === 'organizer' && <TripTemplate key={`template-${trip.id}`} trip={trip} onCreated={applySaved} />}
        </div>}
        {error && <div className="error-banner" role="alert"><span>{error}</span><button className="icon-button" onClick={() => setError('')} aria-label="Закрыть сообщение"><X size={17} /></button></div>}
        {!trip ? <div className="loading-panel"><Mountain size={44} strokeWidth={1.2} /><h2>{error ? 'Не удалось загрузить походы' : loaded ? 'Начнём новый поход?' : 'Прокладываем тропу…'}</h2>{loaded && !error && <><p>Создайте поход или откройте ссылку-приглашение от организатора.</p><button className="button primary" onClick={() => setModal('new')}>Создать поход</button></>}{error && <button className="button primary" onClick={() => window.location.reload()}>Повторить подключение</button>}</div> : <>
          <div className="page-heading"><div><div className="eyebrow">ПЛАНИРУЕМ ВМЕСТЕ</div><h1>{view === 'overview' ? 'Хороший поход начинается здесь' : navigation.find(n => n.id === view)?.label}</h1><p>{({ overview: 'Один план для всей группы. От первой идеи до собранного рюкзака.', participants: 'Каждый важен. Учтём обязанности, привычки и комфортную нагрузку.', food: 'Вкусно, сытно и без лишнего веса. Меню на каждый день пути.', gear: 'Всё необходимое для маршрута — и ничего случайного.', balance: 'Общий груз, переносчики и целевые доли.', tasks: 'Покупки, фасовка и груз, назначенные участникам.', history: 'Предложения группы и изменения сохранённого плана.', route: 'Ходовые итоги считаются отдельно от переездов.', expenses: 'В баланс входят проведённые покупки.', medical: 'Черновик доступен автору.', calendar: 'Выберите даты встреч, тренировок и выездов.' })[view]}</p></div><div className="heading-actions"><button className="button secondary export-button" onClick={() => setModal('export')}><ArrowDownToLine size={16} /><span>Экспорт</span></button><EditButton allowed={active} className="button primary" onClick={() => save()} disabled={!dirty || busy || gridInputActive} title={gridInputActive ? 'Завершите ввод в ячейке' : undefined}><Check size={17} />{saving ? 'Сохраняем…' : saveFailed ? 'Повторить' : 'Сохранить'}</EditButton></div></div>
          <div className="access-notice" role="status">{!active ? 'Архивный поход доступен для просмотра.' : canEdit ? 'Вы организатор похода.' : 'Доступ к разделам и задачам зависит от вашей роли в походе.'}</div><fieldset className="workspace" disabled={busy}>
            {view === 'overview' && <>
              {data && <TripReadiness key={trip.id} data={data} disabled={dirty || busy} onChange={applySaved} onDelete={afterDeparture} />}
              {data?.access.role === 'organizer' && !isOuting && <PreparationSummary data={data} open={(target, gearFilter) => {
                if (gearFilter) { setFilter(gearFilter); setSearch(''); }
                navigate(target);
              }} />}
              <section className="panel workflow-panel"><h2>Условия похода</h2>
                <p>{trip.overnights ?? days - 1} ночёвок · {
                  { spring: 'Весна', summer: 'Лето', autumn: 'Осень', winter: 'Зима', unspecified: 'Сезон не указан' }[trip.season ?? 'unspecified']
                } · {{ all: 'Нагрев в любые приёмы пищи', breakfast_dinner: 'Горячие завтраки и ужины', none: 'Меню без нагрева' }[trip.hot_meals ?? 'all']}</p>
                {trip.conditions && <p>{trip.conditions}</p>}
                {trip.route_url && /^https?:\/\//i.test(trip.route_url) && <a href={trip.route_url} target="_blank" rel="noreferrer">Открыть маршрут</a>}
              </section>
              <section className="trip-hero"><Topography /><div className="hero-content"><div className="hero-label"><span /><span>НАШ СЛЕДУЮЩИЙ МАРШРУТ</span></div><h2>{trip.title}</h2><p><MapPin size={15} />{trip.region || 'Район пока не указан'}</p><div className="hero-meta"><span><CalendarDays size={16} />{dateRange(trip)}</span><i /><span><Footprints size={16} />Пеший · с палатками</span></div></div><EditButton allowed={canEdit} className="hero-edit" onClick={() => setModal('settings')} aria-label="Настройки похода"><Settings2 size={19} /></EditButton><span className="hero-caption">ПУТЬ СТАНОВИТСЯ БЛИЖЕ</span></section>
              <div className="stats-grid">{[
                { icon: Users, label: 'В команде', value: String(trip.participants.length), unit: 'участников', color: 'sage', note: 'У каждого своя роль' },
                { icon: CalendarDays, label: 'Продолжительность', value: String(days), unit: 'дней', color: 'sand', note: 'От старта до финиша' },
                { icon: Backpack, label: 'Общий груз', value: kg(total), unit: 'кг', color: 'lilac', note: unknownWeights ? 'Итог по известному весу' : 'Продукты и снаряжение' },
                { icon: Scale, label: 'В среднем на человека', value: kg(total / trip.participants.length), unit: 'кг', color: 'peach', note: 'Без учёта личных вещей' },
              ].map(({ icon: Icon, label, value, unit, color, note }) => <article className="stat-card" key={label}><div className="stat-top"><span>{label}</span><span className={`stat-icon ${color}`}><Icon size={17} strokeWidth={1.6} /></span></div><div className="stat-value">{value}<small>{unit}</small></div><p>{note}</p></article>)}</div>
              <div className="section-heading"><div><h2>Собираем поход по шагам</h2><p>Большое приключение складывается из маленьких деталей.</p></div><span className="subtle-label">ВАШ ПЛАН ПОДГОТОВКИ</span></div>
              <div className="steps-grid">{[
                { icon: Users, title: 'Собрать команду', description: 'Участники, обязанности и предпочтения', text: `${trip.participants.length} участников в группе`, go: 'participants' as View, color: 'sage', number: '01' },
                { icon: CookingPot, title: 'Продумать питание', description: 'Меню по дням и список продуктов', text: trip.meals.length ? `${trip.meals.length} приёмов пищи в плане` : 'Меню ждёт ваших идей', go: 'food' as View, color: 'sand', number: '02' },
                { icon: Scale, title: 'Распределить вес', description: 'Снаряжение и продукты по рюкзакам', text: distributionValid ? 'Вес распределён' : 'Нужен пересчёт нагрузки', go: 'balance' as View, color: 'lilac', number: '03' },
              ].map(s => <button className="step-card" key={s.title} onClick={() => navigate(s.go)}><div className="step-top"><span className={`step-icon ${s.color}`}><s.icon size={23} strokeWidth={1.4} /></span><span>{s.number}</span></div><h3>{s.title}</h3><p>{s.description}</p><div className="step-footer"><span><span className={`status-dot ${s.go === 'balance' && !distributionValid ? 'amber' : ''}`} />{s.text}</span><ArrowUpRight size={17} /></div></button>)}</div>
              <div className="overview-bottom"><section className="panel packing-panel"><div className="panel-heading"><div><h2>Рюкзаки сами себя не соберут</h2><p>Отмечайте вещи, которые уже упакованы.</p></div><span className="count-badge">{packed} / {items.length}</span></div><div className="progress-track"><span style={{ width: `${progress}%` }} /></div>{items.length ? items.filter(i => i.kind === 'gear').slice(0, 4).map(i => <label className={`packing-row ${i.packed ? 'is-packed' : ''}`} key={i.id}><input type="checkbox" disabled={!canBalance && !canGear(i.category as Gear['category'])} checked={i.packed} onChange={() => togglePacked(i)} /><span>{i.name}</span><small>{weight(i.weight_g)}</small></label>) : <p className="muted padded">Составьте план, чтобы начать сборы.</p>}<button className="panel-link" onClick={() => navigate('gear')}>Открыть всё снаряжение<ArrowRight size={16} /></button></section>
              <section className="panel team-panel"><div className="panel-heading"><div><h2>На одной тропе</h2><p>Хорошая компания — половина похода.</p></div><Users size={19} className="muted" /></div><div className="avatar-stack">{trip.participants.slice(0, 7).map((p, i) => <Avatar person={p} index={i} key={p.id} />)}{trip.participants.length > 7 && <span className="avatar more">+{trip.participants.length - 7}</span>}</div><div className="team-summary"><strong>{trip.participants.map(p => p.name.split(' ')[0]).slice(0, 3).join(', ')}{trip.participants.length > 3 ? ' и другие' : ''}</strong><span>{trip.participants.length} человек · один общий маршрут</span></div><div className="team-note"><Leaf size={18} /><p>Организатор выбирает категории переноски. Личные вещи на расчёт общего груза не влияют.</p></div><button className="panel-link" onClick={() => navigate('participants')}>Познакомиться с нагрузкой группы<ArrowRight size={16} /></button></section></div>
            </>}
            {view === 'participants' && <>{data && !isOuting && <Members key={trip.id} data={data} disabled={dirty || busy} onChange={applySaved} onLeave={afterDeparture} />}<div className="toolbar"><div className="toolbar-info"><EditButton allowed={canEdit && !isOuting} className="button secondary" onClick={() => { if (dirty) { setError('Сначала сохраните правки перед созданием приглашения.'); return; } setModal('invite'); }}>Пригласить</EditButton><span className="count-badge">{trip.participants.length} / 40</span><span>Вместе идём дальше</span></div><EditButton allowed={canEdit && !isOuting} className="button primary" disabled={trip.participants.length >= 40} onClick={() => { setPerson(null); setModal('participant'); }}><Plus size={17} />Добавить участника</EditButton></div><div className="participants-grid">{trip.participants.map((p, i) => <article className="participant-card" key={p.id}><div className="participant-head"><Avatar person={p} index={i} /><EditButton allowed={canEdit && !isOuting} className="icon-button" aria-label={`Изменить участника ${p.name}`} onClick={() => { setPerson(p); setModal('participant'); }}><Pencil size={16} /></EditButton></div><h2>{p.name}</h2><span className={`role-label ${p.role === 'Организатор' ? 'organizer' : ''}`}>{p.role}</span><div className="participant-metrics"><div><span>Личный вес</span><strong>{kg(p.base_weight_g)} <small>кг</small></strong></div><div><span>Общий груз</span><strong>{kg(loads[p.id] || 0)} <small>кг</small></strong></div></div><div className="participant-detail"><span>{p.gender === 'female' ? 'Женщина' : p.gender === 'male' ? 'Мужчина' : 'Пол не указан'}</span><span>Доля нагрузки <b>× {loadFactor(p)}</b></span></div><div className="diet-tags">{p.exclusions_hidden ? <span>Личные ограничения скрыты</span> : p.exclusions?.length ? p.exclusions.map(t => <span key={t}>Без: {t}</span>) : <span className="no-exclusions"><Check size={13} />Без указанных исключений</span>}</div></article>)}</div><div className="info-note"><Users size={18} /><p>Обязанность помогает договориться, кто за что отвечает. Права учётных записей задаются в управлении доступом к походу.</p></div></>}
            {view === 'route' && <ItineraryEditor key={trip.id} trip={trip} editable={!!canEdit} update={itinerary => edit(draft => { draft.itinerary = itinerary; }, false)} />}
            {view === 'calendar' && data && (isOuting
              ? <div className="panel padded"><button className="button secondary" onClick={() => groupId && switchTrip(groupId, 'calendar')}>Открыть календарь похода</button></div>
              : <TripCalendar key={trip.id} data={data} disabled={dirty || busy} onChange={applySaved} openOuting={switchTrip} />)}
            {view === 'participants' && canEdit && <CarryCategories trip={trip} update={edit} />}
            {view === 'participants' && data && <Tickets key={trip.id} data={data} disabled={dirty || busy} onChange={applySaved} />}
            {view === 'participants' && canEdit && groupId && isOuting && !dirty && !busy &&
              <OutingRoster key={trip.id} trip={trip} groupId={groupId} onSaved={applySaved} />}
            {view === 'expenses' && data && <Expenses key={trip.id} data={data} onPending={setSectionPending} />}
            {view === 'medical' && data && (isOuting
              ? <div className="panel padded"><button className="button secondary" onClick={() => groupId && switchTrip(groupId)}>Открыть основной поход</button></div>
              : <Medical key={trip.id} data={data} />)}
            {view === 'food' && <FoodPlanning key={trip.id} trip={trip} edit={edit} canEdit={may('food')} canBalance={canBalance}
              generate={canEdit ? () => openProposal('generate') : undefined} assign={assign} toggle={togglePacked}
              mixtures={data?.mixtures} preparationTask={canEdit && !dirty && !busy ? async title => {
                applySaved(await request<Envelope>(`/trips/${trip.id}/todos`, 'POST', { version: trip.version, title }));
              } : undefined}
              splitPackage={!dirty && !busy ? async (item, grams, carrier) => {
                applySaved(await request<Envelope>(`/trips/${trip.id}/food/split`, 'POST', {
                  version: trip.version, package_id: item.id, grams, carrier_id: carrier,
                }));
              } : undefined} />}
            {view === 'tasks' && data && <div key={trip.id}>
              {!isOuting && <div className="workflow-actions">
                <button className="button secondary" onClick={() => navigate('participants')}>Профиль и пищевая анкета</button>
                <button className="button secondary" onClick={() => navigate('medical')}>Медицинская анкета</button>
              </div>}
              <Todos data={data} disabled={dirty || busy} onChange={applySaved} />
              <PersonalKit tripId={trip.id} />
              <PersonalTasks data={data} disabled={dirty || busy || !!data.outings?.archived} onChange={applySaved} />
            </div>}
            {view === 'history' && data && <TripHistory key={trip.id} data={data} disabled={dirty || busy} onChange={applySaved} />}
            {view === 'gear' && <>
              <GearWorkspace key={trip.id} trip={trip} cargo={items} participantId={data?.access.participant_id}
                canGear={category => !busy && canGear(category)} canBalance={canBalance && !busy} active={active && !busy}
                dirty={dirty} filter={filter} search={search} onFilter={setFilter} onSearch={setSearch}
                onEditorActive={setGridInputActive} onEdit={edits => edit(draft => applyGearChanges(draft, edits), true, edits)}
                onUndo={canUndoGrid ? undoGrid : undefined}
                onDetails={item => { setGear(item); setModal('gear'); }}
                onAdd={categories.some(canGear) ? () => { setGear(null); setModal('gear'); } : undefined}
                onSuggest={canEdit ? () => openProposal('generate') : undefined}
                onReceive={receiveGear} />
              <details className="gear-workspace__load"><summary>Комплекты, предложения и топливо</summary>
                <EquipmentPlanning key={trip.id} trip={trip} report={dirty ? undefined : data?.equipment} edit={edit}
                  participantId={data?.access.participant_id} canOffer={active} canManageGear={may('equipment')}
                  canManageRepair={may('repair')} canManageFirstAid={may('first_aid')} canConfirm={!!canEdit} />
              </details>
            </>}
            {view === 'balance' && <><div className="balance-toolbar"><div><span className={`state-pill ${distributionValid ? 'good' : 'waiting'}`}>{distributionValid ? <CircleCheck size={14} /> : <RefreshCw size={14} />}{distributionValid ? 'Распределение актуально' : 'Требуется пересчёт'}</span><p>{distributionValid ? 'Можно перенести вещи вручную и закрепить удачные назначения.' : 'Рассчитайте нагрузку после изменения участников, меню или снаряжения.'}</p></div><EditButton allowed={canBalance} className="button primary" onClick={() => openProposal('distribute')}><RefreshCw size={16} />Распределить вес</EditButton></div><div className="balance-settings"><span><Scale size={18} />Распределяем только общий груз</span><span className="muted">Коэффициенты категорий влияют только на переноску · порции одинаковые</span></div>
              <LoadBreakdown trip={trip} cargo={items} />
              <div className="section-heading"><div><h2>Кто что несёт</h2><p>Закреплённые назначения сохраняются при пересчёте.</p></div><span className="count-badge">{items.length} единиц · {kg(total)} кг</span></div><div className="toolbar"><div className="category-tabs compact">{['Все', 'Снаряжение', 'Продукты'].map(c => <button key={c} className={cargoFilter === c ? 'active' : ''} onClick={() => setCargoFilter(c)}>{c}</button>)}</div><select aria-label="Фильтр по участнику" value={selectedPerson} onChange={e => setSelectedPerson(e.target.value)}><option value="all">Все участники</option><option value="none">Не назначено</option>{trip.participants.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div><section className="panel table-panel"><div className="table-scroll"><table><thead><tr><th>Что берём</th><th className="align-right">Вес</th><th>Кто несёт</th><th className="align-center">Закрепить</th><th className="align-center">В рюкзаке</th></tr></thead><tbody>{items.filter(i => (cargoFilter === 'Все' || (cargoFilter === 'Продукты' ? i.kind === 'food' : i.kind === 'gear')) && (selectedPerson === 'all' || (selectedPerson === 'none' ? !trip.assignments[i.id] : trip.assignments[i.id] === selectedPerson))).map(i => <tr key={i.id}><td className="name-cell"><span className={`cargo-symbol ${i.kind === 'food' ? 'sand' : 'sage'}`}>{i.kind === 'food' ? <CookingPot size={14} /> : <Tent size={14} />}</span>{i.name}</td><td className="weight-cell">{weight(i.weight_g)}</td><td><select disabled={!canBalance} className="assignee-select" aria-label={`Кто несёт: ${i.name}`} value={trip.assignments[i.id] || ''} onChange={e => assign(i.id, e.target.value)}><option value="">Не назначено</option>{trip.participants.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></td><td className="align-center"><EditButton allowed={canBalance} className={`icon-button lock-button ${trip.locked_ids.includes(i.id) ? 'locked' : ''}`} aria-label={`${trip.locked_ids.includes(i.id) ? 'Открепить' : 'Закрепить'}: ${i.name}`} disabled={!trip.assignments[i.id]} aria-pressed={trip.locked_ids.includes(i.id)} onClick={() => edit(t => { t.locked_ids = t.locked_ids.includes(i.id) ? t.locked_ids.filter(x => x !== i.id) : [...t.locked_ids, i.id]; })}>{trip.locked_ids.includes(i.id) ? <LockKeyhole size={16} /> : <UnlockKeyhole size={16} />}</EditButton></td><td className="align-center"><input disabled={!canBalance} type="checkbox" aria-label={`В рюкзаке: ${i.name}`} checked={i.packed} onChange={() => togglePacked(i)} /></td></tr>)}</tbody></table></div>{!items.length && <Empty icon={Backpack} title="Пока нечего распределять" text="Сначала составьте меню или добавьте снаряжение." />}</section></>}
          </fieldset>
          {!!warnings.length && <div className="plan-warnings"><strong>На что обратить внимание</strong>{warnings.map(w => <p key={w}>{w}</p>)}</div>}
          <footer className="page-footer"><span><Mountain size={15} />Тропа · к приключениям готовы вместе</span><span>Все массы можно уточнить вручную</span></footer>
        </>}
      </div>
    </main>
    {canEdit && trip && modal === 'invite' && <Invitations trip={trip} close={close} />}
    {inviteToken && loaded && !expired && <JoinInvitation token={inviteToken} close={clearInvitation} beforeAccept={() => !dirty || window.confirm('Открыть поход из приглашения без сохранения текущих правок? Сначала можно скачать их через экспорт.')} joined={result => { setData(result); updateList(result.trip); setDirty(false); setModal(null); setView(result.access.role === 'member' ? 'tasks' : 'overview'); clearInvitation(); }} />}
    {expired && <Reauthenticate session={session} restored={result => { setCSRF(result.csrf_token); setExpired(false); setError('Сессия восстановлена. Повторите действие.'); }} />}
    {gearConflict && !expired && <GearConflictDialog conflicts={gearConflict.conflicts}
      onClose={() => { setGearConflict(null); setError('План изменился на сервере. Черновик сохранён на экране.'); setSaveFailed(true); }}
      onApply={edits => {
        const { latest, edits: independent } = gearConflict;
        setGearConflict(null);
        runSave(() => saveRebasedGear(latest, [...independent, ...edits]));
      }} />}
    {toast && <div className="toast" role="status"><CircleCheck size={18} />{toast}<button className="icon-button" aria-label="Закрыть уведомление" onClick={() => setToast('')}><X size={15} /></button></div>}
    {(modal === 'new' || (modal === 'settings' && canEdit)) && <TripEditor trip={modal === 'settings' ? trip || null : null} close={close} busy={busy} error={error} submit={draft => { if (modal === 'new') void run(async () => { draft.participants[0].name = session.user.name; const result = await request<Envelope>('/trips', 'POST', draft); setData(result); setDirty(false); updateList(result.trip); setModal(null); setView('overview'); setToast('Поход создан. Начните с участников.'); }); else { edit(t => { Object.assign(t, draft); }); setModal(null); } }} />}
    {canEdit && modal === 'participant' && trip && <ParticipantEditor participant={person} carryCategories={trip.carry_categories ?? defaultCarryCategories} close={close} submit={participant => {
      edit(draft => {
        draft.participants = person ? draft.participants.map(row => row.id === participant.id ? participant : row) : [...draft.participants, participant];
      });
      setModal(null);
    }} />}
    {active && modal === 'gear' && <GearEditor allowedCategories={categories.filter(canGear)} gear={gear} trackingOnly={!!gear && generatedGear(gear)} close={close} submit={g => { edit(t => { t.gear = gear ? t.gear.map(x => x.id === g.id ? { ...g, packed: gear.weight_g === g.weight_g ? g.packed : false } : x) : [...t.gear, g]; }); setModal(null); }} remove={() => gear && removeCargo(`gear_${gear.id}`, t => { t.gear = t.gear.filter(x => x.id !== gear.id); })} />}
    {trip && (modal === 'generate' || modal === 'distribute') && <PlanOptions trip={trip} kind={modal === 'generate' ? 'generation' : 'distribution'} close={close} applied={result => {
      applySaved(result);
      setModal(null);
      setToast('Предложение применено и сохранено');
    }} />}
    {modal === 'export' && trip && data && <TripExports trip={trip} participantId={data.access.participant_id} dirty={dirty} current={distributionValid} close={close} />}
  </div>;
}
