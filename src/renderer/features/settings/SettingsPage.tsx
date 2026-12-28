import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AppInfo, ToolStatus, ToolsReport } from '../../../shared/api';
import { useApi, usePreferences } from '../../app/preferences';
import { href, type SettingsId } from '../../app/router';
import { Button, cx, Segmented } from '../../components/ui';
import { GitHubConnect } from './GitHubConnect';
import { SystemsPage } from './SystemsPage';
import { WorcaSettings } from './WorcaSettings';

/** Dot colour per tool status; the label next to it carries the meaning. */
const STATUS_DOT: Record<ToolStatus['status'], string> = {
  ok: 'bg-success',
  missing: 'bg-fg-muted',
  'too-old': 'bg-badge-attention',
  error: 'bg-danger',
};

const card = 'rounded-lg border border-border bg-bg-column p-5';
const th = 'py-2 pr-4 text-left text-caption font-semibold text-fg-muted';
const td = 'py-2 pr-4 align-top text-body text-fg';

function About({ info }: { info: AppInfo }) {
  const { t } = useTranslation();
  const rows: [string, string][] = [
    ['settings.about.version', info.version],
    ['settings.about.runtime', info.runtime],
    ['settings.about.electron', info.versions.electron],
    ['settings.about.node', info.versions.node],
    ['settings.about.platform', `${info.platform} ${info.arch}`],
    ['settings.about.userData', info.paths.userData],
    ['settings.about.db', info.paths.db],
    ['settings.about.logs', info.paths.logs],
  ];
  return (
    <section className={card} data-testid="about">
      <h2 className="text-heading text-fg">{t('settings.about.title')}</h2>
      <dl className="mt-3 grid grid-cols-[12rem_1fr] gap-x-4 gap-y-1.5 text-body">
        {rows.map(([key, value]) => (
          <div key={key} className="contents">
            <dt className="text-fg-secondary">{t(key)}</dt>
            <dd className="break-all font-mono text-mono text-fg">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Tools() {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const [report, setReport] = useState<ToolsReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const check = useCallback(async () => {
    setBusy(true);
    const r = await api.invoke('tools.check', null);
    setBusy(false);
    if (r.ok) {
      setReport(r.value);
      setError(null);
    } else setError(r.error.message);
  }, [api]);

  useEffect(() => {
    void check();
  }, [check]);

  const nodeMin = report?.tools.find((x) => x.name === 'node')?.minVersion ?? '22.19.0';

  return (
    <section className={card} data-testid="tools">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-heading text-fg">{t('settings.tools.title')}</h2>
          <p className="text-body text-fg-secondary">{t('settings.tools.intro')}</p>
        </div>
        <Button
          onClick={() => void check()}
          loading={busy}
          aria-label={busy ? t('settings.tools.checking') : undefined}
        >
          {t('settings.tools.recheck')}
        </Button>
      </div>

      {error && <p className="mt-3 text-body text-danger">{t('settings.loadFailed', { message: error })}</p>}

      {report && !report.worcaCanRun && (
        <p
          role="alert"
          className="mt-3 rounded-md border border-group-agent-border bg-group-agent-bg p-3 text-body text-fg"
        >
          {t('settings.tools.worcaCannotRun', { min: nodeMin })}
        </p>
      )}

      {report && (
        <>
          <table className="mt-4 w-full">
            <thead>
              <tr>
                <th className={th}>{t('settings.tools.tool')}</th>
                <th className={th}>{t('settings.tools.status')}</th>
                <th className={th}>{t('settings.tools.version')}</th>
                <th className={th}>{t('settings.tools.path')}</th>
              </tr>
            </thead>
            <tbody>
              {report.tools.map((tool) => (
                <tr key={tool.name} data-tool={tool.name} className="border-t border-border">
                  <td className={`${td} font-mono`}>{tool.name}</td>
                  <td className={td}>
                    <span
                      data-status={tool.status}
                      title={tool.message ?? undefined}
                      className="inline-flex items-center gap-2 text-label text-fg-secondary"
                    >
                      <span aria-hidden="true" className={`size-2 rounded-full ${STATUS_DOT[tool.status]}`} />
                      {t(`settings.tools.statuses.${tool.status}`)}
                    </span>
                  </td>
                  <td className={`${td} font-mono`}>{tool.version ?? '—'}</td>
                  <td className={`${td} break-all font-mono text-mono`}>{tool.path ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-caption text-fg-muted">
            {t('settings.tools.checkedAt', { time: new Date(report.checkedAt).toLocaleTimeString(i18n.language) })}
          </p>
        </>
      )}
    </section>
  );
}

function Appearance() {
  const { t } = useTranslation();
  const { themePreference, setThemePreference } = usePreferences();
  return (
    <section className={card} data-testid="appearance">
      <h2 className="text-heading text-fg">{t('settings.appearance.title')}</h2>
      <div className="mt-3 flex items-center gap-4">
        <span className="w-48 text-body text-fg-secondary">{t('settings.appearance.theme')}</span>
        <Segmented
          label={t('settings.appearance.theme')}
          value={themePreference}
          onValueChange={setThemePreference}
          options={[
            { value: 'system', label: t('settings.appearance.system') },
            { value: 'dark', label: t('settings.appearance.dark') },
            { value: 'light', label: t('settings.appearance.light') },
          ]}
        />
      </div>
    </section>
  );
}

function General() {
  const api = useApi();
  const [info, setInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    void api.invoke('app.getInfo', null).then((r) => r.ok && setInfo(r.value));
  }, [api]);

  return (
    <>
      <Appearance />
      <Tools />
      {info && <About info={info} />}
    </>
  );
}

const TAB = 'inline-flex h-7 items-center rounded-sm px-2.5 text-label transition-colors duration-150 ease-standard';

const TABS: { id: SettingsId; path: string; labelKey: string }[] = [
  { id: 'settings', path: '/settings', labelKey: 'settings.nav.general' },
  { id: 'settingsGitHub', path: '/settings/github', labelKey: 'settings.nav.github' },
  { id: 'settingsSystems', path: '/settings/systems', labelKey: 'settings.nav.systems' },
  { id: 'settingsWorca', path: '/settings/worca', labelKey: 'settings.nav.worca' },
];

/** General | GitHub | Systems | worca, as links (each is its own page), like the board's sub-tabs. */
function SettingsTabs({ current }: { current: SettingsId }) {
  const { t } = useTranslation();
  return (
    <nav aria-label={t('settings.nav.label')} className="flex items-center gap-1">
      {TABS.map((tab) => (
        <a
          key={tab.id}
          href={href(tab.path)}
          aria-current={current === tab.id ? 'page' : undefined}
          className={cx(
            TAB,
            current === tab.id
              ? 'bg-bg-nav-active text-fg-nav-active'
              : 'text-fg-secondary hover:bg-bg-control-hover hover:text-fg',
          )}
        >
          {t(tab.labelKey)}
        </a>
      ))}
    </nav>
  );
}

export function SettingsPage({ id }: { id: SettingsId }) {
  const { t } = useTranslation();
  return (
    <section className="mx-auto flex max-w-5xl flex-col gap-6 p-8">
      <div className="flex flex-col gap-3">
        <h1 className="text-title text-fg">{t('settings.title')}</h1>
        <SettingsTabs current={id} />
      </div>
      {id === 'settings' && <General />}
      {id === 'settingsGitHub' && <GitHubConnect />}
      {id === 'settingsSystems' && <SystemsPage />}
      {id === 'settingsWorca' && <WorcaSettings />}
    </section>
  );
}
