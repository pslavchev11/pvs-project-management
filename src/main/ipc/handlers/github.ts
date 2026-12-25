import type { GitHubRepo, PpmHandlers, RepoList } from '../../../shared/api';
import { PpmFailure } from '../../../shared/result';
import type { GitHubRepoRow } from '../../github/repos';
import type { GitHubService } from '../../github/service';
import { PatRefused } from '../../github/token';

type GitHubChannels =
  'github.status' | 'github.setPat' | 'github.clearPat' | 'github.repos.list' | 'github.repos.refresh';

export const toGitHubRepo = (r: GitHubRepoRow): GitHubRepo => ({
  id: r.id,
  fullName: r.full_name,
  owner: r.owner,
  name: r.name,
  private: r.private === 1,
  fork: r.fork === 1,
  archived: r.archived === 1,
  defaultBranch: r.default_branch,
  sizeKb: r.size_kb,
  canPush: r.can_push === 1,
  htmlUrl: r.html_url,
  pushedAt: r.pushed_at,
});

/** GitHub over IPC. What crosses is the login, the token's source and scopes, and the repo list: never the token. */
export function createGitHubHandlers(deps: {
  github: GitHubService;
  /** After a refresh: the repo list changed, so systems may have become REPO_GONE (or come back). */
  onReposRefreshed?: () => void;
}): Pick<PpmHandlers, GitHubChannels> {
  const { github } = deps;
  return {
    'github.status': () => github.status(),
    'github.setPat': async ({ token }) => {
      try {
        github.setPat(token);
      } catch (e) {
        if (e instanceof PatRefused) throw new PpmFailure('VALIDATION', e.message, { code: e.reason });
        throw e;
      }
      return github.status();
    },
    'github.clearPat': async () => {
      github.clearPat();
      return github.status();
    },
    'github.repos.list': (): RepoList => {
      const { repos, fetchedAt } = github.listRepos();
      return { repos: repos.map(toGitHubRepo), fetchedAt, notModified: false };
    },
    'github.repos.refresh': async (): Promise<RepoList> => {
      const r = await github.refreshRepos();
      deps.onReposRefreshed?.();
      return { repos: r.repos.map(toGitHubRepo), fetchedAt: r.fetchedAt, notModified: r.notModified };
    },
  };
}
