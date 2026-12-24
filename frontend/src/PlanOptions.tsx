import { useEffect, useState } from 'react';
import { Modal } from './Editors';
import type { Envelope, Trip } from './types';
import { request, weight } from './utils';

type GenerationOption = {
  id: string; label: string; profile: 'balanced' | 'light' | 'simple'; explanation: string;
  food_g: number; gear_g: number; fuel_g: number | null; weight_incomplete: boolean; cooking_minutes: number; kcal_per_person_day: number | null;
  nutrition?: { per_person_day: Record<string, { known: number; complete: boolean }> };
  meals: { title: string; day: number; kind: string }[]; gear: { name: string; weight_g: number | null }[]; warnings: string[];
};
type DistributionOption = {
  id: string; label: string; profile: 'distribution';
  loads: { name: string; actual: number; target: number }[];
  assignments: { name: string; person: string }[];
};
type Options = { source_plan_version: number; options: (GenerationOption | DistributionOption)[]; messages: string[] };

export default function PlanOptions({ trip, kind, close, applied }: {
  trip: Trip; kind: 'generation' | 'distribution' | 'gear_only' | 'food_only' | 'food_balance' | 'equipment'; close: () => void; applied: (result: Envelope) => void;
}) {
  const [result, setResult] = useState<Options | null>(null);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const path = `/trips/${trip.id}/proposals`;
  useEffect(() => {
    let active = true;
    // StrictMode can restart effects before this timer, so only one proposal request is sent.
    const timer = window.setTimeout(() => {
      request<Options>(path, 'POST', { version: trip.version, kind }).then(value => {
        if (active) { setResult(value); setSelected(value.options[0]?.id ?? ''); }
      }).catch(e => { if (active) setError(e.message); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [path, trip.version, kind]);
  return <Modal title={kind === 'equipment' ? 'Подобрать комплект' : kind === 'generation' ? 'Варианты подготовки' : 'Предложение распределения'} close={() => { if (!busy) close(); }} wide>
    <div className="form-fields">
      {!result && !error && <p role="status">Рассчитываем предложения…</p>}
      {error && <p className="inline-error" role="alert">{error}</p>}
      {result?.messages.map(message => <p key={message}>{message}</p>)}
      {result?.options.map(option => <article className="plan-option" key={option.id}>
        <label className="option-choice"><input type="radio" name="plan-option" checked={selected === option.id} onChange={() => setSelected(option.id)} />{option.label}</label>
        {option.profile === 'distribution' ? <>
          <ul>{option.loads.map((load, index) => <li key={index}>{load.name} · {weight(load.actual)} из цели {weight(load.target)} ({load.actual - load.target >= 0 ? '+' : '−'}{weight(Math.abs(load.actual - load.target))})</li>)}</ul>
          <details><summary>Назначения груза</summary><ul>{option.assignments.map((row, i) => <li key={i}>{row.name} · {row.person}</li>)}</ul></details>
        </> : <>
          <p>{option.explanation}</p>
          {kind === 'equipment' ? <ul>{option.gear.map((row, i) => <li key={i}>{row.name} · {weight(row.weight_g)}</li>)}</ul> : <><p>Еда {weight(option.food_g)} · снаряжение {weight(option.gear_g)}{option.weight_incomplete && ' + неизвестный вес'} · топливо {option.fuel_g == null ? 'не рассчитано' : weight(option.fuel_g)} · готовка {option.cooking_minutes} мин</p>
          <p>Калорийность {option.kcal_per_person_day == null ? 'неполная' : `${option.kcal_per_person_day} ккал / человек / день`}</p>
          {option.nutrition && <p>{[['protein', 'Белки'], ['fat', 'Жиры'], ['carbs', 'Углеводы']].map(([key, label]) => {
            const value = option.nutrition?.per_person_day[key];
            return `${label}: ${value?.complete ? `${value.known.toLocaleString('ru-RU')} г` : 'неполные данные'}`;
          }).join(' · ')}</p>}
          <details><summary>Меню и снаряжение</summary><ul>{option.meals.map((meal, i) => <li key={i}>День {meal.day}, {meal.kind.toLowerCase()} · {meal.title}</li>)}</ul><ul>{option.gear.map((row, i) => <li key={i}>{row.name} · {weight(row.weight_g)}</li>)}</ul></details>
          </>}{!!option.warnings.length && <details><summary>Предупреждения · {option.warnings.length}</summary><ul>{option.warnings.map(value => <li key={value}>{value}</li>)}</ul></details>}
        </>}
      </article>)}
      {kind !== 'equipment' && !!result?.options.length && <p className="form-help">{kind === 'generation' ? 'Применение заменит меню и предложенное снаряжение. Фасовка и назначения затронутых позиций потребуют проверки.' : 'Применение сохранит новые назначения и оставит закрепления у выбранных переносчиков.'}</p>}
    </div>
    <div className="modal-actions"><button className="button secondary" disabled={busy} onClick={close}>Закрыть</button><button className="button primary" disabled={!selected || !result || busy} onClick={async () => {
      setBusy(true); setError('');
      try { applied(await request<Envelope>(`${path}/${selected}/apply`, 'POST', { version: result?.source_plan_version })); }
      catch (e) { setError(e instanceof Error ? e.message : 'Не удалось применить предложение'); }
      finally { setBusy(false); }
    }}>Применить и сохранить</button></div>
  </Modal>;
}
