import { lazy, Suspense, useState } from 'react';
import { ArrowRight, Backpack, CalendarDays, ChevronLeft, ChevronRight, CookingPot, MapPinned, Printer, Route, Scale } from 'lucide-react';
import type { Cargo, Envelope, View, Trip } from './types';
import { foodMealPeople, foodDayPeople } from './food';
import { daysCount, weight } from './utils';
import { stageTrackSegments } from './trackStages';

const RouteCanvas = lazy(() => import('./RouteCanvas'));

type Props = { data: Envelope; go: (view: View, filter?: string) => void; today: string };
const dateOf = (date: string, n: number) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);
const short = (date: string) => new Date(date+'T12:00:00').toLocaleDateString('ru-RU', {weekday:'short',day:'numeric', month:'short'});
const mass = (rows: Cargo[]) => rows.reduce((sum,r) => sum + (r.weight_g ?? 0), 0);
const amount = (rows: Cargo[]) => weight(mass(rows)) + (rows.some(r => r.weight_g == null) ? ' + неизвестный вес' : '');
const km = (s: NonNullable<Trip['itinerary']>['stages'][number], scale: number) =>
  s.distance_source === 'map' ? s.map_cm == null ? null : s.map_cm * scale : s.distance_km;
const fmt = (n: number) => n.toLocaleString('ru-RU',{maximumFractionDigits:1});

export function TripBriefing({data, today, go, event}: Props & {event?: {title:string; start:string}}) {
  const {trip, cargo, access} = data;
  const walking = trip.itinerary?.stages.filter(s => s.hiking && s.track_link?.branch !== 'simplified_route') ?? [];
  const distances = walking.map(s => km(s, trip.itinerary!.map_scale));
  const days = Math.round((Date.parse(trip.start_date)-Date.parse(today))/86400000);
  const own = cargo.filter(c => trip.assignments[c.id] === access.participant_id);
  const unassigned = cargo.filter(c => !trip.assignments[c.id]);
  const loads = trip.participants.map(person => {
    const rows = cargo.filter(c => trip.assignments[c.id] === person.id);
    return {person,rows, food:mass(rows.filter(c => c.kind === 'food')), total:mass(rows)};
  }).sort((a,b) => b.total-a.total);
  const max = Math.max(1,...loads.map(l => l.total));
  return <aside className="briefing">
    <section className="dispatch">
      <div className="dispatch-title"><Route size={21}/><strong>{days > 0 ? 'До старта · '+days+' дн.' : today > trip.end_date ? 'Маршрут завершён по плану' : 'День '+(1-days)+' из '+daysCount(trip)}</strong></div>
      <p>{walking.length ? (distances.every(d => d == null) ? 'Расстояние не задано' : distances.includes(null) ? 'Расстояние заполнено частично' : fmt(distances.reduce<number>((a,b)=>a+(b??0),0))+' км пешком') : 'Ходовые этапы не добавлены'} · {trip.overnights ?? daysCount(trip)-1} ноч.</p>
      <button onClick={()=>go('day')}>Открыть план дня <ArrowRight size={18}/></button>
    </section>
    <button className="next-event" onClick={()=>go('calendar')}><CalendarDays size={20}/><span>{event ? short(event.start) : 'Календарь'}<strong>{event?.title ?? 'Нет ближайших событий'}</strong></span><ChevronRight size={17}/></button>
    <section className="load-preview">
      <h2>Груз группы</h2>
      <div className="load-legend"><span>Снаряжение</span><span>Продукты</span></div>
      {loads.map(({person,rows,food,total})=><button key={person.id} onClick={()=>go('balance',person.id)} title="Посмотреть назначения">
        <span>{person.name}{person.id===access.participant_id?' · вы':''}</span><b>{amount(rows)}</b>
        <span className="mass-line"><i style={{width:(total-food)*100/max+'%'}}/><i style={{width:food*100/max+'%'}}/></span>
      </button>)}
      {!!unassigned.length && <button className="missing-load" onClick={()=>go('balance','none')}>Без назначения · {amount(unassigned)}<ChevronRight size={16}/></button>}
      <button onClick={()=>go('preparation')}><Backpack size={17}/>Мой груз · {amount(own)}<ChevronRight size={16}/></button>
    </section>
  </aside>;
}

export function FieldBook({data,go,today}: Props) {
  const {trip, cargo, access} = data;
  const days = daysCount(trip);
  const [day,setDay] = useState(today >= trip.start_date && today <= trip.end_date ? 1+(Date.parse(today)-Date.parse(trip.start_date))/86400000 : 1);
  const [mapOpen, setMapOpen] = useState(false);
  const date = dateOf(trip.start_date,day-1);
  const stages = trip.itinerary?.stages.filter(stage => stage.track_link?.branch !== 'simplified_route') ?? [];
  const selected = stages.filter(s=>s.start_date && s.start_date <= date && (s.end_date ?? s.start_date) >= date);
  const stageIds = selected.map(stage => stage.id);
  const track = trip.itinerary?.map_tracks?.main_route;
  const focusStops = selected.flatMap(stage => stage.track_link && stage.distance_km != null
    ? [stage.track_link.from_id, stage.track_link.to_id] : []);
  const highlight = mapOpen && track ? stageTrackSegments(track, selected) : [];
  const showMap = track && (track.segments.length > 0 || track.waypoints.some(point => point.stage_id != null && stageIds.includes(point.stage_id)));
  const undated = stages.filter(s=>!s.start_date);
  const me = access.participant_id;
  const own = cargo.filter(c=>trip.assignments[c.id]===me);
  const food = cargo.filter(c=>c.kind==='food' && c.uses?.some(u=>u.day===day));
  const name = (id:string) => trip.participants.find(p=>p.id===id)?.name ?? 'Не назначено';
  return <article className="field-book">
    <div className="day-picker">
      <button aria-label="Предыдущий день" disabled={day===1} onClick={()=>setDay(day-1)}><ChevronLeft/></button>
      <select aria-label="День похода" value={day} onChange={e=>setDay(Number(e.target.value))}>{Array.from({length:days},(_,i)=><option key={i} value={i+1}>День {i+1} · {short(dateOf(trip.start_date,i))}</option>)}</select>
      <button aria-label="Следующий день" disabled={day===days} onClick={()=>setDay(day+1)}><ChevronRight/></button>
      <button className="print-day" onClick={()=>window.print()}><Printer size={17}/>Печать / PDF</button>
    </div>
    <h2 className="print-title">{trip.title} · День {day} · {date} · {name(me)}</h2>
    <div className="book-columns"><div>
      <section><h2><MapPinned/>Этапы <button onClick={()=>go('route')}>Маршрут</button></h2>
      {!selected.length && <p>На эту дату этапов нет.</p>}
      {selected.map(s=>{
        const distance=km(s,trip.itinerary!.map_scale);
        return <div key={s.id} className="stage-entry">
          <small>{[s.start_time,s.end_time].filter(Boolean).join(' – ')} {s.hiking?'Пешком':'Транспорт'}{s.end_date && s.end_date!==s.start_date && ' · весь этап '+short(s.start_date!)+' — '+short(s.end_date)}</small>
          <h3>{s.title}</h3>
          <p>{distance==null?'Расстояние не указано':fmt(distance)+' км'}{s.ascent_m!=null && ' · набор '+s.ascent_m+' м'}{s.descent_m!=null && ' · спуск '+s.descent_m+' м'}</p>
          {s.schedule && <p>{s.schedule}</p>}{s.obstacles && <p><b>Препятствия</b> · {s.obstacles}</p>}{s.alternative && <p><b>Запасной путь</b> · {s.alternative}</p>}
        </div>;
      })}
      {!!undated.length && <p>Без даты · {undated.map(s=>s.title).join(', ')}</p>}
      {trip.itinerary?.simplified_route && <p>Упрощённая нитка · {trip.itinerary.simplified_route}</p>}
      {trip.conditions && <p>{trip.conditions}</p>}</section>
      {showMap && <details open={mapOpen} onToggle={event => setMapOpen(event.currentTarget.open)}>
        <summary>Карта дня</summary>
        {mapOpen && <Suspense fallback={<p role="status">Загружаем карту…</p>}>
          <RouteCanvas key={date} track={track} focus={stageIds} focusStops={focusStops} highlight={highlight} />
        </Suspense>}
      </details>}
      <section><h2><CookingPot/>Еда на день <button onClick={()=>go('food')}>Раскладка</button></h2>
        <p>На питании · {foodDayPeople(trip,day).length} чел.</p>
        {(['Завтрак','Обед','Перекус','Ужин'] as const).map(kind=>{
          const meals=trip.meals.filter(m=>m.day===day && m.kind===kind);
          return <div className="meal-line" key={kind}><small>{kind}</small><div>{meals.length ? meals.map(m=><div key={m.id}><strong>{m.title}</strong><p>{foodMealPeople(trip,m).length} чел.{m.cooking_minutes>0 && ' · '+m.cooking_minutes+' мин'}{foodMealPeople(trip,m).includes(me) && ' · моя порция'}</p></div>) : trip.skipped_meals?.some(m=>m.day===day&&m.kind===kind)?'Пропускаем':'Не заполнено'}</div></div>;
        })}
      </section>
    </div><div>
      <section><h2><Backpack/>Мой груз <button onClick={()=>go('preparation')}>Подготовка</button></h2>
        <p>На старте · {amount(own)} без личных вещей</p>
        {own.filter(c=>c.kind==='gear').map(c=><div className="field-line" key={c.id}><span>{c.name}</span><b>{weight(c.weight_g)}</b></div>)}
        <div className="field-line"><span>Все продукты на старте</span><b>{amount(own.filter(c=>c.kind==='food'))}</b></div>
      </section>
      <section><h2><Scale/>У кого продукты <button onClick={()=>go('food','Фасовка')}>Фасовка</button></h2>
        {!food.length && <p>Нет пакетов с привязкой к этому дню.</p>}
        {(['Завтрак','Обед','Перекус','Ужин'] as const).map(kind => {
          const portions = food.flatMap(c => (c.uses ?? [])
            .filter(u => u.day === day && u.kind === kind)
            .map(u => ({c, grams:u.grams, meal:u.meal})));
          return portions.length > 0 && <div key={kind}>
            <h3>{kind}</h3>
            {portions.map(({c,grams,meal},i) => <div className="field-line" key={c.id + '-' + i}>
              <span>{c.product || c.name} · {weight(grams)}<small>{meal}</small></span>
              <b>{name(trip.assignments[c.id])}</b>
            </div>)}
          </div>;
        })}
      </section>
    </div></div>
  </article>;
}
