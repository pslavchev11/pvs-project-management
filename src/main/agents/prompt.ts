/**
 * The ticket as the agent's prompt. The text comes from the ticket as written; it may hold anything a person pasted,
 * which is why PPM leaves worca's guardrails at their default (service.ts).
 */
import type { PrSummary, Ticket, TicketEvent } from '../../shared/api';

export interface PromptInput {
  ticket: Pick<Ticket, 'key' | 'title' | 'type' | 'descriptionMd'>;
  /** Oldest first. */
  events: readonly TicketEvent[];
  /** The open PR this run works on; null for a run with a branch of its own. */
  pr: Pick<
    PrSummary,
    'number' | 'url' | 'headBranch' | 'baseBranch' | 'changedFiles' | 'additions' | 'deletions'
  > | null;
}

const textOf = (e: TicketEvent, field: string): string | null => {
  const v = e.payload[field];
  return typeof v === 'string' && v.trim() ? v.trim() : null;
};

/** What has been settled: questions put to the requester, and those the agent asked in earlier runs. */
export function clarifications(events: readonly TicketEvent[]): { question: string; answer: string }[] {
  const out: { question: string; answer: string }[] = [];
  let open: string | null = null;
  for (const e of events) {
    if (e.action === 'ask_for_info' || e.action === 'rework') open = textOf(e, 'question');
    else if (e.action === 'answered' && open) {
      const answer = textOf(e, 'answer');
      if (answer) out.push({ question: open, answer });
      open = null;
    } else if (e.action === 'agent_answered' && Array.isArray(e.payload.answers)) {
      for (const a of e.payload.answers) {
        const { question, answer } = (a ?? {}) as { question?: unknown; answer?: unknown };
        if (typeof question === 'string' && typeof answer === 'string') out.push({ question, answer });
      }
    }
  }
  return out;
}

/** The feedback given since the agent last delivered: what this run is about. */
export function requestedChanges(events: readonly TicketEvent[]): string[] {
  const last = events.findLastIndex((e) => e.action === 'pr_opened');
  return events
    .slice(last + 1)
    .filter((e) => e.action === 'request_changes')
    .flatMap((e) => textOf(e, 'feedback') ?? []);
}

export function buildPrompt({ ticket, events, pr }: PromptInput): string {
  const parts = [`# ${ticket.title}`, `Ticket: ${ticket.key} · Type: ${ticket.type}`];
  if (ticket.descriptionMd.trim()) parts.push(ticket.descriptionMd.trim());

  const settled = clarifications(events);
  if (settled.length > 0) {
    parts.push('## Clarifications', ...settled.map((c) => `**Q:** ${c.question}\n\n**A:** ${c.answer}`));
  }

  const changes = requestedChanges(events);
  if (changes.length > 0) parts.push('## Requested changes', ...changes);
  if (pr) {
    parts.push(
      `This continues pull request #${pr.number} (${pr.url}). You are on its branch, \`${pr.headBranch}\`, which ` +
        `already changes ${pr.changedFiles} files against \`${pr.baseBranch}\` (+${pr.additions} −${pr.deletions}). ` +
        'Keep that work and build on it.',
    );
  }
  return `${parts.join('\n\n')}\n`;
}
