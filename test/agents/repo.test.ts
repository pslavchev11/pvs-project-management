import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type AgentRunsRepo, createAgentRunsRepo, type NewAgentRun } from '../../src/main/agents/repo';
import { type Bench, createBench } from './bench';

let b: Bench;
let repo: AgentRunsRepo;
beforeEach(() => {
  b = createBench();
  repo = createAgentRunsRepo(b.db);
});
afterEach(() => b.close());

let n = 0;
const run = (ticketId: string, extra: Partial<NewAgentRun> = {}): NewAgentRun => ({
  id: `run-${n++}`,
  ticket_id: ticketId,
  kind: 'new',
  state: 'queued',
  tag: 'ppm-ticket:TRV-1',
  project_dir: 'C:/repo',
  title: 't',
  mock: 0,
  ...extra,
});

describe('agent_runs', () => {
  it('the database refuses a second unfinished run, and allows a new attempt once the first has ended', () => {
    const t = b.readyTicket('one');
    const first = repo.insert(run(t.id));
    expect(first.attempt).toBe(1);
    for (const state of ['queued', 'starting', 'running', 'waiting', 'paused', 'interrupted'] as const) {
      repo.update(first.id, { state });
      expect(() => repo.insert(run(t.id)), state).toThrow(/UNIQUE/);
    }
    repo.update(first.id, { state: 'done' });
    expect(repo.insert(run(t.id)).attempt).toBe(2);
    expect(repo.latest(t.id)?.attempt).toBe(2);
    expect(repo.forTicket(t.id).map((r) => r.attempt)).toEqual([2, 1]);
  });

  it('an update that changes nothing says so, and leaves updated_at alone', () => {
    const t = b.readyTicket('one');
    const r = repo.insert(run(t.id));
    expect(repo.update(r.id, { state: 'queued', step: null })).toEqual({ row: r, changed: false });
    expect(repo.update(r.id, { step: 'planner' }).changed).toBe(true);
  });

  it('queued runs come in Ready order, not in the order they were asked for', () => {
    const [x, y, z] = [b.readyTicket('x'), b.readyTicket('y'), b.readyTicket('z')];
    for (const t of [z, x, y]) repo.insert(run(t.id));
    const order = () => repo.queued().map((r) => r.ticket_id);
    expect(order()).toEqual([x.id, y.id, z.id]);
    b.tickets.reorder({ id: z.id, expectedVersion: z.version, prevId: null, nextId: x.id });
    expect(order()).toEqual([z.id, x.id, y.id]);
  });

  it('counts only starting, running and waiting as taken slots', () => {
    const states = ['starting', 'running', 'waiting', 'paused', 'queued', 'done'] as const;
    for (const state of states) repo.insert(run(b.readyTicket(state).id, { state }));
    expect(repo.slotsTaken()).toBe(3);
  });
});
