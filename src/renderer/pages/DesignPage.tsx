/**
 * #/design (dev builds only): every UI primitive in every state, in the current theme and language. Use it to review
 * changes to tokens or primitives (`npm run dev:web`, then switch dark/light and EN/BG at 1280 × 800), and as the
 * page impeccable's detector scans in CI.
 *
 * Hover and focus are shown without a pointer through `data-force-state` (see the custom variants in app.css).
 */
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { STATUSES } from '../../shared/workflow/statuses';
import { usePreferences } from '../app/preferences';
import {
  Avatar,
  Badge,
  Banner,
  BellIcon,
  Button,
  type ButtonVariant,
  Dialog,
  Drawer,
  EmptySlot,
  FilterSelect,
  IconButton,
  MoreIcon,
  PlusIcon,
  RefreshIcon,
  ReportIcon,
  Segmented,
  StatusDot,
  useToast,
} from '../components/ui';
import { LANGUAGES, type Language } from '../i18n';

type State = 'default' | 'hover' | 'focus' | 'disabled' | 'loading';
const ALL_STATES: readonly State[] = ['default', 'hover', 'focus', 'disabled', 'loading'];
const NO_LOADING: readonly State[] = ['default', 'hover', 'focus', 'disabled'];

const COLOR_TOKENS = [
  'bg-page',
  'bg-header',
  'bg-column',
  'bg-control',
  'bg-control-hover',
  'bg-raised',
  'bg-banner',
  'bg-pill',
  'bg-nav-active',
  'fg-nav-active',
  'accent',
  'accent-hover',
  'on-accent',
  'fg',
  'fg-secondary',
  'fg-muted',
  'border',
  'border-control',
  'danger',
  'success',
  'badge-attention',
  'avatar',
  'group-agent-border',
  'group-person-border',
] as const;

/** Puts `data-force-state` on the first control inside, so it renders hovered or focused. */
function Forced({
  state,
  target,
  watch,
  children,
}: {
  state: State;
  target?: string;
  /** Re-pick the target when this changes (e.g. the selected segment, which moves `target` to another element). */
  watch?: unknown;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `watch` is only a re-run trigger
  useEffect(() => {
    const forced = state === 'hover' ? 'hover' : state === 'focus' ? 'focus-visible' : null;
    if (!forced) return;
    const el = ref.current?.querySelector(target ?? 'button, [role="combobox"], a');
    el?.setAttribute('data-force-state', forced);
    return () => el?.removeAttribute('data-force-state');
  }, [state, target, watch]);
  return (
    <div ref={ref} className="flex min-w-0 items-center">
      {children}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="border-t border-border pt-5">
      <h2 id={id} className="text-heading text-fg">
        {title}
      </h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** Rows × states. `render(state)` returns the control for one cell; hover/focus cells are forced. */
function StateMatrix({
  rows,
  states,
  target,
}: {
  rows: { label: string; render(state: State): ReactNode }[];
  states: readonly State[];
  target?: string;
}) {
  const { t } = useTranslation();
  return (
    <div
      className="grid items-center gap-x-6 gap-y-4"
      style={{ gridTemplateColumns: `8rem repeat(${states.length}, minmax(0, 1fr))` }}
    >
      <span />
      {states.map((s) => (
        <span key={s} className="truncate text-caption text-fg-muted">
          {t(`design.states.${s}`)}
        </span>
      ))}
      {rows.map((row) => (
        <div key={row.label} className="contents">
          <span className="truncate text-label text-fg-secondary">{row.label}</span>
          {states.map((s) => (
            <Forced key={s} state={s} {...(target ? { target } : {})}>
              {row.render(s)}
            </Forced>
          ))}
        </div>
      ))}
    </div>
  );
}

const stateProps = (s: State) => ({ disabled: s === 'disabled', loading: s === 'loading' });

function Buttons() {
  const { t } = useTranslation();
  const sample: Record<ButtonVariant, string> = {
    primary: t('topbar.newTicket'),
    secondary: t('design.sample.requestChanges'),
    ghost: t('design.sample.cancel'),
    danger: t('design.sample.deleteTicket'),
  };
  const variants: ButtonVariant[] = ['primary', 'secondary', 'ghost', 'danger'];
  return (
    <StateMatrix
      states={ALL_STATES}
      rows={[
        ...variants.map((v) => ({
          label: t(`design.variants.${v}`),
          render: (s: State) => (
            <Button variant={v} {...stateProps(s)} {...(v === 'primary' ? { icon: <PlusIcon size="sm" /> } : {})}>
              {sample[v]}
            </Button>
          ),
        })),
        {
          label: `${t('design.variants.secondary')} · sm`,
          render: (s: State) => (
            <Button size="sm" {...stateProps(s)}>
              {t('design.sample.requestChanges')}
            </Button>
          ),
        },
      ]}
    />
  );
}

function IconButtons() {
  const { t } = useTranslation();
  return (
    <StateMatrix
      states={ALL_STATES}
      rows={[
        {
          label: t('design.variants.ghost'),
          render: (s) => (
            <IconButton label={t('design.sample.refresh')} {...stateProps(s)}>
              <RefreshIcon />
            </IconButton>
          ),
        },
        {
          label: t('design.variants.secondary'),
          render: (s) => (
            <IconButton variant="secondary" label={t('design.sample.more')} {...stateProps(s)}>
              <MoreIcon />
            </IconButton>
          ),
        },
      ]}
    />
  );
}

function Badges() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-6">
      {[3, 12, 140].map((n) => (
        <Badge key={n} tone="attention" count={n} label={t('design.sample.unread', { count: n })} />
      ))}
      <span className="relative inline-flex">
        <IconButton label={t('design.sample.notifications')}>
          <BellIcon />
        </IconButton>
        <Badge
          tone="attention"
          count={4}
          label={t('design.sample.unread', { count: 4 })}
          className="absolute -top-0.5 -right-0.5"
        />
      </span>
      <Badge>{t('design.sample.tagBug')}</Badge>
      <Badge>{t('design.sample.tagFeature')}</Badge>
      <Badge>{t('design.sample.tagLong')}</Badge>
    </div>
  );
}

function Statuses() {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        {STATUSES.map((s) => (
          <StatusDot key={s} status={s} />
        ))}
      </div>
      {/* Narrow, like a column header: long labels (BG) must truncate, not wrap the row. */}
      <div className="grid w-fit grid-cols-4 gap-2">
        {STATUSES.slice(0, 8).map((s) => (
          <div key={s} className="flex w-32 rounded-md bg-bg-column px-2 py-1.5">
            <StatusDot status={s} />
          </div>
        ))}
      </div>
    </div>
  );
}

function SegmentedControls() {
  const { t } = useTranslation();
  type View = 'board' | 'list' | 'review';
  const [view, setView] = useState<View>('board');
  const options = [
    { value: 'board', label: t('design.sample.viewBoard') },
    { value: 'list', label: t('design.sample.viewList') },
    { value: 'review', label: t('design.sample.viewReview') },
  ] as const;
  // One state per row: three segments need their natural width, which a matrix cell does not give them in BG.
  return (
    <div className="grid grid-cols-[8rem_auto] items-center justify-start gap-x-6 gap-y-3">
      {NO_LOADING.map((s) => (
        <div key={s} className="contents">
          <span className="truncate text-caption text-fg-muted">{t(`design.states.${s}`)}</span>
          <Forced state={s} target='[role="radio"][data-state="off"]' watch={view}>
            <Segmented<View>
              label={t('design.sample.views')}
              value={view}
              onValueChange={setView}
              options={options}
              disabled={s === 'disabled'}
            />
          </Forced>
        </div>
      ))}
    </div>
  );
}

function Filters() {
  const { t } = useTranslation();
  const [system, setSystem] = useState('all');
  const [who, setWho] = useState('agent');
  const systems = [
    { value: 'all', label: t('design.sample.all') },
    { value: 'web', label: 'travelmc-web' },
    { value: 'api', label: 'travelmc-api' },
    { value: 'long', label: 'travelmc-booking-and-payments-service' },
  ];
  const whos = [
    { value: 'all', label: t('design.sample.all') },
    { value: 'agent', label: t('design.sample.agent') },
    { value: 'person', label: t('design.sample.person') },
  ];
  return (
    <StateMatrix
      states={NO_LOADING}
      rows={[
        {
          label: t('design.sample.filterSystem'),
          render: (s) => (
            <FilterSelect
              label={t('design.sample.filterSystem')}
              value={s === 'default' ? system : 'long'}
              onValueChange={setSystem}
              options={systems}
              disabled={s === 'disabled'}
            />
          ),
        },
        {
          label: t('design.sample.filterWho'),
          render: (s) => (
            <FilterSelect
              label={t('design.sample.filterWho')}
              value={who}
              onValueChange={setWho}
              options={whos}
              disabled={s === 'disabled'}
            />
          ),
        },
      ]}
    />
  );
}

function Avatars() {
  return (
    <div className="flex items-center gap-4">
      <Avatar name="Ana Petrova" />
      <Avatar name="Иван Георгиев" />
      <Avatar name="Claude" />
      <Avatar name="Ana Petrova" size="lg" />
      <Avatar name="Иван Георгиев" size="lg" />
    </div>
  );
}

function Column({
  status,
  count,
  dimmed,
  children,
}: {
  status: (typeof STATUSES)[number];
  count: number;
  dimmed?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      aria-disabled={dimmed || undefined}
      className={`flex w-60 flex-col gap-2 rounded-lg bg-bg-column p-2 transition-opacity duration-150 ease-standard ${dimmed ? 'opacity-40' : ''}`}
    >
      <div className="flex min-w-0 items-center justify-between gap-2 px-1 py-0.5">
        <StatusDot status={status} />
        <span className="text-caption tabular-nums text-fg-muted">{count}</span>
      </div>
      {children}
    </div>
  );
}

function Columns() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-2">
        <Column status="ready" count={0}>
          <EmptySlot>{t('design.sample.noTickets')}</EmptySlot>
        </Column>
        <Column status="needs_human" count={0}>
          <EmptySlot dropTarget>{t('design.sample.dropHere')}</EmptySlot>
        </Column>
        <Column status="in_review" count={0} dimmed>
          <EmptySlot>{t('design.sample.cannotMove')}</EmptySlot>
        </Column>
      </div>
      <p className="text-caption text-fg-muted">
        {t('design.states.default')} · {t('design.states.dropTarget')} · {t('design.states.dimmed')}
      </p>
      <div className="flex gap-2">
        <div className="w-60 rounded-lg border border-dashed border-group-agent-border bg-group-agent-bg p-3 text-caption text-fg-secondary">
          {t('design.sample.agent')}
        </div>
        <div className="w-60 rounded-lg border border-dashed border-group-person-border bg-group-person-bg p-3 text-caption text-fg-secondary">
          {t('design.sample.person')}
        </div>
      </div>
    </div>
  );
}

function Overlays() {
  const { t } = useTranslation();
  const toast = useToast();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Dialog
        trigger={<Button>{t('design.sample.openDialog')}</Button>}
        title={t('design.sample.dialogTitle')}
        description={t('design.sample.dialogBody')}
        footer={
          <>
            <Button variant="ghost">{t('design.sample.cancel')}</Button>
            <Button variant="primary">{t('design.sample.sendBack')}</Button>
          </>
        }
      >
        <textarea
          aria-label={t('design.sample.dialogTitle')}
          rows={4}
          className="w-full resize-y rounded-md border border-border-control bg-bg-control p-2 text-body text-fg"
        />
      </Dialog>
      <Drawer
        trigger={<Button>{t('design.sample.openDrawer')}</Button>}
        title={t('design.sample.drawerTitle')}
        footer={<Button variant="primary">{t('design.sample.markDone')}</Button>}
      >
        <div className="flex flex-col gap-3">
          <StatusDot status="in_progress" />
          <p className="text-body text-fg-secondary">{t('design.sample.drawerBody')}</p>
        </div>
      </Drawer>
      <Button
        variant="ghost"
        onClick={() =>
          toast({ tone: 'success', title: t('design.sample.movedTitle'), description: t('design.sample.movedBody') })
        }
      >
        {t('design.sample.toastSuccess')}
      </Button>
      <Button
        variant="ghost"
        onClick={() =>
          toast({ tone: 'danger', title: t('design.sample.failedTitle'), description: t('design.sample.failedBody') })
        }
      >
        {t('design.sample.toastError')}
      </Button>
      <IconButton label={t('design.sample.notifications')}>
        <BellIcon />
      </IconButton>
    </div>
  );
}

function Swatches() {
  return (
    <div className="grid grid-cols-6 gap-3">
      {COLOR_TOKENS.map((name) => (
        <div key={name} className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className="size-6 shrink-0 rounded-sm border border-border"
            style={{ backgroundColor: `var(--color-${name})` }}
          />
          <span className="truncate font-mono text-mono text-fg-secondary">{name}</span>
        </div>
      ))}
    </div>
  );
}

export function DesignPage() {
  const { t } = useTranslation();
  const { language, setLanguage, themePreference, setThemePreference } = usePreferences();
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-8 px-6 py-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-title text-fg">{t('design.title')}</h1>
          <p className="mt-1 text-body text-fg-secondary">{t('design.intro')}</p>
        </div>
        <div className="flex items-center gap-3">
          <Segmented
            label={t('settings.appearance.theme')}
            value={themePreference}
            onValueChange={setThemePreference}
            options={[
              { value: 'system', label: t('settings.appearance.system') },
              { value: 'dark', label: t('settings.appearance.dark') },
              { value: 'light', label: t('settings.appearance.light') },
            ]}
          />
          <Segmented<Language>
            label={t('topbar.language')}
            value={language}
            onValueChange={setLanguage}
            options={LANGUAGES.map((l) => ({ value: l, label: l.toUpperCase(), lang: l }))}
          />
        </div>
      </header>

      <Section title={t('design.sections.banner')}>
        <Banner
          icon={<ReportIcon />}
          title={t('design.sample.reportTitle')}
          titleLevel={3}
          action={<Button variant="primary">{t('design.sample.readReport')}</Button>}
        >
          {t('design.sample.reportBody')}
        </Banner>
      </Section>
      <Section title={t('design.sections.buttons')}>
        <Buttons />
      </Section>
      <Section title={t('design.sections.iconButtons')}>
        <IconButtons />
      </Section>
      <Section title={t('design.sections.segmented')}>
        <SegmentedControls />
      </Section>
      <Section title={t('design.sections.filters')}>
        <Filters />
      </Section>
      <Section title={t('design.sections.status')}>
        <Statuses />
      </Section>
      <Section title={t('design.sections.badges')}>
        <Badges />
      </Section>
      <Section title={t('design.sections.avatars')}>
        <Avatars />
      </Section>
      <Section title={t('design.sections.columns')}>
        <Columns />
      </Section>
      <Section title={t('design.sections.overlays')}>
        <Overlays />
      </Section>
      <Section title={t('design.sections.colors')}>
        <Swatches />
      </Section>
    </div>
  );
}

export default DesignPage;
