import { useTranslation } from 'react-i18next';
import type { TicketEvent } from '../../../shared/api';
import { StatusDot } from '../../components/ui';
import { personName } from '../../lib/labels';
import { Markdown } from '../../lib/markdown';
import { fullTime, relativeTime } from '../../lib/time';

const NOTE_FIELDS = ['question', 'answer', 'feedback'] as const;

const isAnswer = (a: unknown): a is { question: string; answer: string } =>
  typeof a === 'object' && a !== null && 'question' in a && 'answer' in a;

/** What the agent bridge noted with a step: which run, why it stopped, which PR. */
function AgentNote({ payload }: { payload: TicketEvent['payload'] }) {
  const { t } = useTranslation();
  const { attempt, reason, detail, pr, via, updatedPr } = payload;
  const parts = [
    typeof attempt === 'number' && t('agentPanel.attempt', { number: attempt }),
    typeof reason === 'string' && t(`history.reasons.${reason}`, { defaultValue: reason }),
    typeof pr === 'number' && t(updatedPr === true ? 'history.prUpdated' : 'history.pr', { number: pr }),
    via === 'worca' && t('history.viaWorca'),
  ].filter((p) => typeof p === 'string');
  const answers = Array.isArray(payload.answers) ? payload.answers.filter(isAnswer) : [];
  return (
    <>
      {parts.length > 0 && <p className="mt-0.5 text-caption text-fg-muted">{parts.join(' · ')}</p>}
      {typeof detail === 'string' && detail && (
        <p className="mt-1.5 rounded-md bg-bg-column px-3 py-2 text-body whitespace-pre-wrap text-fg-secondary [overflow-wrap:anywhere]">
          {detail}
        </p>
      )}
      {answers.length > 0 && (
        <dl className="mt-1.5 flex flex-col gap-1.5 rounded-md bg-bg-column px-3 py-2">
          {answers.map((a) => (
            <div key={a.question}>
              <dt className="text-caption text-fg-muted">{a.question}</dt>
              <dd className="text-body text-fg [overflow-wrap:anywhere]">{a.answer}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}

/** The ticket's event log (ticket_events), newest first: who did what, in which role, and any text they wrote. */
export function History({ events }: { events: readonly TicketEvent[] }) {
  const { t, i18n } = useTranslation();
  const newestFirst = [...events].reverse();
  return (
    <ol className="flex flex-col" data-testid="history">
      {newestFirst.map((e) => {
        const actor = personName(t, e.actor);
        const fields = Array.isArray(e.payload.fields) ? (e.payload.fields as string[]) : [];
        const moved = e.from !== null && e.to !== null && e.from !== e.to;
        return (
          <li key={e.id} data-action={e.action} className="relative border-l border-border pb-4 pl-4 last:pb-0">
            <span
              aria-hidden="true"
              className="absolute top-1.5 -left-[3.5px] size-1.5 rounded-full bg-border-control"
            />
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-body">
              <span className="text-fg">
                {t(`history.actions.${e.action}`, { defaultValue: e.action })}
                {e.action === 'edited' && fields.length > 0 && (
                  <span className="text-fg-secondary">
                    {' '}
                    ({fields.map((f) => t(`history.fields.${f}`, { defaultValue: f })).join(', ')})
                  </span>
                )}
              </span>
              <time dateTime={e.at} title={fullTime(e.at, i18n.language)} className="text-caption text-fg-muted">
                {relativeTime(e.at, i18n.language)}
              </time>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-caption text-fg-secondary">
              <span>
                {e.role
                  ? t('history.byRole', { actor, role: t(`history.roles.${e.role}`) })
                  : t('history.by', { actor })}
              </span>
              {moved && e.from && e.to && (
                <span className="inline-flex min-w-0 items-center gap-1">
                  <StatusDot status={e.from} className="text-caption" />
                  <span aria-hidden="true">→</span>
                  <span className="sr-only">{t('history.to')}</span>
                  <StatusDot status={e.to} className="text-caption" />
                </span>
              )}
            </div>
            <AgentNote payload={e.payload} />
            {NOTE_FIELDS.map((f) => {
              const text = e.payload[f];
              return typeof text === 'string' && text ? (
                <div key={f} className="mt-1.5 rounded-md bg-bg-column px-3 py-2">
                  <p className="text-caption text-fg-muted">{t(`history.notes.${f}`)}</p>
                  <Markdown className="mt-0.5">{text}</Markdown>
                </div>
              ) : null;
            })}
          </li>
        );
      })}
    </ol>
  );
}
