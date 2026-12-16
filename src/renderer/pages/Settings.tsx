import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AppInfo, ToolStatus, ToolsReport } from '../../shared/api';
import { useApi } from '../app/preferences';

const STATUS_STYLE: Record<ToolStatus['status'], string> = {
  ok: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  missing: 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
  'too-old': 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  error: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
};

const card = 'rounded-lg border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900';
const th = 'py-2 pr-4 text-left text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400';
const td = 'py-2 pr-4 align-top text-sm text-zinc-800 dark:text-zinc-200';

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
      <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-50">{t('settings.about.title')}</h2>
      <dl className="mt-3 grid grid-cols-[12rem_1fr] gap-x-4 gap-y-1.5 text-sm">
        {rows.map(([key, value]) => (
          <div key={key} className="contents">
            <dt className="text-zinc-500 dark:text-zinc-400">{t(key)}</dt>
            <dd className="break-all font-mono text-xs leading-5 text-zinc-800 dark:text-zinc-200">{value}</dd>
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
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-50">{t('settings.tools.title')}</h2>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">{t('settings.tools.intro')}</p>
        </div>
        <button
          type="button"
          onClick={() => void check()}
          disabled={busy}
          className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-60 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
        >
          {busy ? t('settings.tools.checking') : t('settings.tools.recheck')}
        </button>
      </div>

      {error && (
        <p className="mt-3 text-sm text-red-700 dark:text-red-400">{t('settings.loadFailed', { message: error })}</p>
      )}

      {report && !report.worcaCanRun && (
        <p
          role="alert"
          className="mt-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200"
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
                <tr key={tool.name} data-tool={tool.name} className="border-t border-zinc-100 dark:border-zinc-800">
                  <td className={`${td} font-mono`}>{tool.name}</td>
                  <td className={td}>
                    <span
                      data-status={tool.status}
                      title={tool.message ?? undefined}
                      className={`rounded px-1.5 py-0.5 text-xs font-medium ${STATUS_STYLE[tool.status]}`}
                    >
                      {t(`settings.tools.statuses.${tool.status}`)}
                    </span>
                  </td>
                  <td className={`${td} font-mono`}>{tool.version ?? '—'}</td>
                  <td className={`${td} break-all font-mono text-xs`}>{tool.path ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">
            {t('settings.tools.checkedAt', { time: new Date(report.checkedAt).toLocaleTimeString(i18n.language) })}
          </p>
        </>
      )}
    </section>
  );
}

export function Settings() {
  const { t } = useTranslation();
  const api = useApi();
  const [info, setInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    void api.invoke('app.getInfo', null).then((r) => r.ok && setInfo(r.value));
  }, [api]);

  return (
    <section className="mx-auto flex max-w-5xl flex-col gap-6 p-8">
      <h1 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-50">{t('settings.title')}</h1>
      <Tools />
      {info && <About info={info} />}
    </section>
  );
}
