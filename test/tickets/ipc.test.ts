/** The ticket channels end to end through dispatch: zod input and output, and error codes that survive IPC. */
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/client';
import { createTicketHandlers } from '../../src/main/ipc/handlers/tickets';
import { createTicketService } from '../../src/main/tickets/service';
import type { PpmHandlers } from '../../src/shared/api';
import { dispatch } from '../../src/shared/dispatch';

const setup = () => {
  const handlers = createTicketHandlers({
    service: createTicketService({ db: openDatabase(':memory:').db }),
    // The agent bridge has its own tests (test/agents).
    agents: {} as never,
  }) as unknown as PpmHandlers;
  return (channel: string, input: unknown) => dispatch(handlers, channel, input);
};

describe('ticket IPC handlers', () => {
  it('create → get → transition → events, all contract-valid', async () => {
    const call = setup();
    const space = await call('spaces.create', { key: 'TRV', name: 'Travelmc' });
    if (!space.ok) throw new Error(space.error.message);
    const spaceId = (space.value as { id: string }).id;

    const created = await call('tickets.create', { spaceId, title: 'Fix login', type: 'bug', route: 'person' });
    expect(created).toMatchObject({ ok: true, value: { key: 'TRV-1', status: 'submitted', descriptionMd: '' } });
    const id = (created.ok && (created.value as { id: string }).id) as string;

    const details = await call('tickets.get', { id });
    expect(details.ok).toBe(true);
    expect(details.ok && (details.value as { actions: { action: string }[] }).actions.map((a) => a.action)).toEqual([
      'approve',
      'reject',
      'ask_for_info',
    ]);

    expect(await call('tickets.transition', { id, action: 'approve', expectedVersion: 0 })).toMatchObject({
      ok: true,
      value: { ticket: { status: 'backlog', version: 1 }, event: { action: 'approve', role: 'A' } },
    });
    expect(await call('tickets.list', { spaceId })).toMatchObject({ ok: true, value: [{ id, status: 'backlog' }] });
    expect(await call('tickets.events', { id })).toMatchObject({
      ok: true,
      value: [{ action: 'created' }, { action: 'approve' }],
    });
  });

  it('counts the tickets of one space per box of the Workflow page', async () => {
    const call = setup();
    const ids: string[] = [];
    for (const key of ['TRV', 'OTH']) {
      const space = await call('spaces.create', { key, name: key });
      ids.push((space.ok && (space.value as { id: string }).id) as string);
    }
    const [spaceId, other] = ids;
    const add = async (space: string | undefined, route: string, ...actions: string[]) => {
      const created = await call('tickets.create', { spaceId: space, title: 'x', type: 'chore', route });
      const id = (created.ok && (created.value as { id: string }).id) as string;
      for (const [expectedVersion, action] of actions.entries()) {
        expect(await call('tickets.transition', { id, action, expectedVersion })).toMatchObject({ ok: true });
      }
    };
    await add(spaceId, 'agent');
    await add(spaceId, 'person');
    await add(spaceId, 'person', 'approve', 'mark_ready');
    await add(spaceId, 'person', 'approve', 'mark_ready', 'start_work');
    await add(other, 'person');

    const counts = await call('tickets.counts', { spaceId });
    expect(counts).toEqual({
      ok: true,
      value: {
        submitted: 2,
        needs_info: 0,
        backlog: 0,
        'ready@agent': 0,
        'ready@person': 1,
        'in_progress@agent': 0,
        'in_progress@person': 1,
        needs_human: 0,
        in_review: 0,
        done: 0,
        rejected: 0,
      },
    });
    expect(await call('tickets.counts', { spaceId: 'nope' })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
  });

  it('answers REFUSED, CONFLICT and VALIDATION with their codes', async () => {
    const call = setup();
    const space = await call('spaces.create', { key: 'TRV', name: 'Travelmc' });
    const spaceId = (space.ok && (space.value as { id: string }).id) as string;
    const created = await call('tickets.create', { spaceId, title: 'x', type: 'chore', route: 'person' });
    const id = (created.ok && (created.value as { id: string }).id) as string;

    expect(await call('tickets.transition', { id, action: 'start_work', expectedVersion: 0 })).toMatchObject({
      ok: false,
      error: { code: 'REFUSED', details: { code: 'WRONG_STATUS' } },
    });
    expect(await call('tickets.transition', { id, action: 'approve', expectedVersion: 7 })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { ticket: { id, version: 0 } } },
    });
    expect(await call('tickets.transition', { id, action: 'teleport', expectedVersion: 0 })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION' },
    });
    expect(await call('spaces.create', { key: 'trv', name: 'lower' })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION' },
    });
  });
});
