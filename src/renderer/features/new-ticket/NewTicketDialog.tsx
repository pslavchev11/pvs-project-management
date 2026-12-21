import { type FormEvent, type KeyboardEvent, useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentPrModeSchema, Ticket } from '../../../shared/api';
import { ROUTES, type Route, TICKET_TYPES, type TicketType } from '../../../shared/workflow/statuses';
import { href, navigate } from '../../app/router';
import {
  Button,
  Checkbox,
  Dialog,
  Field,
  Segmented,
  SelectInput,
  TextArea,
  TextInput,
  useToast,
} from '../../components/ui';
import { useSystems } from '../../data/queries';
import { useSpace } from '../../data/space';
import { useTicketWrites } from '../../data/writes';
import { errorText } from '../../lib/labels';
import { Markdown } from '../../lib/markdown';

type PrMode = (typeof AgentPrModeSchema)['options'][number];
const NO_SYSTEM = 'none';

interface Draft {
  title: string;
  descriptionMd: string;
  type: TicketType;
  systemId: string;
  route: Route;
  agentAskQuestions: boolean;
  agentPrMode: PrMode;
}

const EMPTY: Draft = {
  title: '',
  descriptionMd: '',
  type: 'feature',
  systemId: NO_SYSTEM,
  route: 'agent',
  agentAskQuestions: true,
  // Ready, not draft: you review and merge from PPM.
  agentPrMode: 'ready',
};

/** Write | Preview for a markdown field. The preview renders like the drawer (no raw HTML, safe links). */
export function MarkdownField({
  id,
  label,
  value,
  onChange,
  onKeyDown,
  rows = 6,
}: {
  id: string;
  label: string;
  value: string;
  onChange(value: string): void;
  onKeyDown?(e: KeyboardEvent<HTMLTextAreaElement>): void;
  rows?: number;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<'write' | 'preview'>('write');
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-label text-fg">
          {label}
        </label>
        <Segmented<'write' | 'preview'>
          size="sm"
          label={t('newTicket.descriptionView')}
          value={tab}
          onValueChange={setTab}
          options={[
            { value: 'write', label: t('newTicket.write') },
            { value: 'preview', label: t('newTicket.preview') },
          ]}
        />
      </div>
      {tab === 'write' ? (
        <TextArea
          id={id}
          rows={rows}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={t('newTicket.descriptionPlaceholder')}
        />
      ) : (
        <div
          id={id}
          className="min-h-32 rounded-md border border-border bg-bg-column px-3 py-2"
          data-testid="markdown-preview"
        >
          {value.trim() ? (
            <Markdown>{value}</Markdown>
          ) : (
            <p className="text-body text-fg-muted">{t('newTicket.nothingToPreview')}</p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * New ticket: title, markdown description, type, system, route, and for the agent route its two options. The ticket
 * starts in Submitted. Ctrl/Cmd+Enter creates it; closing with text typed asks first.
 */
export function NewTicketDialog({ open, onOpenChange }: { open: boolean; onOpenChange(open: boolean): void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { space } = useSpace();
  const systems = useSystems(open ? (space?.id ?? null) : null);
  const writes = useTicketWrites();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  /** Where to go once the draft is discarded (the systems link), or null to just close. */
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const ids = {
    title: useId(),
    description: useId(),
    type: useId(),
    system: useId(),
    systemHint: useId(),
    ask: useId(),
    titleReason: useId(),
  };

  useEffect(() => {
    if (open) setDraft(EMPTY);
  }, [open]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const dirty = draft.title.trim() !== '' || draft.descriptionMd.trim() !== '';
  const titleMissing = draft.title.trim() === '';
  const systemList = systems.data ?? [];

  const close = () => {
    setConfirmDiscard(false);
    setLeaveTo(null);
    onOpenChange(false);
  };
  /** Close, asking first when there is a draft to lose; then go to `to`, if given. */
  const requestClose = (to: string | null = null) => {
    if (dirty) {
      setLeaveTo(to);
      setConfirmDiscard(true);
      return;
    }
    close();
    if (to) navigate(to);
  };
  const discard = () => {
    const to = leaveTo;
    close();
    if (to) navigate(to);
  };

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (titleMissing || busy || !space) return;
    setBusy(true);
    const r = await writes.create({
      spaceId: space.id,
      title: draft.title,
      descriptionMd: draft.descriptionMd,
      type: draft.type,
      route: draft.route,
      systemId: draft.systemId === NO_SYSTEM ? null : draft.systemId,
      agentAskQuestions: draft.agentAskQuestions,
      agentPrMode: draft.agentPrMode,
    });
    setBusy(false);
    if (!r.ok) {
      toast({ tone: 'danger', title: t('newTicket.failed'), description: errorText(t, r.error) });
      return;
    }
    const ticket = r.value as Ticket;
    toast({ tone: 'success', title: t('newTicket.created', { key: ticket.key }), description: ticket.title });
    close();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void submit();
    }
  };

  return (
    <>
      <Dialog
        size="lg"
        open={open}
        onOpenChange={(next) => (next ? onOpenChange(true) : requestClose())}
        title={t('newTicket.title')}
        description={space ? t('newTicket.description', { space: space.name }) : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={() => requestClose()}>
              {t('actionInput.cancel')}
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="new-ticket-form"
              loading={busy}
              aria-disabled={titleMissing || undefined}
              aria-describedby={titleMissing ? ids.titleReason : undefined}
            >
              {t('newTicket.create')}
            </Button>
            <span id={ids.titleReason} className="sr-only">
              {t('newTicket.titleRequired')}
            </span>
          </>
        }
      >
        {/* biome-ignore lint/a11y/noStaticElementInteractions: Ctrl/Cmd+Enter from any field submits the form */}
        <form
          id="new-ticket-form"
          onSubmit={(e) => void submit(e)}
          onKeyDown={onKeyDown}
          className="flex flex-col gap-4"
        >
          <Field label={t('newTicket.fields.title')} htmlFor={ids.title}>
            <TextInput
              id={ids.title}
              value={draft.title}
              maxLength={200}
              required
              autoComplete="off"
              data-autofocus
              onChange={(e) => set('title', e.target.value)}
              placeholder={t('newTicket.titlePlaceholder')}
            />
          </Field>
          <MarkdownField
            id={ids.description}
            label={t('newTicket.fields.description')}
            value={draft.descriptionMd}
            onChange={(v) => set('descriptionMd', v)}
          />
          <div className="grid grid-cols-2 gap-4">
            <Field label={t('newTicket.fields.type')} htmlFor={ids.type}>
              <SelectInput<TicketType>
                id={ids.type}
                value={draft.type}
                onValueChange={(v) => set('type', v)}
                options={TICKET_TYPES.map((v) => ({ value: v, label: t(`ticket.types.${v}`) }))}
              />
            </Field>
            <Field
              label={t('newTicket.fields.system')}
              htmlFor={ids.system}
              hintId={ids.systemHint}
              hint={
                systems.isSuccess && systemList.length === 0 ? (
                  <>
                    {t('newTicket.noSystems')}{' '}
                    <a
                      href={href('/settings')}
                      onClick={(e) => {
                        // Same rule as Cancel: a typed draft is never dropped without asking.
                        e.preventDefault();
                        requestClose('/settings');
                      }}
                      className="text-accent hover:underline"
                    >
                      {t('newTicket.systemsLink')}
                    </a>
                  </>
                ) : undefined
              }
            >
              <SelectInput<string>
                id={ids.system}
                value={draft.systemId}
                onValueChange={(v) => set('systemId', v)}
                aria-describedby={systemList.length === 0 ? ids.systemHint : undefined}
                options={[
                  { value: NO_SYSTEM, label: t('filters.noSystem') },
                  ...systemList.map((s) => ({ value: s.id, label: s.name })),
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
              value={draft.route}
              onValueChange={(v) => set('route', v)}
              options={ROUTES.map((r) => ({ value: r, label: t(`newTicket.routes.${r}`) }))}
              className="self-start"
            />
          </div>
          {draft.route === 'agent' && (
            <div className="flex flex-col gap-3 rounded-lg border border-dashed border-group-agent-border bg-group-agent-bg p-3">
              <Checkbox
                id={ids.ask}
                checked={draft.agentAskQuestions}
                onCheckedChange={(v) => set('agentAskQuestions', v)}
                label={t('newTicket.askFirst')}
              />
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-body text-fg">{t('newTicket.prMode')}</span>
                <Segmented<PrMode>
                  size="sm"
                  label={t('newTicket.prMode')}
                  value={draft.agentPrMode}
                  onValueChange={(v) => set('agentPrMode', v)}
                  options={[
                    { value: 'ready', label: t('newTicket.prModes.ready') },
                    { value: 'draft', label: t('newTicket.prModes.draft') },
                  ]}
                />
              </div>
              {draft.systemId === NO_SYSTEM && (
                <p className="text-caption text-fg-secondary">{t('newTicket.agentNeedsSystem')}</p>
              )}
            </div>
          )}
        </form>
      </Dialog>
      <Dialog
        open={confirmDiscard}
        onOpenChange={(next) => {
          if (!next) {
            setConfirmDiscard(false);
            setLeaveTo(null);
          }
        }}
        title={t('newTicket.discard.title')}
        description={t('newTicket.discard.body')}
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => {
                setConfirmDiscard(false);
                setLeaveTo(null);
              }}
            >
              {t('newTicket.discard.keep')}
            </Button>
            <Button variant="danger" onClick={discard}>
              {t('newTicket.discard.confirm')}
            </Button>
          </>
        }
      />
    </>
  );
}
