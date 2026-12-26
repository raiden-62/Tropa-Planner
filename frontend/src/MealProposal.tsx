import { useState } from 'react';
import { Modal } from './Editors';
import { mealKinds } from './foodTypes';
import type { Envelope, Meal, Trip } from './types';
import { APIError, request, weight } from './utils';

type Preview = {
  id: string | null;
  source_plan_version: number;
  meals: { day: number; kind: Meal['kind']; title: string; eaters: number; weight_g: number; cooking_minutes: number }[];
  unfilled: { day: number; kind: Meal['kind']; message: string }[];
  messages: string[];
};

export default function MealProposal({ trip, close, applied }: {
  trip: Trip; close: () => void; applied: (result: Envelope) => void;
}) {
  const [brief, setBrief] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<'draft' | 'apply' | null>(null);
  const [error, setError] = useState('');
  const path = `/trips/${trip.id}/proposals`;
  const slots = preview ? [...preview.meals, ...preview.unfilled].sort((a, b) =>
    a.day - b.day || mealKinds.indexOf(a.kind) - mealKinds.indexOf(b.kind)) : [];

  async function draft() {
    setBusy('draft');
    setError('');
    setPreview(null);
    try {
      setPreview(await request<Preview>(`${path}/ai-meals`, 'POST', { version: trip.version, brief }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось подготовить черновик.');
    } finally {
      setBusy(null);
    }
  }

  async function apply() {
    if (!preview?.id) return;
    setBusy('apply');
    setError('');
    try {
      applied(await request<Envelope>(`${path}/${preview.id}/apply`, 'POST', { version: preview.source_plan_version }));
    } catch (e) {
      if (e instanceof APIError && (e.status === 404 || e.status === 409)) setPreview(null);
      setError(e instanceof Error ? e.message : 'Не удалось применить черновик.');
    } finally {
      setBusy(null);
    }
  }

  return <Modal title="Предложить меню с ИИ" close={() => { if (!busy) close(); }} wide>
    <form className="form-fields" onSubmit={event => { event.preventDefault(); void draft(); }}>
      <label>Пожелания к меню (необязательно)
        <textarea value={brief} rows={3} maxLength={500} disabled={!!busy}
          placeholder="Например, быстрые завтраки и ужины без повторов"
          onChange={event => { setBrief(event.target.value); setPreview(null); }} />
      </label>
      <p className="form-help">Пожелания и данные о блюдах отправляются в DeepSeek. Указывайте только пожелания к меню.</p>
      <button className="button secondary" disabled={!!busy} type="submit">{preview ? 'Составить заново' : 'Составить черновик'}</button>
      {busy === 'draft' && <p role="status">Подбираем блюда…</p>}
      {error && <p className="inline-error" role="alert">{error}</p>}
      {preview?.messages.map(message => <p key={message}>{message}</p>)}
      {!!slots.length && <ul aria-label="Черновик меню">{slots.map(slot => <li key={`${slot.day}-${slot.kind}`}>
        {'message' in slot ? <>
          <strong>День {slot.day} · {slot.kind}</strong>
          <div>{slot.message}</div>
        </> : <>
          <strong>День {slot.day} · {slot.kind} · {slot.title}</strong>
          <div>Порций: {slot.eaters} · {weight(slot.weight_g)} · готовка {slot.cooking_minutes} мин</div>
        </>}
      </li>)}</ul>}
      {!!preview?.meals.length &&
        <p className="form-help">Черновик заполнит только свободные приёмы пищи. После применения проверьте закупку, фасовку и распределение общих продуктов.</p>
      }
    </form>
    <div className="modal-actions">
      <button className="button secondary" disabled={!!busy} onClick={close}>Закрыть</button>
      <button className="button primary" disabled={!preview?.id || !!busy} onClick={() => void apply()}>
        {busy === 'apply' ? 'Сохраняем…' : 'Применить и сохранить'}
      </button>
    </div>
  </Modal>;
}
