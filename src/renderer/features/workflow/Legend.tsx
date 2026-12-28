import { useTranslation } from 'react-i18next';
import { ROLES } from '../../../shared/workflow/statuses';
import { AgentIcon, GitHubIcon } from '../../components/ui';
import { RoleBadge, roleName } from './labels';

/** What the badges on the arrows mean. */
export function Legend() {
  const { t } = useTranslation();
  const item = 'inline-flex items-center gap-1.5';
  return (
    <ul
      aria-label={t('workflow.legend')}
      className="m-0 flex list-none flex-wrap items-center gap-x-4 gap-y-1 p-0 text-caption text-fg-secondary"
    >
      {ROLES.map((r) => (
        <li key={r} className={item}>
          <RoleBadge role={r} t={t} />
          {roleName(t, r)}
        </li>
      ))}
      <li className={item}>
        <AgentIcon size="sm" />
        {t('workflow.who.agent')}
      </li>
      <li className={item}>
        <GitHubIcon size="sm" />
        {t('workflow.who.system')}
      </li>
    </ul>
  );
}
