import { useEffect, useState } from 'react';
import { ArrowDownToLine, ArrowRight, ArrowUpRight, Backpack, CalendarDays, Check, CheckCheck, ChevronDown, ChevronRight, CircleCheck, Clock3, Compass, CookingPot, Download, Flame, Footprints, LayoutDashboard, Leaf, LockKeyhole, MapPin, Menu, Mountain, Pencil, Plus, RefreshCw, Scale, Search, Settings2, Sparkles, Tent, UnlockKeyhole, Users, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { GearEditor, MealEditor, Modal, ParticipantEditor, TripEditor } from './Editors';
import { categories } from './types';
import Packing from './Packing';
import AccountGate, { Reauthenticate } from './Auth';
import { Invitations, JoinInvitation } from './Invitations';
import type { AccountSession, Cargo, Envelope, Gear, Meal, Participant, Trip, TripBrief, View } from './types';
import { APIError, balanceKey, dateRange, daysCount, download, exportCSV, getCargo, kcalPerDay, kg, loadFactor, mealWeight, menuWarnings, request, setCSRF, sharedTrip, weight } from './utils';

function EditButton({ allowed, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { allowed: boolean }) {
  return allowed ? <button {...props} /> : null;
}

const navigation: { id: View; label: string; icon: LucideIcon }[] = [
  { id: 'overview', label: 'Обзор похода', icon: LayoutDashboard }, { id: 'participants', label: 'Участники', icon: Users },
  { id: 'food', label: 'Питание', icon: CookingPot }, { id: 'gear', label: 'Снаряжение', icon: Tent }, { id: 'balance', label: 'Распределение', icon: Scale },
];
const palette = ['sage', 'peach', 'lilac', 'blue', 'sand', 'rose'];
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [mobileNav, setMobileNav] = useState(false);
  const [modal, setModal] = useState<'new' | 'settings' | 'participant' | 'gear' | 'meal' | 'generate' | 'export' | 'invite' | null>(null);
  const [expired, setExpired] = useState(false);
  const [inviteToken, setInviteToken] = useState(() => window.location.hash.startsWith('#invite=') ? window.location.hash.slice(8) : '');
  const [loaded, setLoaded] = useState(false);
  const [person, setPerson] = useState<Participant | null>(null);
  const [gear, setGear] = useState<Gear | null>(null);
  const [meal, setMeal] = useState<Meal | null>(null);
  const [variant, setVariant] = useState('balanced');
  const [day, setDay] = useState(1);
  const [foodView, setFoodView] = useState<'menu' | 'shopping' | 'packing'>('menu');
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
        if (active) setData(result);
      }
    }).catch(e => { if (active) setError(e.message); }).finally(() => { if (active) setLoaded(true); });
    return () => { active = false; };
  }, []);
  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(''), 4500); return () => clearTimeout(t); } }, [toast]);
  useEffect(() => { const fn = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); }; window.addEventListener('beforeunload', fn); return () => window.removeEventListener('beforeunload', fn); }, [dirty]);
  useEffect(() => {
    const expire = () => setExpired(true);
    const hash = () => { if (window.location.hash.startsWith('#invite=')) setInviteToken(window.location.hash.slice(8)); };
    window.addEventListener('session-expired', expire); window.addEventListener('hashchange', hash);
    return () => { window.removeEventListener('session-expired', expire); window.removeEventListener('hashchange', hash); };
  }, []);

  const trip = data?.trip;
  const canEdit = !!data?.access.can_edit;
  const items = trip ? getCargo(trip) : [];
  const days = trip ? daysCount(trip) : 0;
  const total = items.reduce((s, i) => s + i.weight_g, 0);
  const packed = items.filter(i => i.packed).length;
  const foodG = items.filter(i => i.kind === 'food').reduce((s, i) => s + i.weight_g, 0);
  const loads = Object.fromEntries((trip?.participants || []).map(p => [p.id, items.filter(i => trip?.assignments[i.id] === p.id).reduce((s, i) => s + i.weight_g, 0)]));
  const assignedAll = trip && items.length > 0 && items.every(i => trip.participants.some(p => p.id === trip.assignments[i.id]));
  const distributionValid = !!(trip?.distribution_hash && data?.summary.distribution_valid && assignedAll);
  const activeDay = Math.min(day, days || 1);
  const progress = items.length ? Math.round(packed / items.length * 100) : 0;
  const warnings = trip ? canEdit ? menuWarnings(trip) : data?.summary.warnings || [] : [];

  function edit(change: (draft: Trip) => void, affectsBalance = true) {
    if (!data || !canEdit) return;
    const next = structuredClone(data.trip); change(next);
    next.participants = next.participants.map(p => ({ ...p, load_factor: loadFactor(p) }));
    const ids = new Set(getCargo(next).map(i => i.id));
    next.assignments = Object.fromEntries(Object.entries(next.assignments).filter(([id, pid]) => ids.has(id) && next.participants.some(p => p.id === pid)));
    next.locked_ids = next.locked_ids.filter(id => ids.has(id) && next.assignments[id]);
    next.food_packing = Object.fromEntries(Object.entries(next.food_packing).filter(([id]) => ids.has(id)));
    const previous = new Map(getCargo(data.trip).map(i => [i.id, i]));
    for (const item of getCargo(next)) {
      const old = previous.get(item.id);
      if (item.kind === 'food' && next.food_packing[item.id] && (!old || old.weight_g !== item.weight_g || JSON.stringify(old.uses) !== JSON.stringify(item.uses))) next.food_packing[item.id].packed = false;
      if (item.kind === 'gear' && old && data.trip.assignments[item.id] !== next.assignments[item.id]) {
        const g = next.gear.find(g => `gear_${g.id}` === item.id); if (g) g.packed = false;
      }
    }
    affectsBalance = affectsBalance && balanceKey(next) !== balanceKey(data.trip);
    if (affectsBalance) next.distribution_hash = null;
    setData({ ...data, trip: next, summary: { ...data.summary, distribution_valid: affectsBalance ? false : data.summary.distribution_valid } });
    setDirty(true); setError('');
  }
  async function run(task: () => Promise<void>) {
    setBusy(true); setError('');
    try { await task(); } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось выполнить действие'); } finally { setBusy(false); }
  }
  const close = () => { if (!busy) setModal(null); };
  const navigate = (v: View) => { setView(v); setMobileNav(false); };
  const updateList = (t: Trip) => setTrips(old => [{ id: t.id, title: t.title, region: t.region, start_date: t.start_date }, ...old.filter(x => x.id !== t.id)]);
  function save() { if (!trip || !canEdit) return; void run(async () => { const result = await request<Envelope>(`/trips/${trip.id}`, 'PUT', trip); setData(result); setDirty(false); updateList(result.trip); setToast('Изменения сохранены'); }); }
  function switchTrip(id: string) {
    if (dirty && !window.confirm('Есть несохранённые изменения. Перейти к другому походу без их сохранения?')) return;
    void run(async () => { const result = await request<Envelope>(`/trips/${id}`); setData(result); setDirty(false); setDay(1); setSelectedPerson('all'); setView('overview'); });
  }
  function togglePacked(item: Cargo) { edit(t => { if (item.kind === 'gear') t.gear = t.gear.map(g => `gear_${g.id}` === item.id ? { ...g, packed: !g.packed } : g); else t.food_packing[item.id] = { packaging_g: item.packaging_g!, packed: !item.packed }; }, false); }
  function removeCargo(id: string, change: (t: Trip) => void) {
    if (!window.confirm('Удалить эту позицию из плана?')) return;
    edit(t => { change(t); delete t.assignments[id]; t.locked_ids = t.locked_ids.filter(x => x !== id); }); setModal(null);
  }
  function assign(id: string, participantId: string) {
    if (!trip) return;
    edit(t => { if (participantId) t.assignments[id] = participantId; else { delete t.assignments[id]; t.locked_ids = t.locked_ids.filter(x => x !== id); } }, trip.locked_ids.includes(id) || !participantId);
  }
  function balance() { if (!trip || !canEdit) return; void run(async () => { const result = await request<Envelope>('/plan/distribute', 'POST', trip); setData(result); setDirty(true); setToast('Вес распределён. Сохраните результат, когда закончите правки.'); }); }
  function generate() { if (!trip || !canEdit) return; void run(async () => { const result = await request<Envelope>('/plan/generate', 'POST', { trip, variant }); setData(result); setDirty(true); setModal(null); setToast('План составлен. Проверьте меню и вес вещей перед распределением.'); }); }

  function clearInvitation() { setInviteToken(''); window.history.replaceState(null, '', window.location.pathname + window.location.search); }
  async function refresh() {
    if (dirty && !window.confirm('Обновить план и убрать несохранённые правки? Сначала можно скачать их через экспорт.')) return;
    await run(async () => {
      const list = await request<TripBrief[]>('/trips'); setTrips(list);
      const id = list.some(t => t.id === trip?.id) ? trip!.id : list[0]?.id;
      setData(id ? await request<Envelope>(`/trips/${id}`) : null); setDirty(false);
    });
  }
  function logout() {
    if (dirty && !window.confirm('Выйти без сохранения правок? Сначала можно скачать их через экспорт.')) return;
    void run(async () => { try { await request('/auth/logout', 'POST'); } catch (e) { if (!(e instanceof APIError) || e.status !== 401) throw e; } signedOut(); });
  }

  return <div className="app-shell">
    {mobileNav && <button className="nav-scrim" aria-label="Закрыть навигацию" onClick={() => setMobileNav(false)} />}
    <aside className={`sidebar ${mobileNav ? 'open' : ''}`}>
      <a className="brand" href="#" onClick={e => { e.preventDefault(); navigate('overview'); }}><span className="brand-symbol"><Mountain size={26} strokeWidth={1.7} /></span><span>тропа<span className="brand-dot">.</span></span></a>
      <div className="workspace-label">ВАШЕ ПРОСТРАНСТВО</div>
      <div className="trip-select"><Compass size={18} /><select aria-label="Выбрать поход" value={trip?.id || ''} onChange={e => switchTrip(e.target.value)} disabled={busy}>{trips.map(t => <option value={t.id} key={t.id}>{t.title}</option>)}</select><ChevronDown size={14} /></div>
      <nav aria-label="Разделы похода">{navigation.map(({ id, label, icon: Icon }) => <button key={id} className={`nav-link ${view === id ? 'active' : ''}`} onClick={() => navigate(id)}><Icon size={19} strokeWidth={1.7} /><span>{label}</span>{id === 'participants' && trip && <small>{trip.participants.length}</small>}</button>)}</nav>
      <button className="new-trip" onClick={() => { if (!dirty || window.confirm('Перед созданием нового похода сохраните текущий. Продолжить без сохранения?')) setModal('new'); }} disabled={busy}><Plus size={17} />Новый поход</button>
      <div className="sidebar-bottom"><div className="account-controls"><strong>{session.user.name}</strong><span>{session.user.email}</span><button className="button secondary" disabled={busy} onClick={logout}>Выйти</button></div><div className="sidebar-note"><span className="tiny-mountain"><Tent size={24} strokeWidth={1.3} /></span><p>Меньше суеты.<br /><strong>Больше приключений.</strong></p><span className="note-line" /></div><div className="prototype-label"><span className="online-dot" />Локальный прототип <small>v0.2</small></div></div>
    </aside>
    <main className="main">
      <header className="topbar"><div className="breadcrumbs"><button className="icon-button mobile-menu" aria-label="Открыть навигацию" onClick={() => setMobileNav(true)}><Menu size={21} /></button><span className="breadcrumb-root">Мои походы</span><ChevronRight size={14} /><strong>{navigation.find(n => n.id === view)?.label}</strong></div><div className="topbar-end"><span className={`save-state ${dirty ? 'unsaved' : ''}`}><span />{dirty ? 'Есть изменения' : 'Всё сохранено'}</span><button className="button secondary" disabled={busy} onClick={() => { void refresh(); }}><RefreshCw size={15} />Обновить</button></div></header>
      <div className="page-content">
        {error && <div className="error-banner" role="alert"><span>{error}</span><button className="icon-button" onClick={() => setError('')} aria-label="Закрыть сообщение"><X size={17} /></button></div>}
        {!trip ? <div className="loading-panel"><Mountain size={44} strokeWidth={1.2} /><h2>{error ? 'Не удалось загрузить походы' : loaded ? 'Начнём новый поход?' : 'Прокладываем тропу…'}</h2>{loaded && !error && <><p>Создайте поход или откройте ссылку-приглашение от организатора.</p><button className="button primary" onClick={() => setModal('new')}>Создать поход</button></>}{error && <button className="button primary" onClick={() => window.location.reload()}>Повторить подключение</button>}</div> : <>
          <div className="page-heading"><div><div className="eyebrow">ПЛАНИРУЕМ ВМЕСТЕ</div><h1>{view === 'overview' ? 'Хороший поход начинается здесь' : navigation.find(n => n.id === view)?.label}</h1><p>{({ overview: 'Один план для всей группы. От первой идеи до собранного рюкзака.', participants: 'Каждый важен. Учтём обязанности, привычки и комфортную нагрузку.', food: 'Вкусно, сытно и без лишнего веса. Меню на каждый день пути.', gear: 'Всё необходимое для маршрута — и ничего случайного.', balance: 'Общая ноша, равное участие. Найдём место для каждой вещи.' })[view]}</p></div><div className="heading-actions"><button className="button secondary export-button" onClick={() => setModal('export')}><ArrowDownToLine size={16} /><span>Экспорт</span></button><EditButton allowed={canEdit} className="button primary" onClick={save} disabled={!dirty || busy}><Check size={17} />{busy ? 'Подождите…' : 'Сохранить'}</EditButton></div></div>
          <div className="access-notice" role="status">{canEdit ? 'Вы организатор: можете изменять план и приглашать участников.' : 'Вы участник: доступны просмотр и экспорт. План изменяет организатор.'}</div><fieldset className="workspace" disabled={busy}>
            {view === 'overview' && <>
              <section className="trip-hero"><Topography /><div className="hero-content"><div className="hero-label"><span /><span>НАШ СЛЕДУЮЩИЙ МАРШРУТ</span></div><h2>{trip.title}</h2><p><MapPin size={15} />{trip.region || 'Район пока не указан'}</p><div className="hero-meta"><span><CalendarDays size={16} />{dateRange(trip)}</span><i /><span><Footprints size={16} />Пеший · с палатками</span></div></div><EditButton allowed={canEdit} className="hero-edit" onClick={() => setModal('settings')} aria-label="Настройки похода"><Settings2 size={19} /></EditButton><span className="hero-caption">ПУТЬ СТАНОВИТСЯ БЛИЖЕ</span></section>
              <div className="stats-grid">{[
                { icon: Users, label: 'В команде', value: String(trip.participants.length), unit: 'участников', color: 'sage', note: 'У каждого своя роль' },
                { icon: CalendarDays, label: 'Продолжительность', value: String(days), unit: 'дней', color: 'sand', note: 'От старта до финиша' },
                { icon: Backpack, label: 'Общий груз', value: kg(total), unit: 'кг', color: 'lilac', note: 'Продукты и снаряжение' },
                { icon: Scale, label: 'В среднем на человека', value: kg(total / trip.participants.length), unit: 'кг', color: 'peach', note: 'Без учёта личных вещей' },
              ].map(({ icon: Icon, label, value, unit, color, note }) => <article className="stat-card" key={label}><div className="stat-top"><span>{label}</span><span className={`stat-icon ${color}`}><Icon size={17} strokeWidth={1.6} /></span></div><div className="stat-value">{value}<small>{unit}</small></div><p>{note}</p></article>)}</div>
              <div className="section-heading"><div><h2>Собираем поход по шагам</h2><p>Большое приключение складывается из маленьких деталей.</p></div><span className="subtle-label">ВАШ ПЛАН ПОДГОТОВКИ</span></div>
              <div className="steps-grid">{[
                { icon: Users, title: 'Собрать команду', description: 'Участники, обязанности и предпочтения', text: `${trip.participants.length} участников в группе`, go: 'participants' as View, color: 'sage', number: '01' },
                { icon: CookingPot, title: 'Продумать питание', description: 'Меню по дням и список продуктов', text: trip.meals.length ? `${trip.meals.length} приёмов пищи в плане` : 'Меню ждёт ваших идей', go: 'food' as View, color: 'sand', number: '02' },
                { icon: Scale, title: 'Распределить вес', description: 'Снаряжение и продукты по рюкзакам', text: distributionValid ? 'Вес распределён' : 'Нужен пересчёт нагрузки', go: 'balance' as View, color: 'lilac', number: '03' },
              ].map(s => <button className="step-card" key={s.title} onClick={() => navigate(s.go)}><div className="step-top"><span className={`step-icon ${s.color}`}><s.icon size={23} strokeWidth={1.4} /></span><span>{s.number}</span></div><h3>{s.title}</h3><p>{s.description}</p><div className="step-footer"><span><span className={`status-dot ${s.go === 'balance' && !distributionValid ? 'amber' : ''}`} />{s.text}</span><ArrowUpRight size={17} /></div></button>)}</div>
              <div className="overview-bottom"><section className="panel packing-panel"><div className="panel-heading"><div><h2>Рюкзаки сами себя не соберут</h2><p>Отмечайте вещи, которые уже упакованы.</p></div><span className="count-badge">{packed} / {items.length}</span></div><div className="progress-track"><span style={{ width: `${progress}%` }} /></div>{items.length ? items.filter(i => i.kind === 'gear').slice(0, 4).map(i => <label className={`packing-row ${i.packed ? 'is-packed' : ''}`} key={i.id}><input type="checkbox" disabled={!canEdit} checked={i.packed} onChange={() => togglePacked(i)} /><span>{i.name}</span><small>{weight(i.weight_g)}</small></label>) : <p className="muted padded">Составьте план, чтобы начать сборы.</p>}<button className="panel-link" onClick={() => navigate('gear')}>Открыть всё снаряжение<ArrowRight size={16} /></button></section>
              <section className="panel team-panel"><div className="panel-heading"><div><h2>На одной тропе</h2><p>Хорошая компания — половина похода.</p></div><Users size={19} className="muted" /></div><div className="avatar-stack">{trip.participants.slice(0, 7).map((p, i) => <Avatar person={p} index={i} key={p.id} />)}{trip.participants.length > 7 && <span className="avatar more">+{trip.participants.length - 7}</span>}</div><div className="team-summary"><strong>{trip.participants.map(p => p.name.split(' ')[0]).slice(0, 3).join(', ')}{trip.participants.length > 3 ? ' и другие' : ''}</strong><span>{trip.participants.length} человек · один общий маршрут</span></div><div className="team-note"><Leaf size={18} /><p>Общий груз делится по коэффициентам: 0,7 для женщин и 1 для остальных. Личные вещи на расчёт не влияют.</p></div><button className="panel-link" onClick={() => navigate('participants')}>Познакомиться с нагрузкой группы<ArrowRight size={16} /></button></section></div>
            </>}
            {view === 'participants' && <><div className="toolbar"><div className="toolbar-info"><EditButton allowed={canEdit} className="button secondary" onClick={() => { if (dirty) { setError('Сначала сохраните правки перед созданием приглашения.'); return; } setModal('invite'); }}>Пригласить</EditButton><span className="count-badge">{trip.participants.length} / 40</span><span>Вместе идём дальше</span></div><EditButton allowed={canEdit} className="button primary" disabled={trip.participants.length >= 40} onClick={() => { setPerson(null); setModal('participant'); }}><Plus size={17} />Добавить участника</EditButton></div><div className="participants-grid">{trip.participants.map((p, i) => <article className="participant-card" key={p.id}><div className="participant-head"><Avatar person={p} index={i} /><EditButton allowed={canEdit} className="icon-button" aria-label={`Изменить участника ${p.name}`} onClick={() => { setPerson(p); setModal('participant'); }}><Pencil size={16} /></EditButton></div><h2>{p.name}</h2><span className={`role-label ${p.role === 'Организатор' ? 'organizer' : ''}`}>{p.role}</span><div className="participant-metrics"><div><span>Личный вес</span><strong>{kg(p.base_weight_g)} <small>кг</small></strong></div><div><span>Общий груз</span><strong>{kg(loads[p.id] || 0)} <small>кг</small></strong></div></div><div className="participant-detail"><span>{p.gender === 'female' ? 'Женщина' : p.gender === 'male' ? 'Мужчина' : 'Пол не указан'}</span><span>Доля нагрузки <b>× {loadFactor(p)}</b></span></div><div className="diet-tags">{p.exclusions_hidden ? <span>Личные ограничения скрыты</span> : p.exclusions?.length ? p.exclusions.map(t => <span key={t}>Без: {t}</span>) : <span className="no-exclusions"><Check size={13} />Без указанных исключений</span>}</div></article>)}</div><div className="info-note"><Users size={18} /><p>Обязанность помогает договориться, кто за что отвечает. План редактирует организатор. Остальные участники просматривают и скачивают общие списки. Обязанности не меняют права доступа.</p></div></>}
            {view === 'food' && <><div className="toolbar"><div className="segmented"><button className={foodView === 'menu' ? 'selected' : ''} onClick={() => setFoodView('menu')}><CalendarDays size={15} />Меню</button><button className={foodView === 'shopping' ? 'selected' : ''} onClick={() => setFoodView('shopping')}><CookingPot size={15} />Продукты</button><button className={foodView === 'packing' ? 'selected' : ''} onClick={() => setFoodView('packing')}><Backpack size={15} />Раскладка</button></div><EditButton allowed={canEdit} className="button primary" onClick={() => setModal('generate')}><Sparkles size={16} />Составить план</EditButton></div><div className="food-summary"><span><Backpack size={17} /><strong>{kg(foodG)} кг</strong> продуктов с упаковкой</span><span><Flame size={17} /><strong>{trip.meals.length ? kcalPerDay(trip) : '—'}</strong> ккал / человек / день</span></div>
              {foodView === 'packing' ? <Packing readOnly={!canEdit} trip={trip} edit={edit} assign={assign} toggle={togglePacked} /> : foodView === 'menu' ? <><div className="day-tabs" aria-label="Дни похода">{Array.from({ length: days }, (_, i) => <button className={activeDay === i + 1 ? 'active' : ''} key={i} onClick={() => setDay(i + 1)}><span>День {i + 1}</span><small>{new Date(Date.parse(trip.start_date) + i * 86400000 + 43200000).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}</small></button>)}</div><div className="section-heading"><div><h2>Меню на {activeDay}-й день</h2><p>Все количества ниже — на всю группу.</p></div><EditButton allowed={canEdit} className="button secondary" onClick={() => { setMeal(null); setModal('meal'); }}><Plus size={16} />Добавить блюдо</EditButton></div>{trip.meals.filter(m => m.day === activeDay).length ? <div className="meals-grid">{trip.meals.filter(m => m.day === activeDay).map(m => <article className="meal-card" key={m.id}><div className="meal-top"><span className={`meal-kind ${m.kind === 'Перекус' ? 'snack' : ''}`}><CookingPot size={14} />{m.kind}</span><EditButton allowed={canEdit} className="icon-button" aria-label={`Изменить блюдо ${m.title}`} onClick={() => { setMeal(m); setModal('meal'); }}><Pencil size={16} /></EditButton></div><h3>{m.title}</h3><div className="meal-stats"><span><Users size={14} />{trip.participants.length} человек</span><span><Clock3 size={14} />{m.cooking_minutes ? `${m.cooking_minutes} мин` : 'Без готовки'}</span></div><div className="ingredient-list">{m.ingredients.map((i, k) => <div key={k}><span>{i.name}</span><span>{weight(Math.round(i.grams * trip.participants.length))}</span></div>)}</div><div className="meal-footer"><span>Продукты без тары · {m.ingredients.length} ингредиентов</span><strong>{weight(mealWeight(m, trip))}</strong></div></article>)}</div> : <Empty icon={CookingPot} title="Что будем есть в пути?" text="Составьте меню автоматически или добавьте любимое походное блюдо." action={<EditButton allowed={canEdit} className="button primary" onClick={() => setModal('generate')}><Sparkles size={16} />Предложить меню</EditButton>} />}</> : <section className="panel"><div className="panel-heading"><div><h2>Что положить в корзину</h2><p>Сумма ингредиентов всех приёмов пищи, без тары и округления до магазинных упаковок.</p></div><button className="icon-button" aria-label="Скачать список продуктов" onClick={() => { const lines = shoppingRows(trip); download('tropa-produkty.csv', '\ufeffПродукт;Граммы\r\n' + lines.map(i => `"${i.name.replaceAll('"', '""')}";${i.grams}`).join('\r\n'), 'text/csv;charset=utf-8'); }}><Download size={18} /></button></div>{shoppingRows(trip).length ? <div className="shopping-list">{shoppingRows(trip).map((i, index) => <div key={i.name}><span className="row-number">{String(index + 1).padStart(2, '0')}</span><span>{i.name}</span><strong>{weight(i.grams)}</strong></div>)}</div> : <Empty icon={CookingPot} title="Список пока пуст" text="Он появится, когда вы добавите блюда в меню." />}</section>}<div className="info-note"><Leaf size={18} /><p>Меню строится по общим исключениям группы. Проверьте нормы, состав продуктов и питание неполных дней. Показатели калорийности — справочные.</p></div></>}
            {view === 'gear' && <><div className="toolbar"><div className="search-field"><Search size={16} /><input aria-label="Поиск снаряжения" placeholder="Найти в снаряжении…" value={search} onChange={e => setSearch(e.target.value)} /></div><div className="toolbar-actions"><EditButton allowed={canEdit} className="button secondary" onClick={() => setModal('generate')}><Sparkles size={16} />Подобрать комплект</EditButton><EditButton allowed={canEdit} className="button primary" onClick={() => { setGear(null); setModal('gear'); }}><Plus size={16} />Добавить вещь</EditButton></div></div><div className="category-tabs">{['Все', ...categories].map(c => <button key={c} className={filter === c ? 'active' : ''} onClick={() => setFilter(c)}>{c}{c === 'Все' && <span>{trip.gear.length}</span>}</button>)}</div><section className="panel table-panel"><div className="table-scroll"><table><thead><tr><th className="checkbox-col"><span className="sr-only">Упаковано</span><CheckCheck size={16} /></th><th>Снаряжение</th><th>Категория</th><th>Владелец</th><th className="align-right">Вес</th><th><span className="sr-only">Действия</span></th></tr></thead><tbody>{trip.gear.filter(g => (filter === 'Все' || g.category === filter) && g.name.toLowerCase().includes(search.toLowerCase())).map(g => <tr key={g.id} className={g.packed ? 'packed-table-row' : ''}><td><input disabled={!canEdit} aria-label={`Упаковано: ${g.name}`} type="checkbox" checked={g.packed} onChange={() => togglePacked(items.find(i => i.id === `gear_${g.id}`)!)} /></td><td className="name-cell">{g.name}</td><td><span className="category-tag">{g.category}</span></td><td className="muted">{g.owner || '—'}</td><td className="weight-cell">{weight(g.weight_g)}</td><td><EditButton allowed={canEdit} className="icon-button" aria-label={`Изменить ${g.name}`} onClick={() => { setGear(g); setModal('gear'); }}><Pencil size={15} /></EditButton></td></tr>)}</tbody></table></div>{!trip.gear.filter(g => (filter === 'Все' || g.category === filter) && g.name.toLowerCase().includes(search.toLowerCase())).length && <Empty icon={Tent} title="Здесь пока ничего" text={search ? 'Попробуйте другое название или категорию.' : 'Добавьте вещь или подберите комплект автоматически.'} />}<div className="table-total"><span>{trip.gear.length} единиц снаряжения</span><strong>Всего {kg(total - foodG, 2)} кг</strong></div></section><div className="info-note"><Flame size={18} /><p>Шаблон топлива: 25 г газа на человека в день и запас 20%. Баллон 450 г учитывается с тарой как 660 г. Это предварительная оценка — завснар должен уточнить количество и фактические массы.</p></div></>}
            {view === 'balance' && <><div className="balance-toolbar"><div><span className={`state-pill ${distributionValid ? 'good' : 'waiting'}`}>{distributionValid ? <CircleCheck size={14} /> : <RefreshCw size={14} />}{distributionValid ? 'Распределение актуально' : 'Требуется пересчёт'}</span><p>{distributionValid ? 'Можно перенести вещи вручную и закрепить удачные назначения.' : 'Рассчитайте нагрузку после изменения участников, меню или снаряжения.'}</p></div><EditButton allowed={canEdit} className="button primary" onClick={balance}><RefreshCw size={16} />Распределить вес</EditButton></div><div className="balance-settings"><span><Scale size={18} />Распределяем только общий груз</span><span className="muted">Коэффициент женщины 0,7 · остальных 1 · порции одинаковые</span></div>
              <section className="panel load-panel"><div className="panel-heading"><div><h2>Общая нагрузка участников</h2><p>Продукты и снаряжение с учётом коэффициентов. Личный вес не участвует в распределении.</p></div><span className="count-badge">{kg(total)} кг</span></div>
              <div className="load-chart">{trip.participants.map((p, i) => <div className="load-row" key={p.id}><div className="load-person"><Avatar person={p} index={i} small /><span>{p.name}</span></div><div className="load-bar-track"><span className="shared-bar" style={{ width: `${loads[p.id] / Math.max(1, ...Object.values(loads)) * 100}%` }} /></div><strong>{kg(loads[p.id], 2)} <small>кг · × {loadFactor(p)}</small></strong></div>)}</div></section><div className="section-heading"><div><h2>Кто что несёт</h2><p>Закреплённые назначения сохраняются при пересчёте.</p></div><span className="count-badge">{items.length} единиц · {kg(total)} кг</span></div><div className="toolbar"><div className="category-tabs compact">{['Все', 'Снаряжение', 'Продукты'].map(c => <button key={c} className={cargoFilter === c ? 'active' : ''} onClick={() => setCargoFilter(c)}>{c}</button>)}</div><select aria-label="Фильтр по участнику" value={selectedPerson} onChange={e => setSelectedPerson(e.target.value)}><option value="all">Все участники</option><option value="none">Не назначено</option>{trip.participants.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div><section className="panel table-panel"><div className="table-scroll"><table><thead><tr><th>Что берём</th><th className="align-right">Вес</th><th>Кто несёт</th><th className="align-center">Закрепить</th><th className="align-center">В рюкзаке</th></tr></thead><tbody>{items.filter(i => (cargoFilter === 'Все' || (cargoFilter === 'Продукты' ? i.kind === 'food' : i.kind === 'gear')) && (selectedPerson === 'all' || (selectedPerson === 'none' ? !trip.assignments[i.id] : trip.assignments[i.id] === selectedPerson))).map(i => <tr key={i.id}><td className="name-cell"><span className={`cargo-symbol ${i.kind === 'food' ? 'sand' : 'sage'}`}>{i.kind === 'food' ? <CookingPot size={14} /> : <Tent size={14} />}</span>{i.name}</td><td className="weight-cell">{weight(i.weight_g)}</td><td><select disabled={!canEdit} className="assignee-select" aria-label={`Кто несёт: ${i.name}`} value={trip.assignments[i.id] || ''} onChange={e => assign(i.id, e.target.value)}><option value="">Не назначено</option>{trip.participants.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></td><td className="align-center"><EditButton allowed={canEdit} className={`icon-button lock-button ${trip.locked_ids.includes(i.id) ? 'locked' : ''}`} aria-label={`${trip.locked_ids.includes(i.id) ? 'Открепить' : 'Закрепить'}: ${i.name}`} disabled={!trip.assignments[i.id]} aria-pressed={trip.locked_ids.includes(i.id)} onClick={() => edit(t => { t.locked_ids = t.locked_ids.includes(i.id) ? t.locked_ids.filter(x => x !== i.id) : [...t.locked_ids, i.id]; })}>{trip.locked_ids.includes(i.id) ? <LockKeyhole size={16} /> : <UnlockKeyhole size={16} />}</EditButton></td><td className="align-center"><input disabled={!canEdit} type="checkbox" aria-label={`В рюкзаке: ${i.name}`} checked={i.packed} onChange={() => togglePacked(i)} /></td></tr>)}</tbody></table></div>{!items.length && <Empty icon={Backpack} title="Пока нечего распределять" text="Сначала составьте меню или добавьте снаряжение." />}</section></>}
          </fieldset>
          {!!warnings.length && <div className="plan-warnings"><strong>На что обратить внимание</strong>{warnings.map(w => <p key={w}>{w}</p>)}</div>}
          <footer className="page-footer"><span><Mountain size={15} />Тропа · к приключениям готовы вместе</span><span>Все массы можно уточнить вручную</span></footer>
        </>}
      </div>
    </main>
    {canEdit && trip && modal === 'invite' && <Invitations trip={trip} close={close} />}
    {inviteToken && loaded && !expired && <JoinInvitation token={inviteToken} close={clearInvitation} beforeAccept={() => !dirty || window.confirm('Открыть поход из приглашения без сохранения текущих правок? Сначала можно скачать их через экспорт.')} joined={result => { setData(result); updateList(result.trip); setDirty(false); setModal(null); setView('overview'); clearInvitation(); }} />}
    {expired && <Reauthenticate session={session} restored={result => { setCSRF(result.csrf_token); setExpired(false); setError('Сессия восстановлена. Повторите действие.'); }} />}
    {toast && <div className="toast" role="status"><CircleCheck size={18} />{toast}<button className="icon-button" aria-label="Закрыть уведомление" onClick={() => setToast('')}><X size={15} /></button></div>}
    {(modal === 'new' || (modal === 'settings' && canEdit)) && <TripEditor trip={modal === 'settings' ? trip || null : null} close={close} busy={busy} error={error} submit={draft => { if (modal === 'new') void run(async () => { draft.participants[0].name = session.user.name; const result = await request<Envelope>('/trips', 'POST', draft); setData(result); setDirty(false); updateList(result.trip); setModal(null); setView('overview'); setToast('Поход создан. Начните с участников.'); }); else { edit(t => { Object.assign(t, draft); }); setModal(null); } }} />}
    {canEdit && modal === 'participant' && trip && <ParticipantEditor participant={person} close={close} submit={p => { edit(t => { t.participants = person ? t.participants.map(x => x.id === p.id ? p : x) : [...t.participants, p]; }); setModal(null); }} remove={() => { if (person && data?.access.linked_participant_ids?.includes(person.id)) { setToast('Участник связан с аккаунтом. Удаление доступа будет добавлено отдельно.'); return; } if (trip.participants.length === 1) { setToast('В походе должен остаться хотя бы один участник'); return; } if (trip.locked_ids.some(id => trip.assignments[id] === person?.id)) { setToast('Сначала переназначьте закреплённые за участником вещи'); return; } if (window.confirm('Удалить участника? Его груз потребуется распределить заново.')) { edit(t => { t.participants = t.participants.filter(x => x.id !== person?.id); t.assignments = Object.fromEntries(Object.entries(t.assignments).filter(([, p]) => p !== person?.id)); }); setSelectedPerson('all'); setModal(null); } }} />}
    {canEdit && modal === 'gear' && <GearEditor gear={gear} close={close} submit={g => { edit(t => { t.gear = gear ? t.gear.map(x => x.id === g.id ? { ...g, packed: gear.weight_g === g.weight_g ? g.packed : false } : x) : [...t.gear, g]; }); setModal(null); }} remove={() => gear && removeCargo(`gear_${gear.id}`, t => { t.gear = t.gear.filter(x => x.id !== gear.id); })} />}
    {canEdit && modal === 'meal' && <MealEditor meal={meal} day={activeDay} close={close} submit={m => { edit(t => { t.meals = meal ? t.meals.map(x => x.id === m.id ? m : x) : [...t.meals, m]; }); setModal(null); }} remove={() => meal && removeCargo(`meal_${meal.id}`, t => { t.meals = t.meals.filter(x => x.id !== meal.id); })} />}
    {canEdit && modal === 'generate' && <Modal title="С чего начнём подготовку?" close={close}><p className="modal-intro">Выберите подход. Приложение составит меню по исключениям группы и предложит базовое снаряжение.</p><div className="variant-options">{[{ id: 'balanced', icon: Compass, title: 'Сбалансированный', text: 'Разнообразное меню и обычный темп готовки' }, { id: 'light', icon: FeatherIcon, title: 'Меньше веса', text: 'Более лёгкие блюда из подходящих рецептов' }, { id: 'simple', icon: Clock3, title: 'Проще готовить', text: 'Меньше времени у горелки, больше на маршрут' }].map(v => <label key={v.id} className={`variant-option ${variant === v.id ? 'selected' : ''}`}><input type="radio" name="variant" value={v.id} checked={variant === v.id} onChange={() => setVariant(v.id)} disabled={busy} /><v.icon size={22} strokeWidth={1.6} /><span><strong>{v.title}</strong><small>{v.text}</small></span>{variant === v.id && <CircleCheck size={18} />}</label>)}</div><p className="generation-warning">Новое предложение заменит текущее меню и снаряжение, сбросит упаковку и назначения. Это черновик: проверьте массы, состав аптечки и топлива.</p>{error && <p role="alert" className="inline-error">{error}</p>}<div className="modal-actions"><button className="button secondary" disabled={busy} onClick={close}>Отмена</button><button className="button primary" disabled={busy} onClick={generate}><Sparkles size={16} />{busy ? 'Составляем…' : 'Составить новый план'}</button></div></Modal>}
    {modal === 'export' && trip && <Modal title="План всегда под рукой" close={close}><p className="modal-intro">Выгрузите текущее состояние, включая несохранённые изменения. {distributionValid ? 'Распределение актуально.' : 'Распределение пока требует пересчёта.'}</p><div className="export-options"><button onClick={() => { exportCSV(trip); setModal(null); }}><Download size={21} /><span><strong>Кто что несёт</strong><small>CSV для таблиц · с массами и упаковкой</small></span><ArrowUpRight size={17} /></button><button onClick={() => { download('tropa-plan.json', JSON.stringify({ exported_at: new Date().toISOString(), draft: dirty, trip: sharedTrip(trip) }, null, 2), 'application/json'); setModal(null); }}><Backpack size={21} /><span><strong>План без личных ограничений</strong><small>JSON · меню, участники и снаряжение</small></span><ArrowUpRight size={17} /></button><button onClick={() => { setModal(null); setTimeout(() => window.print(), 100); }}><ArrowDownToLine size={21} /><span><strong>Распечатать этот раздел</strong><small>Печать или сохранение в PDF</small></span><ArrowUpRight size={17} /></button></div></Modal>}
  </div>;
}

const FeatherIcon = Leaf;
function shoppingRows(trip: Trip) {
  const rows = new Map<string, number>();
  const portions = trip.participants.length;
  for (const m of trip.meals) for (const i of m.ingredients) rows.set(i.name, (rows.get(i.name) || 0) + i.grams * portions);
  return [...rows].map(([name, grams]) => ({ name, grams: Math.round(grams) })).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}
