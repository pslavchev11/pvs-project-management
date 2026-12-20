/** Names and icons for the ticket vocabulary, so every page says "Agent", "bug" and "You" the same way. */
import type { TFunction } from 'i18next';
import type { ReactNode } from 'react';
import type { PpmError } from '../../shared/result';
import { LOCAL_USER_ID } from '../../shared/workflow/machine';
import type { Route, Status, TicketType } from '../../shared/workflow/statuses';
import { AgentIcon, ArrowUpIcon, BugIcon, cx, PersonIcon, SparkIcon, WrenchIcon } from '../components/ui';

/** Display name of a person id. The local user is "You"; worca is the agent. */
export function personName(t: TFunction, id: string | null): string {
  if (id === null) return t('people.nobody');
  if (id === LOCAL_USER_ID) return t('people.you');
  if (id === 'worca') return t('people.agent');
  return id;
}

const TYPE_ICON: Record<TicketType, (p: { size?: 'sm' | 'md'; className?: string }) => ReactNode> = {
  bug: BugIcon,
  feature: SparkIcon,
  improvement: ArrowUpIcon,
  chore: WrenchIcon,
};

/** The type as an icon with its name for screen readers and as a tooltip. */
export function TypeIcon({ type, t, className }: { type: TicketType; t: TFunction; className?: string }) {
  const Icon = TYPE_ICON[type];
  const name = t(`ticket.types.${type}`);
  return (
    <span role="img" aria-label={name} title={name} className={cx('inline-flex text-fg-secondary', className)}>
      <Icon size="sm" />
    </span>
  );
}

/**
 * Agent or Person, as an icon plus a word: the one thing that tells the two Ready boxes of the diagram apart on the
 * board, so it never relies on colour alone. The dashed edge repeats the route group colours of the diagram.
 */
export function RouteBadge({ route, t, className }: { route: Route; t: TFunction; className?: string }) {
  const Icon = route === 'agent' ? AgentIcon : PersonIcon;
  return (
    <span
      data-route={route}
      className={cx(
        'inline-flex h-5 shrink-0 items-center gap-1 rounded-sm border border-dashed px-1.5 text-caption text-fg-secondary',
        route === 'agent' ? 'border-group-agent-border' : 'border-group-person-border',
        className,
      )}
    >
      <Icon size="sm" />
      {t(`ticket.routes.${route}`)}
    </span>
  );
}

/** A refusal from the engine (or the service) in words the user can act on. */
export function refusalText(
  t: TFunction,
  refusal: { code: string; reason: string | null; message: string } | null | undefined,
): string {
  if (!refusal) return '';
  const key =
    refusal.code === 'GUARD' && refusal.reason
      ? `refusal.guard.${refusal.reason}`
      : refusal.code === 'MISSING_INPUT' && refusal.reason
        ? `refusal.missing.${refusal.reason}`
        : `refusal.${refusal.code}`;
  return t(key, { defaultValue: refusal.message });
}

/** A failed write as a toast title. */
export function errorText(t: TFunction, error: PpmError): string {
  switch (error.code) {
    case 'CONFLICT':
      return t('errors.conflict');
    case 'AGENT_NOT_CONFIGURED':
      return t('errors.agentNotConfigured');
    case 'REFUSED':
      return refusalText(t, error.details as { code: string; reason: string | null; message: string } | null);
    case 'NOT_FOUND':
      return t('errors.notFound');
    default:
      return t('errors.generic', { message: error.message });
  }
}

/** "Submitted → Backlog isn't a step in the workflow": the reason for a dimmed column without a refused action. */
export const noStepText = (t: TFunction, from: Status, to: Status) =>
  t('board.noStep', { from: t(`status.${from}`), to: t(`status.${to}`) });
