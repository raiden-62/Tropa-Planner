import { useEffect, useState } from 'react';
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

export function FoodSurvey({ answers, update }: { answers: Record<string, SurveyAnswer>; update: (value: Record<string, SurveyAnswer>) => void }) {
  const { sections, error } = useSurvey();
  const [selected, setSelected] = useState(0);
  const [unansweredOnly, setUnansweredOnly] = useState(false);
  const section = sections[selected];
  const allQuestions = sections.flatMap(current => current.questions);

  function setAnswer(id: string, patch: SurveyAnswer) {
    const next = { ...answers, [id]: { ...answers[id], ...patch } };
    if (!next[id].rating && !next[id].text?.trim()) delete next[id];
    update(next);
  }

  function nextBlank() {
    const first = sections.findIndex(current => current.questions.some(question => !answered(answers[question.id], question.kind)));
    if (first < 0) return;
    setSelected(first);
    setUnansweredOnly(true);
  }

  return <section>
    <h3>Пищевой опросник</h3>
    {error && <p role="alert">{error}</p>}
    {section && <>
      <p>Ответов {allQuestions.filter(question => answered(answers[question.id], question.kind)).length} из {allQuestions.length}</p>
      <div className="toolbar">
        <label>Раздел <select value={selected} onChange={e => setSelected(Number(e.target.value))}>
          {sections.map((group, index) => <option key={group.title} value={index}>{group.title}</option>)}
        </select></label>
        <label><input type="checkbox" checked={unansweredOnly} onChange={e => setUnansweredOnly(e.target.checked)} /> Только пропуски</label>
        <button type="button" className="button secondary" onClick={nextBlank}>К следующему пропуску</button>
      </div>
      {section.guidance && <p>{section.guidance}</p>}
      {section.questions.filter(question => !unansweredOnly || !answered(answers[question.id], question.kind)).map(question => <div className="form-row" key={question.id}>
        {question.kind === 'rating' && <label>{question.prompt} <select value={answers[question.id]?.rating ?? ''} onChange={e => {
          setAnswer(question.id, { rating: (e.target.value || null) as SurveyAnswer['rating'] });
        }}>
          <option value="">Не отвечено</option>
          {Object.entries(scale).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>}
        <label>{question.kind === 'text' ? question.prompt : 'Комментарий'} <textarea maxLength={2000}
          value={answers[question.id]?.text ?? ''} onChange={e => setAnswer(question.id, { text: e.target.value })} /></label>
      </div>)}
    </>}
  </section>;
}

export function FoodSurveyReport({ participants }: { participants: Participant[] }) {
  const { sections, error } = useSurvey();
  const [selected, setSelected] = useState(0);
  const submitted = participants.filter(person => person.questionnaire_complete);
  return <details className="panel workflow-panel">
    <summary>Сводка пищевых предпочтений · отправили {submitted.length} из {participants.length}</summary>
    {error && <p role="alert">{error}</p>}
    <label>Раздел <select value={selected} onChange={e => setSelected(Number(e.target.value))}>
      {sections.map((section, index) => <option key={section.title} value={index}>{section.title}</option>)}
    </select></label>
    <div className="table-scroll"><table><thead><tr><th>Вопрос</th>{Object.values(scale).map(label => <th key={label}>{label}</th>)}
      <th>Пропуски</th><th>Комментарии</th></tr></thead>
      <tbody>{sections[selected]?.questions.map(question => {
        const responses = submitted.map(person => ({ name: person.name, answer: person.food_answers?.[question.id] }));
        return <tr key={question.id}><th>{question.prompt}</th>
          {Object.keys(scale).map(rating => {
            const people = responses.filter(row => row.answer?.rating === rating);
            return <td key={rating}>{question.kind === 'text' ? '—' : rating === 'allergy' || rating === 'avoid'
              ? people.map(person => person.name).join(', ') || '—' : people.length}</td>;
          })}
          <td>{responses.filter(row => !answered(row.answer, question.kind)).length}</td>
          <td>{responses.filter(row => row.answer?.text).map((row, index) => <div key={index}>{row.name} · {row.answer?.text}</div>)}</td>
        </tr>;
      })}</tbody></table></div>
  </details>;
}
