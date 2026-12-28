/**
 * Pull requests, for the worca bridge (PLAN-worca-bridge): find the agent's PR, read whether GitHub would merge it
 * and why not, take it out of draft, and merge it. Every call is repo-scoped, so the client's personal-repo check
 * applies: an organisation repo is refused before any request is sent.
 */
import { RequestError } from '@octokit/request-error';
import type { MergeMethod, MergeReason } from '../../shared/api';
import { MERGE_METHODS } from '../../shared/api';
import type { GitHubClient } from './client';

export interface PullInfo {
  number: number;
  nodeId: string;
  state: 'open' | 'closed';
  merged: boolean;
  draft: boolean;
  htmlUrl: string;
  title: string;
  baseRef: string;
  head: { ref: string; sha: string; repoFullName: string | null };
  additions: number;
  deletions: number;
  changedFiles: number;
  /** GitHub computes these lazily: null means "not known yet", not "no". */
  mergeable: boolean | null;
  mergeableState: string;
}

export interface MergeReadiness {
  canMerge: boolean;
  reasons: MergeReason[];
  /** The methods the repo allows, squash first when allowed (PPM's default). */
  allowedMethods: MergeMethod[];
  checks: { passed: number; failed: number; pending: number };
  pull: PullInfo;
}

interface ApiPull {
  number: number;
  node_id: string;
  state: 'open' | 'closed';
  merged?: boolean;
  merged_at?: string | null;
  draft?: boolean;
  html_url: string;
  title: string;
  base: { ref: string };
  head: { ref: string; sha: string; repo: { full_name: string } | null };
  additions?: number;
  deletions?: number;
  changed_files?: number;
  mergeable?: boolean | null;
  mergeable_state?: string;
}

const toPull = (p: ApiPull): PullInfo => ({
  number: p.number,
  nodeId: p.node_id,
  state: p.state,
  merged: p.merged ?? p.merged_at != null,
  draft: p.draft ?? false,
  htmlUrl: p.html_url,
  title: p.title,
  baseRef: p.base.ref,
  head: { ref: p.head.ref, sha: p.head.sha, repoFullName: p.head.repo?.full_name ?? null },
  additions: p.additions ?? 0,
  deletions: p.deletions ?? 0,
  changedFiles: p.changed_files ?? 0,
  mergeable: p.mergeable ?? null,
  mergeableState: p.mergeable_state ?? 'unknown',
});

/** The newest PR (any state) whose head is `owner:branch`, or null. */
export async function findPullByHead(
  octokit: GitHubClient,
  owner: string,
  repo: string,
  branch: string,
): Promise<PullInfo | null> {
  const res = await octokit.request('GET /repos/{owner}/{repo}/pulls', {
    owner,
    repo,
    head: `${owner}:${branch}`,
    state: 'all',
    sort: 'created',
    direction: 'desc',
    per_page: 10,
  });
  const pulls = res.data as unknown as ApiPull[];
  const newest = [...pulls].sort((a, b) => b.number - a.number)[0];
  // The list omits the diff counts and mergeability: read the PR itself.
  return newest ? getPull(octokit, owner, repo, newest.number) : null;
}

export async function getPull(octokit: GitHubClient, owner: string, repo: string, number: number): Promise<PullInfo> {
  const res = await octokit.request('GET /repos/{owner}/{repo}/pulls/{pull_number}', {
    owner,
    repo,
    pull_number: number,
  });
  return toPull(res.data as unknown as ApiPull);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The check runs and commit statuses of `sha`, counted. */
async function checksOf(octokit: GitHubClient, owner: string, repo: string, sha: string) {
  const counts = { passed: 0, failed: 0, pending: 0 };
  const runs = (await octokit.paginate('GET /repos/{owner}/{repo}/commits/{ref}/check-runs', {
    owner,
    repo,
    ref: sha,
    per_page: 100,
  })) as unknown as { status: string; conclusion: string | null }[];
  for (const run of runs) {
    if (run.status !== 'completed') counts.pending++;
    else if (['success', 'neutral', 'skipped'].includes(run.conclusion ?? '')) counts.passed++;
    else counts.failed++;
  }
  const status = await octokit.request('GET /repos/{owner}/{repo}/commits/{ref}/status', { owner, repo, ref: sha });
  for (const s of (status.data as { statuses: { state: string }[] }).statuses) {
    if (s.state === 'success') counts.passed++;
    else if (s.state === 'pending') counts.pending++;
    else counts.failed++;
  }
  return counts;
}

/**
 * Whether GitHub would merge the PR now, and if not, why. `mergeable` is computed lazily, so a null is re-read
 * after `delayMs`, at most `retries` times, before answering NOT_MERGEABLE_YET.
 */
export async function getMergeReadiness(
  octokit: GitHubClient,
  owner: string,
  repo: string,
  number: number,
  options: { retries?: number; delayMs?: number; wait?: (ms: number) => Promise<void> } = {},
): Promise<MergeReadiness> {
  const { retries = 3, delayMs = 2000, wait = sleep } = options;
  let pull = await getPull(octokit, owner, repo, number);
  for (let i = 0; i < retries && pull.state === 'open' && pull.mergeable === null; i++) {
    await wait(delayMs);
    pull = await getPull(octokit, owner, repo, number);
  }
  const repoRes = await octokit.request('GET /repos/{owner}/{repo}', { owner, repo });
  const r = repoRes.data as {
    allow_squash_merge?: boolean;
    allow_merge_commit?: boolean;
    allow_rebase_merge?: boolean;
  };
  const allowed: Record<MergeMethod, boolean> = {
    squash: r.allow_squash_merge !== false,
    merge: r.allow_merge_commit !== false,
    rebase: r.allow_rebase_merge !== false,
  };
  const allowedMethods = MERGE_METHODS.filter((m) => allowed[m]);
  const checks = await checksOf(octokit, owner, repo, pull.head.sha);

  const reasons: MergeReason[] = [];
  if (pull.state !== 'open') reasons.push('CLOSED');
  if (pull.draft) reasons.push('DRAFT');
  if (pull.mergeable === false || pull.mergeableState === 'dirty') reasons.push('CONFLICTS');
  if (checks.failed > 0) reasons.push('CHECKS_FAILING');
  if (checks.pending > 0) reasons.push('CHECKS_PENDING');
  const blockedByChecks = checks.failed > 0 || checks.pending > 0;
  if ((pull.mergeableState === 'blocked' && !blockedByChecks) || pull.mergeableState === 'behind') {
    reasons.push('BLOCKED_BY_PROTECTION');
  }
  if (pull.state === 'open' && (pull.mergeable === null || pull.mergeableState === 'unknown')) {
    reasons.push('NOT_MERGEABLE_YET');
  }
  // `unstable` means only non-required checks fail: GitHub still merges it.
  const canMerge =
    pull.state === 'open' &&
    !pull.draft &&
    pull.mergeable === true &&
    ['clean', 'unstable', 'has_hooks'].includes(pull.mergeableState) &&
    allowedMethods.length > 0;
  return { canMerge, reasons, allowedMethods, checks, pull };
}

/** REST can't take a PR out of draft; GraphQL's markPullRequestReadyForReview can. */
export async function markReadyForReview(
  octokit: GitHubClient,
  owner: string,
  repo: string,
  number: number,
): Promise<void> {
  const pull = await getPull(octokit, owner, repo, number);
  if (!pull.draft) return;
  await octokit.graphql(
    `mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } } }`,
    { id: pull.nodeId },
  );
}

/** Reopen a closed PR. GitHub refuses (422) when its branch is gone or it was merged. */
export async function reopenPull(octokit: GitHubClient, owner: string, repo: string, number: number): Promise<void> {
  await octokit.request('PATCH /repos/{owner}/{repo}/pulls/{pull_number}', {
    owner,
    repo,
    pull_number: number,
    state: 'open',
  });
}

export type MergeRefusal = 'HEAD_CHANGED' | 'NOT_MERGEABLE';

/** GitHub refused the merge: the head moved since you looked (409), or it is not mergeable (405). */
export class MergeRefused extends Error {
  readonly reason: MergeRefusal;
  constructor(reason: MergeRefusal, message: string) {
    super(message);
    this.name = 'MergeRefused';
    this.reason = reason;
  }
}

/**
 * Merge with `sha` = the head you reviewed: a commit pushed after you looked makes GitHub refuse (409) instead of
 * merging code nobody saw. Then delete the head branch if asked and it lives in this repo (not a fork's). Never
 * bypasses branch protection.
 */
export async function mergePull(
  octokit: GitHubClient,
  owner: string,
  repo: string,
  number: number,
  options: { method: MergeMethod; sha: string; deleteBranch?: boolean },
): Promise<{ merged: true; sha: string; branchDeleted: boolean; branchError: string | null }> {
  let mergedSha: string;
  try {
    const res = await octokit.request('PUT /repos/{owner}/{repo}/pulls/{pull_number}/merge', {
      owner,
      repo,
      pull_number: number,
      sha: options.sha,
      merge_method: options.method,
    });
    mergedSha = (res.data as { sha: string }).sha;
  } catch (e) {
    if (e instanceof RequestError && e.status === 409) {
      throw new MergeRefused('HEAD_CHANGED', 'the pull request has new commits since it was reviewed');
    }
    if (e instanceof RequestError && e.status === 405) {
      throw new MergeRefused('NOT_MERGEABLE', `GitHub would not merge it: ${e.message}`);
    }
    throw e;
  }
  let branchDeleted = false;
  let branchError: string | null = null;
  if (options.deleteBranch !== false) {
    // The merge stands whatever happens from here on: a branch that stays is no reason to call it failed.
    try {
      const pull = await getPull(octokit, owner, repo, number);
      if (pull.head.repoFullName?.toLowerCase() === `${owner}/${repo}`.toLowerCase()) {
        await octokit.request('DELETE /repos/{owner}/{repo}/git/refs/{ref}', {
          owner,
          repo,
          ref: `heads/${pull.head.ref}`,
        });
        branchDeleted = true;
      }
    } catch (e) {
      // 404 and 422: already gone (GitHub's own "delete branch on merge").
      const gone = e instanceof RequestError && (e.status === 422 || e.status === 404);
      if (!gone) branchError = e instanceof Error ? e.message : String(e);
    }
  }
  return { merged: true, sha: mergedSha, branchDeleted, branchError };
}
