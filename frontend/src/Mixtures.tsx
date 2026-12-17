import { useState } from 'react';
import { Modal } from './Editors';
import { foodProductKey } from './food';
import { weight } from './utils';

export type Mixture = {
  name: string; target_g: number; components: { product: string; fraction_percent: string }[]; preparation: string;
};
export type MixtureReport = {
  complete: boolean; total_percent: number; weight_g: number; composition_known: boolean; tags: string[];
  components: { name: string; weight_g: number }[];
  nutrition: { kcal_per_100: number | null; protein_per_100: number | null; fat_per_100: number | null; carbs_per_100: number | null };
  calculated_kcal_per_100: number | null;
};
const empty: Mixture = { name: '', target_g: 280, components: [], preparation: '' };
const fmt = (n: number | null) => n === null ? '—' : n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });

export function Mixtures({ recipes, reports, editable, update, task }: {
  recipes: Mixture[]; reports: Record<string, MixtureReport>; editable: boolean;
  update: (value: Mixture[]) => void; task?: (title: string) => Promise<void>;
}) {
  const [dialog, setDialog] = useState<{ index: number; row: Mixture } | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [taskCreated, setTaskCreated] = useState('');
  const row = dialog?.row;
  function change(patch: Partial<Mixture>) {
    if (dialog) setDialog({ ...dialog, row: { ...dialog.row, ...patch } });
  }
  return <section className="panel workflow-panel">
    <div className="section-heading"><h2>Смеси и заготовки</h2>{editable &&
      <button className="button secondary" disabled={recipes.length >= 50} onClick={() => { setError(''); setDialog({ index: -1, row: empty }); }}>Добавить смесь</button>}</div>
    {!recipes.length && <p>Рецептов смесей пока нет.</p>}
    {error && !dialog && <p role="alert">{error}</p>}
    {taskCreated && <p role="status">Дело добавлено · {taskCreated}</p>}
    {recipes.map((recipe, index) => {
      const report = reports[foodProductKey(recipe.name)];
      return <details key={index}><summary>{recipe.name} · {weight(recipe.target_g)}{report && !report.complete && ' · Проверьте доли'}</summary>
        {report ? <>
          <p>Сумма долей {fmt(report.total_percent)}% · Пищевая ценность на 100 г</p>
          <p>Ккал по составу {fmt(report.nutrition.kcal_per_100)} · Расчётные ккал {fmt(report.calculated_kcal_per_100)}
            {' · Б / Ж / У '}{fmt(report.nutrition.protein_per_100)} / {fmt(report.nutrition.fat_per_100)} / {fmt(report.nutrition.carbs_per_100)}</p>
          <ul>{report.components.map(part => <li key={part.name}>{part.name} · {weight(part.weight_g)}</li>)}</ul>
        </> : <p>Итоги появятся после сохранения похода.</p>}
        {recipe.preparation && <p style={{ whiteSpace: 'pre-wrap' }}>{recipe.preparation}</p>}
        <div className="toolbar">
          {editable && <button className="button secondary" onClick={() => { setError(''); setDialog({ index, row: recipe }); }}>Изменить рецепт</button>}
          {task && recipe.preparation && <button className="button secondary" disabled={pending} onClick={async () => {
            setPending(true); setError(''); setTaskCreated('');
            try { await task(`Подготовить: ${recipe.name}`); setTaskCreated(recipe.name); }
            catch (e) { setError((e as Error).message); } finally { setPending(false); }
          }}>Создать дело</button>}
          {editable && <button className="button secondary" onClick={() => {
            if (window.confirm(`Удалить рецепт «${recipe.name}»?`)) update(recipes.filter((_, i) => i !== index));
          }}>Удалить</button>}
        </div>
      </details>;
    })}
    {dialog && row && <Modal title="Рецепт смеси" close={() => setDialog(null)}><form onSubmit={e => {
      e.preventDefault();
      const name = row.name.trim();
      const title = foodProductKey(name);
      if (!title || recipes.some((recipe, index) => index !== dialog.index && foodProductKey(recipe.name) === title)) {
        setError('Укажите уникальное название смеси.'); return;
      }
      update(dialog.index < 0 ? [...recipes, { ...row, name }] : recipes.map((recipe, index) => index === dialog.index ? { ...row, name } : recipe));
      setDialog(null);
    }}>
      <fieldset className="form-fields">
        <label>Название <input required maxLength={80} value={row.name} onChange={e => change({ name: e.target.value })} /></label>
        <label>Нужно приготовить, г <input type="number" required min={1} max={1000000} value={row.target_g} onChange={e => change({ target_g: Number(e.target.value) })} /></label>
        {row.components.map((part, index) => <div className="form-row" key={index}>
          <label>Ингредиент <input required maxLength={80} value={part.product} onChange={e => change({
            components: row.components.map((item, i) => i === index ? { ...item, product: e.target.value } : item),
          })} /></label>
          <label>Доля, % <input required type="number" min={0.0001} max={100} step={0.0001} value={part.fraction_percent} onChange={e => change({
            components: row.components.map((item, i) => i === index ? { ...item, fraction_percent: e.target.value } : item),
          })} /></label>
          <span>{weight(row.target_g * Number(part.fraction_percent) / 100)}</span>
          <button type="button" className="button secondary" onClick={() => change({ components: row.components.filter((_, i) => i !== index) })}>Удалить</button>
        </div>)}
        <button type="button" className="button secondary" disabled={row.components.length >= 40} onClick={() => change({
          components: [...row.components, { product: '', fraction_percent: '' }],
        })}>Добавить ингредиент</button>
        <label>Инструкция по заготовке <textarea rows={4} maxLength={4000} value={row.preparation} onChange={e => change({ preparation: e.target.value })} /></label>
        {error && <p role="alert">{error}</p>}
      </fieldset>
      <div className="modal-actions"><button type="button" className="button secondary" onClick={() => setDialog(null)}>Отмена</button><button className="button primary">Применить рецепт</button></div>
    </form></Modal>}
  </section>;
}
