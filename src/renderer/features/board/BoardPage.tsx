import { useTranslation } from 'react-i18next';
import { href, type Match, updateHashQuery, useHashQuery } from '../../app/router';
import { Button, cx, Tooltip } from '../../components/ui';
import { useFilters } from '../../data/filters';
import { useSystems, useTickets } from '../../data/queries';
import { useSpace } from '../../data/space';
import { BacklogList } from './BacklogList';
import { Board } from './Board';
import { FilterBar } from './FilterBar';

const TAB = 'inline-flex h-7 items-center rounded-sm px-2.5 text-label transition-colors duration-150 ease-standard';

/** Board | Review queue (later) | Backlog, as links: each is its own page (#/board, #/board/backlog). */
function SubTabs({ current }: { current: 'board' | 'backlog' }) {
  const { t } = useTranslation();
  const query = useHashQuery();
  // Filters travel with the tab; the open ticket does not.
  const keep = new URLSearchParams(query);
  keep.delete('ticket');
  const tab = (id: 'board' | 'backlog', path: string, label: string) => (
    <a
      href={href(path, keep)}
      aria-current={current === id ? 'page' : undefined}
      className={cx(
        TAB,
        current === id
          ? 'bg-bg-nav-active text-fg-nav-active'
          : 'text-fg-secondary hover:bg-bg-control-hover hover:text-fg',
      )}
    >
      {label}
    </a>
  );
  return (
    <nav
      aria-label={t('board.tabs.label')}
      className="inline-flex h-8 shrink-0 items-stretch gap-0.5 rounded-md border border-border-control bg-bg-control p-0.5"
    >
      {tab('board', '/board', t('board.tabs.board'))}
      <Tooltip content={t('board.tabs.soon')}>
        {/* aria-disabled, not disabled: focusable, so keyboard users get the "coming soon" tooltip. */}
        <button
          type="button"
          aria-disabled="true"
          className={cx(TAB, 'cursor-not-allowed text-fg-secondary opacity-50')}
        >
          {t('board.tabs.reviewQueue')}
        </button>
      </Tooltip>
      {tab('backlog', '/board/backlog', t('board.tabs.backlog'))}
    </nav>
  );
}

export function BoardPage({ route }: { route: Match }) {
  const { t } = useTranslation();
  const { space, error } = useSpace();
  const tickets = useTickets(space?.id ?? null);
  const systems = useSystems(space?.id ?? null);
  const [filters, setFilters] = useFilters();
  const query = new URLSearchParams(useHashQuery());
  const showRejected = query.get('rejected') === '1';
  const onBacklog = route.id === 'backlog';
  const loadError = error ?? tickets.error?.message ?? null;

  return (
    <section className="flex h-full min-h-0 flex-col" aria-labelledby="board-title">
      <h1 id="board-title" className="sr-only">
        {t(onBacklog ? 'board.tabs.backlog' : 'nav.board')}
      </h1>
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-3 pb-3">
        <SubTabs current={onBacklog ? 'backlog' : 'board'} />
        <FilterBar filters={filters} onChange={setFilters} tickets={tickets.data ?? []} systems={systems.data ?? []} />
        {!onBacklog && (
          <Button
            // A toggle keeps one label; aria-pressed and the pressed style say whether it is on.
            className={cx('ml-auto', showRejected && 'border-accent bg-bg-nav-active text-fg-nav-active')}
            aria-pressed={showRejected}
            onClick={() =>
              updateHashQuery((q) => {
                if (showRejected) q.delete('rejected');
                else q.set('rejected', '1');
              })
            }
          >
            {t('board.showRejected')}
          </Button>
        )}
      </div>
      {loadError ? (
        <p role="alert" className="px-4 text-body text-danger">
          {t('board.loadFailed', { message: loadError })}
        </p>
      ) : onBacklog ? (
        <BacklogList tickets={tickets.data} systems={systems.data ?? []} filters={filters} />
      ) : (
        <Board tickets={tickets.data} systems={systems.data ?? []} filters={filters} showRejected={showRejected} />
      )}
    </section>
  );
}
