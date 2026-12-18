import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/client';
import { createTicketsRepo, type TicketRow } from '../../src/main/tickets/repo';

const NOW = '2026-12-18T10:00:00.000Z';
let opened: ReturnType<typeof openDatabase>;
let repo: ReturnType<typeof createTicketsRepo>;

const ticketRow = (over: Partial<TicketRow> = {}): TicketRow => ({
  id: 't1',
  space_id: 'sp',
  number: 1,
  title: 'First',
  description_md: '',
  type: 'feature',
  status: 'submitted',
  route: 'person',
  system_id: null,
  requester: 'me',
  owner: null,
  rank: null,
  agent_ask_questions: 1,
  agent_pr_mode: 'ready',
  version: 0,
  created_at: NOW,
  updated_at: NOW,
  ...over,
});

beforeEach(() => {
  opened = openDatabase(':memory:');
  repo = createTicketsRepo(opened.db);
  repo.insertSpace({ id: 'sp', key: 'TRV', name: 'Travelmc', created_at: NOW });
});
afterEach(() => opened.db.close());

describe('0002_tickets', () => {
  it('refuses space keys that are not 2–6 capitals/digits starting with a capital', () => {
    for (const key of ['T', 'trv', 'TOOLONGK', '1TR', 'T-R']) {
      expect(() => repo.insertSpace({ id: key, key, name: key, created_at: NOW }), key).toThrow();
    }
    repo.insertSpace({ id: 'ok', key: 'AB12', name: 'ok', created_at: NOW });
  });

  it('keeps ticket_events append-only', () => {
    repo.insertTicket(ticketRow());
    repo.insertEvent({
      ticket_id: 't1',
      at: NOW,
      actor_kind: 'human',
      actor: 'me',
      role: 'R',
      action: 'created',
      from_status: null,
      to_status: 'submitted',
      payload_json: '{}',
    });
    expect(() => opened.db.exec("UPDATE ticket_events SET action = 'x'")).toThrow(/append-only/);
    expect(() => opened.db.exec('DELETE FROM ticket_events')).toThrow(/append-only/);
    expect(repo.listEvents('t1')).toHaveLength(1);
  });
});

describe('tickets repo', () => {
  it('hands out ticket numbers from the space, in order', () => {
    expect(repo.takeTicketNumber('sp')).toBe(1);
    expect(repo.takeTicketNumber('sp')).toBe(2);
    expect(repo.getSpace('sp')?.next_number).toBe(3);
    expect(repo.takeTicketNumber('nope')).toBe(null);
  });

  it('joins the space key and updates only at the expected version', () => {
    repo.insertTicket(ticketRow());
    expect(repo.getTicket('t1')).toMatchObject({ space_key: 'TRV', number: 1, version: 0 });
    expect(repo.updateTicket('t1', 0, { status: 'backlog', rank: 'a0' }, '2026-12-18T11:00:00.000Z')).toBe(true);
    expect(repo.getTicket('t1')).toMatchObject({
      status: 'backlog',
      rank: 'a0',
      version: 1,
      updated_at: '2026-12-18T11:00:00.000Z',
    });
    expect(repo.updateTicket('t1', 0, { status: 'ready' }, NOW)).toBe(false);
    expect(repo.getTicket('t1')?.status).toBe('backlog');
  });

  it('finds the last rank of a column', () => {
    repo.insertTicket(ticketRow({ id: 'a', number: 1, status: 'backlog', rank: 'a1' }));
    repo.insertTicket(ticketRow({ id: 'b', number: 2, status: 'backlog', rank: 'a3' }));
    repo.insertTicket(ticketRow({ id: 'c', number: 3, status: 'ready', rank: 'a9' }));
    expect(repo.lastRank('sp', 'backlog')).toBe('a3');
    expect(repo.lastRank('sp', 'in_review')).toBe(null);
  });
});
