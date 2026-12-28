import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WorkflowEdge, WorkflowGraph } from '../../../shared/workflow/graph';
import { WALKTHROUGHS } from '../../../shared/workflow/layout';
import { ROUTES, type Route } from '../../../shared/workflow/statuses';
import { Button, CloseIcon, cx, IconButton, PauseIcon, PlayIcon } from '../../components/ui';
import { usePrefersReducedMotion } from '../../lib/motion';

export const STEP_MS = 2500;

export interface Walkthrough {
  route: Route;
  steps: readonly WorkflowEdge[];
  /** Index into `steps`. */
  at: number;
  playing: boolean;
  /** False with reduced motion: nothing advances or moves by itself. */
  motion: boolean;
  go(at: number): void;
  setPlaying(playing: boolean): void;
  stop(): void;
}

/** Following a ticket along one route, one arrow at a time. Null while not following. */
export function useWalkthrough(graph: WorkflowGraph): [Walkthrough | null, (route: Route | null) => void] {
  const motion = !usePrefersReducedMotion();
  const [state, setState] = useState<{ route: Route; at: number; playing: boolean } | null>(null);
  const start = useCallback((route: Route | null) => setState(route && { route, at: 0, playing: true }), []);
  const route = state?.route ?? null;
  const steps = useMemo(
    () => (route ? WALKTHROUGHS[route].flatMap((id) => graph.edges.find((e) => e.id === id) ?? []) : []),
    [graph, route],
  );
  const last = steps.length - 1;
  const at = state?.at ?? 0;
  const playing = motion && state?.playing === true && at < last;

  // biome-ignore lint/correctness/useExhaustiveDependencies: every step waits its own time, also after Back or Next
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => setState((s) => s && { ...s, at: s.at + 1 }), STEP_MS);
    return () => clearTimeout(timer);
  }, [playing, at, route]);

  useEffect(() => {
    if (!route) return;
    const onKey = (e: KeyboardEvent) => {
      // An open popover, dialog or menu takes Escape first. A tooltip does not: it opens by itself on focus.
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) {
        setState(null);
      }
    };
    // Capture: before Radix closes its layer, or the check above would come too late.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [route]);

  const walk = useMemo(
    (): Walkthrough | null =>
      route && {
        route,
        steps,
        at,
        playing,
        motion,
        go: (next) => setState((s) => s && { ...s, at: Math.min(last, Math.max(0, next)), playing: false }),
        // Play at the end starts over.
        setPlaying: (on) => setState((s) => s && { ...s, at: on && s.at >= last ? 0 : s.at, playing: on }),
        stop: () => setState(null),
      },
    [route, steps, at, playing, motion, last],
  );
  return [walk, start];
}

/** "Follow a ticket": one button per route; pressing the lit one stops. */
export function RoutePicker({ route, onChange }: { route: Route | null; onChange(route: Route | null): void }) {
  const { t } = useTranslation();
  return (
    <fieldset className="m-0 flex min-w-0 items-center gap-2 border-0 p-0">
      <legend className="float-left mr-2 p-0 text-label leading-8 text-fg-secondary">
        {t('workflow.follow.label')}
      </legend>
      {ROUTES.map((r) => (
        <Button
          key={r}
          aria-pressed={route === r}
          onClick={() => onChange(route === r ? null : r)}
          className={cx(route === r && 'border-accent bg-bg-nav-active text-fg-nav-active')}
        >
          {t(`workflow.follow.${r}`)}
        </Button>
      ))}
    </fieldset>
  );
}

/** Back, Play or Pause, Next, and what happens at this step. */
export function WalkthroughBar({ walk }: { walk: Walkthrough }) {
  const { t } = useTranslation();
  const { route, steps, at, playing, motion } = walk;
  const step = steps[at];
  return (
    <div className="flex min-w-0 items-center gap-3">
      <div className="flex shrink-0 items-center gap-1">
        {/* aria-disabled, not disabled: focus stays on the button when the first or last step is reached. */}
        <Button size="sm" aria-disabled={at === 0} onClick={() => walk.go(at - 1)}>
          {t('workflow.follow.back')}
        </Button>
        {motion && (
          <IconButton
            size="sm"
            variant="secondary"
            label={t(playing ? 'workflow.follow.pause' : 'workflow.follow.play')}
            onClick={() => walk.setPlaying(!playing)}
          >
            {playing ? <PauseIcon size="sm" /> : <PlayIcon size="sm" />}
          </IconButton>
        )}
        <Button size="sm" aria-disabled={at === steps.length - 1} onClick={() => walk.go(at + 1)}>
          {t('workflow.follow.next')}
        </Button>
      </div>
      <p aria-live="polite" data-testid="walkthrough-caption" className="min-w-0 text-label text-fg">
        <span className="mr-2 text-caption text-fg-muted tabular-nums">
          {t('workflow.follow.step', { step: at + 1, total: steps.length })}
        </span>
        {step && t(`workflow.walkthrough.${route}.${step.action}`)}
      </p>
      <IconButton size="sm" label={t('workflow.follow.exit')} onClick={walk.stop}>
        <CloseIcon size="sm" />
      </IconButton>
    </div>
  );
}
