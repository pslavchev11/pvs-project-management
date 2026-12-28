import { BaseEdge, type Edge, EdgeLabelRenderer, type EdgeProps } from '@xyflow/react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WorkflowEdge } from '../../../shared/workflow/graph';
import type { XY } from '../../../shared/workflow/layout';
import { cx, Popover } from '../../components/ui';
import { ArrowDetails } from './ArrowDetails';
import type { Level } from './emphasis';
import { boxName, moveName, WhoBadges, whoText } from './labels';
import { useRevealOnFocus } from './useRevealOnFocus';

export type ActionEdgeType = Edge<
  {
    edge: WorkflowEdge;
    level: Level;
    /** Send a dot along the arrow (a walkthrough step, unless motion is reduced). */
    moving: boolean;
    open: boolean;
    onOpenChange(open: boolean): void;
  },
  'action'
>;

export const ARROW_MARKER = 'workflow-arrow';
const RADIUS = 8;

/** The corners as an SVG path, each rounded a little. */
export function roundedPath(points: readonly XY[]): string {
  const toward = (from: XY, to: XY, by: number): XY => ({
    x: from.x + Math.sign(to.x - from.x) * by,
    y: from.y + Math.sign(to.y - from.y) * by,
  });
  const length = (a: XY, b: XY) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  return points
    .map((p, i) => {
      const before = points[i - 1];
      const after = points[i + 1];
      if (!before) return `M ${p.x} ${p.y}`;
      if (!after) return `L ${p.x} ${p.y}`;
      const r = Math.min(RADIUS, length(before, p) / 2, length(p, after) / 2);
      const a = toward(p, before, r);
      const b = toward(p, after, r);
      return `L ${a.x} ${a.y} Q ${p.x} ${p.y} ${b.x} ${b.y}`;
    })
    .join(' ');
}

/** Amber dashes for the agent, grey dots for GitHub, a solid accent line for people. */
const LINE = {
  agent: { stroke: 'var(--color-group-agent-border)', strokeDasharray: '6 4' },
  system: { stroke: 'var(--color-border-control)', strokeDasharray: '1.5 4', strokeLinecap: 'round' },
  human: { stroke: 'var(--color-accent)' },
} as const;

/** One move: its line, and a label that says what it is called and who makes it, and opens the details. */
export function ActionEdge({ data }: EdgeProps<ActionEdgeType>) {
  const { t } = useTranslation();
  const [hovered, setHovered] = useState(false);
  const reveal = useRevealOnFocus(data?.edge.label ?? { x: 0, y: 0 });
  if (!data) return null;
  const { edge, level, moving, open, onOpenChange } = data;
  const path = roundedPath(edge.points);
  const lit = hovered || open || level === 'current';
  const dim = level === 'dim' && !lit;
  const hover = { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) };
  return (
    <>
      <g data-line={edge.id} opacity={dim ? 0.25 : edge.faint && !lit ? 0.6 : 1} {...hover}>
        <BaseEdge
          path={path}
          interactionWidth={14}
          markerEnd={`url(#${ARROW_MARKER})`}
          style={{ ...LINE[edge.actor], strokeWidth: lit ? 2.5 : 1.5 }}
        />
      </g>
      {moving && (
        <circle
          r={5}
          className="animate-along-path fill-fg"
          style={{ offsetPath: `path("${path}")` }}
          data-testid="dot"
        />
      )}
      <EdgeLabelRenderer>
        <Popover
          title={moveName(t, edge)}
          open={open}
          onOpenChange={onOpenChange}
          trigger={
            <button
              type="button"
              data-edge={edge.id}
              data-level={level}
              aria-label={t('workflow.edge', {
                move: moveName(t, edge),
                from: boxName(t, edge.from),
                to: boxName(t, edge.to),
                who: whoText(t, edge),
              })}
              onFocus={reveal}
              {...hover}
              style={{
                transform: `translate(-50%, -50%) translate(${edge.label.x}px, ${edge.label.y}px)`,
                maxWidth: edge.label.width,
              }}
              className={cx(
                'nopan pointer-events-auto absolute flex w-max cursor-pointer items-center gap-1.5 rounded-md border bg-bg-raised px-1.5 py-0.5 text-left text-caption text-fg',
                'transition-[background-color,border-color,opacity] duration-150 ease-standard hover:bg-bg-control-hover focus-visible:opacity-100',
                lit ? 'border-accent' : 'border-border',
                dim && 'opacity-25',
              )}
            >
              <span className="min-w-0">{moveName(t, edge)}</span>
              <WhoBadges edge={edge} t={t} />
            </button>
          }
        >
          <ArrowDetails edge={edge} t={t} />
        </Popover>
      </EdgeLabelRenderer>
    </>
  );
}
