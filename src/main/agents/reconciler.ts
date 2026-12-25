/**
 * Compares PPM's unfinished runs with worca's database: at start, on every (re)connect, every five minutes and after
 * the computer wakes. It catches what the socket missed: a run that ended while PPM was closed, a start whose answer
 * was lost, a paused run worca never resumed. It only reads worca; nothing here starts a run.
 */
import { PAUSE_DRAIN } from '../../shared/agents';
import type { Logger } from '../log';
import type { ListedRun } from '../worca/contract';
import type { AgentRunRow, AgentRunsRepo } from './repo';

export interface ReconcilerDeps {
  repo: AgentRunsRepo;
  /** `worca runs --tag ppm-ticket --json`: works with the server stopped. */
  listRuns: () => Promise<ListedRun[]>;
  /** The pipeline is alive in the connected server: its frames say more than the database. */
  isLive: (pipelineId: string) => boolean;
  /** The same, for a run whose pipeline id is not known yet. */
  isLiveRun: (liveRunId: string) => boolean;
  /** PPM is starting or resuming this run right now. */
  isLaunching: (runId: string) => boolean;
  /** Since when the current server has been connected; null while it is not. */
  onlineSince: () => number | null;
  /** worca's database says this about the run. */
  onListed: (run: AgentRunRow, listed: ListedRun) => void;
  /** No run came of a start (or a resume). */
  onNotConfirmed: (run: AgentRunRow) => void;
  /** worca was expected to resume this run by itself, and has not. */
  onAbandonedDrain: (run: AgentRunRow) => void;
  /** The ticket gave this run up, and worca still has it going (or could resume it): stop it. */
  onStillGoing: (run: AgentRunRow, pipelineId: string) => void;
  /** The run given up is over in worca too, or there never was one. */
  onStopped: (run: AgentRunRow) => void;
  /** Bring the ticket in line with its run, or finish a run that was cut off. */
  settle: (run: AgentRunRow) => void;
  log: Logger;
  /** How long a start may go without any sign of a run. */
  confirmMs?: number;
  /** How long worca gets, once online, to resume what its own stop paused. */
  drainMs?: number;
  now?: () => number;
}

export type Reconciler = ReturnType<typeof createReconciler>;

export function createReconciler(deps: ReconcilerDeps) {
  const { repo, log, confirmMs = 120_000, drainMs = 60_000, now = Date.now } = deps;
  let running: Promise<void> | null = null;
  let again = false;

  const adopt = (run: AgentRunRow, listed: readonly ListedRun[]): ListedRun | undefined =>
    // worca lower-cases tag values. Only a run newer than the request: ticket keys can repeat across databases.
    listed.find(
      (l) =>
        (l.tags ?? []).some((t) => t.toLowerCase() === run.tag.toLowerCase()) &&
        l.startedAt !== null &&
        Date.parse(l.startedAt) >= Date.parse(run.requested_at) &&
        !repo.byPipeline(l.id),
    );

  async function pass(): Promise<void> {
    const before = repo.allActive();
    const unstopped = repo.stopPending();
    if (before.length + unstopped.length > 0) {
      let listed: ListedRun[] | null = null;
      try {
        listed = await deps.listRuns();
      } catch (e) {
        log.warn('could not read the runs from worca', { message: e instanceof Error ? e.message : String(e) });
      }
      const byId = new Map((listed ?? []).map((l) => [l.id, l]));
      for (const seen of listed ? before : []) {
        const run = repo.get(seen.id);
        // Frames that arrived while the CLI was reading are newer than its answer.
        if (!run || run.updated_at !== seen.updated_at || deps.isLaunching(run.id)) continue;
        const stale = now() - Date.parse(run.updated_at) > confirmMs;
        if (run.pipeline_id === null) {
          // A first frame carries no pipeline id. If worca died right after it, only the tag leads to the run.
          if (run.state !== 'starting' && run.state !== 'running' && run.state !== 'waiting') continue;
          if (run.state !== 'starting' && run.live_run_id && deps.isLiveRun(run.live_run_id)) continue;
          const found = adopt(run, listed ?? []);
          if (found) {
            log.info(`found the run of ${run.tag} by its tag`, { pipeline: found.id });
            deps.onListed(run, found);
          } else if (stale) deps.onNotConfirmed(run);
          continue;
        }
        if (deps.isLive(run.pipeline_id)) continue;
        const l = byId.get(run.pipeline_id);
        if (run.state === 'starting' && stale && l?.status !== 'running') deps.onNotConfirmed(run);
        else if (l) deps.onListed(run, l);

        const after = repo.get(run.id);
        const online = deps.onlineSince();
        if (after?.state === 'paused' && after.pause_reason === PAUSE_DRAIN && online !== null) {
          if (now() - online > drainMs) deps.onAbandonedDrain(after);
        }
      }
      for (const seen of listed ? unstopped : []) {
        const run = repo.get(seen.id);
        if (run?.stop_pending !== 1) continue;
        const l = run.pipeline_id ? byId.get(run.pipeline_id) : adopt(run, listed ?? []);
        if (l && (l.status === 'running' || l.status === 'paused')) deps.onStillGoing(run, l.id);
        else if (l || now() - Date.parse(run.updated_at) > confirmMs) deps.onStopped(run);
      }
    }
    for (const run of [...repo.allActive(), ...repo.endedInProgress()]) deps.settle(run);
  }

  return {
    /** One pass at a time; a call during a pass runs another one after it. */
    run(): Promise<void> {
      if (running) {
        again = true;
        return running;
      }
      running = (async () => {
        do {
          again = false;
          await pass();
        } while (again);
      })()
        .catch((e: unknown) => log.error('reconcile failed', e))
        .finally(() => {
          running = null;
        });
      return running;
    },
  };
}
