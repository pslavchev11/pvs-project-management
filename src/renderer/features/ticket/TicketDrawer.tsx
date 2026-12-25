/**
 * The ticket drawer, over any page: `?ticket=TRV-12`. Editable fields, the engine's actions as buttons, the review
 * panel In review, the agent panel on the agent route, and the history. Escape closes it (unless a field has an edit
 * to undo) and focus returns to the card, or to whatever opened it.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ActionOption, Ticket, TicketDetails, TicketPatch } from '../../../shared/api';
import { canEditRoute, ROUTES, type Route, TICKET_TYPES, type TicketType } from '../../../shared/workflow/statuses';
import { closeTicket, takeDrawerOpener, useHashQuery } from '../../app/router';
import {
  Button,
  Drawer,
  Field,
  Segmented,
  SelectInput,
  StatusDot,
  TextInput,
  Tooltip,
  useToast,
} from '../../components/ui';
import { findCachedTicket, useSystems, useTicketDetails, useTicketEvents, useTickets } from '../../data/queries';
import { useSpace } from '../../data/space';
import { usePendingMap, useTicketWrites } from '../../data/writes';
import { errorText, personName, RouteBadge, refusalText } from '../../lib/labels';
import { Markdown } from '../../lib/markdown';
import { type MoveSpec, useMoves } from '../board/moves';
import { MarkdownField } from '../new-ticket/NewTicketDialog';
import { AgentPanel } from './AgentPanel';
import { History } from './History';
import { ReviewPanel } from './ReviewPanel';

const NO_SYSTEM = 'none';
/** In review these live in the review panel, next to the PR they act on (Mark done only once that PR is closed). */
const inReviewPanel = ({ ticket, pr }: TicketDetails, action: string): boolean =>
  ticket.status === 'in_review' &&
  (action === 'merge_pr' ||
    action === 'request_changes' ||
    (action === 'mark_done' && pr !== null && pr.state !== 'open'));
/** Shown by the agent panel: Retry reads "Resume" or "Start over" there, and answering is what sends the agent back. */
const inAgentPanel = ({ ticket }: TicketDetails, action: string): boolean =>
  ticket.route === 'agent' && (action === 'retry' || action === 'agent_answered');

function Description({ ticket, onSave }: { ticket: Ticket; onSave(md: string): Promise<boolean> }) {
  const { t } = useTranslation();
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(ticket.descriptionMd);
  const [busy, setBusy] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (!editing) setText(ticket.descriptionMd);
  }, [ticket.descriptionMd, editing]);
  useEffect(() => {
    if (!editing && refocus.current) {
      refocus.current = false;
      editButton.current?.focus();
    }
  }, [editing]);
  const stopEditing = () => {
    refocus.current = true;
    setEditing(false);
  };
  if (!editing) {
    return (
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-label text-fg">{t('newTicket.fields.description')}</h3>
          <Button ref={editButton} size="sm" variant="ghost" onClick={() => setEditing(true)}>
            {t('drawer.edit')}
          </Button>
        </div>
        {ticket.descriptionMd.trim() ? (
          <Markdown>{ticket.descriptionMd}</Markdown>
        ) : (
          <p className="text-body text-fg-muted">{t('drawer.noDescription')}</p>
        )}
      </div>
    );
  }
  const save = async () => {
    setBusy(true);
    const ok = await onSave(text);
    setBusy(false);
    if (ok) stopEditing();
  };
  return (
    // Escape stays here while editing: it leaves an unchanged editor, and never drops typed text by closing the drawer.
    <div className="flex flex-col gap-2" data-own-escape="">
      <MarkdownField
        id={id}
        label={t('newTicket.fields.description')}
        value={text}
        onChange={setText}
        rows={8}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void save();
          }
          if (e.key === 'Escape' && text === ticket.descriptionMd) stopEditing();
        }}
      />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={stopEditing}>
          {t('actionInput.cancel')}
        </Button>
        <Button size="sm" loading={busy} onClick={() => void save()}>
          {t('drawer.save')}
        </Button>
      </div>
    </div>
  );
}

function Fields({ details, onPatch }: { details: TicketDetails; onPatch(patch: TicketPatch): Promise<boolean> }) {
  const { t } = useTranslation();
  const { ticket } = details;
  const { space } = useSpace();
  const systems = useSystems(space?.id ?? null);
  const ids = { title: useId(), type: useId(), system: useId(), routeHint: useId() };
  const [title, setTitle] = useState(ticket.title);
  useEffect(() => setTitle(ticket.title), [ticket.title]);
  const routeLocked = !canEditRoute(ticket.status);

  const saveTitle = () => {
    const next = title.trim();
    if (next && next !== ticket.title) void onPatch({ title: next });
    else setTitle(ticket.title);
  };

  return (
    <div className="flex flex-col gap-4">
      <Field label={t('newTicket.fields.title')} htmlFor={ids.title}>
        <TextInput
          id={ids.title}
          value={title}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={saveTitle}
          // With an edit in it, Escape undoes the edit instead of closing the drawer.
          {...(title !== ticket.title ? { 'data-own-escape': '' } : {})}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              saveTitle();
            }
            if (e.key === 'Escape' && title !== ticket.title) setTitle(ticket.title);
          }}
        />
      </Field>
      <Description ticket={ticket} onSave={(descriptionMd) => onPatch({ descriptionMd })} />
      <div className="grid grid-cols-2 gap-4">
        <Field label={t('newTicket.fields.type')} htmlFor={ids.type}>
          <SelectInput<TicketType>
            id={ids.type}
            value={ticket.type}
            onValueChange={(type) => void onPatch({ type })}
            options={TICKET_TYPES.map((v) => ({ value: v, label: t(`ticket.types.${v}`) }))}
          />
        </Field>
        <Field label={t('newTicket.fields.system')} htmlFor={ids.system}>
          <SelectInput<string>
            id={ids.system}
            value={ticket.systemId ?? NO_SYSTEM}
            onValueChange={(v) => void onPatch({ systemId: v === NO_SYSTEM ? null : v })}
            options={[
              { value: NO_SYSTEM, label: t('filters.noSystem') },
              ...(systems.data ?? []).map((s) => ({ value: s.id, label: s.name })),
            ]}
          />
        </Field>
      </div>
      <div className="flex flex-col gap-1.5">
        <span aria-hidden="true" className="text-label text-fg">
          {t('newTicket.fields.route')}
        </span>
        <Segmented<Route>
          label={t('newTicket.fields.route')}
          value={ticket.route}
          onValueChange={(route) => void onPatch({ route })}
          disabled={routeLocked}
          options={ROUTES.map((r) => ({ value: r, label: t(`newTicket.routes.${r}`) }))}
          className="self-start"
        />
        {routeLocked && (
          <p id={ids.routeHint} className="text-caption text-fg-muted">
            {t('refusal.ROUTE_LOCKED')}
          </p>
        )}
      </div>
    </div>
  );
}

const moveSpec = (details: TicketDetails, a: ActionOption): Omit<MoveSpec, 'via'> => ({
  ticket: details.ticket,
  action: a.action,
  to: a.to,
  requires: a.requires,
  mode: a.mode,
  optimistic: a.optimistic,
  expectedVersion: details.ticket.version,
  pr: details.pr,
});

function Actions({ details, onMove }: { details: TicketDetails; onMove(spec: Omit<MoveSpec, 'via'>): void }) {
  const { t } = useTranslation();
  const { ticket } = details;
  const actions = details.actions.filter((a) => !inReviewPanel(details, a.action) && !inAgentPanel(details, a.action));
  if (actions.length === 0) return null;
  // One loud button per region: the first action that can be taken now. In Needs human the agent panel has it.
  const primary = ticket.status === 'needs_human' ? null : actions.find((a) => a.refusal === null)?.action;
  const pick = (a: ActionOption) => onMove(moveSpec(details, a));
  return (
    <div className="flex flex-wrap gap-2" data-testid="drawer-actions">
      {actions.map((a) => {
        const reason = a.refusal ? refusalText(t, a.refusal) : null;
        const button = (
          <Button
            key={a.action}
            variant={a.action === primary ? 'primary' : 'secondary'}
            aria-disabled={reason ? true : undefined}
            onClick={() => !reason && pick(a)}
          >
            {t(`actions.${a.action}`)}
          </Button>
        );
        return reason ? (
          <Tooltip key={a.action} content={reason}>
            {button}
          </Tooltip>
        ) : (
          button
        );
      })}
    </div>
  );
}

export function TicketDrawer() {
  const { t } = useTranslation();
  const toast = useToast();
  const key = new URLSearchParams(useHashQuery()).get('ticket');
  const { space } = useSpace();
  const tickets = useTickets(key ? (space?.id ?? null) : null);
  const listed = useMemo(() => tickets.data?.find((x) => x.key === key), [tickets.data, key]);
  const details = useTicketDetails(listed?.id ?? null);
  const events = useTicketEvents(listed?.id ?? null);
  const writes = useTicketWrites();
  const qc = useQueryClient();
  const pending = usePendingMap();
  /** The last field save: an action waits for it, so it sends the version that save produced. */
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const { run, dialogs } = useMoves();
  // The key the drawer was opened for, kept while it animates closed.
  const [shownKey, setShownKey] = useState(key);
  useEffect(() => {
    if (key) setShownKey(key);
  }, [key]);

  const open = key !== null;
  const data = details.data;
  const missing = open && tickets.isSuccess && !listed;

  /** The ticket as the cache has it now: newer than `data` right after a write. */
  const latest = (ticket: Ticket) => findCachedTicket(qc, ticket.id) ?? ticket;

  const patch = (p: TicketPatch): Promise<boolean> => {
    if (!data) return Promise.resolve(false);
    const id = data.ticket;
    // Saves go one after another, each with the version the previous one left.
    const done = saving.current.then(async () => {
      const r = await writes.update({ ticket: latest(id), patch: p });
      if (!r.ok) toast({ tone: 'danger', title: errorText(t, r.error), description: id.key });
      return r.ok;
    });
    saving.current = done;
    return done;
  };
  const move = (spec: Omit<MoveSpec, 'via'>) =>
    void saving.current.then(() => {
      // A title saved on blur, just before this click, has moved the version on.
      const ticket = latest(spec.ticket);
      return run({ ...spec, ticket, expectedVersion: ticket.version, via: 'button' });
    });

  return (
    <>
      <Drawer
        size="lg"
        open={open}
        onOpenChange={(next) => !next && closeTicket()}
        onCloseAutoFocus={(e) => {
          // The card first (it may have remounted in another column), else what opened the drawer (a backlog row's
          // or a table's title, the bell's menu).
          const card = shownKey
            ? document.querySelector<HTMLElement>(`[data-ticket-key="${CSS.escape(shownKey)}"][tabindex]`)
            : null;
          const target = card ?? takeDrawerOpener();
          if (target) {
            e.preventDefault();
            target.focus();
          }
        }}
        title={
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="shrink-0 text-fg-secondary tabular-nums">{shownKey}</span>
            <span className="min-w-0 truncate">{data?.ticket.title ?? ''}</span>
          </span>
        }
        header={
          data && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-6 py-3 text-caption text-fg-secondary">
              <StatusDot status={data.ticket.status} />
              <RouteBadge route={data.ticket.route} t={t} />
              <span>
                {t('filters.requester')}: {personName(t, data.ticket.requester)}
              </span>
              <span>
                {t('filters.owner')}: {personName(t, data.ticket.owner)}
              </span>
            </div>
          )
        }
      >
        {missing ? (
          <p className="text-body text-fg-secondary">{t('drawer.notFound', { key })}</p>
        ) : !data ? (
          <p className="text-body text-fg-muted">{t('board.move.loading')}</p>
        ) : (
          <div className="flex flex-col gap-6">
            <Actions details={data} onMove={move} />
            {data.ticket.status === 'in_review' && (
              <ReviewPanel
                // A new ticket or a new PR starts from that PR's own merge method.
                key={`${data.ticket.id}:${data.pr?.number ?? ''}:${data.pr?.mergeMethod ?? ''}`}
                details={data}
                pending={pending.get(data.ticket.id)}
                onMove={move}
              />
            )}
            {data.ticket.route === 'agent' && (
              <AgentPanel key={data.ticket.id} details={data} onRetry={(a) => move(moveSpec(data, a))} />
            )}
            <Fields details={data} onPatch={patch} />
            <section aria-labelledby="drawer-history" className="flex flex-col gap-3">
              <h3 id="drawer-history" className="text-heading text-fg">
                {t('drawer.history')}
              </h3>
              {events.data ? <History events={events.data} /> : null}
            </section>
          </div>
        )}
      </Drawer>
      {dialogs}
    </>
  );
}
