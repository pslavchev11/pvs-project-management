import type { Node, NodeProps } from '@xyflow/react';
import { useTranslation } from 'react-i18next';
import type { AreaLayout } from '../../../shared/workflow/layout';
import { AgentIcon, cx, PersonIcon } from '../../components/ui';

export type AreaNodeType = Node<{ area: AreaLayout }, 'area'>;

/** The dashed area around the steps one route goes through. */
export function AreaNode({ data: { area } }: NodeProps<AreaNodeType>) {
  const { t } = useTranslation();
  const Icon = area.route === 'agent' ? AgentIcon : PersonIcon;
  return (
    <div
      data-area={area.route}
      className={cx(
        'size-full rounded-lg border border-dashed px-3 pt-2',
        area.route === 'agent'
          ? 'border-group-agent-border bg-group-agent-bg'
          : 'border-group-person-border bg-group-person-bg',
      )}
    >
      <p className="flex items-center gap-1.5 text-caption text-fg-secondary">
        <Icon size="sm" />
        {t(`workflow.areas.${area.route}`)}
      </p>
    </div>
  );
}
