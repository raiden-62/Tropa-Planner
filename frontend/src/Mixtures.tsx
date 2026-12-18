import { useState } from 'react';
import { Modal } from './Editors';
import { EditableGrid } from './EditableGrid';
import { foodProductKey } from './food';
import type { Product } from './foodTypes';
import { gridNumber } from './gridModel';
import type { CellEdit, GridColumn } from './gridModel';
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

export function Mixtures({ recipes, reports, products, editable, update, task }: {
  recipes: Mixture[]; reports: Record<string, MixtureReport>; editable: boolean;
  products: Product[]; update: (value: Mixture[]) => void; task?: (title: string) => Promise<void>;
}) {
  const [dialog, setDialog] = useState<{ index: number; row: Mixture } | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [taskCreated, setTaskCreated] = useState('');
  const [selected, setSelected] = useState('0');
  const [editing, setEditing] = useState(false);
  const row = dialog?.row;
  function change(patch: Partial<Mixture>) {
    if (dialog) setDialog({ ...dialog, row: { ...dialog.row, ...patch } });
  }
  const parts = row?.components.map((part, index) => ({ ...part, id: String(index) })) ?? [];
  const byProduct = new Map(products.map(product => [foodProductKey(product.name), product]));
  const product = (part: typeof parts[number]) => byProduct.get(foodProductKey(part.product));
  const calculated = (part: typeof parts[number]) => {
    const source = product(part);
    if (source?.protein_per_100 == null || source.fat_per_100 == null || source.carbs_per_100 == null) return null;
    return 4 * source.protein_per_100 + 9 * source.fat_per_100 + 4 * source.carbs_per_100;
  };
  const columns: GridColumn<typeof parts[number]>[] = [
    { id: 'product', label: 'Ингредиент', width: 185, pinned: true, value: part => part.product,
      options: () => products.map(item => ({ label: item.name, value: item.name })), parse: text => {
        const name = text.trim();
        if (!name || name.length > 80) throw new Error('Укажите название ингредиента до 80 символов.');
        return name;
      } },
    { id: 'fraction_percent', label: 'Доля, %', width: 95, editor: 'number', value: part => Number(part.fraction_percent), parse: text => {
      const percent = gridNumber(text, 0.0001, 100);
      if (percent === null || Number(percent.toFixed(4)) !== percent) throw new Error('Укажите долю с точностью до 4 знаков.');
      return String(percent);
    } },
    { id: 'weight', label: 'Масса, г', width: 104, computed: true,
      value: part => (row?.target_g ?? 0) * Number(part.fraction_percent) / 100, display: value => fmt(Number(value)) },
    { id: 'declared', label: 'Ккал заявл.', width: 119, value: part => product(part)?.kcal_per_100 ?? null },
    { id: 'calculated', label: 'Ккал расч.', width: 108, computed: true, value: calculated, display: value => value === null ? '' : fmt(Number(value)) },
    ...([['protein_per_100', 'Б, г'], ['fat_per_100', 'Ж, г'], ['carbs_per_100', 'У, г']] as const)
      .map(([id, label]): GridColumn<typeof parts[number]> => ({ id, label, width: 95, value: part => product(part)?.[id] ?? null })),
  ];
  const percent = parts.reduce((sum, part) => sum + Number(part.fraction_percent), 0);
  function apply(edits: CellEdit[]) {
    if (!row) return;
    const components = structuredClone(row.components);
    for (const { rowId, columnId, value } of edits) Object.assign(components[Number(rowId)], { [columnId]: value });
    const names = new Set(components.map(item => foodProductKey(item.product)));
    if (names.size !== components.length) throw new Error('Укажите каждый ингредиент один раз.');
    change({ components });
  }
  return <section className="panel workflow-panel">
    <div className="section-heading"><h2>Смеси и заготовки</h2>{editable &&
      <button className="button secondary" disabled={recipes.length >= 50} onClick={() => { setError(''); setSelected('0'); setDialog({ index: -1, row: empty }); }}>Добавить смесь</button>}</div>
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
          {editable && <button className="button secondary" onClick={() => { setError(''); setSelected('0'); setDialog({ index, row: recipe }); }}>Изменить рецепт</button>}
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
    {dialog && row && <Modal title="Рецепт смеси" close={() => setDialog(null)} wide><form onSubmit={e => {
      e.preventDefault();
      if (editing) return;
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
        <EditableGrid label="Состав смеси" columns={columns} groups={parts.length ? [{ id: 'parts', rows: parts }] : []}
          rowLabel={part => part.product} onChange={apply} onSelectRow={setSelected} onEditorActive={setEditing} emptyText="Добавьте ингредиент."
          summary={<><span>Сумма долей · {fmt(percent)}%</span><span>Масса по долям · {weight(row.target_g * percent / 100)}</span></>} />
        <div className="toolbar">
          <button type="button" className="button secondary" disabled={row.components.length >= 40 || editing} onClick={() => {
            const names = new Set(row.components.map(item => foodProductKey(item.product)));
            const name = products.find(item => !names.has(foodProductKey(item.name)))?.name ?? `Ингредиент ${row.components.length + 1}`;
            setSelected(String(row.components.length));
            change({ components: [...row.components, { product: name, fraction_percent: row.components.length ? '1' : '100' }] });
          }}>Добавить ингредиент</button>
          {parts[Number(selected)] && <button type="button" className="button secondary" disabled={editing} onClick={() => {
            change({ components: row.components.filter((_, index) => index !== Number(selected)) }); setSelected('0');
          }}>Удалить · {parts[Number(selected)].product}</button>}
        </div>
        <label>Инструкция по заготовке <textarea rows={4} maxLength={4000} value={row.preparation} onChange={e => change({ preparation: e.target.value })} /></label>
        {error && <p role="alert">{error}</p>}
      </fieldset>
      <div className="modal-actions"><button type="button" className="button secondary" onClick={() => setDialog(null)}>Отмена</button><button className="button primary" disabled={editing}>Применить рецепт</button></div>
    </form></Modal>}
  </section>;
}
