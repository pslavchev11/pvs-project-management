/**
 * The repos PPM may work with: **personal repos only**. The listing asks GitHub for `owner,collaborator` (never
 * `organization_member`) and drops every repo whose owner is not a User (an outside collaborator on an organisation
 * repo still gets it under `collaborator`). The cache in `github_repos` is then the allow-list for every repo-scoped
 * request (client.ts `allowRepo`) and for `systems.add`.
 */
import type { DatabaseSync } from 'node:sqlite';
import { inTransaction } from '../db/tx';
import type { GitHubClient } from './client';

export interface GitHubRepoRow {
  id: number;
  full_name: string;
  owner: string;
  name: string;
  private: number;
  fork: number;
  archived: number;
  default_branch: string | null;
  size_kb: number | null;
  can_push: number;
  html_url: string;
  pushed_at: string | null;
  fetched_at: string;
  parent_full_name: string | null;
}

/** The fields of GitHub's repository object PPM reads. */
export interface ApiRepo {
  id: number;
  full_name: string;
  name: string;
  owner: { login: string; type: string } | null;
  private: boolean;
  fork: boolean;
  archived?: boolean;
  default_branch?: string;
  size?: number;
  permissions?: { push?: boolean };
  html_url: string;
  pushed_at?: string | null;
  parent?: { full_name: string };
}

/** Only repos owned by a user account. Anything else (an Organization, a missing owner) is out of scope. */
export const isPersonalRepo = (r: ApiRepo): boolean => r.owner?.type === 'User';

export function toRepoRow(r: ApiRepo, fetchedAt: string, parent: string | null = null): GitHubRepoRow {
  return {
    id: r.id,
    full_name: r.full_name,
    owner: r.owner?.login ?? r.full_name.split('/')[0] ?? '',
    name: r.name,
    private: r.private ? 1 : 0,
    fork: r.fork ? 1 : 0,
    archived: r.archived ? 1 : 0,
    default_branch: r.default_branch ?? null,
    size_kb: r.size ?? null,
    can_push: r.permissions?.push ? 1 : 0,
    html_url: r.html_url,
    pushed_at: r.pushed_at ?? null,
    fetched_at: fetchedAt,
    parent_full_name: r.parent?.full_name ?? parent,
  };
}

/** Every personal repo the token can see, newest push first. */
export async function listAllRepos(octokit: GitHubClient): Promise<ApiRepo[]> {
  const all = (await octokit.paginate('GET /user/repos', {
    affiliation: 'owner,collaborator',
    per_page: 100,
    sort: 'pushed',
  })) as unknown as ApiRepo[];
  return all.filter(isPersonalRepo);
}

/** One repo, with `parent` for forks. Goes through the personal-repo check like every repo-scoped call. */
export async function getRepo(octokit: GitHubClient, fullName: string): Promise<ApiRepo> {
  const [owner = '', repo = ''] = fullName.split('/');
  const res = await octokit.request('GET /repos/{owner}/{repo}', { owner, repo });
  return res.data as unknown as ApiRepo;
}

export type RepoCache = ReturnType<typeof createRepoCache>;

export function createRepoCache(db: DatabaseSync) {
  const q = {
    upsert: db.prepare(
      `INSERT INTO github_repos (id, full_name, owner, name, private, fork, archived, default_branch, size_kb, can_push,
         html_url, pushed_at, fetched_at, parent_full_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET full_name = excluded.full_name, owner = excluded.owner, name = excluded.name,
         private = excluded.private, fork = excluded.fork, archived = excluded.archived,
         default_branch = excluded.default_branch, size_kb = excluded.size_kb, can_push = excluded.can_push,
         html_url = excluded.html_url, pushed_at = excluded.pushed_at, fetched_at = excluded.fetched_at,
         parent_full_name = COALESCE(excluded.parent_full_name, github_repos.parent_full_name)`,
    ),
    list: db.prepare('SELECT * FROM github_repos ORDER BY pushed_at DESC, full_name'),
    get: db.prepare('SELECT * FROM github_repos WHERE id = ?'),
    byFullName: db.prepare('SELECT * FROM github_repos WHERE full_name = ? COLLATE NOCASE'),
    ids: db.prepare('SELECT id FROM github_repos'),
    remove: db.prepare('DELETE FROM github_repos WHERE id = ?'),
    lastFetch: db.prepare('SELECT MAX(fetched_at) AS at FROM github_repos'),
    setParent: db.prepare('UPDATE github_repos SET parent_full_name = ? WHERE id = ?'),
  };
  const upsert = (r: GitHubRepoRow) =>
    q.upsert.run(
      r.id,
      r.full_name,
      r.owner,
      r.name,
      r.private,
      r.fork,
      r.archived,
      r.default_branch,
      r.size_kb,
      r.can_push,
      r.html_url,
      r.pushed_at,
      r.fetched_at,
      r.parent_full_name,
    );
  return {
    list: () => q.list.all() as unknown as GitHubRepoRow[],
    get: (id: number) => q.get.get(id) as GitHubRepoRow | undefined,
    byFullName: (fullName: string) => q.byFullName.get(fullName) as GitHubRepoRow | undefined,
    lastFetchedAt: () => (q.lastFetch.get() as { at: string | null }).at,
    setParent: (id: number, parent: string | null) => q.setParent.run(parent, id),
    upsert,
    /**
     * Make the cache equal to `rows`: upsert by id (a rename or transfer updates the row, it is not a new repo) and
     * delete repos no longer listed. Organisation repos are refused here too, in case a caller skipped the filter.
     */
    replaceAll(repos: readonly ApiRepo[], fetchedAt: string): void {
      inTransaction(db, () => {
        const keep = new Set<number>();
        for (const r of repos) {
          if (!isPersonalRepo(r)) continue;
          upsert(toRepoRow(r, fetchedAt));
          keep.add(r.id);
        }
        for (const { id } of q.ids.all() as { id: number }[]) if (!keep.has(id)) q.remove.run(id);
      });
    },
  };
}

export interface RefreshResult {
  repos: GitHubRepoRow[];
  fetchedAt: string;
  /** Every page came back 304: nothing changed, and it cost no rate limit. */
  notModified: boolean;
  requests: number;
}

/** Fetch the list, replace the cache, and say whether the ETags answered it all. */
export async function refreshRepoCache(deps: {
  cache: RepoCache;
  octokit: GitHubClient;
  /** Counts of the answers this batch's client saw (its `onAnswer`). */
  answers: { total: number; notModified: number };
  now?: () => Date;
}): Promise<RefreshResult> {
  const before = { ...deps.answers };
  const repos = await listAllRepos(deps.octokit);
  const fetchedAt = (deps.now ?? (() => new Date()))().toISOString();
  deps.cache.replaceAll(repos, fetchedAt);
  const requests = deps.answers.total - before.total;
  const notModified = requests > 0 && deps.answers.notModified - before.notModified === requests;
  return { repos: deps.cache.list(), fetchedAt, notModified, requests };
}
