/**
 * GitHub for the rest of main: who you are, the repo cache, and a client per batch of requests. The token is read at
 * the start of each batch (`withClient`) and dropped after it; nothing here hands it to a caller.
 */
import { PpmFailure } from '../../shared/result';
import type { Logger } from '../log';
import { createGitHubClient, type EtagCache, type GitHubClient, parseScopes, toPpmFailure } from './client';
import {
  type ApiRepo,
  type GitHubRepoRow,
  getRepo,
  type RefreshResult,
  type RepoCache,
  refreshRepoCache,
} from './repos';
import { type GhAuthStatus, redact, type TokenProvider, type TokenSourceKind } from './token';

export interface GitHubStatusInfo {
  connected: boolean;
  login: string | null;
  source: TokenSourceKind | null;
  /** Classic tokens list their scopes; fine-grained and GitHub App tokens send none. */
  scopes: string[];
  /** A fine-grained PAT covers one owner only, so repos you collaborate on may be missing. */
  fineGrained: boolean;
  gh: GhAuthStatus;
  patStored: boolean;
  /** Why not connected, when not. */
  problem: 'NO_TOKEN' | 'TOKEN_REJECTED' | 'RATE_LIMITED' | 'UNREACHABLE' | null;
  resetAt: string | null;
  message: string | null;
}

export type GitHubService = ReturnType<typeof createGitHubService>;

export function createGitHubService(deps: {
  tokens: TokenProvider;
  cache: RepoCache;
  etags: EtagCache;
  log: Logger;
  fetch?: typeof fetch;
  baseUrl?: string;
  retries?: number;
  now?: () => Date;
}) {
  const { cache, log } = deps;

  /** Whether `owner/repo` is a cached personal repo: the only repos any request may name. */
  const isAllowed = (fullName: string): boolean => cache.byFullName(fullName) !== undefined;

  async function withClient<T>(
    fn: (octokit: GitHubClient, answers: { total: number; notModified: number }) => Promise<T>,
  ): Promise<T> {
    const token = await deps.tokens.getToken();
    if (!token) {
      throw new PpmFailure('NOT_CONNECTED', 'GitHub is not connected: sign in with gh or paste a token', {
        fix: 'gh auth login',
      });
    }
    const answers = { total: 0, notModified: 0 };
    const octokit = createGitHubClient({
      token: token.token,
      etags: deps.etags,
      log,
      allowRepo: isAllowed,
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
      ...(deps.baseUrl ? { baseUrl: deps.baseUrl } : {}),
      ...(deps.retries !== undefined ? { retries: deps.retries } : {}),
      onAnswer: (a) => {
        answers.total++;
        if (a.notModified) answers.notModified++;
      },
    });
    try {
      return await fn(octokit, answers);
    } catch (e) {
      throw toPpmFailure(e);
    }
  }

  return {
    withClient,
    isAllowed,

    async status(): Promise<GitHubStatusInfo> {
      const [gh, token] = await Promise.all([deps.tokens.ghStatus(), deps.tokens.getToken()]);
      const base: GitHubStatusInfo = {
        connected: false,
        login: null,
        source: token?.source ?? null,
        scopes: [],
        fineGrained: token?.token.startsWith('github_pat_') ?? false,
        gh,
        patStored: deps.tokens.pat.has(),
        problem: null,
        resetAt: null,
        message: null,
      };
      if (!token) return { ...base, problem: 'NO_TOKEN' };
      try {
        const res = await withClient((o) => o.request('GET /user'));
        return {
          ...base,
          connected: true,
          login: (res.data as { login: string }).login,
          scopes: parseScopes(res.headers['x-oauth-scopes']),
        };
      } catch (e) {
        const f = toPpmFailure(e);
        const problem =
          f.code === 'NOT_CONNECTED' ? 'TOKEN_REJECTED' : f.code === 'RATE_LIMITED' ? 'RATE_LIMITED' : 'UNREACHABLE';
        const resetAt = (f.details as { resetAt?: string } | null)?.resetAt ?? null;
        return { ...base, problem, resetAt, message: redact(f.message) };
      }
    },

    listRepos: (): { repos: GitHubRepoRow[]; fetchedAt: string | null } => ({
      repos: cache.list(),
      fetchedAt: cache.lastFetchedAt(),
    }),

    refreshRepos: (): Promise<RefreshResult> =>
      withClient((octokit, answers) =>
        refreshRepoCache({ cache, octokit, answers, ...(deps.now ? { now: deps.now } : {}) }),
      ),

    /** Store a PAT (encrypted). Throws PatRefused. The ETag cache is per token, so nothing else changes. */
    setPat(token: string): void {
      deps.tokens.pat.save(token);
    },

    clearPat(): void {
      deps.tokens.pat.clear();
    },

    /** The full repo (with `parent` for a fork). Personal repos only. */
    async fetchRepo(fullName: string): Promise<ApiRepo> {
      return withClient((octokit) => getRepo(octokit, fullName));
    },
  };
}
