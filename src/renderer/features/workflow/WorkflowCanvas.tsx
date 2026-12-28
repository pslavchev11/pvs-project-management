/**
 * The diagram on a React Flow canvas: a fixed layout to pan and zoom, nothing to drag, connect or delete. Every box
 * and every arrow's label is a real button, so React Flow's own focus and selection are off.
 */
import {
  type EdgeTypes,
  type NodeTypes,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Viewport,
} from '@xyflow/react';
import { type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TicketCounts } from '../../../shared/api';
import type { WorkflowGraph } from '../../../shared/workflow/graph';
import { FitIcon, IconButton, MinusIcon, PlusIcon, Popover } from '../../components/ui';
import { ActionEdge, type ActionEdgeType, ARROW_MARKER } from './ActionEdge';
import { AreaNode, type AreaNodeType } from './AreaNode';
import { ArrowDetails } from './ArrowDetails';
import type { Emphasis } from './emphasis';
import { moveName } from './labels';
import { StatusNode, type StatusNodeType } from './StatusNode';

const nodeTypes: NodeTypes = { status: StatusNode, area: AreaNode };
const edgeTypes: EdgeTypes = { action: ActionEdge };

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 1.5;
/** A big window shows the diagram larger, but not so large that it stops looking like the rest of the app. */
const MAX_FIT_ZOOM = 1.25;
const MARGIN = 16;

/** Everything drawn: boxes, areas, lines and labels. React Flow's own fitView only knows the boxes. */
export function graphBounds(graph: WorkflowGraph) {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const r of [...graph.nodes, ...graph.groups]) {
    xs.push(r.x, r.x + r.width);
    ys.push(r.y, r.y + r.height);
  }
  for (const e of graph.edges) {
    xs.push(e.label.x - e.label.width / 2, e.label.x + e.label.width / 2, ...e.points.map((p) => p.x));
    ys.push(...e.points.map((p) => p.y));
  }
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** The whole diagram in view and centred; or, where that would be too small to read, from its top left corner. */
export function fitTo(bounds: ReturnType<typeof graphBounds>, width: number, height: number) {
  const fit = Math.min((width - 2 * MARGIN) / bounds.width, (height - 2 * MARGIN) / bounds.height);
  const zoom = Math.min(MAX_FIT_ZOOM, Math.max(MIN_ZOOM, fit));
  const start = (room: number, size: number) => Math.max(MARGIN, (room - size * zoom) / 2);
  return { x: start(width, bounds.width) - bounds.x * zoom, y: start(height, bounds.height) - bounds.y * zoom, zoom };
}

export interface WorkflowCanvasProps {
  graph: WorkflowGraph;
  /** Null until counted. */
  counts: TicketCounts | null;
  emphasis: Emphasis;
  /** Send a dot along the current step's arrow. */
  motion: boolean;
  /** Under the diagram, beside the zoom buttons. */
  footer: ReactNode;
}

export function WorkflowCanvas(props: WorkflowCanvasProps) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}

function Canvas({ graph, counts, emphasis, motion, footer }: WorkflowCanvasProps) {
  const { t } = useTranslation();
  const { setViewport, getViewport, zoomIn, zoomOut } = useReactFlow();
  const [openEdge, setOpenEdge] = useState<string | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const shown = graph.edges.find((e) => e.id === openEdge);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const labels = frame.current?.querySelectorAll<HTMLElement>('[data-edge]') ?? [];
    setAnchor([...labels].find((e) => e.dataset.edge === openEdge) ?? null);
  }, [openEdge]);
  const bounds = useMemo(() => graphBounds(graph), [graph]);

  /** The view as fitDiagram left it. Any other view is one the user chose. */
  const lastFit = useRef<Viewport | null>(null);
  const fitDiagram = useCallback(() => {
    const el = frame.current;
    if (!el || el.clientWidth === 0) return;
    const fit = fitTo(bounds, el.clientWidth, el.clientHeight);
    // False while React Flow is not ready yet.
    void setViewport(fit).then((done) => {
      if (done) lastFit.current = fit;
    });
  }, [bounds, setViewport]);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    fitDiagram();
    // The canvas also changes size when the caption under it wraps: that must not undo the user's zoom or pan.
    const observer = new ResizeObserver(() => {
      const [fit, now] = [lastFit.current, getViewport()];
      const same = (a: number, b: number) => Math.abs(a - b) < 0.001;
      if (!fit || (same(fit.x, now.x) && same(fit.y, now.y) && same(fit.zoom, now.zoom))) fitDiagram();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [fitDiagram, getViewport]);

  const nodes = useMemo(
    (): (StatusNodeType | AreaNodeType)[] => [
      ...graph.groups.map(
        (area): AreaNodeType => ({
          id: `area-${area.route}`,
          type: 'area',
          position: { x: area.x, y: area.y },
          width: area.width,
          height: area.height,
          zIndex: -1,
          data: { area },
        }),
      ),
      ...graph.nodes.map(
        (box): StatusNodeType => ({
          id: box.id,
          type: 'status',
          position: { x: box.x, y: box.y },
          width: box.width,
          height: box.height,
          // Known up front, so the arrows are there before anything is measured.
          handles: (['source', 'target'] as const).map((type) => ({ type, position: Position.Top, x: 0, y: 0 })),
          data: { box, count: counts?.[box.id] ?? null, level: emphasis.node(box.id) },
        }),
      ),
    ],
    [graph, counts, emphasis],
  );
  const edges = useMemo(
    () =>
      graph.edges.map((edge): ActionEdgeType => {
        const level = emphasis.edge(edge);
        return {
          id: edge.id,
          type: 'action',
          source: edge.from,
          target: edge.to,
          // The label is the button; the line is a picture of it.
          domAttributes: { 'aria-hidden': true },
          data: {
            edge,
            level,
            moving: motion && level === 'current',
            open: openEdge === edge.id,
            onToggle: () => setOpenEdge((now) => (now === edge.id ? null : edge.id)),
          },
        };
      }),
    [graph, emphasis, motion, openEdge],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <svg aria-hidden="true" className="absolute size-0">
        <defs>
          <marker
            id={ARROW_MARKER}
            viewBox="0 0 8 8"
            refX="7"
            refY="4"
            markerWidth="9"
            markerHeight="9"
            markerUnits="userSpaceOnUse"
            orient="auto"
          >
            <path d="M0 0.5 L7.5 4 L0 7.5 z" fill="context-stroke" />
          </marker>
        </defs>
      </svg>
      <p id={hintId} className="sr-only">
        {t('workflow.diagramHint')}
      </p>
      <section
        ref={frame}
        aria-label={t('workflow.diagram')}
        aria-describedby={hintId}
        className="min-h-0 flex-1"
        data-testid="workflow-canvas"
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onEdgeClick={(_, e) => setOpenEdge(e.id)}
          minZoom={MIN_ZOOM}
          maxZoom={MAX_ZOOM}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          zoomOnDoubleClick={false}
          // Its shortcuts (Space to pan, Backspace to delete, …) would get in the way of the buttons.
          disableKeyboardA11y
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          panActivationKeyCode={null}
        />
      </section>
      <Popover
        anchor={anchor}
        onClose={() => setOpenEdge(null)}
        title={shown && moveName(t, shown)}
        openers="[data-edge], .react-flow__edge"
      >
        {shown && <ArrowDetails edge={shown} t={t} />}
      </Popover>
      <div className="flex min-h-12 shrink-0 items-center gap-4 border-t border-border px-4 py-2">
        <div className="min-w-0 flex-1">{footer}</div>
        <div className="flex shrink-0 items-center gap-1">
          <IconButton label={t('workflow.zoom.out')} size="sm" onClick={() => void zoomOut()}>
            <MinusIcon size="sm" />
          </IconButton>
          <IconButton label={t('workflow.zoom.in')} size="sm" onClick={() => void zoomIn()}>
            <PlusIcon size="sm" />
          </IconButton>
          <IconButton label={t('workflow.zoom.fit')} size="sm" onClick={fitDiagram}>
            <FitIcon size="sm" />
          </IconButton>
        </div>
      </div>
    </div>
  );
}
