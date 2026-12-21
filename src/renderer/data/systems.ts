/**
 * GitHub and systems over PpmApi (PLAN-github-systems). Reads are cached queries; `systems.changed` keeps them fresh:
 * a clone's progress patches the one system in the cache, and every other change refetches the space's systems and
 * the drop targets of open tickets (a system's health decides whether an agent ticket may go to Ready).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { RepoList, System } from '../../shared/api';
import { useApi } from '../app/preferences';
import { call, keys } from './queries';

export const githubKeys = {
  status: ['github', 'status'] as const,
  repos: ['github', 'repos'] as const,
  reposRoot: ['systems', 'reposRoot'] as const,
};

export function useGitHubStatus() {
  const api = useApi();
  return useQuery({ queryKey: githubKeys.status, queryFn: () => call(api, 'github.status', null), staleTime: 30_000 });
}

export function useRepoList() {
  const api = useApi();
  return useQuery({ queryKey: githubKeys.repos, queryFn: () => call(api, 'github.repos.list', null) });
}

export function useRefreshRepos() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => call(api, 'github.repos.refresh', null),
    onSuccess: (list: RepoList) => qc.setQueryData(githubKeys.repos, list),
  });
}

export function useReposRoot() {
  const api = useApi();
  return useQuery({ queryKey: githubKeys.reposRoot, queryFn: () => call(api, 'systems.reposRoot.get', null) });
}

/** Put one system into its space's cached list (replace by id, or add). */
export function patchSystem(qc: ReturnType<typeof useQueryClient>, system: System): void {
  qc.setQueryData<System[]>(keys.systems(system.spaceId), (list) => {
    if (!list) return list;
    const i = list.findIndex((s) => s.id === system.id);
    const next = i === -1 ? [...list, system] : list.map((s) => (s.id === system.id ? system : s));
    return next.sort((a, b) => a.name.localeCompare(b.name));
  });
}

/** Listen to `systems.changed` for as long as the app is mounted. */
export function useSystemsSync(): void {
  const api = useApi();
  const qc = useQueryClient();
  useEffect(
    () =>
      api.on('systems.changed', ({ systemId, spaceId, progress }) => {
        if (progress) {
          qc.setQueryData<System[]>(keys.systems(spaceId), (list) =>
            list?.map((s) => (s.id === systemId ? { ...s, clone: { state: 'cloning', error: null, progress } } : s)),
          );
          return;
        }
        void qc.invalidateQueries({ queryKey: keys.systems(spaceId) });
        // Drop targets and drawer buttons depend on the system's health.
        void qc.invalidateQueries({ queryKey: ['ticket'] });
      }),
    [api, qc],
  );
}
