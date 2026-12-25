import { describe, expect, it } from 'vitest';
import { agentRouteReady, checkGuards, GUARDS, type WorkflowContext } from '../../src/shared/workflow/guards';

const ctx = (over: Partial<WorkflowContext> = {}): WorkflowContext => ({ system: null, pr: null, ...over });

describe('agentRouteReady', () => {
  it('needs a system whose worca health says ready', () => {
    expect(agentRouteReady(null)).toEqual({ ok: false, reason: 'NO_SYSTEM' });
    expect(agentRouteReady({ id: 's' })).toEqual({ ok: false, reason: 'NOT_CONFIGURED' });
    expect(agentRouteReady({ id: 's', health: null })).toEqual({ ok: false, reason: 'NOT_CONFIGURED' });
    expect(agentRouteReady({ id: 's', health: { ready: false } })).toEqual({ ok: false, reason: 'NOT_READY' });
    expect(agentRouteReady({ id: 's', health: { ready: true } })).toEqual({ ok: true });
  });

  it('a checked, unready system refuses with its first health reason (PLAN-github-systems)', () => {
    expect(agentRouteReady({ id: 's', health: { ready: false, reason: 'EMPTY_REPO' } })).toEqual({
      ok: false,
      reason: 'EMPTY_REPO',
    });
    expect(agentRouteReady({ id: 's', health: { ready: false, reason: 'something else' } })).toEqual({
      ok: false,
      reason: 'NOT_READY',
    });
  });

  it('as a guard, lets the person route through without a system', () => {
    expect(GUARDS.agentRouteReady({ route: 'person' }, ctx())).toEqual({ ok: true });
    expect(GUARDS.agentRouteReady({ route: 'agent' }, ctx())).toEqual({ ok: false, reason: 'NO_SYSTEM' });
  });
});

describe('PR guards', () => {
  it.each([
    [null, { hasOpenPr: false, noOpenPr: true, hasPr: false }],
    ['open', { hasOpenPr: true, noOpenPr: false, hasPr: true }],
    ['closed', { hasOpenPr: false, noOpenPr: true, hasPr: true }],
    ['merged', { hasOpenPr: false, noOpenPr: true, hasPr: true }],
  ] as const)('pr %s', (state, expected) => {
    const c = ctx({ pr: state ? { state } : null });
    expect(GUARDS.hasOpenPr({ route: 'agent' }, c).ok).toBe(expected.hasOpenPr);
    expect(GUARDS.noOpenPr({ route: 'agent' }, c).ok).toBe(expected.noOpenPr);
    expect(GUARDS.hasPr({ route: 'agent' }, c).ok).toBe(expected.hasPr);
  });

  it('checkGuards returns the first refusal', () => {
    expect(checkGuards(['hasPr', 'agentRouteReady'], { route: 'agent' }, ctx())).toEqual({
      ok: false,
      reason: 'NO_PR',
    });
    expect(checkGuards([], { route: 'agent' }, ctx())).toEqual({ ok: true });
  });
});
