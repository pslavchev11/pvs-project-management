/**
 * Settings › GitHub: who PPM is signed in as and where the token comes from. With the GitHub CLI signed in this
 * needs nothing from you; otherwise it shows the command to run, or takes a personal access token. The token itself
 * never reaches this page: main answers only with its source, login and scopes.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { GitHubStatus } from '../../../shared/api';
import { useApi } from '../../app/preferences';
import { Badge, Button, Field, TextInput, useToast } from '../../components/ui';
import { ApiError, call } from '../../data/queries';
import { githubKeys, useGitHubStatus } from '../../data/systems';
import { settingsErrorText } from './errors';

const card = 'rounded-lg border border-border bg-bg-column p-5';

/** A command to type in a terminal, selectable in one click. */
export function Command({ children }: { children: string }) {
  return (
    <code className="inline-block select-all rounded-sm bg-bg-control px-1.5 py-0.5 font-mono text-mono text-fg">
      {children}
    </code>
  );
}

function Dot({ ok }: { ok: boolean }) {
  return <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${ok ? 'bg-success' : 'bg-danger'}`} />;
}

function GhCliLine({ gh }: { gh: GitHubStatus['gh'] }) {
  const { t } = useTranslation();
  if (gh.ok) {
    return (
      <p className="flex items-center gap-2 text-body text-fg-secondary" data-testid="gh-cli" data-ok="true">
        <Dot ok />
        {t('settings.github.ghCli.ok')}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1.5 text-body text-fg-secondary" data-testid="gh-cli" data-ok="false">
      <p className="flex items-center gap-2">
        <Dot ok={false} />
        {t(gh.missing ? 'settings.github.ghCli.missing' : 'settings.github.ghCli.signedOut')}
      </p>
      {!gh.missing && (
        <p className="pl-4">
          <Command>gh auth login</Command>
        </p>
      )}
    </div>
  );
}

function PatForm({ status }: { status: GitHubStatus }) {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const id = useId();
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      const next = await call(api, 'github.setPat', { token });
      qc.setQueryData(githubKeys.status, next);
      setToken('');
      setError(null);
      toast({ title: t('settings.github.pat.saved') });
    } catch (e) {
      const code = e instanceof ApiError ? (e.error.details as { code?: string } | null)?.code : undefined;
      setError(
        code
          ? t(`settings.github.pat.errors.${code}`, { defaultValue: settingsErrorText(t, e) })
          : settingsErrorText(t, e),
      );
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      qc.setQueryData(githubKeys.status, await call(api, 'github.clearPat', null));
      toast({ title: t('settings.github.pat.removed') });
    } catch (e) {
      setError(settingsErrorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 border-t border-border pt-4">
      <h3 className="text-label font-semibold text-fg">{t('settings.github.pat.title')}</h3>
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (token.trim()) void save();
        }}
      >
        <Field
          label={t('settings.github.pat.label')}
          htmlFor={`${id}-pat`}
          hint={t('settings.github.pat.hint')}
          hintId={`${id}-pat-hint`}
          className="flex-1"
        >
          <TextInput
            id={`${id}-pat`}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={token}
            onChange={(e) => setToken(e.target.value)}
            aria-describedby={`${id}-pat-hint`}
            aria-invalid={error ? true : undefined}
            placeholder="ghp_…"
          />
        </Field>
        <Button type="submit" loading={busy} disabled={!token.trim()} className="mb-6">
          {t('settings.github.pat.save')}
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-body text-danger">
          {error}
        </p>
      )}
      {status.patStored && (
        <div>
          <Button variant="danger" size="sm" onClick={() => void remove()} loading={busy}>
            {t('settings.github.pat.remove')}
          </Button>
        </div>
      )}
    </div>
  );
}

function Problem({ status }: { status: GitHubStatus }) {
  const { t, i18n } = useTranslation();
  if (status.problem === 'RATE_LIMITED') {
    const time = status.resetAt
      ? new Date(status.resetAt).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' })
      : '?';
    return <p className="text-body text-fg">{t('settings.github.problem.RATE_LIMITED', { time })}</p>;
  }
  if (status.problem === 'UNREACHABLE') {
    return (
      <p className="text-body text-fg">{t('settings.github.problem.UNREACHABLE', { message: status.message ?? '' })}</p>
    );
  }
  return (
    <div className="flex flex-col gap-1.5 text-body text-fg-secondary">
      <p>
        {t(
          status.problem === 'TOKEN_REJECTED' ? 'settings.github.problem.TOKEN_REJECTED' : 'settings.github.signInHint',
        )}
      </p>
      <p>
        <Command>gh auth login</Command>
      </p>
    </div>
  );
}

export function GitHubConnect() {
  const { t } = useTranslation();
  const status = useGitHubStatus();
  const s = status.data;

  return (
    <section className={card} data-testid="github">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-heading text-fg">{t('settings.github.title')}</h2>
          <p className="text-body text-fg-secondary">{t('settings.github.intro')}</p>
        </div>
        <Button
          onClick={() => void status.refetch()}
          loading={status.isFetching}
          aria-label={status.isFetching ? t('settings.github.checking') : undefined}
        >
          {t('settings.github.checkAgain')}
        </Button>
      </div>

      {status.error && (
        <p role="alert" className="mt-3 text-body text-danger">
          {settingsErrorText(t, status.error)}
        </p>
      )}

      {s && (
        <div className="mt-4 flex flex-col gap-4">
          {s.connected ? (
            <div className="flex flex-col gap-1.5" data-testid="github-account">
              <p className="flex flex-wrap items-center gap-2 text-body text-fg">
                <Dot ok />
                <span>{t('settings.github.signedInAs', { login: s.login ?? '?' })}</span>
                <Badge data-testid="token-source">
                  {t(s.source === 'pat' ? 'settings.github.source.pat' : 'settings.github.source.gh')}
                </Badge>
              </p>
              <p className="pl-4 text-caption text-fg-muted">
                {s.scopes.length > 0
                  ? t('settings.github.scopes', { scopes: s.scopes.join(', ') })
                  : t('settings.github.noScopes')}
              </p>
              {s.fineGrained && (
                <p className="pl-4 text-caption text-fg-secondary">{t('settings.github.fineGrained')}</p>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-2" data-testid="github-account">
              <p className="flex items-center gap-2 text-body text-fg">
                <Dot ok={false} />
                {t('settings.github.notConnected')}
              </p>
              <Problem status={s} />
            </div>
          )}

          <GhCliLine gh={s.gh} />

          <p className="text-caption text-fg-muted">{t('settings.github.personalOnly')}</p>

          {(s.source !== 'gh' || s.patStored) && <PatForm status={s} />}
        </div>
      )}
    </section>
  );
}
