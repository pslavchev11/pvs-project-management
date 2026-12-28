/**
 * The PR side of a ticket: what the review panel shows, merging, reopening, and noticing what happened on GitHub.
 * The run row that names the PR keeps the last summary, so the panel has something to show before GitHub answers.
 */
import type { MergeMethod, PrSummary, Ticket } from '../../shared/api';
import { PrSummarySchema } from '../../shared/api';
import { PpmFailure } from '../../shared/result';
import type { WorkflowContext } from '../../shared/workflow/guards';
import type { Actor } from '../../shared/workflow/machine';
import type { PrState } from '../../shared/workflow/statuses';
import type { GitHubClient } from '../github/client';
import {
  findPullByHead,
  getMergeReadiness,
  getPull,
  type MergeReadiness,
  MergeRefused,
  markReadyForReview,
  mergePull,
  type PullInfo,
  reopenPull,
} from '../github/pulls';
import type { Logger } from '../log';
import type { SystemRow } from '../tickets/repo';
import type { TicketService } from '../tickets/service';
import { hasStarted, isAtWork } from './mapping';
import type { AgentRunPatch, AgentRunRow, AgentRunsRepo } from './repo';

export const GITHUB_ACTOR: Actor = { kind: 'system', id: 'github' };

export const prStateOf = (p: Pick<PullInfo, 'state' | 'merged'>): PrState => (p.merged ? 'merged' : p.state);

type Stored = Omit<PrSummary, 'updatedBy'>;

function summary(pull: PullInfo, more: MergeReadiness | null, before: Stored | null): Stored {
  // Without a fresh readiness, the old answer still holds as long as nobody pushed.
  const same = before !== null && before.headSha === pull.head.sha && before.draft === pull.draft ? before : null;
  const state = prStateOf(pull);
  const open = state === 'open';
  return {
    number: pull.number,
    title: pull.title,
    url: pull.htmlUrl,
    state,
    draft: pull.draft,
    baseBranch: pull.baseRef,
    headBranch: pull.head.ref,
    headSha: pull.head.sha,
    additions: pull.additions,
    deletions: pull.deletions,
    changedFiles: pull.changedFiles,
    checks: more?.checks ?? same?.checks ?? { passed: 0, failed: 0, pending: 0 },
    canMerge: open && (more?.canMerge ?? same?.canMerge ?? false),
    reasons: open ? (more?.reasons ?? same?.reasons ?? ['NOT_MERGEABLE_YET']) : ['CLOSED'],
    mergeMethod: more?.allowedMethods[0] ?? same?.mergeMethod ?? 'squash',
  };
}

/** What a run row must store about its PR. */
export const prPatch = (row: AgentRunRow, pull: PullInfo, more: MergeReadiness | null = null): AgentRunPatch => ({
  pr_number: pull.number,
  pr_url: pull.htmlUrl,
  pr_state: prStateOf(pull),
  pr_json: JSON.stringify(summary(pull, more, readStored(row))),
});

function readStored(row: AgentRunRow): Stored | null {
  if (!row.pr_json) return null;
  const r = PrSummarySchema.omit({ updatedBy: true }).safeParse(JSON.parse(row.pr_json));
  return r.success ? r.data : null;
}

/** The ticket's PR as last read; null when it has none. */
export function ticketPr(repo: AgentRunsRepo, ticketId: string): PrSummary | null {
  const row = repo.withPr(ticketId);
  if (!row || row.pr_number === null) return null;
  const stored = readStored(row);
  if (!stored) {
    // worca named the PR, but GitHub has not been read yet (not connected, or offline).
    return {
      number: row.pr_number,
      title: row.title,
      url: row.pr_url ?? '',
      state: row.pr_state ?? 'open',
      draft: false,
      baseBranch: '',
      headBranch: row.source_branch ?? row.feature_branch ?? '',
      headSha: '',
      additions: 0,
      deletions: 0,
      changedFiles: 0,
      checks: { passed: 0, failed: 0, pending: 0 },
      canMerge: false,
      reasons: ['NOT_MERGEABLE_YET'],
      updatedBy: null,
      mergeMethod: 'squash',
    };
  }
  const by = repo.forTicket(ticketId).find((r) => r.pr_head_sha === stored.headSha);
  return { ...stored, updatedBy: by ? { attempt: by.attempt, kind: by.kind } : null };
}

/** What the workflow engine needs to know about the ticket's run and PR. */
export function runContext(
  repo: AgentRunsRepo,
  ticketId: string,
): Pick<WorkflowContext, 'pr' | 'agentAtWork' | 'agentStarted'> {
  const state = repo.withPr(ticketId)?.pr_state;
  const run = repo.active(ticketId);
  return { pr: state ? { state } : null, agentAtWork: run ? isAtWork(run) : false, agentStarted: hasStarted(run) };
}

export type PullRequests = ReturnType<typeof createPullRequests>;

export function createPullRequests(deps: {
  repo: AgentRunsRepo;
  tickets: TicketService;
  systemOf: (ticket: Ticket) => SystemRow | null;
  withClient: <T>(fn: (octokit: GitHubClient) => Promise<T>) => Promise<T>;
  change: (runId: string, patch: AgentRunPatch) => AgentRunRow;
  deleteBranch: () => boolean;
  me: Actor;
  log: Logger;
  readiness?: Parameters<typeof getMergeReadiness>[4];
}) {
  const { repo, tickets, withClient, change, log } = deps;

  const target = (ticket: Ticket): { owner: string; name: string } => {
    const [owner = '', name = ''] = (deps.systemOf(ticket)?.full_name ?? '').split('/');
    if (!owner || !name) throw new PpmFailure('EXTERNAL', 'the ticket’s system has no GitHub repo');
    return { owner, name };
  };
  const load = (ticketId: string): Ticket => tickets.get(ticketId, deps.me).ticket;
  const rowOf = (ticketId: string): (AgentRunRow & { pr_number: number }) | null => {
    const row = repo.withPr(ticketId);
    return row && row.pr_number !== null ? { ...row, pr_number: row.pr_number } : null;
  };

  /** Store what GitHub says, and move the ticket when it says merged. */
  const store = (ticket: Ticket, row: AgentRunRow, pull: PullInfo, more: MergeReadiness | null): void => {
    change(row.id, prPatch(row, pull, more));
    if (!pull.merged || load(ticket.id).status !== 'in_review') return;
    tickets.transition({ id: ticket.id, action: 'pr_merged', note: { pr: pull.number } }, GITHUB_ACTOR);
  };

  async function refresh(ticketId: string): Promise<PrSummary | null> {
    const row = rowOf(ticketId);
    if (!row) return null;
    const ticket = load(ticketId);
    const { owner, name } = target(ticket);
    const more = await withClient((o) => getMergeReadiness(o, owner, name, row.pr_number, deps.readiness));
    store(ticket, repo.get(row.id) ?? row, more.pull, more);
    return ticketPr(repo, ticketId);
  }

  return {
    refresh,

    /** By number when worca named the PR, else the newest PR of the branch. */
    find(ticket: Ticket, by: { number: number } | { branch: string }): Promise<PullInfo | null> {
      const { owner, name } = target(ticket);
      return withClient((o) =>
        'number' in by ? getPull(o, owner, name, by.number) : findPullByHead(o, owner, name, by.branch),
      );
    },

    async merge(
      req: { id: string; expectedVersion: number; method: MergeMethod; sha: string; markReady: boolean },
      actor: Actor,
    ): Promise<Ticket> {
      const ticket = tickets.checkRequest(req, 'merge_pr', actor);
      const row = rowOf(ticket.id);
      if (!row) throw new PpmFailure('NOT_FOUND', `${ticket.key} has no pull request`);
      const { owner, name } = target(ticket);

      const refused = await withClient(async (o) => {
        if (req.markReady) {
          await markReadyForReview(o, owner, name, row.pr_number);
          // GitHub works out mergeability again; asking for it waits until it has.
          await getMergeReadiness(o, owner, name, row.pr_number, deps.readiness);
        }
        try {
          const r = await mergePull(o, owner, name, row.pr_number, {
            method: req.method,
            sha: req.sha,
            deleteBranch: deps.deleteBranch(),
          });
          if (r.branchError) log.warn(`merged PR #${row.pr_number}, but its branch stays: ${r.branchError}`);
          return null;
        } catch (e) {
          if (e instanceof MergeRefused) return e;
          throw e;
        }
      });

      if (refused) {
        // You may have merged it on GitHub at the same moment: then this was not a refusal but old news.
        await refresh(ticket.id);
        const now = load(ticket.id);
        if (repo.get(row.id)?.pr_state === 'merged') return now;
        throw new PpmFailure('REFUSED', refused.message, {
          code: refused.reason,
          reason: null,
          message: refused.message,
        });
      }
      log.info(`merged PR #${row.pr_number} for ${ticket.key}`);
      // The PR watcher may have been quicker; then the ticket is already Done.
      if (load(ticket.id).status === 'in_review') {
        tickets.transition({ id: ticket.id, action: 'merge_pr', note: { pr: row.pr_number } }, actor);
      }
      const stored = readStored(row);
      change(row.id, {
        pr_state: 'merged',
        ...(stored
          ? { pr_json: JSON.stringify({ ...stored, state: 'merged', canMerge: false, reasons: ['CLOSED'] }) }
          : {}),
      });
      return load(ticket.id);
    },

    async reopen(ticketId: string): Promise<PrSummary> {
      const row = rowOf(ticketId);
      if (!row) throw new PpmFailure('NOT_FOUND', 'the ticket has no pull request');
      const { owner, name } = target(load(ticketId));
      await withClient((o) => reopenPull(o, owner, name, row.pr_number));
      return (await refresh(ticketId)) as PrSummary;
    },

    /** Read the PRs of the tickets in In review once. ETags make an unchanged PR free. */
    async poll(): Promise<void> {
      for (const row of repo.prsInReview()) {
        const ticket = load(row.ticket_id);
        try {
          const { owner, name } = target(ticket);
          const pull = await withClient((o) => getPull(o, owner, name, row.pr_number as number));
          store(ticket, repo.get(row.id) ?? row, pull, null);
        } catch (e) {
          log.warn(`could not read the PR of ${ticket.key}`, { message: e instanceof Error ? e.message : String(e) });
          // Signed out or out of requests: the other PRs would fail the same way.
          if (e instanceof PpmFailure && (e.code === 'NOT_CONNECTED' || e.code === 'RATE_LIMITED')) return;
        }
      }
    },
  };
}
