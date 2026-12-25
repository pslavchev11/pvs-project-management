import { describe, expect, it, vi } from 'vitest';
import type { Ticket } from '../../shared/api';
import { createMockApi, MOCK_SPACE } from './mock';
import { MOCK_SPACE_ID } from './mock-tickets';

describe('mock PpmApi', () => {
  it('answers every channel with contract-valid Results', async () => {
    const api = createMockApi();
    const info = await api.invoke('app.getInfo', null);
    expect(info).toMatchObject({ ok: true, value: { runtime: 'mock', productName: 'PVS Project Management' } });
    const tools = await api.invoke('tools.check', null);
    expect(tools.ok && tools.value.tools.map((t) => t.name)).toEqual(['git', 'gh', 'worca', 'claude', 'node']);
  });

  it('stores settings in memory and pushes settings.changed', async () => {
    const api = createMockApi({ settings: { 'ui.theme': 'dark' } });
    const seen = vi.fn();
    const off = api.on('settings.changed', seen);
    expect(await api.invoke('settings.get', { key: 'ui.theme' })).toEqual({
      ok: true,
      value: { key: 'ui.theme', found: true, value: 'dark' },
    });
    await api.invoke('settings.set', { key: 'ui.language', value: 'bg' });
    expect(seen).toHaveBeenCalledWith({ key: 'ui.language', value: 'bg' });
    off();
    await api.invoke('settings.set', { key: 'ui.language', value: 'en' });
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('validates input exactly like main', async () => {
    const api = createMockApi();
    // @ts-expect-error: the contract refuses this at compile time too
    const r = await api.invoke('settings.get', { nope: 1 });
    expect(r).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });

  it('has the Travelmc space for the switcher', () => {
    expect(MOCK_SPACE.name).toBe('Travelmc');
  });
});

describe('mock tickets (same engine as main)', () => {
  const setup = async () => {
    const api = createMockApi({ agent: { stepMs: 2 } });
    const list = await api.invoke('tickets.list', { spaceId: MOCK_SPACE_ID });
    if (!list.ok) throw new Error(list.error.message);
    const find = (title: string) => {
      const t = list.value.find((x) => x.title.startsWith(title));
      if (!t) throw new Error(`no seeded ticket ${title}`);
      return t;
    };
    return { api, tickets: list.value, find };
  };

  it('seeds Travelmc with two worca-ready systems, one not ready, and cards in several columns', async () => {
    const { tickets } = await setup();
    expect(new Set(tickets.map((t) => t.status))).toEqual(
      new Set(['submitted', 'backlog', 'ready', 'in_progress', 'in_review']),
    );
    expect(tickets.map((t) => t.key)).toContain('TRV-1');
  });

  it('refuses a wrong-route move exactly like main: start_work on an agent card', async () => {
    const { api, find } = await setup();
    const card = find('Hotel cards');
    expect(card).toMatchObject({ status: 'ready', route: 'agent' });
    expect(
      await api.invoke('tickets.transition', { id: card.id, action: 'start_work', expectedVersion: card.version }),
    ).toMatchObject({ ok: false, error: { code: 'REFUSED', details: { code: 'WRONG_ROUTE' } } });
    // and the drop on In progress is an agent request, not a move
    const details = await api.invoke('tickets.get', { id: card.id });
    expect(details.ok && details.value.drops.targets.find((d) => d.status === 'in_progress')).toMatchObject({
      action: 'agent_starts',
      mode: 'request',
    });
  });

  it('dims Ready for the card whose system is not worca-ready, with the reason', async () => {
    const { api, find } = await setup();
    const card = find('Upgrade the payment SDK');
    const details = await api.invoke('tickets.get', { id: card.id });
    expect(details.ok && details.value.drops.refused).toMatchObject([
      { status: 'ready', action: 'mark_ready', refusal: { code: 'GUARD', reason: 'NOT_IN_WORCA' } },
    ]);
  });

  it('offers merge with an open PR and mark done once it is closed', async () => {
    const { api, find } = await setup();
    const card = find('Fix the timezone');
    const actions = async () => {
      const d = await api.invoke('tickets.get', { id: card.id });
      return d.ok ? d.value.actions.filter((a) => a.refusal === null).map((a) => a.action) : [];
    };
    expect(await actions()).toEqual(['merge_pr', 'request_changes']);
    api.setPr(card.id, 'closed');
    expect(await actions()).toEqual(['request_changes', 'mark_done']);
  });

  it('applies moves, pushes tickets.changed, and answers CONFLICT on a stale version', async () => {
    const { api, find } = await setup();
    const card = find('Search results flicker');
    const seen = vi.fn();
    api.on('tickets.changed', seen);
    const r = await api.invoke('tickets.transition', { id: card.id, action: 'approve', expectedVersion: 0 });
    expect(r).toMatchObject({ ok: true, value: { ticket: { status: 'backlog', version: 1 } } });
    expect(seen).toHaveBeenCalledWith({ ticketId: card.id, version: 1 });
    expect(await api.invoke('tickets.transition', { id: card.id, action: 'reject', expectedVersion: 0 })).toMatchObject(
      { ok: false, error: { code: 'CONFLICT' } },
    );
    expect(await api.invoke('tickets.events', { id: card.id })).toMatchObject({
      ok: true,
      value: [{ action: 'created' }, { action: 'approve' }],
    });
  });

  it('keeps manual order in Backlog', async () => {
    const { api, tickets } = await setup();
    const backlog = tickets.filter((t) => t.status === 'backlog');
    expect(backlog).toHaveLength(2);
    const [first, second] = backlog as [Ticket, Ticket];
    await api.invoke('tickets.reorder', {
      id: second.id,
      expectedVersion: second.version,
      prevId: null,
      nextId: first.id,
    });
    const after = await api.invoke('tickets.list', { spaceId: MOCK_SPACE_ID });
    expect(after.ok && after.value.filter((t) => t.status === 'backlog').map((t) => t.id)).toEqual([
      second.id,
      first.id,
    ]);
  });

  it('lists the seeded systems, with worca health', async () => {
    const api = createMockApi();
    const r = await api.invoke('systems.list', { spaceId: MOCK_SPACE_ID });
    expect(r.ok && r.value.map((s) => [s.name, s.health?.ready ?? null])).toEqual([
      ['legacy-admin', false],
      ['travelmc-api', true],
      ['travelmc-web', true],
    ]);
  });

  it('plays a run: queued, a question, the answer, a PR, then the merge', async () => {
    const { api, find } = await setup();
    const { id, version } = find('Hotel cards');
    const start = (v: number) => api.invoke('tickets.requestAgentStart', { id, expectedVersion: v });
    expect(await start(version + 1)).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(await start(version)).toMatchObject({ ok: true, value: { status: 'ready' } });
    const run = async () => {
      const r = await api.invoke('agents.runs', { ticketId: id });
      return r.ok ? r.value[0] : undefined;
    };
    const status = async () => {
      const r = await api.invoke('tickets.get', { id });
      return r.ok ? r.value.ticket.status : null;
    };
    expect(await run()).toMatchObject({ state: 'queued', queuePosition: 1 });
    await vi.waitFor(async () => expect(await status()).toBe('needs_human'));
    const question = (await run())?.question;
    const answers = question?.questions.map((q) => ({ id: q.id, choice: q.recommended ?? 'x' })) ?? [];
    const answer = (questionId: string) => api.invoke('agents.answer', { ticketId: id, questionId, answers });
    expect(await answer('another')).toMatchObject({ ok: false, error: { details: { code: 'STALE' } } });
    expect((await answer(question?.id ?? '')).ok).toBe(true);
    await vi.waitFor(async () => expect(await status()).toBe('in_review'));

    const details = await api.invoke('tickets.get', { id });
    if (!details.ok) throw new Error(details.error.message);
    const { ticket, pr } = details.value;
    const merge = (sha: string) =>
      api.invoke('tickets.mergePr', { id, expectedVersion: ticket.version, method: 'squash', sha });
    expect(await merge('older')).toMatchObject({ ok: false, error: { details: { code: 'HEAD_CHANGED' } } });
    expect(await merge(pr?.headSha ?? '')).toMatchObject({ ok: true, value: { status: 'done' } });
  });
});

describe('mock GitHub and systems', () => {
  it('lists personal repos, adds one, clones it with progress, and checks its health', async () => {
    const api = createMockApi({ github: { cloneStepMs: 1 } });
    const status = await api.invoke('github.status', null);
    expect(status).toMatchObject({ ok: true, value: { connected: true, source: 'gh', login: 'you' } });
    const repos = await api.invoke('github.repos.list', null);
    if (!repos.ok) throw new Error(repos.error.message);
    const widgets = repos.value.repos.find((r) => r.name === 'booking-widgets');
    if (!widgets) throw new Error('no seeded repo');

    const added = await api.invoke('systems.add', { spaceId: MOCK_SPACE_ID, githubRepoId: widgets.id });
    expect(added).toMatchObject({ ok: true, value: { name: 'booking-widgets', health: { reason: 'NOT_CLONED' } } });
    if (!added.ok) return;

    const progress: (number | null)[] = [];
    const done = new Promise<void>((resolve) =>
      api.on('systems.changed', (e) => {
        if (e.systemId !== added.value.id) return;
        if (e.progress) progress.push(e.progress.percent);
        else if (progress.length > 1) resolve();
      }),
    );
    await api.invoke('systems.clone', { id: added.value.id });
    await done;
    const list = await api.invoke('systems.list', { spaceId: MOCK_SPACE_ID });
    const system = list.ok ? list.value.find((s) => s.id === added.value.id) : undefined;
    expect(system).toMatchObject({
      clone: { state: 'ready' },
      worcaProjectName: 'pvs-booking-widgets',
      health: { ready: true },
    });
    expect(progress).toContain(100);

    const archived = repos.value.repos.find((r) => r.archived);
    expect(await api.invoke('systems.add', { spaceId: MOCK_SPACE_ID, githubRepoId: archived?.id ?? 0 })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION', details: { code: 'ARCHIVED' } },
    });
  });
});
