/** A tiny GitHub API stand-in for tests: a fetch that answers from routes and honours ETags. */
import { createHash } from 'node:crypto';
import type { ApiRepo } from '../../src/main/github/repos';

export interface FakeRequest {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

type Handler = (req: FakeRequest) => { status?: number; body?: unknown; headers?: Record<string, string> };

export function fakeGitHub(routes: Record<string, Handler>) {
  const requests: FakeRequest[] = [];
  const fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init.headers ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = v;
    const req: FakeRequest = {
      method: (init.method ?? 'GET').toUpperCase(),
      path: url.pathname + url.search,
      headers,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
    };
    requests.push(req);
    const key = `${req.method} ${url.pathname}`;
    const handler = routes[key];
    if (!handler) return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
    const out = handler(req);
    const status = out.status ?? 200;
    const resHeaders = { 'content-type': 'application/json; charset=utf-8', ...(out.headers ?? {}) };
    // ETag: the same body always gets the same tag, and a matching If-None-Match gets a bodiless 304.
    if (req.method === 'GET' && status === 200) {
      const etag = `"${createHash('sha1')
        .update(JSON.stringify(out.body ?? null))
        .digest('hex')}"`;
      if (headers['if-none-match'] === etag) {
        const notModified = new Response(null, { status: 304, headers: { etag } });
        Object.defineProperty(notModified, 'url', { value: url.href });
        return notModified;
      }
      Object.assign(resHeaders, { etag });
    }
    const res = new Response(status === 204 || status === 304 ? null : JSON.stringify(out.body ?? null), {
      status,
      headers: resHeaders,
    });
    // A real fetch answer carries its URL; pagination reads it.
    Object.defineProperty(res, 'url', { value: url.href });
    return res;
  }) as typeof globalThis.fetch;
  return { fetch, requests };
}

let nextId = 100;
export const apiRepo = (fullName: string, extra: Partial<ApiRepo> & { ownerType?: string } = {}): ApiRepo => {
  const [owner = '', name = ''] = fullName.split('/');
  const { ownerType = 'User', ...rest } = extra;
  return {
    id: nextId++,
    full_name: fullName,
    name,
    owner: { login: owner, type: ownerType },
    private: false,
    fork: false,
    archived: false,
    default_branch: 'main',
    size: 10,
    permissions: { push: true },
    html_url: `https://github.com/${fullName}`,
    pushed_at: '2026-12-01T00:00:00Z',
    ...rest,
  };
};
