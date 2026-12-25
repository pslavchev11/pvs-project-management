/** Settings › worca: the server the agents run on, how many run at once, and what happens around a run. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MAX_CONCURRENT_LIMIT,
  readMaxConcurrent,
  SETTING_DELETE_BRANCH,
  SETTING_KEEP_WORCA,
  SETTING_MAX_CONCURRENT,
  SETTING_MOCK_MODE,
} from '../../../shared/agents';
import type { SettingEntry, WorcaStatus } from '../../../shared/api';
import { useApi } from '../../app/preferences';
import { Button, Checkbox, Field, SelectInput } from '../../components/ui';
import { useAgentCall, useWorcaStatus } from '../../data/agents';
import { call } from '../../data/queries';
import { Command } from './GitHubConnect';

const card = 'rounded-lg border border-border bg-bg-column p-5';

const DOT: Record<WorcaStatus['state'], string> = {
  online: 'bg-success',
  starting: 'bg-badge-attention',
  offline: 'bg-fg-muted',
};

function useSetting(key: string) {
  const api = useApi();
  const qc = useQueryClient();
  const queryKey = ['setting', key];
  const { data } = useQuery({ queryKey, queryFn: () => call(api, 'settings.get', { key }) });
  const { send } = useAgentCall(null);
  return {
    loaded: data !== undefined,
    value: data?.found ? data.value : undefined,
    async set(value: SettingEntry['value']) {
      const saved = await send('settings.set', { key, value });
      if (saved) qc.setQueryData(queryKey, { key, found: true, value: saved.value });
    },
  };
}

function Toggle({
  setting,
  fallback,
  label,
  hint,
}: {
  setting: string;
  fallback: boolean;
  label: string;
  hint: string;
}) {
  const id = useId();
  const { loaded, value, set } = useSetting(setting);
  return (
    <div className="flex flex-col gap-1">
      <Checkbox
        id={id}
        checked={typeof value === 'boolean' ? value : fallback}
        disabled={!loaded}
        onCheckedChange={(on) => void set(on)}
        label={label}
      />
      <p className="pl-6 text-caption text-pretty text-fg-muted">{hint}</p>
    </div>
  );
}

function Server() {
  const { t } = useTranslation();
  const { data: worca } = useWorcaStatus();
  const { busy, send } = useAgentCall(null);
  const [doctor, setDoctor] = useState<{ ok: boolean; output: string } | null>(null);
  if (!worca) return null;

  const rows: [string, string | null][] = [
    ['settings.worca.version', worca.version],
    ['settings.worca.port', worca.port === null ? null : String(worca.port)],
    ['settings.worca.home', worca.home],
  ];
  const check = async () => {
    setDoctor(await send('worca.doctor', null));
  };
  return (
    <section className={card} data-testid="worca-server">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-heading text-fg">{t('settings.worca.title')}</h2>
          <p className="max-w-prose text-body text-pretty text-fg-secondary">{t('settings.worca.intro')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {worca.state !== 'online' && (
            <Button
              variant="primary"
              loading={busy === 'worca.start' || worca.state === 'starting'}
              onClick={() => void send('worca.start', null)}
            >
              {t('settings.worca.start')}
            </Button>
          )}
          <Button loading={busy === 'worca.doctor'} onClick={() => void check()}>
            {t('settings.worca.doctor')}
          </Button>
        </div>
      </div>

      <p className="mt-3 flex items-center gap-2 text-body text-fg" role="status" data-state={worca.state}>
        <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${DOT[worca.state]}`} />
        {t(
          worca.state === 'online' && worca.origin
            ? `settings.worca.origin.${worca.origin}`
            : `settings.worca.states.${worca.state}`,
        )}
      </p>
      {worca.problem && (
        <div className="mt-2 flex flex-col gap-1.5 text-body text-danger" role="alert">
          <p>{t(`settings.worca.problems.${worca.problem}`, { supported: worca.supported })}</p>
          {worca.problem === 'NOT_INSTALLED' && (
            <p>
              <Command>npm install -g @worca/app</Command>
            </p>
          )}
          {worca.problem === 'START_FAILED' && worca.message && (
            <p className="font-mono text-mono whitespace-pre-wrap text-fg-secondary [overflow-wrap:anywhere]">
              {worca.message}
            </p>
          )}
        </div>
      )}
      {worca.support === 'untested' && (
        <p className="mt-2 text-body text-fg-secondary">
          {t('worcaBanner.untested', { version: worca.version, supported: worca.supported })}
        </p>
      )}
      <dl className="mt-3 grid grid-cols-[12rem_1fr] gap-x-4 gap-y-1.5 text-body">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-fg-secondary">{t(label)}</dt>
            <dd className="break-all font-mono text-mono text-fg">{value ?? '—'}</dd>
          </div>
        ))}
      </dl>
      {doctor && (
        <div className="mt-3" data-testid="worca-doctor">
          <p className="text-body text-fg">{t(doctor.ok ? 'settings.worca.doctorOk' : 'settings.worca.doctorBad')}</p>
          <pre className="mt-1.5 max-h-60 overflow-auto rounded-md bg-bg-control px-3 py-2 font-mono text-mono whitespace-pre-wrap text-fg-secondary">
            {doctor.output}
          </pre>
        </div>
      )}
    </section>
  );
}

function Agents() {
  const { t } = useTranslation();
  const id = useId();
  const { value, set } = useSetting(SETTING_MAX_CONCURRENT);
  return (
    <section className={card} data-testid="worca-agents">
      <h2 className="text-heading text-fg">{t('settings.worca.agents')}</h2>
      <div className="mt-3 flex flex-col gap-4">
        <Field
          label={t('settings.worca.maxConcurrent')}
          htmlFor={id}
          hint={t('settings.worca.maxConcurrentHint')}
          hintId={`${id}-hint`}
        >
          <div className="w-24">
            <SelectInput
              id={id}
              aria-describedby={`${id}-hint`}
              value={String(readMaxConcurrent(value))}
              onValueChange={(v) => void set(Number(v))}
              options={Array.from({ length: MAX_CONCURRENT_LIMIT }, (_, i) => ({
                value: String(i + 1),
                label: String(i + 1),
              }))}
            />
          </div>
        </Field>
        <Toggle
          setting={SETTING_DELETE_BRANCH}
          fallback={false}
          label={t('settings.worca.deleteBranch')}
          hint={t('settings.worca.deleteBranchHint')}
        />
        <Toggle
          setting={SETTING_KEEP_WORCA}
          fallback={true}
          label={t('settings.worca.keepRunning')}
          hint={t('settings.worca.keepRunningHint')}
        />
        <Toggle
          setting={SETTING_MOCK_MODE}
          fallback={false}
          label={t('settings.worca.mockMode')}
          hint={t('settings.worca.mockModeHint')}
        />
      </div>
    </section>
  );
}

export function WorcaSettings() {
  return (
    <>
      <Server />
      <Agents />
    </>
  );
}
