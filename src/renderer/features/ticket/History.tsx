import { useTranslation } from 'react-i18next';
import type { TicketEvent } from '../../../shared/api';
import { StatusDot } from '../../components/ui';
import { personName } from '../../lib/labels';
import { Markdown } from '../../lib/markdown';
import { fullTime, relativeTime } from '../../lib/time';

const NOTE_FIELDS = ['question', 'answer', 'feedback'] as const;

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
