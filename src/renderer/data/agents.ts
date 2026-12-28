/**
 * The agent bridge over PpmApi (PLAN-worca-bridge). Reads are cached queries; `agents.changed` and `worca.changed`
 * keep them fresh. The renderer only ever asks main: worca refuses pages that are not its own.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentRun, Channel, Output, Request, TicketDetails } from '../../shared/api';
import { useApi } from '../app/preferences';
import { openTicket } from '../app/router';
import { useToast } from '../components/ui';
import { errorText } from '../lib/labels';
import { call, keys } from './queries';
import { useSpace } from './space';

export const agentKeys = {
  /** The latest run of each ticket of a space: the cards. */
  status: (spaceId: string) => ['agents', 'status', spaceId] as const,
  runs: (ticketId: string) => ['agents', 'runs', ticketId] as const,
  pr: (ticketId: string) => ['agents', 'pr', ticketId] as const,
  worca: ['worca'] as const,
};

/** The latest run by ticket id. */
export function useAgentStatus(spaceId: string | null): ReadonlyMap<string, AgentRun> {
  const api = useApi();
  const { data } = useQuery({
    queryKey: agentKeys.status(spaceId ?? ''),
    queryFn: () => call(api, 'agents.status', { spaceId: spaceId ?? '' }),
    enabled: spaceId !== null,
  });
  return useMemo(() => new Map((data ?? []).map((r) => [r.ticketId, r])), [data]);
}

/** Every attempt at a ticket, newest first. */
export function useAgentRuns(ticketId: string) {
  const api = useApi();
  return useQuery({ queryKey: agentKeys.runs(ticketId), queryFn: () => call(api, 'agents.runs', { ticketId }) });
}

export function useWorcaStatus() {
  const api = useApi();
  return useQuery({ queryKey: agentKeys.worca, queryFn: () => call(api, 'worca.status', null) });
}

/** Read the ticket's PR from GitHub again while the review panel is open, and show it in the open ticket. */
export function usePrRefresh(ticketId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useQuery({
    queryKey: agentKeys.pr(ticketId),
    queryFn: async () => {
      const pr = await call(api, 'agents.refreshPr', { ticketId });
      qc.setQueryData<TicketDetails>(keys.ticket(ticketId), (d) => (d ? { ...d, pr } : d));
      return pr;
    },
    staleTime: 5_000,
    refetchOnMount: true,
  });
}

/** Listen to main for as long as the app is mounted. */
export function useAgentsSync(): void {
  const api = useApi();
  const qc = useQueryClient();
  const { setSpace } = useSpace();
  useEffect(() => {
    const off = [
      api.on('agents.changed', ({ ticketId }) => {
        // A run that starts or ends moves the queue numbers of the others too.
        void qc.invalidateQueries({ queryKey: ['agents', 'status'] });
        void qc.invalidateQueries({ queryKey: agentKeys.runs(ticketId) });
        // The PR and the drop targets depend on the run.
        void qc.invalidateQueries({ queryKey: keys.ticket(ticketId) });
      }),
      api.on('tickets.changed', () => {
        // Reordering Ready reorders the queue.
        void qc.invalidateQueries({ queryKey: ['agents', 'status'] });
      }),
      api.on('worca.changed', (status) => qc.setQueryData(agentKeys.worca, status)),
      api.on('app.openTicket', ({ key, spaceId }) => {
        // The drawer looks the key up in the current space.
        setSpace(spaceId);
        openTicket(key);
      }),
    ];
    return () => {
      for (const stop of off) stop();
    };
  }, [api, qc, setSpace]);
}

/** One call at a time from a panel's buttons; a failure becomes a toast and the runs are read again. */
export function useAgentCall(ticketId: string | null) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const { t } = useTranslation();
  const [busy, setBusy] = useState<Channel | null>(null);
  const send = useCallback(
    async <C extends Channel>(channel: C, input: Request<C>): Promise<Output<C> | null> => {
      setBusy(channel);
      try {
        const r = await api.invoke(channel, input);
        if (r.ok) return r.value;
        toast({ tone: 'danger', title: errorText(t, r.error) });
        if (ticketId) void qc.invalidateQueries({ queryKey: agentKeys.runs(ticketId) });
        return null;
      } finally {
        setBusy(null);
      }
    },
    [api, qc, toast, t, ticketId],
  );
  return { busy, send };
}
