import { describe, expect, it } from 'vitest';
import { buildPrompt } from '../../src/main/agents/prompt';
import type { TicketEvent } from '../../src/shared/api';

let id = 1;
const event = (action: string, payload: TicketEvent['payload'] = {}): TicketEvent => ({
  id: id++,
  ticketId: 't',
  at: '2026-12-25T10:00:00.000Z',
  actorKind: 'human',
  actor: 'me',
  role: 'A',
  action,
  from: null,
  to: null,
  payload,
});
const ticket = { key: 'TRV-12', title: 'Fix the date', type: 'bug' as const, descriptionMd: 'It is off by one.\n' };
const pr = {
  number: 7,
  url: 'https://github.com/octo/widgets/pull/7',
  headBranch: 'worca-cc/x',
  baseBranch: 'main',
  changedFiles: 3,
  additions: 20,
  deletions: 4,
};

describe('buildPrompt', () => {
  it('title, ticket line and description', () => {
    expect(buildPrompt({ ticket, events: [event('created')], pr: null })).toBe(
      '# Fix the date\n\nTicket: TRV-12 · Type: bug\n\nIt is off by one.\n',
    );
  });

  it('lists what was already settled, by the requester and in earlier runs', () => {
    const text = buildPrompt({
      ticket,
      events: [
        event('ask_for_info', { question: 'Which timezone?' }),
        event('answered', { answer: 'Sofia' }),
        event('ask_for_info', { question: 'Never answered?' }),
        event('agent_answered', { answers: [{ question: 'Soft delete?', answer: 'Yes' }] }),
      ],
      pr: null,
    });
    expect(text).toContain(
      '## Clarifications\n\n**Q:** Which timezone?\n\n**A:** Sofia\n\n**Q:** Soft delete?\n\n**A:** Yes',
    );
    expect(text).not.toContain('Never answered');
  });

  it('requested changes: only the feedback since the last delivery, with the PR it continues', () => {
    const text = buildPrompt({
      ticket,
      events: [
        event('pr_opened'),
        event('request_changes', { feedback: 'Old feedback' }),
        event('pr_opened'),
        event('request_changes', { feedback: 'Also handle leap years' }),
      ],
      pr,
    });
    expect(text).toContain('## Requested changes\n\nAlso handle leap years');
    expect(text).not.toContain('Old feedback');
    expect(text).toContain('pull request #7 (https://github.com/octo/widgets/pull/7)');
    expect(text).toContain('`worca-cc/x`');
  });
});
