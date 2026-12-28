import type { PpmHandlers } from '../../../shared/api';
import type { AgentService } from '../../agents/service';
import { type WorcaSupervisor, WorcaUnavailable } from '../../worca/supervisor';

type AgentChannels =
  | 'agents.status'
  | 'agents.runs'
  | 'agents.answer'
  | 'agents.stop'
  | 'agents.openInWorca'
  | 'agents.refreshPr'
  | 'agents.reopenPr'
  | 'worca.status'
  | 'worca.start'
  | 'worca.doctor';

/** The agent bridge over IPC. The renderer never talks to worca itself: worca refuses any page that is not its own. */
export function createAgentHandlers(deps: {
  agents: AgentService;
  worca: WorcaSupervisor;
  /** Connect the socket to a server that has just come up. */
  connect: () => void;
}): Pick<PpmHandlers, AgentChannels> {
  const { agents, worca } = deps;
  return {
    'agents.status': ({ spaceId }) => agents.status(spaceId),
    'agents.runs': ({ ticketId }) => agents.runs(ticketId),
    'agents.answer': (input) => agents.answer(input),
    'agents.stop': ({ ticketId }) => agents.stopRun(ticketId),
    'agents.openInWorca': ({ ticketId }) => agents.openInWorca(ticketId),
    'agents.refreshPr': ({ ticketId }) => agents.refreshPr(ticketId),
    'agents.reopenPr': ({ ticketId }) => agents.reopenPr(ticketId),
    'worca.status': () => worca.status(),
    'worca.start': async () => {
      try {
        await worca.ensure();
        deps.connect();
      } catch (e) {
        // The status says what is wrong.
        if (!(e instanceof WorcaUnavailable)) throw e;
      }
      return worca.status();
    },
    'worca.doctor': () => worca.doctor(),
  };
}
