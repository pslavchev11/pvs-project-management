/** Against a real temp database file, so reopening and a second connection behave as in the app. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../../src/main/db/client';
import { createTicketService, type TicketServiceDeps } from '../../src/main/tickets/service';
import type { Space, TicketCreate } from '../../src/shared/api';
import { PpmFailure } from '../../src/shared/result';
import { localHuman } from '../../src/shared/workflow/machine';

const me = localHuman();
const agent = { kind: 'agent', id: 'worca' } as const;
const github = { kind: 'system', id: 'github-sync' } as const;

let dir: string;
let file: string;
let open: ReturnType<typeof openDatabase>[];
let clock: number;

const connect = (extra: Partial<TicketServiceDeps> = {}) => {
  const opened = openDatabase(file);
  open.push(opened);
  return createTicketService({
    db: opened.db,
    now: () => new Date(Date.UTC(2026, 11, 18, 10, 0, clock++)),
    ...extra,
  });
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppm tickets-'));
  file = path.join(dir, 'ppm.db');
  open = [];
  clock = 0;
});
afterEach(() => {
  for (const o of open) if (o.db.isOpen) o.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const draft = (space: Space, over: Partial<TicketCreate> = {}) =>
  ({
    spaceId: space.id,
    title: 'A ticket',
    descriptionMd: '',
    type: 'feature',
    route: 'person',
    systemId: null,
    owner: null,
    agentAskQuestions: true,
    agentPrMode: 'ready',
    ...over,
  }) as TicketCreate;

/** What a PpmFailure carries, or the value. */
const settle = <T>(fn: () => T): { ok: true; value: T } | { ok: false; code: string; details: unknown } => {
  try {
    return { ok: true, value: fn() };
  } catch (e) {
    if (e instanceof PpmFailure) return { ok: false, code: e.code, details: e.details };
    throw e;
  }
};

describe('create', () => {
  it('starts in Submitted with the space key and number, and logs a created event', () => {
    const svc = connect();
    const space = svc.createSpace({ key: 'TRV', name: 'Travelmc' });
    const t = svc.create(draft(space, { title: '  Login is slow  ' }), me);
    expect(t).toMatchObject({ key: 'TRV-1', number: 1, status: 'submitted', title: 'Login is slow', version: 0 });
    expect(svc.events(t.id)).toMatchObject([
      { action: 'created', from: null, to: 'submitted', actor: 'me', role: 'R' },
    ]);
  });

  it('50 concurrent creates in one space get numbers 1–50, no gaps or duplicates', async () => {
    const a = connect();
    const b = connect(); // a second connection to the same file
    const space = a.createSpace({ key: 'TRV', name: 'Travelmc' });
    const made = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        Promise.resolve().then(() => (i % 2 ? a : b).create(draft(space, { title: `T${i}` }), me)),
      ),
    );
    expect(made.map((t) => t.number).sort((x, y) => x - y)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });

  it('never reuses a number, even after a failed create', () => {
    const svc = connect();
    const space = svc.createSpace({ key: 'TRV', name: 'Travelmc' });
    svc.create(draft(space), me);
    expect(settle(() => svc.create(draft(space, { systemId: 'nope' }), me))).toMatchObject({ code: 'NOT_FOUND' });
    expect(svc.create(draft(space), me).number).toBe(2);
  });
});

describe('transition', () => {
  it('applies the action, bumps the version, logs the event and pushes tickets.changed after commit', () => {
    const onChanged = vi.fn();
    const svc = connect({ onChanged });
    const space = svc.createSpace({ key: 'TRV', name: 'Travelmc' });
    const t = svc.create(draft(space), me);
    const { ticket, event } = svc.transition({ id: t.id, action: 'approve', expectedVersion: 0 }, me);
    expect(ticket).toMatchObject({ status: 'backlog', version: 1 });
    expect(event).toMatchObject({ action: 'approve', from: 'submitted', to: 'backlog', role: 'A', actorKind: 'human' });
    expect(onChanged).toHaveBeenLastCalledWith({ ticketId: t.id, version: 1, action: 'approve' });
    expect(svc.events(t.id).map((e) => e.action)).toEqual(['created', 'approve']);
  });

  it('two concurrent transitions with the same expectedVersion: one wins, the other is a conflict', async () => {
    const a = connect();
    const b = connect();
    const space = a.createSpace({ key: 'TRV', name: 'Travelmc' });
    const t = a.create(draft(space), me);
    const before = a.events(t.id).length;
    const results = await Promise.all([
      Promise.resolve().then(() => settle(() => a.transition({ id: t.id, action: 'approve', expectedVersion: 0 }, me))),
      Promise.resolve().then(() => settle(() => b.transition({ id: t.id, action: 'reject', expectedVersion: 0 }, me))),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const lost = results.find((r) => !r.ok);
    expect(lost).toMatchObject({ code: 'CONFLICT', details: { ticket: { id: t.id, version: 1 } } });
    expect(a.events(t.id)).toHaveLength(before + 1);
  });

  it('refuses with the engine’s code and writes nothing', () => {
    const svc = connect();
    const space = svc.createSpace({ key: 'TRV', name: 'Travelmc' });
    const t = svc.create(draft(space), me);
    expect(settle(() => svc.transition({ id: t.id, action: 'start_work', expectedVersion: 0 }, me))).toMatchObject({
      ok: false,
      code: 'REFUSED',
      details: { code: 'WRONG_STATUS' },
    });
    expect(
      settle(() =>
        svc.transition({ id: t.id, action: 'ask_for_info', input: { question: '  ' }, expectedVersion: 0 }, me),
      ),
    ).toMatchObject({ code: 'REFUSED', details: { code: 'MISSING_INPUT', reason: 'question' } });
    expect(svc.get(t.id, me).ticket.version).toBe(0);
    expect(svc.events(t.id)).toHaveLength(1);
  });

  it('agent route: mark_ready is refused (NOT_CONFIGURED) until the system is worca-ready', () => {
    let ready = false;
    const svc = connect({
      context: (_t, system) => ({
        system: system ? { id: system.id, health: ready ? { ready } : null } : null,
        pr: null,
      }),
    });
    const space = svc.createSpace({ key: 'TRV', name: 'Travelmc' });
    const system = svc.createSystem({ spaceId: space.id, name: 'web' });
    const t = svc.create(draft(space, { route: 'agent', systemId: system.id }), me);
    svc.transition({ id: t.id, action: 'approve', expectedVersion: 0 }, me);
    expect(svc.get(t.id, me).drops.refused).toMatchObject([{ status: 'ready', refusal: { reason: 'NOT_CONFIGURED' } }]);
    expect(settle(() => svc.transition({ id: t.id, action: 'mark_ready', expectedVersion: 1 }, me))).toMatchObject({
      code: 'REFUSED',
      details: { code: 'GUARD', reason: 'NOT_CONFIGURED' },
    });
    ready = true;
    expect(
      svc
        .get(t.id, me)
        .drops.targets.map((d) => d.status)
        .sort(),
    ).toEqual(['needs_info', 'ready']);
    expect(svc.transition({ id: t.id, action: 'mark_ready', expectedVersion: 1 }, me).ticket.status).toBe('ready');
    // A human dropping it on In progress must not move it: only the agent applies agent_starts (plan 7).
    expect(settle(() => svc.transition({ id: t.id, action: 'agent_starts', expectedVersion: 2 }, me))).toMatchObject({
      code: 'REFUSED',
      details: { code: 'WRONG_ACTOR' },
    });
    expect(svc.transition({ id: t.id, action: 'agent_starts', expectedVersion: 2 }, agent).ticket.status).toBe(
      'in_progress',
    );
  });

  it('pr_merged on a Done ticket is a silent no-op: no version bump, no event, no push', () => {
    const onChanged = vi.fn();
    const svc = connect({ onChanged, context: () => ({ system: null, pr: { state: 'merged' } }) });
    const space = svc.createSpace({ key: 'TRV', name: 'Travelmc' });
    const t = svc.create(draft(space), me);
    let v = 0;
    for (const action of ['approve', 'mark_ready', 'start_work', 'send_to_review', 'mark_done']) {
      v = svc.transition({ id: t.id, action, expectedVersion: v }, me).ticket.version;
    }
    onChanged.mockClear();
    const r = svc.transition({ id: t.id, action: 'pr_merged' }, github);
    expect(r).toMatchObject({ ticket: { status: 'done', version: v }, event: null });
    expect(onChanged).not.toHaveBeenCalled();
    expect(
      svc
        .events(t.id)
        .map((e) => e.action)
        .at(-1),
    ).toBe('mark_done');
  });

  it('unknown ticket is NOT_FOUND', () => {
    const svc = connect();
    expect(settle(() => svc.transition({ id: 'nope', action: 'approve', expectedVersion: 0 }, me))).toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('rank and reorder', () => {
  const backlogOf = (svc: ReturnType<typeof connect>, spaceId: string) =>
    svc
      .list(spaceId)
      .filter((t) => t.status === 'backlog')
      .sort((a, b) => ((a.rank ?? '') < (b.rank ?? '') ? -1 : 1))
      .map((t) => t.title);

  it('entering Backlog places the card at the bottom, or at the drop position', () => {
    const svc = connect();
    const space = svc.createSpace({ key: 'TRV', name: 'Travelmc' });
    const [a, b, c] = ['A', 'B', 'C'].map((title) => svc.create(draft(space, { title }), me));
    if (!a || !b || !c) throw new Error('setup');
    svc.transition({ id: a.id, action: 'approve', expectedVersion: 0 }, me);
    svc.transition({ id: b.id, action: 'approve', expectedVersion: 0 }, me);
    svc.transition({ id: c.id, action: 'approve', expectedVersion: 0, position: { prevId: null, nextId: a.id } }, me);
    expect(backlogOf(svc, space.id)).toEqual(['C', 'A', 'B']);
  });

  it('reordering in Backlog survives a restart; moving to In progress clears the rank', () => {
    let svc = connect();
    const space = svc.createSpace({ key: 'TRV', name: 'Travelmc' });
    const ids = ['A', 'B', 'C'].map((title) => {
      const t = svc.create(draft(space, { title }), me);
      svc.transition({ id: t.id, action: 'approve', expectedVersion: 0 }, me);
      return t.id;
    });
    const [a, b, c] = ids as [string, string, string];
    svc.reorder({ id: c, expectedVersion: 1, prevId: a, nextId: b });
    expect(backlogOf(svc, space.id)).toEqual(['A', 'C', 'B']);

    for (const o of open) o.db.close();
    svc = connect();
    expect(backlogOf(svc, space.id)).toEqual(['A', 'C', 'B']);

    svc.transition({ id: c, action: 'mark_ready', expectedVersion: 2 }, me);
    expect(svc.get(c, me).ticket.rank).not.toBe(null);
    const started = svc.transition({ id: c, action: 'start_work', expectedVersion: 3 }, me).ticket;
    expect(started).toMatchObject({ status: 'in_progress', rank: null });
  });

  it('refuses reorder outside Backlog/Ready, and stale neighbours are a conflict', () => {
    const svc = connect();
    const space = svc.createSpace({ key: 'TRV', name: 'Travelmc' });
    const a = svc.create(draft(space, { title: 'A' }), me);
    const b = svc.create(draft(space, { title: 'B' }), me);
    expect(settle(() => svc.reorder({ id: a.id, expectedVersion: 0, prevId: null, nextId: null }))).toMatchObject({
      code: 'REFUSED',
      details: { code: 'NO_MANUAL_ORDER' },
    });
    svc.transition({ id: a.id, action: 'approve', expectedVersion: 0 }, me);
    // b is still in Submitted, so it cannot be a Backlog neighbour.
    expect(settle(() => svc.reorder({ id: a.id, expectedVersion: 1, prevId: b.id, nextId: null }))).toMatchObject({
      code: 'CONFLICT',
    });
  });
});

describe('update', () => {
  it('edits fields, logs an edited event, and locks the route once In progress', () => {
    const svc = connect();
    const space = svc.createSpace({ key: 'TRV', name: 'Travelmc' });
    const t = svc.create(draft(space), me);
    const edited = svc.update(t.id, 0, { title: 'Renamed', route: 'agent' }, me);
    expect(edited).toMatchObject({ title: 'Renamed', route: 'agent', version: 1 });
    expect(svc.events(t.id).at(-1)).toMatchObject({
      action: 'edited',
      payload: { fields: ['title', 'route'], route: { from: 'person', to: 'agent' } },
    });
    expect(svc.update(t.id, 1, { title: 'Renamed' }, me).version).toBe(1); // no change, no bump

    svc.update(t.id, 1, { route: 'person' }, me);
    let v = 2;
    for (const action of ['approve', 'mark_ready', 'start_work']) {
      v = svc.transition({ id: t.id, action, expectedVersion: v }, me).ticket.version;
    }
    expect(settle(() => svc.update(t.id, v, { route: 'agent' }, me))).toMatchObject({
      code: 'REFUSED',
      details: { code: 'ROUTE_LOCKED' },
    });
    expect(settle(() => svc.update(t.id, 0, { title: 'x' }, me))).toMatchObject({ code: 'CONFLICT' });
  });
});

describe('requests something outside PPM confirms', () => {
  const ready = () =>
    connect({
      context: (_t, system) => ({ system: system ? { id: system.id, health: { ready: true } } : null, pr: null }),
    });

  it('asking for the agent checks the version and the workflow, and moves nothing', () => {
    const svc = ready();
    const space = svc.createSpace({ key: 'TRV', name: 'Travelmc' });
    const system = svc.createSystem({ spaceId: space.id, name: 'web' });
    const t = svc.create(draft(space, { route: 'agent', systemId: system.id }), me);
    svc.transition({ id: t.id, action: 'approve', expectedVersion: 0 }, me);
    svc.transition({ id: t.id, action: 'mark_ready', expectedVersion: 1 }, me);

    expect(settle(() => svc.checkRequest({ id: t.id, expectedVersion: 1 }, 'agent_starts', me))).toMatchObject({
      code: 'CONFLICT',
    });
    expect(svc.checkRequest({ id: t.id, expectedVersion: 2 }, 'agent_starts', me).id).toBe(t.id);
    expect(svc.get(t.id, me).ticket).toMatchObject({ status: 'ready', version: 2 });

    const person = svc.create(draft(space), me);
    svc.transition({ id: person.id, action: 'approve', expectedVersion: 0 }, me);
    svc.transition({ id: person.id, action: 'mark_ready', expectedVersion: 1 }, me);
    expect(settle(() => svc.checkRequest({ id: person.id, expectedVersion: 2 }, 'agent_starts', me))).toMatchObject({
      code: 'REFUSED',
      details: { code: 'WRONG_ROUTE' },
    });
  });

  it('asking for a merge needs an open PR', () => {
    let pr: { state: 'open' } | null = null;
    const svc = connect({ context: () => ({ system: null, pr }) });
    const space = svc.createSpace({ key: 'TRV', name: 'Travelmc' });
    const t = svc.create(draft(space), me);
    for (const [action, v] of [
      ['approve', 0],
      ['mark_ready', 1],
      ['start_work', 2],
      ['send_to_review', 3],
    ] as const) {
      svc.transition({ id: t.id, action, expectedVersion: v }, me);
    }
    expect(settle(() => svc.checkRequest({ id: t.id, expectedVersion: 4 }, 'merge_pr', me))).toMatchObject({
      code: 'REFUSED',
      details: { code: 'GUARD', reason: 'NO_OPEN_PR' },
    });
    pr = { state: 'open' };
    expect(svc.checkRequest({ id: t.id, expectedVersion: 4 }, 'merge_pr', me).id).toBe(t.id);
    expect(svc.get(t.id, me)).toMatchObject({ ticket: { status: 'in_review' }, pr: null });
  });

  it('a note adds facts to the event but never replaces the text the action needs', () => {
    const svc = connect();
    const space = svc.createSpace({ key: 'TRV', name: 'Travelmc' });
    const t = svc.create(draft(space), me);
    const note = { via: 'x', question: 'from the note' };
    const r = svc.transition({ id: t.id, action: 'ask_for_info', input: { question: 'Which one?' }, note }, me);
    expect(r.event?.payload).toEqual({ via: 'x', question: 'Which one?' });
    expect(svc.events(t.id).at(-1)?.payload).toEqual({ via: 'x', question: 'Which one?' });
  });

  it('lists the systems of a space', () => {
    const svc = connect();
    const space = svc.createSpace({ key: 'TRV', name: 'Travelmc' });
    svc.createSystem({ spaceId: space.id, name: 'web' });
    svc.createSystem({ spaceId: space.id, name: 'api' });
    expect(svc.listSystems(space.id)).toMatchObject([
      { name: 'api', spaceId: space.id, health: null },
      { name: 'web', health: null },
    ]);
  });
});
