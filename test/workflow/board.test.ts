import { describe, expect, it } from 'vitest';
import { dropTargets, humanActionFor, humanActionsFor, ticketMoves } from '../../src/shared/workflow/board';
import type { WorkflowContext } from '../../src/shared/workflow/guards';
import { localHuman, type WorkflowTicket } from '../../src/shared/workflow/machine';
import { PR_STATES, ROUTES, STATUSES, type Status } from '../../src/shared/workflow/statuses';

const A = { kind: 'human', id: 'me', roles: ['A'] } as const;
const me = localHuman();
const READY: WorkflowContext = { system: { id: 's', health: { ready: true } }, pr: null };
const NOT_CONFIGURED: WorkflowContext = { system: { id: 's' }, pr: null };
const t = (status: Status, route: 'agent' | 'person'): WorkflowTicket => ({ status, route, rank: null });

const PR_CONTEXTS: WorkflowContext[] = [
  { ...READY, pr: null },
  ...PR_STATES.map((state) => ({ ...READY, pr: { state } })),
];

describe('dropTargets', () => {
  it('agent card in Backlog, as A, with a worca-ready system: exactly Needs info and Ready', () => {
    const { targets, refused } = dropTargets(t('backlog', 'agent'), A, READY);
    expect([...targets.keys()].sort()).toEqual(['needs_info', 'ready']);
    expect(targets.get('ready')).toEqual({ action: 'mark_ready', mode: 'apply', optimistic: true, requires: [] });
    expect(targets.get('needs_info')?.requires).toEqual(['question']);
    expect(refused.size).toBe(0);
  });

  it('without a worca-ready system: only Needs info, and Ready is refused with the reason', () => {
    const { targets, refused } = dropTargets(t('backlog', 'agent'), A, NOT_CONFIGURED);
    expect([...targets.keys()]).toEqual(['needs_info']);
    expect(refused.get('ready')).toMatchObject({
      action: 'mark_ready',
      refusal: { code: 'GUARD', reason: 'NOT_CONFIGURED' },
    });
  });

  it('In progress means start_work for a person card, and a request for agent_starts for an agent card', () => {
    expect(dropTargets(t('ready', 'person'), me, READY).targets.get('in_progress')).toMatchObject({
      action: 'start_work',
      mode: 'apply',
      optimistic: true,
    });
    expect(dropTargets(t('ready', 'agent'), me, READY).targets.get('in_progress')).toEqual({
      action: 'agent_starts',
      mode: 'request',
      optimistic: false,
      requires: [],
    });
  });

  it('agent_starts is refused when the system is not worca-ready', () => {
    const { targets, refused } = dropTargets(t('ready', 'agent'), me, NOT_CONFIGURED);
    expect(targets.has('in_progress')).toBe(false);
    expect(refused.get('in_progress')?.refusal.reason).toBe('NOT_CONFIGURED');
  });

  it('In review → Done is the merge (not optimistic) with an open PR, and mark done without one', () => {
    const open = dropTargets(t('in_review', 'agent'), me, { ...READY, pr: { state: 'open' } });
    expect(open.targets.get('done')).toMatchObject({ action: 'merge_pr', optimistic: false });
    const closed = dropTargets(t('in_review', 'agent'), me, { ...READY, pr: { state: 'closed' } });
    expect(closed.targets.get('done')).toMatchObject({ action: 'mark_done', optimistic: true });
    expect(closed.refused.has('done')).toBe(false);
  });

  it('an agent card In progress has no human drop target (only the agent moves it)', () => {
    const { targets } = dropTargets(t('in_progress', 'agent'), me, READY);
    expect(targets.size).toBe(0);
  });

  it('a requester alone sees the approver moves as refused, with WRONG_ROLE', () => {
    const { targets, refused } = dropTargets(t('submitted', 'person'), { kind: 'human', id: 'r', roles: ['R'] }, READY);
    expect(targets.size).toBe(0);
    expect(refused.get('backlog')?.refusal.code).toBe('WRONG_ROLE');
  });

  it('never targets the column the card is already in', () => {
    for (const status of STATUSES) {
      for (const route of ROUTES) {
        for (const ctx of PR_CONTEXTS) expect(dropTargets(t(status, route), me, ctx).targets.has(status)).toBe(false);
      }
    }
  });
});

describe('humanActionFor', () => {
  it('no ambiguous drop: for every (from, to, route) × every PR state, at most one human action passes', () => {
    let checked = 0;
    for (const from of STATUSES) {
      for (const to of STATUSES) {
        for (const route of ROUTES) {
          for (const ctx of PR_CONTEXTS) {
            const found = humanActionsFor(from, to, route, ctx).map((a) => a.id);
            expect(found.length, `${from} → ${to} (${route}, pr ${ctx.pr?.state ?? 'none'}): ${found}`).toBeLessThan(2);
            checked += 1;
          }
        }
      }
    }
    expect(checked).toBe(STATUSES.length * STATUSES.length * ROUTES.length * PR_CONTEXTS.length);
  });

  it('resolves the drops the plan names', () => {
    expect(humanActionFor('ready', 'in_progress', 'person', READY)).toBe('start_work');
    expect(humanActionFor('ready', 'in_progress', 'agent', READY)).toBe('agent_starts');
    expect(humanActionFor('in_review', 'done', 'agent', { ...READY, pr: { state: 'open' } })).toBe('merge_pr');
    expect(humanActionFor('in_review', 'done', 'agent', { ...READY, pr: { state: 'closed' } })).toBe('mark_done');
    expect(humanActionFor('in_review', 'done', 'person', READY)).toBe('mark_done');
    expect(humanActionFor('in_progress', 'in_review', 'agent', READY)).toBe(null);
    expect(humanActionFor('done', 'submitted', 'person', READY)).toBe(null);
  });
});

describe('ticketMoves', () => {
  it('lists the human actions from the current status with refusals, plus the drops, as plain data', () => {
    const view = ticketMoves(t('backlog', 'agent'), me, NOT_CONFIGURED);
    expect(view.actions.map((a) => [a.action, a.refusal?.reason ?? null])).toEqual([
      ['ask_for_info', null],
      ['mark_ready', 'NOT_CONFIGURED'],
    ]);
    expect(view.drops.targets).toEqual([
      { status: 'needs_info', action: 'ask_for_info', mode: 'apply', optimistic: true, requires: ['question'] },
    ]);
    expect(view.drops.refused.map((r) => r.status)).toEqual(['ready']);
    expect(JSON.parse(JSON.stringify(view))).toEqual(view);
  });

  it('offers agent_starts as a request on an agent card in Ready', () => {
    const view = ticketMoves(t('ready', 'agent'), me, READY);
    expect(view.actions.find((a) => a.action === 'agent_starts')).toMatchObject({ mode: 'request', refusal: null });
    expect(view.actions.some((a) => a.action === 'start_work')).toBe(false);
  });
});
