/** Starts queued runs while there is a free slot, highest card in Ready first. */
import type { AgentRunRow, AgentRunsRepo } from './repo';

export function createScheduler(deps: {
  repo: Pick<AgentRunsRepo, 'queued' | 'slotsTaken'>;
  max: () => number;
  /** Must take the slot (state `starting`) before it returns; the rest goes on in the background. */
  launch: (run: AgentRunRow) => void;
}) {
  let ticking = false;
  return {
    /** Call after anything that frees a slot, queues a run or raises the limit. */
    tick(): void {
      // launch() reports the run's new state, which leads back here.
      if (ticking) return;
      ticking = true;
      try {
        while (deps.repo.slotsTaken() < deps.max()) {
          const next = deps.repo.queued()[0];
          if (!next) return;
          deps.launch(next);
        }
      } finally {
        ticking = false;
      }
    },
  };
}
