import { useTranslation } from 'react-i18next';
import { isActiveState } from '../../../shared/agents';
import { href } from '../../app/router';
import { Button } from '../../components/ui';
import { useAgentCall, useAgentStatus, useWorcaStatus } from '../../data/agents';
import { useSpace } from '../../data/space';

/**
 * A line under the top bar when worca keeps the agents from working: it is offline while runs wait for it, or its
 * version is one PPM was not checked against. No ticket moves because of it.
 */
export function WorcaBanner() {
  const { t } = useTranslation();
  const { space } = useSpace();
  const { data: worca } = useWorcaStatus();
  const runs = useAgentStatus(space?.id ?? null);
  const { busy, send } = useAgentCall(null);
  if (!worca) return null;
  const waiting = [...runs.values()].some((r) => isActiveState(r.state));
  const version = { version: worca.version ?? '?', supported: worca.supported };

  let text: string;
  let start = false;
  if (worca.support === 'unsupported') text = t('worcaBanner.unsupported', version);
  else if (worca.state !== 'online' && waiting) {
    text = t(worca.state === 'starting' ? 'worcaBanner.starting' : 'worcaBanner.offline');
    start = worca.state === 'offline';
  } else if (worca.support === 'untested') text = t('worcaBanner.untested', version);
  else return null;

  return (
    <div
      role="status"
      data-testid="worca-banner"
      className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-border bg-bg-banner px-4 py-1.5 text-caption text-fg"
    >
      <span className="text-pretty">{text}</span>
      {start && (
        <Button size="sm" loading={busy === 'worca.start'} onClick={() => void send('worca.start', null)}>
          {t('worcaBanner.start')}
        </Button>
      )}
      <a href={href('/settings/worca')} className="text-accent underline-offset-2 hover:underline">
        {t('worcaBanner.settings')}
      </a>
    </div>
  );
}
