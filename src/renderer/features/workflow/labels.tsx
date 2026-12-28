/** Names for boxes, roles and conditions, shared by the diagram, the details and the table. */
import type { TFunction } from 'i18next';
import type { WorkflowEdge } from '../../../shared/workflow/graph';
import { type NodeId, WORKFLOW_LAYOUT } from '../../../shared/workflow/layout';
import type { Role } from '../../../shared/workflow/statuses';
import { AgentIcon, cx, GitHubIcon } from '../../components/ui';

const ROLE_KEY: Record<Role, string> = { R: 'requester', A: 'approver', O: 'owner' };

export const roleName = (t: TFunction, role: Role) => t(`workflow.role.long.${ROLE_KEY[role]}`);

/** "Ready (Agent)": Ready and In progress have one box per route. */
export function boxName(t: TFunction, id: NodeId): string {
  const node = WORKFLOW_LAYOUT.nodes.find((n) => n.id === id);
  if (!node) return id;
  const status = t(`status.${node.status}`);
  return node.route ? `${status} (${t(`ticket.routes.${node.route}`)})` : status;
}

export const moveName = (t: TFunction, edge: WorkflowEdge) => t(`workflow.moves.${edge.action}.label`);

export const whoText = (t: TFunction, edge: WorkflowEdge): string =>
  edge.actor === 'human' ? edge.roles.map((r) => roleName(t, r)).join(', ') : t(`workflow.who.${edge.actor}`);

/** "A question for the requester", "Only when a pull request is open". */
export const needsTexts = (t: TFunction, edge: WorkflowEdge): string[] => [
  ...edge.requires.map((r) => t(`workflow.requires.${r}`)),
  ...edge.guards.map((g) => `${t('workflow.details.condition')} ${t(`workflow.conditions.${g}`)}`),
];

/** A role as one letter. The letters are per language and differ within each (strings.test.ts). */
export function RoleBadge({ role, t }: { role: Role; t: TFunction }) {
  return (
    <span
      title={roleName(t, role)}
      className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-sm bg-bg-nav-active px-1 text-caption leading-none font-semibold text-fg-nav-active"
    >
      {t(`workflow.role.short.${ROLE_KEY[role]}`)}
    </span>
  );
}

/** Who makes the move, as badges: role letters, the robot, or GitHub. The control around it carries the words. */
export function WhoBadges({ edge, t, className }: { edge: WorkflowEdge; t: TFunction; className?: string }) {
  return (
    <span aria-hidden="true" className={cx('inline-flex shrink-0 items-center gap-0.5 text-fg-secondary', className)}>
      {edge.actor === 'agent' && <AgentIcon size="sm" />}
      {edge.actor === 'system' && <GitHubIcon size="sm" />}
      {edge.roles.map((r) => (
        <RoleBadge key={r} role={r} t={t} />
      ))}
    </span>
  );
}
