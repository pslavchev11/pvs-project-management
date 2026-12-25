/**
 * The agent's questions, answered here: one group of options per question, worca's recommendation already picked, and
 * "Other" for an answer in your own words. Mount it with the question's id as key, so a new question starts clean.
 */
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentQuestion } from '../../../shared/api';
import { Badge, Button, TextArea } from '../../components/ui';

type Question = AgentQuestion['questions'][number];
/** The picked option by its place, or the person's own words. */
type Pick = { option: number } | 'other' | null;

const initial = (q: Question): Pick => {
  if (q.options.length === 0) return 'other';
  const recommended = q.recommended === null ? -1 : q.options.indexOf(q.recommended);
  return recommended === -1 ? null : { option: recommended };
};

const RADIO = 'mt-0.5 size-4 shrink-0 accent-accent';

export function ClarifyForm({
  question,
  busy,
  onSubmit,
}: {
  question: AgentQuestion;
  busy: boolean;
  onSubmit(answers: { id: string; choice: string }[]): void;
}) {
  const { t } = useTranslation();
  const name = useId();
  const [picks, setPicks] = useState<Record<string, Pick>>(() =>
    Object.fromEntries(question.questions.map((q) => [q.id, initial(q)])),
  );
  const [texts, setTexts] = useState<Record<string, string>>({});

  const answerTo = (q: Question): string => {
    const pick = picks[q.id];
    if (pick === 'other') return (texts[q.id] ?? '').trim();
    return pick ? (q.options[pick.option] ?? '') : '';
  };
  const complete = question.questions.every((q) => answerTo(q) !== '');
  const submit = () => {
    if (complete && !busy) onSubmit(question.questions.map((q) => ({ id: q.id, choice: answerTo(q) })));
  };

  return (
    <form
      data-testid="clarify-form"
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {question.questions.map((q) => {
        const pick = picks[q.id] ?? null;
        const set = (next: Pick) => setPicks((all) => ({ ...all, [q.id]: next }));
        const words = (
          <TextArea
            rows={2}
            maxLength={4000}
            aria-label={t('agentPanel.otherLabel', { question: q.question })}
            value={texts[q.id] ?? ''}
            onChange={(e) => setTexts((all) => ({ ...all, [q.id]: e.target.value }))}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
              e.preventDefault();
              submit();
            }}
          />
        );
        return (
          <fieldset key={q.id} className="flex min-w-0 flex-col gap-2">
            <legend className="mb-2 text-label text-pretty text-fg">{q.question}</legend>
            {q.options.map((option, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: worca may repeat an option; the list never changes
              <label key={i} className="flex cursor-pointer items-start gap-2 text-body text-fg">
                <input
                  type="radio"
                  name={`${name}-${q.id}`}
                  className={RADIO}
                  checked={typeof pick === 'object' && pick?.option === i}
                  onChange={() => set({ option: i })}
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">{option}</span>
                {option === q.recommended && <Badge>{t('agentPanel.recommended')}</Badge>}
              </label>
            ))}
            {q.allowFreeText && q.options.length > 0 && (
              <label className="flex cursor-pointer items-start gap-2 text-body text-fg">
                <input
                  type="radio"
                  name={`${name}-${q.id}`}
                  className={RADIO}
                  checked={pick === 'other'}
                  onChange={() => set('other')}
                />
                {t('agentPanel.other')}
              </label>
            )}
            {q.allowFreeText && pick === 'other' && words}
          </fieldset>
        );
      })}
      <div>
        <Button type="submit" variant="primary" loading={busy} aria-disabled={!complete || undefined}>
          {t('agentPanel.answer')}
        </Button>
      </div>
    </form>
  );
}
