import { useEffect, useState } from 'react';
import { EditableGrid } from './EditableGrid';
import type { CellEdit, GridColumn } from './gridModel';
import './survey.css';
import type { Participant } from './types';
import { request } from './utils';

const scale = {
  untried: '0 · Не пробовал', allergy: '1 · Аллергия', avoid: '2 · Не ем совсем',
  dislike: '3 · Не очень люблю', eat: '4 · Ем, но обойдусь', love: '5 · Хочу в походе',
} as const;
export type SurveyAnswer = { rating?: keyof typeof scale | null; text?: string };
type Section = { title: string; guidance: string; questions: { id: string; prompt: string; kind: 'text' | 'rating' }[] };

function useSurvey() {
  const [sections, setSections] = useState<Section[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    request<Section[]>('/food/survey').then(rows => { if (active) setSections(rows); })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);
  return { sections, error };
}

const answered = (answer: SurveyAnswer | undefined, kind: 'text' | 'rating') =>
  kind === 'rating' ? !!answer?.rating : !!answer?.text?.trim();

const emptyAnswer = { label: 'Не отвечено', value: '' };
type Rating = keyof typeof scale;
type Question = Section['questions'][number];
type Filters = 'all' | 'blank' | 'allergy' | 'avoid';
const options = Object.entries(scale).map(([value, label]) => ({ value, label }));
const ratingText = (rating: SurveyAnswer['rating']) => rating ? (rating === 'allergy' ? '⚠ ' : '') + scale[rating] : '';
const tone = (rating: SurveyAnswer['rating']) => rating ? `survey-rating--${rating}` : undefined;

function parseRating(text: string) {
  const clean = text.trim().replace(/^⚠\s*/, '');
  if (!clean || clean === emptyAnswer.label) return null;
  const option = options.find(row => row.value === clean || row.label === clean || row.label[0] === clean);
  if (!option) throw new Error('Введите оценку от 0 до 5.');
  return option.value as Rating;
}

function SurveyFilters({ query, setQuery, filter, setFilter, report }: {
  query: string; setQuery: (value: string) => void; filter: Filters; setFilter: (filter: Filters) => void; report?: boolean;
}) {
  const filters = [['all', 'Все'], ['blank', 'Пропуски'], ...(report ? [['allergy', 'Аллергии'], ['avoid', 'Не едят']] as const : [])] as const;
  return <div className="toolbar">
    <input type="search" aria-label="Поиск по опроснику" placeholder="Найти продукт или вопрос" value={query} onChange={event => setQuery(event.target.value)} />
    <div className="segmented" aria-label="Фильтры опросника">{filters.map(([id, label]) =>
      <button key={id} type="button" className={id === filter ? 'selected' : ''} aria-pressed={id === filter} onClick={() => setFilter(id)}>{label}</button>)}</div>
  </div>;
}

const matches = (question: Question, query: string) => question.prompt.toLocaleLowerCase('ru-RU').includes(query.trim().toLocaleLowerCase('ru-RU'));

export function FoodSurvey({ answers, update, onProgress, onEditorActive }: {
  answers: Record<string, SurveyAnswer>; update: (value: Record<string, SurveyAnswer>) => void;
  onProgress: (progress: { answered: number; total: number }) => void; onEditorActive: (editing: boolean) => void;
}) {
  const { sections, error } = useSurvey();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filters>('all');
  const [closed, setClosed] = useState<string[]>([]);
  const [selected, setSelected] = useState('');
  const [listed, setListed] = useState(() => window.matchMedia('(max-width: 767px)').matches);
  const allQuestions = sections.flatMap(current => current.questions);
  const total = allQuestions.length;
  const answeredCount = allQuestions.filter(question => answered(answers[question.id], question.kind)).length;
  useEffect(() => onProgress({ answered: answeredCount, total }), [answeredCount, total, onProgress]);

  function apply(edits: CellEdit[]) {
    const next = { ...answers };
    for (const { rowId, columnId, value } of edits) {
      next[rowId] = { ...next[rowId], [columnId]: value };
      if (!next[rowId].rating && !next[rowId].text?.trim()) delete next[rowId];
    }
    update(next);
  }

  const groups = sections.flatMap(section => {
    const rows = section.questions.filter(question => matches(question, query) && (filter === 'all' || !answered(answers[question.id], question.kind)));
    return rows.length ? [{ id: section.title, label: section.title, rows, collapsed: closed.includes(section.title) }] : [];
  });
  const visible = groups.flatMap(group => group.rows);
  const question = visible.find(item => item.id === selected) ?? visible[0];
  const selection = visible.findIndex(item => item.id === question?.id);
  const columns: GridColumn<Question>[] = [
    { id: 'name', label: 'Продукт или вопрос', width: 223, pinned: true, value: row => row.prompt },
    { id: 'rating', label: 'Оценка', width: 178, editor: 'choice', value: row => answers[row.id]?.rating ?? null,
      display: value => ratingText(value as Rating | null), parse: parseRating, options: () => [emptyAnswer, ...options],
      canEdit: row => row.kind === 'rating', quickInput: key => /^[0-5]$/.test(key), cellClass: row => tone(answers[row.id]?.rating) },
    { id: 'text', label: 'Комментарий', width: 220, editor: 'multiline', value: row => answers[row.id]?.text ?? '',
      parse: text => { if (text.length > 2000) throw new Error('Введите до 2000 символов.'); return text; } },
  ];

  function nextBlank() {
    const start = allQuestions.findIndex(row => row.id === question?.id);
    const next = [...allQuestions.slice(start + 1), ...allQuestions.slice(0, start + 1)].find(row => !answered(answers[row.id], row.kind));
    if (next) { setQuery(''); setSelected(next.id); setListed(true); }
  }

  return <section className="food-survey">
    <h3>Пищевой опросник</h3>
    {error && <p role="alert">{error}</p>}
    <SurveyFilters query={query} setQuery={setQuery} filter={filter} setFilter={setFilter} />
    <div className="toolbar">
      <button type="button" className="button secondary" onClick={() => setListed(!listed)}>{listed ? 'Таблица' : 'По одному вопросу'}</button>
      <button type="button" className="button secondary" disabled={total === answeredCount} onClick={nextBlank}>Следующий пропуск</button>
    </div>
    <ul className="survey-legend" aria-label="Шкала оценок">{options.map(option => <li key={option.value} className={tone(option.value as Rating)}>{ratingText(option.value as Rating)}</li>)}</ul>
    {!listed ? <EditableGrid label="Мои ответы" groups={groups} columns={columns} onChange={apply} rowLabel={row => row.prompt}
      onSelectRow={setSelected} onEditorActive={onEditorActive}
      onToggleGroup={id => setClosed(previous => previous.includes(id) ? previous.filter(key => key !== id) : [...previous, id])}
      emptyText="По этому фильтру вопросов нет." /> : question ? <div className="survey-question">
        <p>{question.prompt}</p>
        {question.kind === 'rating' && <div className="survey-choices">{[emptyAnswer, ...options].map(({ value, label }) => <button type="button"
          className={`button secondary ${tone(value as Rating) ?? ''}`} key={value} aria-pressed={(answers[question.id]?.rating ?? '') === value}
          onClick={() => apply([{ rowId: question.id, columnId: 'rating', value: value || null }])}>{value === 'allergy' ? `⚠ ${label}` : label}</button>)}</div>}
        <label>{question.kind === 'rating' ? 'Комментарий' : 'Ответ'}<textarea maxLength={2000}
          value={answers[question.id]?.text ?? ''} onChange={event => apply([{ rowId: question.id, columnId: 'text', value: event.target.value }])} /></label>
        <div className="toolbar">
          <button type="button" className="button secondary" disabled={selection <= 0} onClick={() => setSelected(visible[selection - 1].id)}>Назад</button>
          <button type="button" className="button secondary" disabled={selection >= visible.length - 1} onClick={() => setSelected(visible[selection + 1].id)}>Дальше</button>
        </div>
      </div> : <p>По этому фильтру вопросов нет.</p>}
  </section>;
}

export function FoodSurveyReport({ participants }: { participants: Participant[] }) {
  const { sections, error } = useSurvey();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filters>('all');
  const [closed, setClosed] = useState<string[]>([]);
  const submitted = participants.filter(person => person.questionnaire_complete);
  const stats = (question: Question) => {
    const answers = submitted.map(person => person.food_answers?.[question.id]);
    return {
      allergy: answers.filter(answer => answer?.rating === 'allergy').length,
      avoid: answers.filter(answer => answer?.rating === 'avoid').length,
      blank: answers.filter(answer => !answered(answer, question.kind)).length,
    };
  };
  const groups = sections.flatMap(section => {
    const rows = section.questions.filter(question => matches(question, query) && (filter === 'all' || stats(question)[filter] > 0));
    return rows.length ? [{ id: section.title, label: section.title, rows, collapsed: closed.includes(section.title) }] : [];
  });
  const columns: GridColumn<Question>[] = [
    { id: 'question', label: 'Продукт или вопрос', width: 225, pinned: true, value: row => row.prompt },
    ...submitted.map((person): GridColumn<Question> => ({
      id: person.id, label: person.name, width: 162, value: row => {
        const answer = person.food_answers?.[row.id];
        return row.kind === 'rating' ? ratingText(answer?.rating) : answer?.text ?? '';
      },
      tooltip: row => person.food_answers?.[row.id]?.text ?? '', cellClass: row => tone(person.food_answers?.[row.id]?.rating),
    })),
    ...([['allergy', 'Аллергии'], ['avoid', 'Не едят'], ['blank', 'Пропуски']] as const).map(([id, label]): GridColumn<Question> => ({
      id, label, width: 104, computed: true, value: row => stats(row)[id],
    })),
  ];
  return <section className="workflow-panel food-survey">
    <h2>Сводка группы · отправили {submitted.length} из {participants.length}</h2>
    {error && <p role="alert">{error}</p>}
    <SurveyFilters query={query} setQuery={setQuery} filter={filter} setFilter={setFilter} report />
    <EditableGrid label="Сводка пищевых предпочтений" groups={groups} columns={columns} onChange={() => {}} rowLabel={row => row.prompt}
      onToggleGroup={id => setClosed(previous => previous.includes(id) ? previous.filter(key => key !== id) : [...previous, id])}
      emptyText="По этому фильтру ответов нет." />
  </section>;
}
