import { useState } from 'react';
import { Mountain, NotebookTabs, UserRound, Wallet, HeartPulse, Wrench, BriefcaseMedical, BookOpen, Utensils, ArrowRight, Backpack, CalendarDays, ClipboardList, CookingPot, History, LayoutDashboard, MapPin, Plus, Scale, Settings2, Tent, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { AccountSession, TripBrief, View } from './types';
import './workspace.css';

type Section = { id: View; label: string; icon: LucideIcon };
const groups: { title: string; sections: Section[] }[] = [
  { title: 'Поход', sections: [
    { id: 'overview', label: 'Обзор', icon: LayoutDashboard }, { id: 'preparation', label: 'Подготовка', icon: Backpack },
    { id: 'participants', label: 'Участники', icon: Users }, { id: 'route', label: 'Маршрут', icon: MapPin },
    { id: 'day', label: 'План дня', icon: NotebookTabs }, { id: 'calendar', label: 'Календарь', icon: CalendarDays },
  ] },
  { title: 'Снаряжение', sections: [
    { id: 'gear', label: 'Общее снаряжение', icon: Tent }, { id: 'personal-kit', label: 'Личное снаряжение', icon: Backpack },
    { id: 'repair', label: 'Ремнабор', icon: Wrench }, { id: 'first-aid', label: 'Аптечка', icon: BriefcaseMedical },
    { id: 'balance', label: 'Нагрузка', icon: Scale },
  ] },
  { title: 'Питание', sections: [
    { id: 'preferences', label: 'Предпочтения', icon: ClipboardList }, { id: 'food', label: 'Раскладка', icon: CookingPot },
    { id: 'norms', label: 'Нормы', icon: Utensils }, { id: 'catalog', label: 'Продукты и рецепты', icon: BookOpen },
  ] },
  { title: 'Организация', sections: [
    { id: 'expenses', label: 'Расходы', icon: Wallet }, { id: 'medical', label: 'Меданкета', icon: HeartPulse },
    { id: 'settings', label: 'Настройки и доступ', icon: Settings2 }, { id: 'history', label: 'Изменения', icon: History },
  ] },
];

export const sectionLabel = (view: View) => groups.flatMap(group => group.sections).find(section => section.id === view)?.label ?? '';

export function WorkspaceNavigation({ view, navigate, trips, groupId, onTrip, onCreate, session, logout, profile, busy }: {
  view: View; navigate: (view: View) => void; trips: TripBrief[]; groupId?: string;
  onTrip: (id: string) => void; onCreate: () => void; session: AccountSession; logout: () => void; profile: () => void; busy: boolean;
}) {
  const [query, setQuery] = useState('');
  const matching = groups.map(group => ({ ...group, sections: group.sections.filter(section =>
    `${group.title} ${section.label}`.toLocaleLowerCase('ru-RU').includes(query.trim().toLocaleLowerCase('ru-RU')),
  ) })).filter(group => group.sections.length);
  return <aside className="sidebar" id="workspace-navigation">
      <div className="sidebar-fields">
        <div className="trail-brand"><Mountain size={24}/>тропа.</div>
        <select aria-label="Выбрать поход" value={groupId ?? ''} onChange={event => { onTrip(event.target.value); setQuery(''); }} disabled={busy || !trips.length}>
          {!trips.length && <option value="">Нет походов</option>}
          {trips.map(trip => <option value={trip.id} key={trip.id}>{trip.title}{trip.status === 'archived' ? ' · архив' : ''}</option>)}
        </select>
        <input type="search" placeholder="Поиск разделов" aria-label="Поиск разделов" value={query} onChange={event => setQuery(event.target.value)} />
      </div>
      <nav aria-label="Разделы похода">{matching.map(group => <section key={group.title} aria-label={group.title}>
        <h2>{group.title}</h2>
        {group.sections.map(({ id, label, icon: Icon }) => <button key={id} type="button" className={`nav-link${view === id ? ' active' : ''}`}
          title={label} aria-label={label} aria-current={view === id ? 'page' : undefined} disabled={!groupId}
          onClick={() => { navigate(id); setQuery(''); }}><Icon size={18} strokeWidth={1.7} /><span>{label}</span></button>)}
      </section>)}{!matching.length && <p>Разделы не найдены.</p>}</nav>
      <button className="nav-link sidebar-new" title="Новый поход" aria-label="Новый поход" onClick={onCreate} disabled={busy}><Plus size={18} /><span>Новый поход</span></button>
      <div className="sidebar-account"><button className="nav-link" onClick={profile} title={session.user.email} aria-label="Мой профиль"><UserRound size={18}/><span>{session.user.name} · Мой профиль</span></button>
        <button className="nav-link" title="Выйти" aria-label="Выйти" disabled={busy} onClick={logout}><ArrowRight size={18} /><span>Выйти</span></button></div>
    </aside>;
}
