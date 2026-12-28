import { useId, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Status } from '../../shared/workflow/statuses';
import {
  Avatar,
  Badge,
  BellIcon,
  Button,
  ChevronDownIcon,
  IconButton,
  Menu,
  PlusIcon,
  Segmented,
  StatusDot,
  Tooltip,
} from '../components/ui';
import { useSystems, useTickets } from '../data/queries';
import { useSpace } from '../data/space';
import { LANGUAGES, type Language } from '../i18n';
import { usePreferences } from './preferences';
import {
  href,
  isSettings,
  type Match,
  NAV_IDS,
  navIdOf,
  navigate,
  openTicket,
  ROUTES,
  updateHashQuery,
  useHashQuery,
} from './router';

const NAV = NAV_IDS.map((id) => ROUTES.find((r) => r.id === id)).filter((r) => r !== undefined);

function Logo() {
  return (
    <svg viewBox="0 0 24 24" className="size-7" aria-hidden="true">
      <rect width="24" height="24" rx="6" className="fill-accent" />
      <path
        d="M8 17V7h4.5a3 3 0 0 1 0 6H8"
        className="fill-none stroke-on-accent"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function SunIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
      <circle cx="12" cy="12" r="4" className="fill-none stroke-current" strokeWidth="1.75" />
      <path
        d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"
        className="stroke-current"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
      <path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" className="fill-none stroke-current" strokeWidth="1.75" />
    </svg>
  );
}

function GearIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
      <circle cx="12" cy="12" r="3" className="fill-none stroke-current" strokeWidth="1.75" />
      <path
        d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"
        className="fill-none stroke-current"
        strokeWidth="1.5"
      />
    </svg>
  );
}

/** Statuses that wait for the local user (answer, unblock the agent, review): what the bell counts. */
export const WAITING_ON_ME: readonly Status[] = ['needs_info', 'needs_human', 'in_review'];

/** Kept here for the callers that import it from the top bar; the logic lives with the router. */
export { openTicket };

/** The pages with the filter bar, where a repository can be picked in place. */
const FILTERED_PAGES: readonly Match['id'][] = ['board', 'backlog', 'myTickets', 'allTickets'];

/** The spaces, and under them the current space's repositories (its systems). */
function SpaceSwitcher({ route }: { route: Match }) {
  const { t } = useTranslation();
  const { spaces, space, setSpace } = useSpace();
  const systems = useSystems(space?.id ?? null).data ?? [];
  const filtered = FILTERED_PAGES.includes(route.id);
  const selected = new URLSearchParams(useHashQuery()).get('system');
  const system = filtered ? systems.find((s) => s.id === selected) : undefined;
  const name = [space?.name ?? '…', ...(system ? [system.name] : [])].join(' / ');

  /** Show one repository's tickets, or all of them: on this page if it has filters, else on the board. */
  const show = (id: string | null) => {
    if (!filtered) {
      navigate('/board', id ? new URLSearchParams({ system: id }) : '');
      return;
    }
    updateHashQuery((q) => (id ? q.set('system', id) : q.delete('system')));
  };

  return (
    <Menu
      label={t('topbar.space')}
      items={[
        ...spaces.map((s) => ({
          key: s.id,
          label: s.name,
          hint: s.key,
          checked: s.id === space?.id,
          onSelect: () => {
            // The other space has other repositories: this one's filter would leave it empty.
            if (s.id !== space?.id && filtered) show(null);
            setSpace(s.id);
          },
        })),
        ...(systems.length > 0
          ? [
              {
                key: 'all-repositories',
                section: t('topbar.repositories'),
                label: t('topbar.allRepositories'),
                checked: filtered && !selected,
                onSelect: () => show(null),
              },
            ]
          : []),
        ...systems.map((s) => ({
          key: s.id,
          label: s.name,
          ...(s.fullName ? { hint: s.fullName } : {}),
          checked: s.id === system?.id,
          onSelect: () => show(s.id),
        })),
      ]}
      trigger={
        <button
          type="button"
          aria-label={`${t('topbar.space')}: ${name}`}
          className="flex min-w-0 shrink-0 items-center gap-1 rounded-full bg-bg-pill px-3 py-1 text-label text-fg transition-colors duration-150 ease-standard hover:bg-bg-control-hover"
        >
          <span className="max-w-40 truncate lg:max-w-64">{name}</span>
          <ChevronDownIcon size="sm" className="text-fg-muted" />
        </button>
      }
    />
  );
}

/** The notifications bell is a later feature; for now it counts the tickets waiting on you and lists them. */
function Bell() {
  const { t } = useTranslation();
  const { space } = useSpace();
  const tickets = useTickets(space?.id ?? null);
  const waiting = useMemo(() => (tickets.data ?? []).filter((x) => WAITING_ON_ME.includes(x.status)), [tickets.data]);
  if (waiting.length === 0) return null;
  const label = t('topbar.waiting', { count: waiting.length });
  return (
    <span className="relative inline-flex">
      <Menu
        label={label}
        align="end"
        items={waiting.map((x) => ({
          key: x.id,
          label: `${x.key} · ${x.title}`,
          hint: <StatusDot status={x.status} />,
          onSelect: () => openTicket(x.key),
        }))}
        trigger={
          <IconButton label={label} data-testid="bell">
            <BellIcon />
          </IconButton>
        }
      />
      <Badge
        tone="attention"
        count={waiting.length}
        className="pointer-events-none absolute -top-0.5 -right-0.5"
        aria-hidden="true"
      />
    </span>
  );
}

export function TopBar({ route, onNewTicket }: { route: Match; onNewTicket?: () => void }) {
  const { t } = useTranslation();
  const { language, setLanguage, theme, setThemePreference } = usePreferences();
  const newTicketReasonId = useId();
  const themeLabel = t(theme === 'dark' ? 'topbar.theme.toLight' : 'topbar.theme.toDark');

  return (
    <header
      data-testid="topbar"
      className="flex h-14 shrink-0 items-center gap-3 border-b border-border bg-bg-header px-4 lg:gap-4"
    >
      <a href={href('/board')} className="flex shrink-0 items-center gap-2 rounded-md" aria-label={t('topbar.home')}>
        <Logo />
      </a>

      <SpaceSwitcher route={route} />

      <nav aria-label={t('topbar.mainNav')} className="flex min-w-0 items-center gap-1">
        {NAV.map((r) => {
          const active = navIdOf(route.id) === r.id;
          return (
            <a
              key={r.id}
              href={href(r.path)}
              aria-current={active ? 'page' : undefined}
              title={t(r.labelKey)}
              className={`min-w-0 truncate rounded-md px-2 py-1.5 lg:px-3 text-label transition-colors duration-150 ease-standard ${
                active
                  ? 'bg-bg-nav-active text-fg-nav-active'
                  : 'text-fg-secondary hover:bg-bg-control-hover hover:text-fg'
              }`}
            >
              {t(r.labelKey)}
            </a>
          );
        })}
      </nav>

      <div className="ml-auto flex shrink-0 items-center gap-2">
        {onNewTicket ? (
          <Button variant="primary" icon={<PlusIcon size="sm" />} onClick={onNewTicket} title={t('topbar.newTicket')}>
            {/* Icon only below 1024 px, so the nav keeps room for its (longer, in BG) labels. */}
            <span className="max-lg:sr-only">{t('topbar.newTicket')}</span>
          </Button>
        ) : (
          // aria-disabled, not disabled: it stays focusable, so the tooltip and description say why it is off.
          <>
            <Tooltip content={t('topbar.newTicketLater')}>
              <Button
                variant="primary"
                aria-disabled="true"
                aria-describedby={newTicketReasonId}
                icon={<PlusIcon size="sm" />}
              >
                <span className="max-lg:sr-only">{t('topbar.newTicket')}</span>
              </Button>
            </Tooltip>
            <span id={newTicketReasonId} className="sr-only">
              {t('topbar.newTicketLater')}
            </span>
          </>
        )}

        <Bell />

        <Segmented<Language>
          label={t('topbar.language')}
          value={language}
          onValueChange={setLanguage}
          options={LANGUAGES.map((lang) => ({
            value: lang,
            label: lang.toUpperCase(),
            lang,
            title: t(`topbar.languageNames.${lang}`),
          }))}
        />

        <IconButton
          data-testid="theme-toggle"
          label={themeLabel}
          onClick={() => setThemePreference(theme === 'dark' ? 'light' : 'dark')}
        >
          {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
        </IconButton>

        <Tooltip content={t('topbar.settings')}>
          <a
            href={href('/settings')}
            className={`inline-flex size-8 shrink-0 items-center justify-center rounded-md transition-colors duration-150 ease-standard ${
              isSettings(route.id)
                ? 'bg-bg-nav-active text-fg-nav-active'
                : 'text-fg-secondary hover:bg-bg-control-hover hover:text-fg'
            }`}
            aria-current={isSettings(route.id) ? 'page' : undefined}
            aria-label={t('topbar.settings')}
          >
            <GearIcon />
          </a>
        </Tooltip>

        <Avatar name={t('people.you')} />
      </div>
    </header>
  );
}
