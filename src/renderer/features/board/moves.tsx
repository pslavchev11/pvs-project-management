/**
 * What a move means, wherever it starts: a drop on a column, the Move to menu, a button in the drawer, the bulk
 * "Mark ready" in the backlog. It asks for text when the action needs it, confirms a merge, sends an agent-start
 * request instead of moving, and reports failures as toasts. Focus goes back to the card afterwards.
 */
import { type ReactNode, useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DropPosition, MergeMethod, PrSummary, Ticket } from '../../../shared/api';
import type { PpmError } from '../../../shared/result';
import type { ActionId, Requirement } from '../../../shared/workflow/actions';
import type { Status } from '../../../shared/workflow/statuses';
import { useApi } from '../../app/preferences';
import { useToast } from '../../components/ui';
import { type Outcome, useTicketWrites } from '../../data/writes';
import { errorText } from '../../lib/labels';
import { ActionInputDialog, type ActionInputRequest } from './ActionInputDialog';
import { MergeDialog, type MergeRequest } from './MergeDialog';

export interface MoveSpec {
  ticket: Ticket;
  action: ActionId;
  to: Status;
  requires: readonly Requirement[];
  mode: 'apply' | 'request';
  optimistic: boolean;
  /** From drag start (or when the menu opened), so a card changed meanwhile is refused, not moved blindly. */
  expectedVersion: number;
  position?: DropPosition | null;
  /** For a merge: the PR shown in the confirmation, and the method. */
  pr?: PrSummary | null;
  method?: MergeMethod;
  /** Where the move started: a conflict reads "Changed while you were dragging" for a drag. */
  via: 'drag' | 'menu' | 'button';
}

/** A card that should have focus. A moved card remounts in its new column, so the claim outlives one frame. */
let focusClaim: { id: string; until: number } | null = null;
const FOCUS_CLAIM_MS = 1500;

const cardElement = (id: string) =>
  document.querySelector<HTMLElement>(`[data-ticket-id="${CSS.escape(id)}"][tabindex]`);

/** Put keyboard focus back on a card (after a dialog, or a menu that moved it), also once it has re-rendered. */
export function focusTicket(id: string): void {
  focusClaim = { id, until: Date.now() + FOCUS_CLAIM_MS };
  requestAnimationFrame(() => cardElement(id)?.focus());
}

/** Called by a card when it mounts: take focus if it was promised and nothing else has it meanwhile. */
export function claimFocus(id: string): void {
  if (!focusClaim || focusClaim.id !== id) return;
  if (Date.now() > focusClaim.until) {
    focusClaim = null;
    return;
  }
  const active = document.activeElement;
  if (active && active !== document.body && active.isConnected) return;
  cardElement(id)?.focus();
}

/** Open a dialog and wait for its answer (null when cancelled). */
const ask = <T,>(answer: { current: ((value: string | null) => void) | null }, open: () => void): Promise<T | null> =>
  new Promise((resolve) => {
    answer.current = resolve as (value: string | null) => void;
    open();
  });

export function useMoves(): { run(spec: MoveSpec): Promise<boolean>; dialogs: ReactNode } {
  const { t } = useTranslation();
  const toast = useToast();
  const api = useApi();
  const writes = useTicketWrites();
  const [input, setInput] = useState<ActionInputRequest | null>(null);
  const [merge, setMerge] = useState<MergeRequest | null>(null);
  // The answer of the dialog that is open now.
  const answer = useRef<((value: string | null) => void) | null>(null);
  /** The move a dialog was opened for: on close, focus goes back to its card (from the board, not the drawer). */
  const asking = useRef<Pick<MoveSpec, 'via'> & { id: string }>(null);

  const report = useCallback(
    (spec: MoveSpec, error: PpmError) => {
      const conflict = error.code === 'CONFLICT';
      toast({
        tone: 'danger',
        title: conflict && spec.via !== 'drag' ? t('errors.conflictEdit') : errorText(t, error),
        description: conflict ? t('errors.conflictBody', { key: spec.ticket.key }) : spec.ticket.key,
      });
    },
    [t, toast],
  );

  const run = useCallback(
    async (spec: MoveSpec): Promise<boolean> => {
      asking.current = { id: spec.ticket.id, via: spec.via };
      let outcome: Outcome<unknown>;
      if (spec.action === 'merge_pr') {
        // The commit you are shown is the commit that gets merged; without one, ask GitHub first.
        let pr = spec.pr ?? null;
        if (!pr?.headSha) {
          const read = await api.invoke('agents.refreshPr', { ticketId: spec.ticket.id });
          if (!read.ok) {
            report(spec, read.error);
            return false;
          }
          pr = read.value;
        }
        const method = spec.method ?? pr?.mergeMethod ?? 'squash';
        const ok = await ask<string>(answer, () => setMerge({ ticket: spec.ticket, pr, method }));
        if (ok === null) {
          focusTicket(spec.ticket.id);
          return false;
        }
        outcome = await writes.mergePr({
          ticket: spec.ticket,
          expectedVersion: spec.expectedVersion,
          method,
          sha: pr?.headSha ?? '',
          markReady: pr?.draft ?? false,
        });
      } else if (spec.mode === 'request') {
        outcome = await writes.requestAgentStart({ ticket: spec.ticket, expectedVersion: spec.expectedVersion });
      } else {
        const field = spec.requires[0];
        let text: string | null = null;
        if (field) {
          text = await ask<string>(answer, () => setInput({ ticket: spec.ticket, action: spec.action, field }));
          // Cancelled: the card never moved; it stays put and gets focus back.
          if (text === null) {
            focusTicket(spec.ticket.id);
            return false;
          }
        }
        outcome = await writes.transition({
          ticket: spec.ticket,
          action: spec.action,
          to: spec.to,
          expectedVersion: spec.expectedVersion,
          input: field && text !== null ? { [field]: text } : {},
          position: spec.position ?? null,
          optimistic: spec.optimistic,
        });
      }
      if (!outcome.ok) report(spec, outcome.error);
      if (spec.via !== 'button') focusTicket(spec.ticket.id);
      return outcome.ok;
    },
    [api, writes, report],
  );

  const close = (value: string | null) => {
    const resolve = answer.current;
    answer.current = null;
    setInput(null);
    setMerge(null);
    resolve?.(value);
  };

  const returnFocus = (e: Event) => {
    const from = asking.current;
    if (!from || from.via === 'button') return;
    e.preventDefault();
    focusTicket(from.id);
    cardElement(from.id)?.focus();
  };

  const dialogs = (
    <>
      <ActionInputDialog
        request={input}
        onSubmit={(text) => close(text)}
        onCancel={() => close(null)}
        onCloseAutoFocus={returnFocus}
      />
      <MergeDialog
        request={merge}
        onConfirm={() => close('ok')}
        onCancel={() => close(null)}
        onCloseAutoFocus={returnFocus}
      />
    </>
  );
  return { run, dialogs };
}
