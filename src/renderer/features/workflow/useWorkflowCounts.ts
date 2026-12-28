import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useApi } from '../../app/preferences';
import { call } from '../../data/queries';

/** An agent can move several tickets at once: wait this long, then count once. */
const WAIT_MS = 300;

/**
 * Tickets per box in one space, kept live. Each space has its own cache entry, so numbers of two spaces never mix;
 * and they are counted again whenever the page opens, since nobody listens for changes while it is closed.
 */
export function useWorkflowCounts(spaceId: string | null) {
  const api = useApi();
  const qc = useQueryClient();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = api.on('tickets.changed', () => {
      // Not restarted by later events, so a steady stream of them cannot hold the count back.
      timer ??= setTimeout(() => {
        timer = null;
        void qc.invalidateQueries({ queryKey: ['ticketCounts'] });
      }, WAIT_MS);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [api, qc]);
  return useQuery({
    queryKey: ['ticketCounts', spaceId ?? ''],
    queryFn: () => call(api, 'tickets.counts', { spaceId: spaceId ?? '' }),
    enabled: spaceId !== null,
    staleTime: 0,
  });
}
