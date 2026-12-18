import { useState } from 'react';
import { ArrowRight, Backpack, CalendarDays, ClipboardList, CookingPot, History, LayoutDashboard, MapPin, Plus, Scale, Search, Settings2, Tent, Users, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { AccountSession, TripBrief, View } from './types';
import './workspace.css';

type Section = { id: View; label: string; icon: LucideIcon };
const groups: { title: string; sections: Section[] }[] = [
  { title: 'Поход', sections: [
    { id: 'overview', label: 'Обзор', icon: LayoutDashboard }, { id: 'preparation', label: 'Моя подготовка', icon: Backpack },
    { id: 'participants', label: 'Участники', icon: Users }, { id: 'route', label: 'Маршрут', icon: MapPin },
    { id: 'calendar', label: 'Календарь', icon: CalendarDays }, { id: 'tasks', label: 'Дела', icon: ClipboardList },
  ] },
  { title: 'Снаряжение', sections: [
    { id: 'gear', label: 'Общее снаряжение', icon: Tent }, { id: 'personal-kit', label: 'Личное снаряжение', icon: Backpack },
    { id: 'repair', label: 'Ремнабор', icon: Settings2 }, { id: 'first-aid', label: 'Аптечка', icon: Backpack },
    { id: 'balance', label: 'Нагрузка', icon: Scale },
  ] },
  { title: 'Питание', sections: [
    { id: 'preferences', label: 'Предпочтения', icon: ClipboardList }, { id: 'food', label: 'Раскладка', icon: CookingPot },
    { id: 'norms', label: 'Нормы', icon: Scale }, { id: 'catalog', label: 'Продукты и рецепты', icon: ClipboardList },
  ] },
  { title: 'Организация', sections: [
    { id: 'expenses', label: 'Расходы', icon: ClipboardList }, { id: 'medical', label: 'Меданкета', icon: ClipboardList },
    { id: 'settings', label: 'Настройки и доступ', icon: Settings2 }, { id: 'history', label: 'Изменения', icon: History },
  ] },
];

export const sectionLabel = (view: View) => groups.flatMap(group => group.sections).find(section => section.id === view)?.label ?? '';

export function WorkspaceNavigation({ view, open, onClose, navigate, trips, groupId, onTrip, onCreate, session, logout, busy }: {
  view: View; open: boolean; onClose: () => void; navigate: (view: View) => void; trips: TripBrief[]; groupId?: string;
  onTrip: (id: string) => void; onCreate: () => void; session: AccountSession; logout: () => void; busy: boolean;
}) {
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const matching = groups.map(group => ({ ...group, sections: group.sections.filter(section =>
    `${group.title} ${section.label}`.toLocaleLowerCase('ru-RU').includes(query.trim().toLocaleLowerCase('ru-RU')),
  ) })).filter(group => group.sections.length);
  const collapse = () => { setExpanded(false); setQuery(''); onClose(); };

  return <>
    {(open || expanded) && <button className={`nav-scrim${expanded ? ' nav-scrim--expanded' : ''}`} aria-label="Закрыть навигацию" onClick={collapse} />}
    <aside className={`sidebar${open ? ' open' : ''}${expanded ? ' sidebar--expanded' : ''}`} id="workspace-navigation"
      onKeyDown={event => { if (event.key === 'Escape') collapse(); }}>
      <button className="button secondary sidebar-expand" aria-label="Походы и поиск разделов" aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}><Search size={18} /></button>
      <button className="icon-button sidebar-close" aria-label="Закрыть навигацию" onClick={collapse}><X size={21} /></button>
      <div className="sidebar-fields">
        <select aria-label="Выбрать поход" value={groupId ?? ''} onChange={event => { onTrip(event.target.value); collapse(); }} disabled={busy || !trips.length}>
          {!trips.length && <option value="">Нет походов</option>}
          {trips.map(trip => <option value={trip.id} key={trip.id}>{trip.title}{trip.status === 'archived' ? ' · архив' : ''}</option>)}
        </select>
        <input type="search" placeholder="Поиск разделов" aria-label="Поиск разделов" value={query} onChange={event => setQuery(event.target.value)} />
      </div>
      <nav aria-label="Разделы похода">{matching.map(group => <section key={group.title} aria-label={group.title}>
        <h2>{group.title}</h2>
        {group.sections.map(({ id, label, icon: Icon }) => <button key={id} type="button" className={`nav-link${view === id ? ' active' : ''}`}
          title={label} aria-label={label} aria-current={view === id ? 'page' : undefined} disabled={!groupId}
          onClick={() => { navigate(id); collapse(); }}><Icon size={18} strokeWidth={1.7} /><span>{label}</span></button>)}
      </section>)}{!matching.length && <p>Разделы не найдены.</p>}</nav>
      <button className="nav-link sidebar-new" title="Новый поход" aria-label="Новый поход" onClick={onCreate} disabled={busy}><Plus size={18} /><span>Новый поход</span></button>
      <div className="sidebar-account"><strong title={session.user.email}>{session.user.name}</strong>
        <button className="nav-link" title="Выйти" aria-label="Выйти" disabled={busy} onClick={logout}><ArrowRight size={18} /><span>Выйти</span></button></div>
    </aside>
  </>;
}
