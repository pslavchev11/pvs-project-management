import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Ticket, TicketDetails } from '../../shared/api';
import { createMockApi } from '../api/mock';
import { MOCK_SPACE_ID } from '../api/mock-tickets';
import { ApiProvider } from '../app/preferences';
import { createQueryClient, keys, useTicketSync, useTickets } from './queries';
import { PendingProvider, useTicketWrites } from './writes';

afterEach(cleanup);

const setup = () => {
  const api = createMockApi();
  const invoke = vi.spyOn(api, 'invoke');
  const qc = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ApiProvider value={api}>
      <QueryClientProvider client={qc}>
        <PendingProvider>{children}</PendingProvider>
      </QueryClientProvider>
    </ApiProvider>
  );
  const hook = renderHook(
    () => {
      useTicketSync();
      return { list: useTickets(MOCK_SPACE_ID), writes: useTicketWrites() };
    },
    { wrapper },
  );
  const byTitle = (title: string): Ticket => {
    const t = hook.result.current.list.data?.find((x) => x.title.startsWith(title));
    if (!t) throw new Error(`no ${title}`);
    return t;
  };
  const channels = () => invoke.mock.calls.map(([c]) => c);
  return { api, invoke, hook, byTitle, channels };
};

describe('tickets.changed', () => {
  it('refetches only the changed ticket and patches it into the board list', async () => {
    const { api, invoke, hook, byTitle, channels } = setup();
    await waitFor(() => expect(hook.result.current.list.data).toBeDefined());
    const card = byTitle('Search results flicker');
    invoke.mockClear();

    // Someone else (the agent bridge) moves the card; only the event reaches the renderer.
    await act(() => api.handlers['tickets.transition']({ ...move(card, 'approve') }) as Promise<unknown>);
    await waitFor(() => expect(byTitle('Search results flicker').status).toBe('backlog'));
    expect(channels()).toEqual(['tickets.get']);
  });

  it('skips the fetch for the echo of its own write', async () => {
    const { hook, byTitle, channels, invoke } = setup();
    await waitFor(() => expect(hook.result.current.list.data).toBeDefined());
    const card = byTitle('Search results flicker');
    invoke.mockClear();
    await act(async () => {
      await hook.result.current.writes.transition({
        ticket: card,
        action: 'approve',
        to: 'backlog',
        expectedVersion: card.version,
        optimistic: true,
      });
    });
    await waitFor(() =>
      expect(byTitle('Search results flicker')).toMatchObject({ status: 'backlog', version: card.version + 1 }),
    );
    expect(channels()).toEqual(['tickets.transition']);
  });
});

describe('optimistic writes', () => {
  it('a conflicting drop rolls back and ends where the server says', async () => {
    const { api, hook, byTitle } = setup();
    await waitFor(() => expect(hook.result.current.list.data).toBeDefined());
    const card = byTitle('Search results flicker');
    // The card changes after the drag started: rejected elsewhere.
    await act(() => api.handlers['tickets.transition']({ ...move(card, 'reject') }) as Promise<unknown>);
    let outcome: Awaited<ReturnType<typeof hook.result.current.writes.transition>> | undefined;
    await act(async () => {
      outcome = await hook.result.current.writes.transition({
        ticket: card,
        action: 'approve',
        to: 'backlog',
        expectedVersion: card.version,
        optimistic: true,
      });
    });
    expect(outcome).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    await waitFor(() =>
      expect(byTitle('Search results flicker')).toMatchObject({ status: 'rejected', version: card.version + 1 }),
    );
  });

  it('a reorder in Backlog shows at once and keeps the new order', async () => {
    const { hook } = setup();
    await waitFor(() => expect(hook.result.current.list.data).toBeDefined());
    const backlog = () =>
      (hook.result.current.list.data ?? [])
        .filter((t) => t.status === 'backlog')
        .sort((a, b) => ((a.rank ?? '') < (b.rank ?? '') ? -1 : 1))
        .map((t) => t.title);
    const [first, second] = backlog();
    const ticket = hook.result.current.list.data?.find((t) => t.title === second) as Ticket;
    const firstId = hook.result.current.list.data?.find((t) => t.title === first)?.id ?? null;
    await act(async () => {
      await hook.result.current.writes.reorder({
        ticket,
        expectedVersion: ticket.version,
        prevId: null,
        nextId: firstId,
      });
    });
    await waitFor(() => expect(backlog()).toEqual([second, first]));
  });

  it('the agent start request queues the run and keeps the card in Ready', async () => {
    const { hook, byTitle } = setup();
    await waitFor(() => expect(hook.result.current.list.data).toBeDefined());
    const card = byTitle('Hotel cards');
    let outcome: unknown;
    await act(async () => {
      outcome = await hook.result.current.writes.requestAgentStart({ ticket: card, expectedVersion: card.version });
    });
    expect(outcome).toMatchObject({ ok: true, value: { status: 'ready' } });
    expect(byTitle('Hotel cards').status).toBe('ready');
  });
});

const move = (t: Ticket, action: 'approve' | 'reject') => ({
  id: t.id,
  action,
  input: {},
  expectedVersion: t.version,
  position: null,
});

describe('ticket cache', () => {
  it('a slow read never puts an older version back', async () => {
    const qc = createQueryClient();
    const at = (version: number) => ({ ticket: { version } }) as unknown as TicketDetails;
    qc.setQueryData(keys.ticket('t'), at(2));
    qc.setQueryData(keys.ticket('t'), at(3));
    await qc.fetchQuery({ queryKey: keys.ticket('t'), queryFn: () => at(2) });
    expect(qc.getQueryData(keys.ticket('t'))).toEqual(at(3));
  });
});
