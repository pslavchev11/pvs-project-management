import { useReactFlow } from '@xyflow/react';
import type { FocusEvent } from 'react';
import type { XY } from '../../../shared/workflow/layout';

/** Tab can reach a box or an arrow that is panned out of sight: bring its centre into view. */
export function useRevealOnFocus({ x, y }: XY) {
  const { setCenter, getZoom } = useReactFlow();
  return (e: FocusEvent<HTMLElement>) => {
    const canvas = e.currentTarget.closest('.react-flow')?.getBoundingClientRect();
    if (!canvas || !e.currentTarget.matches(':focus-visible')) return;
    const own = e.currentTarget.getBoundingClientRect();
    const inside =
      own.left >= canvas.left && own.right <= canvas.right && own.top >= canvas.top && own.bottom <= canvas.bottom;
    if (!inside) void setCenter(x, y, { zoom: getZoom() });
  };
}
