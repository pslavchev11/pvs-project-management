/**
 * Table-driven: one allowed case per row of the workflow table, and for every row one wrong-actor (role or actor
 * kind) and one wrong-route case. Rows that exist on both routes get a wrong-status case instead, since no route is
 * wrong for them.
 */
import { describe, expect, it } from 'vitest';
import { ACTION_IDS, ACTIONS, type ActionId } from '../../src/shared/workflow/actions';
import type { WorkflowContext } from '../../src/shared/workflow/guards';
import {
  type ActionInput,
  type Actor,
  apply,
  availableActions,
  type RefusalCode,
  type WorkflowTicket,
} from '../../src/shared/workflow/machine';
import type { Role, Route, Status } from '../../src/shared/workflow/statuses';

const NOW = '2026-12-18T10:00:00.000Z';
const human = (...roles: Role[]): Actor => ({ kind: 'human', id: 'me', roles });
const agent: Actor = { kind: 'agent', id: 'worca' };
const system: Actor = { kind: 'system', id: 'github-sync' };
const ticket = (status: Status, route: Route, rank: string | null = null): WorkflowTicket => ({ status, route, rank });

const READY_SYSTEM: WorkflowContext = { system: { id: 'sys', health: { ready: true } }, pr: null };
const ctxWith = (over: Partial<WorkflowContext> = {}): WorkflowContext => ({ ...READY_SYSTEM, ...over });
const OPEN_PR = ctxWith({ pr: { state: 'open' } });
const MERGED_PR = ctxWith({ pr: { state: 'merged' } });

interface Row {
  action: ActionId;
  from: Status;
  to: Status;
  route: Route;
  actor: Actor;
  ctx?: WorkflowContext;
  input?: ActionInput;
  /** Actor that must be refused, and with which code. */
  wrongActor: [Actor, RefusalCode];
  /** A ticket the action must refuse because of its route (or, for rows on both routes, its status). */
  wrongPlace: [WorkflowTicket, RefusalCode];
}

const A = human('A');
const R = human('R');
const O = human('O');

// biome-ignore format: one row per table row
const ROWS: Row[] = [
  { action: 'approve', from: 'submitted', to: 'backlog', route: 'person', actor: A, wrongActor: [R, 'WRONG_ROLE'], wrongPlace: [ticket('backlog', 'person'), 'WRONG_STATUS'] },
  { action: 'reject', from: 'submitted', to: 'rejected', route: 'agent', actor: A, wrongActor: [O, 'WRONG_ROLE'], wrongPlace: [ticket('needs_info', 'agent'), 'WRONG_STATUS'] },
  { action: 'reopen', from: 'rejected', to: 'submitted', route: 'person', actor: A, wrongActor: [R, 'WRONG_ROLE'], wrongPlace: [ticket('done', 'person'), 'WRONG_STATUS'] },
  { action: 'ask_for_info', from: 'backlog', to: 'needs_info', route: 'person', actor: A, input: { question: 'Which page?' }, wrongActor: [R, 'WRONG_ROLE'], wrongPlace: [ticket('ready', 'person'), 'WRONG_ROUTE'] },
  { action: 'answered', from: 'needs_info', to: 'submitted', route: 'agent', actor: R, input: { answer: 'The login page' }, wrongActor: [O, 'WRONG_ROLE'], wrongPlace: [ticket('submitted', 'agent'), 'WRONG_STATUS'] },
  { action: 'mark_ready', from: 'backlog', to: 'ready', route: 'agent', actor: A, wrongActor: [O, 'WRONG_ROLE'], wrongPlace: [ticket('submitted', 'agent'), 'WRONG_STATUS'] },
  { action: 'back_to_backlog', from: 'ready', to: 'backlog', route: 'person', actor: A, wrongActor: [O, 'WRONG_ROLE'], wrongPlace: [ticket('in_progress', 'person'), 'WRONG_STATUS'] },
  { action: 'agent_starts', from: 'ready', to: 'in_progress', route: 'agent', actor: agent, wrongActor: [human('R', 'A', 'O'), 'WRONG_ACTOR'], wrongPlace: [ticket('ready', 'person'), 'WRONG_ROUTE'] },
  { action: 'stuck_ask_human', from: 'in_progress', to: 'needs_human', route: 'agent', actor: agent, wrongActor: [human('R', 'A', 'O'), 'WRONG_ACTOR'], wrongPlace: [ticket('in_progress', 'person'), 'WRONG_ROUTE'] },
  { action: 'agent_answered', from: 'needs_human', to: 'in_progress', route: 'agent', actor: A, wrongActor: [agent, 'WRONG_ACTOR'], wrongPlace: [ticket('needs_human', 'person'), 'WRONG_ROUTE'] },
  { action: 'retry', from: 'needs_human', to: 'ready', route: 'agent', actor: A, wrongActor: [O, 'WRONG_ROLE'], wrongPlace: [ticket('needs_human', 'person'), 'WRONG_ROUTE'] },
  { action: 'rework', from: 'needs_human', to: 'needs_info', route: 'agent', actor: A, input: { question: 'Split it?' }, wrongActor: [R, 'WRONG_ROLE'], wrongPlace: [ticket('needs_human', 'person'), 'WRONG_ROUTE'] },
  { action: 'pr_opened', from: 'in_progress', to: 'in_review', route: 'agent', actor: agent, wrongActor: [system, 'WRONG_ACTOR'], wrongPlace: [ticket('in_progress', 'person'), 'WRONG_ROUTE'] },
  { action: 'start_work', from: 'ready', to: 'in_progress', route: 'person', actor: O, wrongActor: [R, 'WRONG_ROLE'], wrongPlace: [ticket('ready', 'agent'), 'WRONG_ROUTE'] },
  { action: 'send_to_review', from: 'in_progress', to: 'in_review', route: 'person', actor: A, wrongActor: [R, 'WRONG_ROLE'], wrongPlace: [ticket('in_progress', 'agent'), 'WRONG_ROUTE'] },
  { action: 'merge_pr', from: 'in_review', to: 'done', route: 'agent', actor: A, ctx: OPEN_PR, wrongActor: [O, 'WRONG_ROLE'], wrongPlace: [ticket('in_progress', 'agent'), 'WRONG_STATUS'] },
  { action: 'pr_merged', from: 'in_review', to: 'done', route: 'agent', actor: system, ctx: MERGED_PR, wrongActor: [human('R', 'A', 'O'), 'WRONG_ACTOR'], wrongPlace: [ticket('ready', 'agent'), 'WRONG_STATUS'] },
  { action: 'request_changes', from: 'in_review', to: 'ready', route: 'agent', actor: A, ctx: OPEN_PR, input: { feedback: 'Add tests' }, wrongActor: [O, 'WRONG_ROLE'], wrongPlace: [ticket('done', 'agent'), 'WRONG_STATUS'] },
  { action: 'mark_done', from: 'in_review', to: 'done', route: 'person', actor: O, wrongActor: [R, 'WRONG_ROLE'], wrongPlace: [ticket('ready', 'person'), 'WRONG_STATUS'] },
];

const refusalOf = (r: ReturnType<typeof apply>) => (r.ok ? null : r.refusal.code);

describe('the table', () => {
  it('has one test row per action, and the rows match the table', () => {
    expect(ROWS.map((r) => r.action).sort()).toEqual([...ACTION_IDS].sort());
    for (const row of ROWS) {
      const def = ACTIONS.find((a) => a.id === row.action);
      expect(def?.from).toContain(row.from);
      expect(def?.to).toBe(row.to);
    }
  });
});

describe.each(ROWS)('$action', (row) => {
  const ctx = row.ctx ?? READY_SYSTEM;
  const input = row.input ?? {};
  const start = ticket(row.from, row.route);

  it(`allowed: ${row.from} → ${row.to} on the ${row.route} route`, () => {
    expect(availableActions(start, row.actor, ctx).map((a) => a.id)).toContain(row.action);
    const r = apply(start, row.action, input, row.actor, ctx, NOW);
    expect(r).toMatchObject({ ok: true, next: { status: row.to, route: row.route } });
    if (!r.ok || r.event === null) throw new Error('expected an event');
    expect(r.event).toMatchObject({
      action: row.action,
      from: row.from,
      to: row.to,
      actorKind: row.actor.kind,
      at: NOW,
    });
  });

  it(`refused for the wrong actor (${row.wrongActor[1]})`, () => {
    const [actor, code] = row.wrongActor;
    expect(refusalOf(apply(start, row.action, input, actor, ctx, NOW))).toBe(code);
    expect(availableActions(start, actor, ctx).map((a) => a.id)).not.toContain(row.action);
  });

  it(`refused in the wrong place (${row.wrongPlace[1]})`, () => {
    const [where, code] = row.wrongPlace;
    expect(refusalOf(apply(where, row.action, input, row.actor, ctx, NOW))).toBe(code);
  });
});

describe('required text', () => {
  it.each([
    ['ask_for_info', 'submitted', 'question'],
    ['answered', 'needs_info', 'answer'],
    ['rework', 'needs_human', 'question'],
    ['request_changes', 'in_review', 'feedback'],
  ] as const)('%s refuses missing or whitespace-only %s', (action, from, field) => {
    const t = ticket(from, 'agent');
    for (const input of [{}, { [field]: '' }, { [field]: '  \n\t ' }]) {
      expect(apply(t, action, input, human('R', 'A', 'O'), READY_SYSTEM, NOW)).toMatchObject({
        ok: false,
        refusal: { code: 'MISSING_INPUT', reason: field },
      });
    }
    const r = apply(t, action, { [field]: '  real text  ' }, human('R', 'A', 'O'), READY_SYSTEM, NOW);
    expect(r.ok && r.event?.payload).toEqual({ [field]: 'real text' });
  });
});

describe('details from the plan', () => {
  const me = human('R', 'A', 'O');

  it('Answered goes back to Submitted even for a ticket that was Ready, and needs approval again', () => {
    let t = ticket('ready', 'agent', 'a0');
    let r = apply(t, 'ask_for_info', { question: 'Which env?' }, me, READY_SYSTEM, NOW);
    if (!r.ok) throw new Error(r.refusal.message);
    expect(r.next).toEqual({ status: 'needs_info', route: 'agent', rank: null });
    t = r.next;
    r = apply(t, 'answered', { answer: 'staging' }, me, READY_SYSTEM, NOW);
    if (!r.ok) throw new Error(r.refusal.message);
    expect(r.next.status).toBe('submitted');
    expect(availableActions(r.next, me, READY_SYSTEM).map((a) => a.id)).toEqual(['approve', 'reject', 'ask_for_info']);
  });

  it('ask_for_info from Ready exists only on the agent route (as drawn)', () => {
    expect(apply(ticket('ready', 'agent'), 'ask_for_info', { question: 'q' }, me, READY_SYSTEM, NOW).ok).toBe(true);
    expect(refusalOf(apply(ticket('ready', 'person'), 'ask_for_info', { question: 'q' }, me, READY_SYSTEM, NOW))).toBe(
      'WRONG_ROUTE',
    );
  });

  it('mark_ready on the agent route needs a worca-ready system; the person route does not', () => {
    const noHealth: WorkflowContext = { system: { id: 'sys' }, pr: null };
    expect(apply(ticket('backlog', 'agent'), 'mark_ready', {}, me, noHealth, NOW)).toMatchObject({
      ok: false,
      refusal: { code: 'GUARD', reason: 'NOT_CONFIGURED' },
    });
    expect(apply(ticket('backlog', 'person'), 'mark_ready', {}, me, { system: null, pr: null }, NOW).ok).toBe(true);
  });

  it('a human cannot move an agent card to In progress: agent_starts is applied by the agent only', () => {
    expect(refusalOf(apply(ticket('ready', 'agent'), 'agent_starts', {}, me, READY_SYSTEM, NOW))).toBe('WRONG_ACTOR');
  });

  it('with an open PR, mark_done is refused with a reason and merge_pr is offered', () => {
    const t = ticket('in_review', 'agent');
    expect(apply(t, 'mark_done', {}, me, OPEN_PR, NOW)).toMatchObject({
      ok: false,
      refusal: { code: 'GUARD', reason: 'PR_OPEN' },
    });
    expect(availableActions(t, me, OPEN_PR).map((a) => a.id)).toEqual(['merge_pr', 'request_changes']);
  });

  it('with a closed PR, mark_done is offered and merge_pr is not', () => {
    const closed = ctxWith({ pr: { state: 'closed' } });
    const t = ticket('in_review', 'agent');
    expect(availableActions(t, me, closed).map((a) => a.id)).toEqual(['request_changes', 'mark_done']);
    expect(apply(t, 'merge_pr', {}, me, closed, NOW)).toMatchObject({
      ok: false,
      refusal: { code: 'GUARD', reason: 'NO_OPEN_PR' },
    });
  });

  it('with no PR at all (the default until plan 7), merge_pr is never available and mark_done always is', () => {
    const noPr = ctxWith({ pr: null });
    for (const route of ['agent', 'person'] as const) {
      const ids = availableActions(ticket('in_review', route), me, noPr).map((a) => a.id);
      expect(ids).toContain('mark_done');
      expect(ids).not.toContain('merge_pr');
    }
  });

  it('request_changes keeps the route', () => {
    const r = apply(ticket('in_review', 'agent'), 'request_changes', { feedback: 'f' }, me, OPEN_PR, NOW);
    expect(r).toMatchObject({ ok: true, next: { status: 'ready', route: 'agent' } });
  });

  it('pr_merged on a Done ticket is a silent no-op, not an error', () => {
    const done = ticket('done', 'agent');
    expect(apply(done, 'pr_merged', {}, system, MERGED_PR, NOW)).toEqual({
      ok: true,
      noop: true,
      next: done,
      event: null,
    });
  });

  it('records the role used: the first of the action’s roles the person holds', () => {
    const r = apply(ticket('needs_info', 'person'), 'answered', { answer: 'x' }, me, READY_SYSTEM, NOW);
    expect(r.ok && r.event?.role).toBe('R');
    const a = apply(ticket('submitted', 'person'), 'approve', {}, me, READY_SYSTEM, NOW);
    expect(a.ok && a.event?.role).toBe('A');
    const s = apply(ticket('in_progress', 'agent'), 'pr_opened', {}, agent, READY_SYSTEM, NOW);
    expect(s.ok && s.event?.role).toBe(null);
  });

  it('refuses an unknown action id', () => {
    expect(refusalOf(apply(ticket('submitted', 'agent'), 'teleport', {}, me, READY_SYSTEM, NOW))).toBe(
      'UNKNOWN_ACTION',
    );
  });

  it('clears the rank when the status changes', () => {
    const r = apply(ticket('backlog', 'person', 'a1'), 'mark_ready', {}, me, READY_SYSTEM, NOW);
    expect(r).toMatchObject({ ok: true, next: { status: 'ready', rank: null } });
  });
});
