import type { PpmHandlers } from '../../../shared/api';
import { type Actor, localHuman } from '../../../shared/workflow/machine';
import type { AgentService } from '../../agents/service';
import type { TicketService } from '../../tickets/service';

type TicketChannels =
  | 'spaces.list'
  | 'spaces.create'
  | 'tickets.list'
  | 'tickets.counts'
  | 'tickets.get'
  | 'tickets.create'
  | 'tickets.update'
  | 'tickets.transition'
  | 'tickets.reorder'
  | 'tickets.requestAgentStart'
  | 'tickets.mergePr'
  | 'tickets.events';

/**
 * Tickets over IPC. The renderer always acts as the local human (one person, every role: PLANS.md assumption 1);
 * agent and system actors call the service directly from main (src/main/agents), never through IPC.
 */
export function createTicketHandlers(deps: {
  service: TicketService;
  agents: Pick<AgentService, 'requestStart' | 'merge'>;
  actor?: Actor;
}): Pick<PpmHandlers, TicketChannels> {
  const { service, agents } = deps;
  const actor = deps.actor ?? localHuman();
  return {
    'spaces.list': () => service.listSpaces(),
    'spaces.create': (input) => service.createSpace(input),
    'tickets.list': ({ spaceId }) => service.list(spaceId),
    'tickets.counts': ({ spaceId }) => service.counts(spaceId),
    'tickets.get': ({ id }) => service.get(id, actor),
    'tickets.create': (input) => service.create(input, actor),
    'tickets.update': ({ id, expectedVersion, patch }) => service.update(id, expectedVersion, patch, actor),
    'tickets.transition': ({ id, action, input, expectedVersion, position }) =>
      service.transition({ id, action, input, expectedVersion, position }, actor),
    'tickets.reorder': (input) => service.reorder(input),
    'tickets.requestAgentStart': (input) => agents.requestStart(input, actor),
    'tickets.mergePr': (input) => agents.merge(input, actor),
    'tickets.events': ({ id }) => service.events(id),
  };
}
