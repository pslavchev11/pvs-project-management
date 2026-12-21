/**
 * The GitHub REST/GraphQL client: Octokit with pagination, throttling and retries, plus two things of PPM's own:
 *
 * - **ETags.** Every GET sends `If-None-Match` with the ETag of its last answer; a 304 is served from memory and does
 *   not count against the rate limit. The cache is per token, so another account never sees it.
 * - **Personal repos only.** A request to `/repos/{owner}/{repo}/…` goes out only when `owner/repo` is one of the
 *   cached personal repos (`allowRepo`). Organisation repos are never accessed (PLAN-github-systems).
 *
 * Create one per batch of requests with the token read just before; the token is never logged.
 */
import { createHash } from 'node:crypto';
import { Octokit } from '@octokit/core';
import { paginateRest } from '@octokit/plugin-paginate-rest';
import { retry } from '@octokit/plugin-retry';
import { throttling } from '@octokit/plugin-throttling';
import { RequestError } from '@octokit/request-error';
import { PpmFailure } from '../../shared/result';
import type { Logger } from '../log';

const PpmOctokit = Octokit.plugin(paginateRest, throttling, retry);
export type GitHubClient = InstanceType<typeof PpmOctokit>;

interface CachedResponse {
  etag: string;
  response: { status: number; url: string; headers: Record<string, unknown>; data: unknown };
}

/** ETag → last 200 answer, per URL. Lives as long as main; a restart starts cold, which only costs one fetch. */
export class EtagCache {
  private readonly entries = new Map<string, CachedResponse>();
  constructor(private readonly max = 500) {}
  get(key: string): CachedResponse | undefined {
    return this.entries.get(key);
  }
  set(key: string, value: CachedResponse): void {
    this.entries.delete(key);
    this.entries.set(key, value);
    if (this.entries.size > this.max) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
  }
  clear(): void {
    this.entries.clear();
  }
}

/** Not one of the cached personal repos: refused before any request is made. */
export class RepoNotAllowed extends Error {
  readonly fullName: string;
  constructor(fullName: string) {
    super(`${fullName} is not one of your personal repos in PPM (organisation repos are never accessed)`);
    this.name = 'RepoNotAllowed';
    this.fullName = fullName;
  }
}

export interface ClientOptions {
  token: string;
  etags: EtagCache;
  log: Logger;
  /** Whether `owner/repo` may be requested: a cached personal repo. */
  allowRepo: (fullName: string) => boolean;
  /** Tests: a fake fetch and base URL. */
  fetch?: typeof fetch;
  baseUrl?: string;
  /** Secondary-limit retries; 0 in tests. */
  retries?: number;
  /** Called after each answer; `notModified` when a 304 was served from the ETag cache. */
  onAnswer?: (answer: { method: string; path: string; status: number; notModified: boolean }) => void;
}

/** `/repos/o/r/pulls?x` → `o/r`; null for any other path. */
export function repoOfPath(url: string): string | null {
  let pathname: string;
  try {
    pathname = new URL(url, 'https://api.github.com').pathname;
  } catch {
    return null;
  }
  const m = /^\/repos\/([^/]+)\/([^/]+)(?:\/|$)/.exec(pathname);
  return m ? `${decodeURIComponent(m[1] as string)}/${decodeURIComponent(m[2] as string)}` : null;
}

export function createGitHubClient(options: ClientOptions): GitHubClient {
  const { log } = options;
  const namespace = createHash('sha256').update(options.token).digest('hex').slice(0, 16);
  const octokit = new PpmOctokit({
    auth: options.token,
    userAgent: 'ppm-desktop',
    ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
    request: {
      ...(options.fetch ? { fetch: options.fetch } : {}),
      retries: options.retries ?? 2,
    },
    throttle: {
      // The primary limit: don't wait an hour in a loop. Fail now; the caller shows "retrying at hh:mm".
      onRateLimit: (_after, opts) => {
        log.warn(`GitHub rate limit hit on ${opts.method} ${opts.url}`);
        return false;
      },
      // Bursts: GitHub asks for a short pause. Wait once if it is short, then give up.
      onSecondaryRateLimit: (after, opts, _o, retryCount) => {
        log.warn(`GitHub secondary limit on ${opts.method} ${opts.url}, retry after ${after}s`);
        return retryCount < 1 && after <= 60;
      },
    },
    log: { debug: () => {}, info: () => {}, warn: (m: string) => log.warn(m), error: (m: string) => log.error(m) },
  });

  octokit.hook.wrap('request', async (request, endpointOptions) => {
    const parsed = octokit.request.endpoint.parse(endpointOptions);
    const repo = repoOfPath(parsed.url);
    if (repo !== null && !options.allowRepo(repo)) {
      log.warn(`refused GitHub request for ${repo}: not a personal repo in the cache`);
      throw new RepoNotAllowed(repo);
    }
    const path = parsed.url.replace(/^https?:\/\/[^/]+/, '');
    const label = `${parsed.method} ${path}`;
    const answered = (status: number, notModified: boolean) => {
      log.info(`github ${label} ${status}${notModified ? ' (etag)' : ''}`);
      options.onAnswer?.({ method: parsed.method, path, status, notModified });
    };
    if (parsed.method !== 'GET') {
      const res = await request(endpointOptions);
      answered(res.status, false);
      return res;
    }
    const key = `${namespace} ${parsed.url}`;
    const cached = options.etags.get(key);
    if (cached) endpointOptions.headers = { ...endpointOptions.headers, 'if-none-match': cached.etag };
    try {
      const res = await request(endpointOptions);
      const etag = res.headers.etag;
      if (typeof etag === 'string') {
        options.etags.set(key, {
          etag,
          response: { status: res.status, url: res.url, headers: { ...res.headers }, data: res.data },
        });
      }
      answered(res.status, false);
      return res;
    } catch (e) {
      if (e instanceof RequestError && e.status === 304 && cached) {
        answered(304, true);
        // biome-ignore lint/suspicious/noExplicitAny: the cached answer is the 200 this same request got before
        return { ...cached.response, headers: { ...cached.response.headers } } as any;
      }
      throw e;
    }
  });

  return octokit;
}

/** `x-oauth-scopes: repo, read:org` → `['repo', 'read:org']`. Fine-grained tokens send none. */
export const parseScopes = (header: unknown): string[] =>
  typeof header === 'string'
    ? header
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

/** When the primary limit resets, from a 403/429 answer; null if it was not a rate limit. */
export function rateLimitReset(e: unknown, now: () => Date = () => new Date()): string | null {
  if (!(e instanceof RequestError) || (e.status !== 403 && e.status !== 429)) return null;
  const h = e.response?.headers ?? {};
  const remaining = h['x-ratelimit-remaining'];
  const reset = Number(h['x-ratelimit-reset']);
  const retryAfter = Number(h['retry-after']);
  if (Number.isFinite(retryAfter) && retryAfter > 0) return new Date(now().getTime() + retryAfter * 1000).toISOString();
  if (String(remaining) === '0' && Number.isFinite(reset)) return new Date(reset * 1000).toISOString();
  return null;
}

/** Any GitHub failure, as the PpmFailure the renderer can act on. */
export function toPpmFailure(e: unknown): PpmFailure {
  if (e instanceof PpmFailure) return e;
  if (e instanceof RepoNotAllowed) return new PpmFailure('ORG_REPO', e.message, { fullName: e.fullName });
  // pulls.ts MergeRefused, by shape (no import: pulls.ts imports this file).
  if (e instanceof Error && e.name === 'MergeRefused' && 'reason' in e) {
    return new PpmFailure('REFUSED', e.message, { code: String(e.reason), reason: null, message: e.message });
  }
  const resetAt = rateLimitReset(e);
  if (resetAt)
    return new PpmFailure('RATE_LIMITED', `GitHub rate limit; retrying is possible at ${resetAt}`, { resetAt });
  if (e instanceof RequestError) {
    if (e.status === 401) {
      return new PpmFailure('NOT_CONNECTED', 'GitHub refused the token (401)', { fix: 'gh auth login' });
    }
    return new PpmFailure('EXTERNAL', `GitHub answered ${e.status}: ${e.message}`, { status: e.status });
  }
  return new PpmFailure('EXTERNAL', `GitHub request failed: ${e instanceof Error ? e.message : String(e)}`);
}
