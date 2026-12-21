/**
 * Settings › Systems: the space's systems with their clone and health, and a picker over your personal repos to add
 * more. Opening the page checks every system's health again (folders move, gh signs out).
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { GitHubRepo, System } from '../../../shared/api';
import type { HealthCode } from '../../../shared/systems';
import { useApi } from '../../app/preferences';
import { href } from '../../app/router';
import {
  Badge,
  Button,
  cx,
  ExternalIcon,
  FilterSelect,
  RefreshIcon,
  SearchIcon,
  TextInput,
  useToast,
} from '../../components/ui';
import { call, keys, useSystems } from '../../data/queries';
import { useSpace } from '../../data/space';
import {
  githubKeys,
  patchSystem,
  useGitHubStatus,
  useRefreshRepos,
  useRepoList,
  useReposRoot,
} from '../../data/systems';
import { relativeTime } from '../../lib/time';
import { settingsErrorText } from './errors';

const card = 'rounded-lg border border-border bg-bg-column p-5';
const ALL = '__all__';

/** Runs an IPC write with a busy flag; failures become a toast. */
function useAction() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async <T,>(key: string, fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(key);
    try {
      return await fn();
    } catch (e) {
      toast({ title: settingsErrorText(t, e, i18n.language), tone: 'danger' });
      return undefined;
    } finally {
      setBusy(null);
    }
  };
  return { busy, run };
}

function ReposRoot() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const root = useReposRoot();
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      qc.setQueryData(githubKeys.reposRoot, await call(api, 'systems.reposRoot.set', { path: value }));
      setEditing(false);
      setError(null);
    } catch (e) {
      setError(settingsErrorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-1.5" data-testid="repos-root">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`${id}-root`} className="w-28 shrink-0 text-label text-fg-secondary">
          {t('settings.systems.reposRoot.label')}
        </label>
        {editing ? (
          <form
            className="flex min-w-0 flex-1 items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <TextInput
              id={`${id}-root`}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className="font-mono text-mono"
              aria-invalid={error ? true : undefined}
              aria-describedby={`${id}-root-hint`}
              spellCheck={false}
            />
            <Button type="submit" size="sm" loading={busy} disabled={!value.trim()}>
              {t('settings.systems.reposRoot.save')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setEditing(false);
                setError(null);
              }}
            >
              {t('settings.systems.reposRoot.cancel')}
            </Button>
          </form>
        ) : (
          <>
            <output id={`${id}-root`} className="min-w-0 break-all font-mono text-mono text-fg">
              {root.data?.path ?? '…'}
            </output>
            {root.data?.isDefault && <Badge>{t('settings.systems.reposRoot.default')}</Badge>}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setValue(root.data?.path ?? '');
                setEditing(true);
              }}
            >
              {t('settings.systems.reposRoot.change')}
            </Button>
          </>
        )}
      </div>
      <p id={`${id}-root-hint`} className="pl-30 text-caption text-fg-muted">
        {t('settings.systems.reposRoot.hint')}
      </p>
      {error && (
        <p role="alert" className="pl-30 text-body text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

function HealthLine({ system }: { system: System }) {
  const { t } = useTranslation();
  const h = system.health;
  if (system.clone.state === 'cloning') return null;
  if (!h) {
    return (
      <p className="flex items-center gap-2 text-label text-fg-secondary">
        <span aria-hidden="true" className="size-2 rounded-full bg-fg-muted" />
        {t('settings.systems.notChecked')}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1" data-testid="health" data-ready={h.ready}>
      <p className="flex items-center gap-2 text-label text-fg">
        <span aria-hidden="true" className={cx('size-2 shrink-0 rounded-full', h.ready ? 'bg-success' : 'bg-danger')} />
        {h.ready ? t('settings.systems.ready') : t('settings.systems.notReady')}
      </p>
      {h.reasons.length > 0 && (
        <ul className="flex flex-col gap-0.5 pl-4 text-caption text-fg-secondary">
          {h.reasons.map((code: HealthCode) => (
            <li key={code} data-reason={code}>
              {t(`settings.systems.health.${code}`)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CloneProgressBar({ system }: { system: System }) {
  const { t } = useTranslation();
  const p = system.clone.progress;
  const percent = p?.percent ?? null;
  return (
    <div className="flex flex-col gap-1">
      <div
        role="progressbar"
        aria-label={t('settings.systems.cloningLabel', { name: system.name })}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent ?? undefined}
        className="h-1.5 w-full max-w-80 overflow-hidden rounded-full bg-bg-control"
      >
        <div className="h-full bg-accent transition-[width] duration-150" style={{ width: `${percent ?? 0}%` }} />
      </div>
      <p className="text-caption text-fg-secondary tabular-nums">
        {p && percent !== null
          ? t('settings.systems.cloningPhase', { phase: p.phase, percent })
          : t('settings.systems.cloningStarted')}
      </p>
    </div>
  );
}

function SystemRow({ system }: { system: System }) {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const { busy, run } = useAction();
  const reasons = system.health?.reasons ?? [];
  const cloned = system.clone.state === 'ready' && system.localPath !== null;
  const cloning = system.clone.state === 'cloning';
  const canRegister = cloned && reasons.includes('NOT_IN_WORCA');

  const act = async (key: string, fn: () => Promise<System | null>) => {
    const next = await run(key, fn);
    if (next) patchSystem(qc, next);
  };

  return (
    <li
      className="flex flex-col gap-3 rounded-lg border border-border bg-bg-control p-3"
      data-testid="system"
      data-system={system.name}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="truncate text-heading text-fg">{system.name}</h3>
            {system.fullName && system.htmlUrl && (
              <button
                type="button"
                onClick={() => void api.invoke('app.openExternal', { url: system.htmlUrl ?? '' })}
                aria-label={t('settings.systems.openOnGitHub', { name: system.fullName })}
                className="inline-flex items-center gap-1 rounded-sm text-caption text-fg-secondary hover:text-fg"
              >
                {system.fullName}
                <ExternalIcon size="sm" />
              </button>
            )}
            {system.private !== null && (
              <Badge>{t(system.private ? 'settings.systems.private' : 'settings.systems.public')}</Badge>
            )}
            {system.forkOf && <Badge>{t('settings.systems.forkOf', { parent: system.forkOf })}</Badge>}
          </div>
          {system.localPath && (
            <p className="flex flex-wrap items-center gap-x-2 text-caption text-fg-muted">
              <span className="break-all font-mono text-mono">{system.localPath}</span>
              {!system.clonedByPpm && <span>{t('settings.systems.reused')}</span>}
              {system.worcaProjectName && (
                <span>{t('settings.systems.worcaProject', { name: system.worcaProjectName })}</span>
              )}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {cloning ? (
            <Button
              size="sm"
              onClick={() => void act('cancel', () => call(api, 'systems.cancelClone', { id: system.id }))}
            >
              {t('settings.systems.cancelClone')}
            </Button>
          ) : !cloned ? (
            <>
              <Button
                size="sm"
                loading={busy === 'clone'}
                onClick={() => void act('clone', () => call(api, 'systems.clone', { id: system.id }))}
              >
                {t('settings.systems.clone')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                loading={busy === 'folder'}
                onClick={() => void act('folder', () => call(api, 'systems.useFolder', { id: system.id, path: null }))}
              >
                {t('settings.systems.useFolder')}
              </Button>
            </>
          ) : (
            canRegister && (
              <Button
                size="sm"
                loading={busy === 'register'}
                onClick={() => void act('register', () => call(api, 'systems.register', { id: system.id }))}
              >
                {t('settings.systems.register')}
              </Button>
            )
          )}
          <Button
            size="sm"
            variant="danger"
            loading={busy === 'remove'}
            onClick={async () => {
              const r = await run('remove', () => call(api, 'systems.remove', { id: system.id }));
              if (!r) return;
              qc.setQueryData<System[]>(keys.systems(system.spaceId), (list) =>
                list?.filter((s) => s.id !== system.id),
              );
              toast({
                title: t('settings.systems.removed', { name: system.name }),
                description: t('settings.systems.removedBody'),
              });
            }}
          >
            {t('settings.systems.remove')}
          </Button>
        </div>
      </div>
      {cloning && <CloneProgressBar system={system} />}
      {system.clone.state === 'error' && system.clone.error && (
        <p role="alert" className="text-body text-danger">
          {t('settings.systems.cloneFailed', { message: system.clone.error })}
        </p>
      )}
      <HealthLine system={system} />
    </li>
  );
}

function RepoPicker({ spaceId, systems }: { spaceId: string; systems: System[] }) {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const status = useGitHubStatus();
  const list = useRepoList();
  const refresh = useRefreshRepos();
  const { busy, run } = useAction();
  const searchId = useId();
  const [query, setQuery] = useState('');
  const [owner, setOwner] = useState(ALL);
  const [showArchived, setShowArchived] = useState(false);
  const autoRefreshed = useRef(false);

  const connected = status.data?.connected ?? false;
  // First visit: nothing cached yet, so load the list once.
  useEffect(() => {
    if (!connected || autoRefreshed.current || !list.data || list.data.fetchedAt !== null) return;
    autoRefreshed.current = true;
    refresh.mutate();
  }, [connected, list.data, refresh]);

  const repos = list.data?.repos ?? [];
  const owners = useMemo(() => [...new Set(repos.map((r) => r.owner))].sort(), [repos]);
  const added = new Set(systems.map((s) => s.githubRepoId));
  const q = query.trim().toLowerCase();
  const shown = repos.filter(
    (r) =>
      (showArchived || !r.archived) &&
      (owner === ALL || r.owner === owner) &&
      (!q || r.fullName.toLowerCase().includes(q)),
  );
  const fetchedAt = refresh.data?.fetchedAt ?? list.data?.fetchedAt ?? null;

  const add = async (repo: GitHubRepo) => {
    const system = await run(`add-${repo.id}`, () => call(api, 'systems.add', { spaceId, githubRepoId: repo.id }));
    if (system) patchSystem(qc, system);
  };

  return (
    <section className={card} data-testid="repo-picker">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-heading text-fg">{t('settings.systems.add.title')}</h2>
        <div className="flex items-center gap-3">
          <span className="text-caption text-fg-muted" data-testid="repos-fetched">
            {refresh.data?.notModified
              ? t('settings.systems.add.notModified')
              : fetchedAt
                ? t('settings.systems.add.fetchedAt', { time: relativeTime(fetchedAt, i18n.language) })
                : t('settings.systems.add.never')}
          </span>
          <Button
            size="sm"
            icon={<RefreshIcon size="sm" />}
            loading={refresh.isPending}
            disabled={!connected}
            onClick={() => refresh.mutate()}
          >
            {t('settings.systems.add.refresh')}
          </Button>
        </div>
      </div>

      {!connected && status.data && (
        <p className="mt-3 text-body text-fg-secondary">
          {t('settings.systems.add.connectFirst')}{' '}
          <a href={href('/settings/github')} className="text-accent underline-offset-2 hover:underline">
            {t('settings.nav.github')}
          </a>
        </p>
      )}
      {refresh.error && (
        <p role="alert" className="mt-3 text-body text-danger">
          {settingsErrorText(t, refresh.error, i18n.language)}
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1">
          <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-fg-muted">
            <SearchIcon size="sm" />
          </span>
          <label htmlFor={searchId} className="sr-only">
            {t('settings.systems.add.search')}
          </label>
          <TextInput
            id={searchId}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('settings.systems.add.search')}
            className="pl-8"
          />
        </div>
        <FilterSelect
          label={t('settings.systems.add.owner')}
          value={owner}
          onValueChange={setOwner}
          options={[
            { value: ALL, label: t('settings.systems.add.allOwners') },
            ...owners.map((o) => ({ value: o, label: o })),
          ]}
        />
        <Button
          className={cx(showArchived && 'border-accent bg-bg-nav-active text-fg-nav-active')}
          aria-pressed={showArchived}
          onClick={() => setShowArchived((v) => !v)}
        >
          {t('settings.systems.add.showArchived')}
        </Button>
      </div>

      <p className="mt-3 text-caption text-fg-muted tabular-nums">
        {t('settings.systems.add.count', { shown: shown.length, total: repos.length })}
      </p>

      {fetchedAt === null && repos.length === 0 ? (
        <p className="mt-2 text-body text-fg-muted">{t('settings.systems.add.loadHint')}</p>
      ) : shown.length === 0 ? (
        <p className="mt-2 text-body text-fg-muted">{t('settings.systems.add.noMatch')}</p>
      ) : (
        <ul className="mt-2 flex max-h-96 flex-col overflow-y-auto" data-testid="repos">
          {shown.map((r) => (
            <li
              key={r.id}
              data-repo={r.fullName}
              className="flex min-h-11 items-center gap-3 border-b border-border py-2 last:border-b-0"
            >
              <span className="min-w-0 flex-1 truncate text-body text-fg">{r.fullName}</span>
              <span className="flex shrink-0 items-center gap-1.5">
                {r.private && <Badge>{t('settings.systems.private')}</Badge>}
                {r.fork && <Badge>{t('settings.systems.add.fork')}</Badge>}
                {!r.canPush && <Badge>{t('settings.systems.add.readOnly')}</Badge>}
                {r.archived && <Badge>{t('settings.systems.add.archived')}</Badge>}
              </span>
              <span className="w-20 shrink-0 text-right text-caption text-fg-muted">
                {r.pushedAt ? relativeTime(r.pushedAt, i18n.language) : ''}
              </span>
              {added.has(r.id) ? (
                <span className="min-w-16 shrink-0 px-2.5 text-center text-caption text-fg-secondary">
                  {t('settings.systems.add.added')}
                </span>
              ) : (
                <Button
                  size="sm"
                  className="min-w-16"
                  disabled={r.archived}
                  loading={busy === `add-${r.id}`}
                  aria-label={t('settings.systems.add.addRepo', { name: r.fullName })}
                  onClick={() => void add(r)}
                >
                  {t('settings.systems.add.add')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function SystemsPage() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const { space } = useSpace();
  const systems = useSystems(space?.id ?? null);
  const { busy, run } = useAction();

  const checkHealth = async (spaceId: string) => {
    const checked = await run('health', () => call(api, 'systems.health', { spaceId }));
    if (checked) qc.setQueryData(keys.systems(spaceId), checked);
  };

  // Opening the page checks health again.
  const spaceId = space?.id ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per space, not on every render of checkHealth
  useEffect(() => {
    if (spaceId) void checkHealth(spaceId);
  }, [spaceId]);

  if (!space) return null;
  const list = systems.data ?? [];

  return (
    <>
      <section className={card} data-testid="systems">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-heading text-fg">{t('settings.systems.title', { space: space.name })}</h2>
            <p className="text-body text-fg-secondary">{t('settings.systems.intro')}</p>
          </div>
          <Button loading={busy === 'health'} onClick={() => void checkHealth(space.id)}>
            {t('settings.systems.checkHealth')}
          </Button>
        </div>
        <div className="mt-4">
          <ReposRoot />
        </div>
        {systems.error && (
          <p role="alert" className="mt-3 text-body text-danger">
            {settingsErrorText(t, systems.error)}
          </p>
        )}
        {list.length === 0 ? (
          <p className="mt-4 text-body text-fg-muted">{t('settings.systems.empty')}</p>
        ) : (
          <ul className="mt-4 flex flex-col gap-2">
            {list.map((s) => (
              <SystemRow key={s.id} system={s} />
            ))}
          </ul>
        )}
      </section>
      <RepoPicker spaceId={space.id} systems={list} />
    </>
  );
}
