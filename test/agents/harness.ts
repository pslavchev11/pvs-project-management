/** The whole bridge against the fake worca and a fake GitHub, with a real database. */

import { runContext, ticketPr } from '../../src/main/agents/pull-requests';
import { createAgentRunsRepo } from '../../src/main/agents/repo';
import { type AgentService, createAgentService } from '../../src/main/agents/service';
import { createGitHubClient, EtagCache, toPpmFailure } from '../../src/main/github/client';
import type { Logger } from '../../src/main/log';
import { workflowSystem } from '../../src/main/systems/rows';
import { createWorcaClient } from '../../src/main/worca/client';
import { createWorcaSocket } from '../../src/main/worca/socket';
import { WorcaUnavailable } from '../../src/main/worca/supervisor';
import type { Ticket } from '../../src/shared/api';
import type { FakeRun, FakeWorca } from '../fake-worca/server';
import { apiRepo, fakeGitHub } from '../github/fake-github';
import { createBench, me, REPO } from './bench';

export const quiet: Logger = { file: '', debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

interface FakePull {
  number: number;
  head: string;
  sha: string;
  state: 'open' | 'closed';
  merged: boolean;
  draft: boolean;
}

/** One repo with pull requests that can be opened, pushed to, merged and closed. */
export function createFakePulls() {
  const pulls: FakePull[] = [];
  let sha = 1;
  const api = (p: FakePull) => ({
    number: p.number,
    node_id: `PR_${p.number}`,
    state: p.state,
    merged: p.merged,
    draft: p.draft,
    html_url: `https://github.com/${REPO}/pull/${p.number}`,
    title: `PR ${p.number}`,
    base: { ref: 'main' },
    head: { ref: p.head, sha: p.sha, repo: { full_name: REPO } },
    additions: 5,
    deletions: 1,
    changed_files: 2,
    mergeable: true,
    mergeable_state: p.draft ? 'draft' : 'clean',
  });
  const root = `/repos/${REPO}`;
  const routes: Parameters<typeof fakeGitHub>[0] = {
    [`GET ${root}`]: () => ({ body: apiRepo(REPO) }),
    [`GET ${root}/pulls`]: (req) => {
      const head = new URLSearchParams(req.path.split('?')[1]).get('head')?.split(':')[1];
      return { body: pulls.filter((p) => p.head === head).map(api) };
    },
    'POST /graphql': () => {
      for (const p of pulls) p.draft = false;
      return { body: { data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } } } };
    },
  };
  const checks = (s: string) => {
    routes[`GET ${root}/commits/${s}/check-runs`] = () => ({ body: { total_count: 0, check_runs: [] } });
    routes[`GET ${root}/commits/${s}/status`] = () => ({ body: { statuses: [] } });
  };
  const gh = {
    pulls,
    ...fakeGitHub(routes),
    open(head: string, draft = false): FakePull {
      const p: FakePull = { number: pulls.length + 7, head, sha: `sha${sha++}`, state: 'open', merged: false, draft };
      pulls.push(p);
      checks(p.sha);
      const path = `${root}/pulls/${p.number}`;
      routes[`GET ${path}`] = () => ({ body: api(p) });
      routes[`PATCH ${path}`] = (req) => {
        p.state = (req.body as { state: 'open' }).state;
        return { body: api(p) };
      };
      // A token that may merge but not delete branches.
      routes[`DELETE ${root}/git/refs/heads%2F${encodeURIComponent(p.head)}`] = () => ({
        status: 403,
        body: { message: 'Resource not accessible' },
      });
      routes[`PUT ${path}/merge`] = (req) => {
        if ((req.body as { sha: string }).sha !== p.sha) return { status: 409, body: { message: 'Head changed' } };
        if (p.draft || p.state !== 'open') return { status: 405, body: { message: 'Pull Request is not mergeable' } };
        gh.merge(p);
        return { body: { sha: 'merged', merged: true } };
      };
      return p;
    },
    push(p: FakePull): void {
      p.sha = `sha${sha++}`;
      checks(p.sha);
    },
    merge(p: FakePull): void {
      Object.assign(p, { state: 'closed', merged: true });
    },
    url: (p: FakePull) => `https://github.com/${REPO}/pull/${p.number}`,
  };
  return gh;
}
export type FakePulls = ReturnType<typeof createFakePulls>;

export interface BridgeOptions {
  /** A database file, to open the same data again as a restarted PPM would. */
  file?: string;
  max?: number;
  timings?: Parameters<typeof createAgentService>[0]['timings'];
}

export function createBridge(fake: FakeWorca, gh: FakePulls, options: BridgeOptions = {}) {
  let agents: AgentService | null = null;
  const settings = { max: options.max ?? 2, mock: true, deleteBranch: false };
  const project = { root: 'C:/repo' as string | null, defaultBranch: 'main' };
  const github = { connected: true };
  const attention: string[] = [];
  const bench = createBench({
    ...(options.file ? { file: options.file } : {}),
    deps: {
      onChanged: (c) => agents?.onTicketChanged(c),
      context: (t, system) => ({ system: system ? workflowSystem(system) : null, ...runContext(repo, t.id) }),
      prSummary: (t) => ticketPr(repo, t.id),
    },
  });
  const repo = createAgentRunsRepo(bench.db);
  const etags = new EtagCache();
  const socket = createWorcaSocket({
    endpoint: async () => fake.endpoint(),
    onFrame: (f) => agents?.onFrame(f),
    onClose: () => agents?.onSocketClosed(),
    log: quiet,
    minDelayMs: 10,
    maxDelayMs: 40,
  });
  agents = createAgentService({
    db: bench.db,
    repo,
    tickets: bench.tickets,
    client: createWorcaClient({ endpoint: fake.endpoint }),
    ensureWorca: async () => {
      if (!fake.endpoint()) throw new WorcaUnavailable('NOT_INSTALLED', 'worca was not found on PATH');
    },
    connect: () => socket.kick(),
    listRuns: fake.listRuns,
    runUrl: async (id) => (fake.endpoint() ? `http://127.0.0.1/#/${id}` : null),
    withClient: async (fn) => {
      const o = createGitHubClient({
        token: 't',
        etags,
        log: quiet,
        allowRepo: () => github.connected,
        fetch: gh.fetch,
        retries: 0,
      });
      try {
        return await fn(o);
      } catch (e) {
        throw toPpmFailure(e);
      }
    },
    workTreeRoot: async () => project.root,
    samePath: (a, b) => a === b,
    defaultBranch: async () => project.defaultBranch,
    settings: {
      maxConcurrent: () => settings.max,
      mock: () => settings.mock,
      deleteBranch: () => settings.deleteBranch,
    },
    openExternal: () => true,
    onChanged: () => {},
    onAttention: (t) => attention.push(`${t.key} ${t.status}`),
    log: quiet,
    timings: {
      pollMs: 10,
      prMs: 60,
      mergeBackMs: 200,
      headMs: 60,
      lookForMs: 30,
      reconcileMs: 1e6,
      watchMs: 1e6,
      readiness: { retries: 0, delayMs: 0 },
      ...options.timings,
    },
  });
  const service = agents;
  socket.start();
  service.start();
  return {
    ...bench,
    repo,
    agents: service,
    settings,
    project,
    github,
    attention,
    /** The ticket's status now. */
    status: (t: Ticket) => bench.tickets.get(t.id, me).ticket.status,
    fresh: (t: Ticket) => bench.tickets.get(t.id, me).ticket,
    run: (t: Ticket) => service.runs(t.id)[0],
    request: (t: Ticket) => service.requestStart({ id: t.id, expectedVersion: t.version }, me),
    act: (t: Ticket, action: string, input = {}) => bench.tickets.transition({ id: t.id, action, input }, me).ticket,
    actions: (t: Ticket) => bench.tickets.events(t.id).map((e) => e.action),
    lastEvent: (t: Ticket) => bench.tickets.events(t.id).at(-1),
    /** Like a killed process: nothing is said to worca, the database is simply left as it is. */
    close(): void {
      service.stop();
      socket.stop();
      agents = null;
      bench.close();
    },
  };
}
export type Bridge = ReturnType<typeof createBridge>;

/** worca opens the PR after a run, the way it reports it. */
export const opensPr = (fake: FakeWorca, gh: FakePulls, draft = false): void => {
  const made = new Map<string, FakePull>();
  fake.prOutcome = (run: FakeRun) => {
    if (run.body.pr.open === 'none') return { status: 'skipped', final: true, reason: 'off' };
    const p = made.get(run.pipelineId) ?? gh.open(run.feature, draft);
    made.set(run.pipelineId, p);
    return { status: 'opened', final: true, urls: [gh.url(p)] };
  };
  fake.onPush = (run) => {
    const p = gh.pulls.find((x) => x.head === run.body.sourceBranch);
    if (p) gh.push(p);
  };
};
