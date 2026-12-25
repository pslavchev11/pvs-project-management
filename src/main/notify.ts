/** One OS notification when the agent hands a ticket back to you: a question (or a stop), or a PR to review. */
import type { Ticket } from '../shared/api';

const TEXT = {
  en: { needs_human: 'Needs you', in_review: 'Ready for review' },
  bg: { needs_human: 'Има нужда от вас', in_review: 'Готов за преглед' },
} as const;

export interface Notice {
  title: string;
  body: string;
}

export function noticeFor(ticket: Pick<Ticket, 'key' | 'title' | 'status'>, language: unknown): Notice | null {
  const { status } = ticket;
  if (status !== 'needs_human' && status !== 'in_review') return null;
  return { title: `${ticket.key} · ${TEXT[language === 'bg' ? 'bg' : 'en'][status]}`, body: ticket.title };
}

export function createNotifier(deps: {
  language: () => unknown;
  /** The app's window has the focus: you can see the card move. */
  isFocused: () => boolean;
  show: (notice: Notice, onClick: () => void) => void;
  open: (ticketKey: string) => void;
}) {
  return (ticket: Ticket): void => {
    if (deps.isFocused()) return;
    const notice = noticeFor(ticket, deps.language());
    if (notice) deps.show(notice, () => deps.open(ticket.key));
  };
}
