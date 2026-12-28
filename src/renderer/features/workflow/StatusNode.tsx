import { Handle, type Node, type NodeProps, Position } from '@xyflow/react';
import { type ReactNode, useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { WorkflowNode } from '../../../shared/workflow/graph';
import type { Status } from '../../../shared/workflow/statuses';
import { navigate } from '../../app/router';
import {
  cx,
  EyeIcon,
  FlagIcon,
  HelpIcon,
  InboxIcon,
  ListIcon,
  ProgressIcon,
  QuestionIcon,
  RejectIcon,
  SuccessIcon,
  Tooltip,
} from '../../components/ui';
import type { Level } from './emphasis';
import { boxName } from './labels';
import { useRevealOnFocus } from './useRevealOnFocus';

type StatusIcon = (p: { size?: 'sm' | 'md'; className?: string }) => ReactNode;

/** Status colours are for the icon only; the label is always fg (DESIGN.md, The Dot Not Text Rule). */
const LOOK: Record<Status, [StatusIcon, string]> = {
  submitted: [InboxIcon, 'text-status-submitted'],
  needs_info: [QuestionIcon, 'text-status-needs-info'],
  backlog: [ListIcon, 'text-status-backlog'],
  ready: [FlagIcon, 'text-status-ready'],
  in_progress: [ProgressIcon, 'text-status-in-progress'],
  needs_human: [HelpIcon, 'text-status-needs-human'],
  in_review: [EyeIcon, 'text-status-in-review'],
  done: [SuccessIcon, 'text-status-done'],
  rejected: [RejectIcon, 'text-fg-muted'],
};

export type StatusNodeType = Node<{ box: WorkflowNode; count: number | null; level: Level }, 'status'>;

/** One step: what it is called, what it means, and how many tickets are there now. Opens those tickets. */
export function StatusNode({ data: { box, count, level } }: NodeProps<StatusNodeType>) {
  const { t } = useTranslation();
  const descriptionId = useId();
  const reveal = useRevealOnFocus({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  const [Icon, tint] = LOOK[box.status];
  const button = (
    <button
      type="button"
      data-box={box.id}
      data-level={level}
      aria-label={t('workflow.boxOpen', { name: boxName(t, box.id), count: count ?? '…' })}
      aria-describedby={descriptionId}
      onFocus={reveal}
      onClick={() =>
        navigate(
          '/tickets/all',
          new URLSearchParams({ status: box.status, ...(box.route ? { route: box.route } : {}) }),
        )
      }
      className={cx(
        // React Flow turns the mouse off on a node that cannot be dragged or selected.
        'nopan pointer-events-auto relative flex size-full cursor-pointer flex-col gap-1 rounded-lg border bg-bg-control p-2.5 text-left',
        'transition-[background-color,border-color,opacity] duration-150 ease-standard hover:bg-bg-control-hover',
        level === 'current' ? 'border-accent ring-1 ring-accent' : 'border-border-control',
        level === 'dim' && 'opacity-25 hover:opacity-100 focus-visible:opacity-100',
      )}
    >
      <span className="flex items-start gap-1.5 pr-3 text-heading leading-5 text-fg">
        <Icon size="sm" className={cx('mt-0.5', tint)} />
        <span className="min-w-0">{t(`status.${box.status}`)}</span>
      </span>
      <span id={descriptionId} className="text-label font-normal text-fg-secondary">
        {t(`workflow.boxes.${box.id}`)}
      </span>
      <span
        data-testid="box-count"
        className={cx(
          'absolute -top-2.5 -right-2.5 inline-flex h-6 min-w-6 items-center justify-center rounded-full border border-border-control bg-bg-raised px-1.5 text-label tabular-nums',
          count ? 'text-fg' : 'text-fg-muted',
        )}
      >
        {/* A new number fades in on its own; the badge around it stays put. */}
        <span key={count} className="animate-fade-in">
          {count ?? '…'}
        </span>
      </span>
    </button>
  );
  return (
    <>
      {box.status === 'done' || box.status === 'rejected' ? (
        <Tooltip content={t('workflow.allTime')}>{button}</Tooltip>
      ) : (
        button
      )}
      {/* React Flow draws no arrow between boxes without handles. Where an arrow really starts is up to layout.ts. */}
      <Handle type="source" position={Position.Top} isConnectable={false} className="invisible" />
      <Handle type="target" position={Position.Top} isConnectable={false} className="invisible" />
    </>
  );
}
