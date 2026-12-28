import { useReactFlow } from '@xyflow/react';
import type { FocusEvent } from 'react';
import type { XY } from '../../../shared/workflow/layout';

/** Tab can reach a box or an arrow that is panned out of sight: bring its centre into view. */
export function useRevealOnFocus({ x, y }: XY) {
  const { setCenter, getViewport } = useReactFlow();
  return (e: FocusEvent<HTMLElement>) => {
    const canvas = e.currentTarget.closest('.react-flow');
    if (!canvas || !e.currentTarget.matches(':focus-visible')) return;
    // Worked out from the viewport, not measured on screen: the browser has just scrolled the canvas to show the
    // element, and React Flow is about to undo that.
    const view = getViewport();
    const size = e.currentTarget.getBoundingClientRect();
    const hidden = (centre: number, half: number, room: number) => centre - half < 0 || centre + half > room;
    if (
      hidden(x * view.zoom + view.x, size.width / 2, canvas.clientWidth) ||
      hidden(y * view.zoom + view.y, size.height / 2, canvas.clientHeight)
    ) {
      void setCenter(x, y, { zoom: view.zoom });
    }
  };
}
