/**
 * GitHub and systems for the browser mock: a signed-in account with a few personal repos (one empty, one read-only,
 * one archived, one fork), and a clone that takes a couple of seconds and reports progress, so the Systems page shows
 * every state without Electron. Health follows the same codes and order as main (shared/systems.ts).
 */
import type {
  EventName,
  EventPayload,
  GitHubRepo,
  GitHubStatus,
  PpmHandlers,
  System,
  SystemHealthInfo,
} from '../../shared/api';
import { PpmFailure } from '../../shared/result';
import { HEALTH_CODES, type HealthCode, worcaNameFor } from '../../shared/systems';

type Channels =
  | 'github.status'
  | 'github.setPat'
  | 'github.clearPat'
  | 'github.repos.list'
  | 'github.repos.refresh'
  | 'systems.list'
  | 'systems.add'
  | 'systems.remove'
  | 'systems.clone'
  | 'systems.cancelClone'
  | 'systems.useFolder'
  | 'systems.register'
  | 'systems.health'
  | 'systems.reposRoot.get'
  | 'systems.reposRoot.set';

const repo = (fullName: string, extra: Partial<GitHubRepo> = {}, id = 0): GitHubRepo => {
  const [owner = '', name = ''] = fullName.split('/');
  return {
    id,
    fullName,
    owner,
    name,
    private: true,
    fork: false,
    archived: false,
    defaultBranch: 'main',
    sizeKb: 2048,
    canPush: true,
    htmlUrl: `https://github.com/${fullName}`,
    pushedAt: '2026-12-18T09:00:00Z',
    ...extra,
  };
};

/** Personal repos only, like main: the mock has no organisation repos to hide. */
export const MOCK_REPOS: GitHubRepo[] = [
  repo('pvs/travelmc-web', {}, 1001),
  repo('pvs/travelmc-api', { pushedAt: '2026-12-17T15:00:00Z' }, 1002),
  repo('pvs/legacy-admin', { pushedAt: '2026-10-02T11:00:00Z' }, 1003),
  repo('pvs/booking-widgets', { private: false, pushedAt: '2026-12-10T08:00:00Z' }, 1004),
  repo('pvs/empty-sandbox', { sizeKb: 0, defaultBranch: 'main', pushedAt: null }, 1005),
  repo('mira/travel-icons', { canPush: false, private: false, pushedAt: '2026-11-21T10:00:00Z' }, 1006),
  repo('pvs/date-utils', { fork: true, private: false, pushedAt: '2026-09-12T10:00:00Z' }, 1007),
  repo('pvs/old-site', { archived: true, pushedAt: '2024-03-02T10:00:00Z' }, 1008),
];
const FORK_PARENTS: Record<string, string> = { 'pvs/date-utils': 'date-fns/date-fns' };

const MOCK_ROOT = '/Users/you/PPM/repos';
const CHECKED_AT = '2026-12-21T08:00:00.000Z';

/** A system of the mock, in the contract's shape. `state` ready means cloned (and registered unless `worca` false). */
export function mockSystem(input: {
  id: string;
  spaceId: string;
  name: string;
  repo?: GitHubRepo | undefined;
  cloned?: boolean;
  worca?: boolean;
}): System {
  const r = input.repo;
  const cloned = input.cloned ?? false;
  const system: System = {
    id: input.id,
    spaceId: input.spaceId,
    name: input.name,
    githubRepoId: r?.id ?? null,
    fullName: r?.fullName ?? null,
    htmlUrl: r?.htmlUrl ?? null,
    private: r ? r.private : null,
    forkOf: r?.fork ? (FORK_PARENTS[r.fullName] ?? null) : null,
    localPath: cloned && r ? `${MOCK_ROOT}/${r.owner}/${r.name}` : null,
    clonedByPpm: cloned,
    clone: { state: cloned ? 'ready' : 'none', error: null, progress: null },
    worcaProjectName: cloned && r && input.worca !== false ? worcaNameFor(r.fullName) : null,
    health: null,
  };
  return { ...system, health: healthOf(system, r, true, CHECKED_AT) };
}

export function healthOf(s: System, r: GitHubRepo | undefined, ghOk: boolean, at: string): SystemHealthInfo {
  const reasons = new Set<HealthCode>();
  if (!r) reasons.add('REPO_GONE');
  if (s.clone.state !== 'ready' || !s.localPath) reasons.add('NOT_CLONED');
  else if (r?.sizeKb === 0) reasons.add('EMPTY_REPO');
  if (r?.archived) reasons.add('ARCHIVED');
  if (r && !r.canPush) reasons.add('NO_PUSH');
  if (!s.worcaProjectName) reasons.add('NOT_IN_WORCA');
  if (!ghOk) reasons.add('GH_NOT_AUTHED');
  const ordered = HEALTH_CODES.filter((c) => reasons.has(c));
  return { ready: ordered.length === 0, reason: ordered[0] ?? null, reasons: ordered, checkedAt: at };
}

export interface MockGitHubSeed {
  /** Default true: signed in through gh. */
  connected?: boolean;
  repos?: GitHubRepo[];
  /** Milliseconds per clone progress step (5 steps). Default 400. */
  cloneStepMs?: number;
}

export function createMockSystems(options: {
  emit: <E extends EventName>(event: E, payload: EventPayload<E>) => void;
  systems: Map<string, System>;
  spaceExists: (id: string) => boolean;
  ticketsUsing: (systemId: string) => number;
  seed?: MockGitHubSeed;
  now?: () => Date;
}): Pick<PpmHandlers, Channels> {
  const { systems, emit } = options;
  const now = () => (options.now ?? (() => new Date()))().toISOString();
  const repos = options.seed?.repos ?? MOCK_REPOS;
  const stepMs = options.seed?.cloneStepMs ?? 400;
  let connected = options.seed?.connected ?? true;
  let patStored = false;
  let fetchedAt: string | null = connected ? '2026-12-21T07:55:00.000Z' : null;
  let reposRoot: string | null = null;
  let nextId = 1;
  const clones = new Map<string, ReturnType<typeof setTimeout>>();

  const status = (): GitHubStatus => ({
    connected,
    login: connected ? 'you' : null,
    source: connected ? (patStored ? 'pat' : 'gh') : null,
    scopes: connected ? ['repo', 'workflow'] : [],
    fineGrained: false,
    gh: {
      ok: connected && !patStored,
      missing: false,
      message: connected ? null : 'You are not logged into any GitHub hosts.',
    },
    patStored,
    problem: connected ? null : 'NO_TOKEN',
    resetAt: null,
    message: null,
  });
  const requireConnected = () => {
    if (!connected) {
      throw new PpmFailure('NOT_CONNECTED', 'GitHub is not connected: sign in with gh or paste a token', {
        fix: 'gh auth login',
      });
    }
  };
  const get = (id: string): System => {
    const s = systems.get(id);
    if (!s) throw new PpmFailure('NOT_FOUND', `no system ${id}`);
    return s;
  };
  const repoOf = (s: System) => repos.find((r) => r.id === s.githubRepoId);
  const save = (s: System, progress: System['clone']['progress'] = null): System => {
    const next = { ...s, clone: { ...s.clone, progress } };
    systems.set(s.id, next);
    emit('systems.changed', { systemId: s.id, spaceId: s.spaceId, progress });
    return next;
  };
  const recheck = (s: System): System => save({ ...s, health: healthOf(s, repoOf(s), connected, now()) });
  const root = () => ({ path: reposRoot ?? MOCK_ROOT, isDefault: reposRoot === null });

  const finishClone = (id: string) => {
    const s = systems.get(id);
    const r = s && repoOf(s);
    if (!s || !r) return;
    recheck({
      ...s,
      localPath: `${root().path}/${r.owner}/${r.name}`,
      clonedByPpm: true,
      clone: { state: 'ready', error: null, progress: null },
      worcaProjectName: worcaNameFor(r.fullName),
    });
  };

  return {
    'github.status': () => status(),
    'github.setPat': ({ token }) => {
      if (!/^(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})$/.test(token.trim())) {
        throw new PpmFailure('VALIDATION', 'that does not look like a GitHub token', { code: 'BAD_FORMAT' });
      }
      patStored = true;
      connected = true;
      return status();
    },
    'github.clearPat': () => {
      patStored = false;
      return status();
    },
    'github.repos.list': () => ({ repos: fetchedAt ? repos : [], fetchedAt, notModified: false }),
    'github.repos.refresh': () => {
      requireConnected();
      const notModified = fetchedAt !== null;
      fetchedAt = now();
      return { repos, fetchedAt, notModified };
    },

    'systems.list': ({ spaceId }) => {
      if (!options.spaceExists(spaceId)) throw new PpmFailure('NOT_FOUND', `no space ${spaceId}`);
      return [...systems.values()].filter((s) => s.spaceId === spaceId).sort((a, b) => a.name.localeCompare(b.name));
    },
    'systems.add': ({ spaceId, githubRepoId }) => {
      if (!options.spaceExists(spaceId)) throw new PpmFailure('NOT_FOUND', `no space ${spaceId}`);
      const r = repos.find((x) => x.id === githubRepoId);
      if (!r) {
        throw new PpmFailure('ORG_REPO', `repo ${githubRepoId} is not one of your personal repos`, {
          fullName: String(githubRepoId),
        });
      }
      if (r.archived) throw new PpmFailure('VALIDATION', `${r.fullName} is archived`, { code: 'ARCHIVED' });
      const inSpace = [...systems.values()].filter((s) => s.spaceId === spaceId);
      if (inSpace.some((s) => s.githubRepoId === r.id)) {
        throw new PpmFailure('VALIDATION', `${r.fullName} is already a system of this space`, { code: 'DUPLICATE' });
      }
      const name = inSpace.some((s) => s.name === r.name) ? r.fullName : r.name;
      const s = mockSystem({ id: `system-new-${nextId++}`, spaceId, name, repo: r });
      return recheck(s);
    },
    'systems.remove': ({ id }) => {
      const s = get(id);
      const n = options.ticketsUsing(id);
      if (n > 0) throw new PpmFailure('VALIDATION', `${n} ticket(s) use ${s.name}`, { code: 'IN_USE', tickets: n });
      clearTimeout(clones.get(id));
      clones.delete(id);
      systems.delete(id);
      emit('systems.changed', { systemId: id, spaceId: s.spaceId, progress: null });
      return { removed: true };
    },
    'systems.clone': ({ id }) => {
      const s = get(id);
      if (!repoOf(s)) throw new PpmFailure('ORG_REPO', `${s.fullName ?? s.name} is not in your personal repo list`);
      if (s.clone.state === 'cloning') return s;
      if (s.clone.state === 'ready') return recheck(s);
      let step = 0;
      const tick = () => {
        step += 1;
        const current = systems.get(id);
        if (current?.clone.state !== 'cloning') return;
        if (step > 5) {
          clones.delete(id);
          finishClone(id);
          return;
        }
        save(current, {
          phase: step < 4 ? 'Receiving objects' : 'Resolving deltas',
          percent: step < 4 ? step * 30 : 100,
        });
        clones.set(id, setTimeout(tick, stepMs));
      };
      clones.set(id, setTimeout(tick, stepMs));
      return save({ ...s, clone: { state: 'cloning', error: null, progress: null } }, { phase: 'Cloning', percent: 0 });
    },
    'systems.cancelClone': ({ id }) => {
      const s = get(id);
      clearTimeout(clones.get(id));
      clones.delete(id);
      if (s.clone.state !== 'cloning') return s;
      return recheck({ ...s, clone: { state: 'none', error: null, progress: null } });
    },
    'systems.useFolder': ({ id, path }) => {
      const s = get(id);
      const r = repoOf(s);
      if (!r) throw new PpmFailure('ORG_REPO', `${s.fullName ?? s.name} is not in your personal repo list`);
      // A plain browser has no folder picker: the mock answers "cancelled".
      if (path === null) return null;
      return recheck({
        ...s,
        localPath: path,
        clonedByPpm: false,
        clone: { state: 'ready', error: null, progress: null },
        worcaProjectName: worcaNameFor(r.fullName),
      });
    },
    'systems.register': ({ id }) => {
      const s = get(id);
      const r = repoOf(s);
      if (!r || s.clone.state !== 'ready') {
        throw new PpmFailure('VALIDATION', `${s.name} has no local copy yet`, { code: 'NOT_CLONED' });
      }
      return recheck({ ...s, worcaProjectName: worcaNameFor(r.fullName) });
    },
    'systems.health': ({ spaceId }) => {
      if (!options.spaceExists(spaceId)) throw new PpmFailure('NOT_FOUND', `no space ${spaceId}`);
      return [...systems.values()]
        .filter((s) => s.spaceId === spaceId)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(recheck);
    },
    'systems.reposRoot.get': () => root(),
    'systems.reposRoot.set': ({ path }) => {
      if (!path.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(path)) {
        throw new PpmFailure('VALIDATION', `the repos folder must be an absolute path: ${path}`, {
          code: 'NOT_ABSOLUTE',
        });
      }
      reposRoot = path;
      return root();
    },
  };
}
