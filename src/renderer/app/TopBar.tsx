import { useTranslation } from 'react-i18next';
import { MOCK_SPACE } from '../api/mock';
import { LANGUAGES } from '../i18n';
import { usePreferences } from './preferences';
import { href, type Match, ROUTES } from './router';

const NAV = ROUTES.filter((r) => r.id !== 'settings');

function Logo() {
  return (
    <svg viewBox="0 0 24 24" className="size-7" aria-hidden="true">
      <rect width="24" height="24" rx="6" className="fill-indigo-600" />
      <path d="M8 17V7h4.5a3 3 0 0 1 0 6H8" className="fill-none stroke-white" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

const iconButton =
  'inline-flex size-8 items-center justify-center rounded-md text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 ' +
  'focus-visible:outline-2 focus-visible:outline-indigo-500 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white';

export function TopBar({ route }: { route: Match }) {
  const { t } = useTranslation();
  const { language, setLanguage, theme, setTheme } = usePreferences();

  return (
    <header
      data-testid="topbar"
      className="flex h-14 shrink-0 items-center gap-4 border-b border-zinc-200 bg-white px-4 dark:border-zinc-800 dark:bg-zinc-950"
    >
      <a href={href('/board')} className="flex items-center gap-2" aria-label={t('topbar.home')}>
        <Logo />
      </a>

      <button
        type="button"
        title={t('topbar.switchSpace')}
        aria-label={`${t('topbar.space')}: ${MOCK_SPACE.name}`}
        className="flex items-center gap-1 rounded-md px-2 py-1 text-sm font-semibold text-zinc-900 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-zinc-800"
      >
        {MOCK_SPACE.name}
        <svg viewBox="0 0 20 20" className="size-4 text-zinc-500" aria-hidden="true">
          <path d="M6 8l4 4 4-4" className="fill-none stroke-current" strokeWidth="1.75" />
        </svg>
      </button>

      <nav aria-label={t('topbar.mainNav')} className="flex items-center gap-1">
        {NAV.map((r) => {
          const active = route.id === r.id;
          return (
            <a
              key={r.id}
              href={href(r.path)}
              aria-current={active ? 'page' : undefined}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                active
                  ? 'bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-white'
                  : 'text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-white'
              }`}
            >
              {t(r.labelKey)}
            </a>
          );
        })}
      </nav>

      <div className="ml-auto flex items-center gap-2">
        <button
          type="button"
          disabled
          title={t('topbar.newTicketLater')}
          className="rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
        >
          {t('topbar.newTicket')}
        </button>

        <fieldset
          aria-label={t('topbar.language')}
          className="flex overflow-hidden rounded-md border border-zinc-200 text-xs font-semibold dark:border-zinc-700"
        >
          {LANGUAGES.map((lang) => (
            <button
              key={lang}
              type="button"
              lang={lang}
              aria-pressed={language === lang}
              onClick={() => setLanguage(lang)}
              className={`px-2 py-1 uppercase ${
                language === lang
                  ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                  : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800'
              }`}
            >
              {lang}
            </button>
          ))}
        </fieldset>

        <button
          type="button"
          className={iconButton}
          data-testid="theme-toggle"
          title={t(theme === 'dark' ? 'topbar.theme.toLight' : 'topbar.theme.toDark')}
          aria-label={t(theme === 'dark' ? 'topbar.theme.toLight' : 'topbar.theme.toDark')}
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        >
          {theme === 'dark' ? (
            <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
              <circle cx="12" cy="12" r="4" className="fill-none stroke-current" strokeWidth="1.75" />
              <path
                d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"
                className="stroke-current"
                strokeWidth="1.75"
                strokeLinecap="round"
              />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
              <path
                d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"
                className="fill-none stroke-current"
                strokeWidth="1.75"
              />
            </svg>
          )}
        </button>

        <a
          href={href('/settings')}
          className={iconButton}
          aria-current={route.id === 'settings' ? 'page' : undefined}
          title={t('topbar.settings')}
        >
          <span className="sr-only">{t('topbar.settings')}</span>
          <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
            <circle cx="12" cy="12" r="3" className="fill-none stroke-current" strokeWidth="1.75" />
            <path
              d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"
              className="fill-none stroke-current"
              strokeWidth="1.5"
            />
          </svg>
        </a>
      </div>
    </header>
  );
}
