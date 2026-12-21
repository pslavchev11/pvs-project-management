import type { Announcements, DndContextProps } from '@dnd-kit/core';
import type { TFunction } from 'i18next';

type Over = Parameters<NonNullable<Announcements['onDragOver']>>[0]['over'];

/**
 * dnd-kit's live-region text, translated: what was picked up, where it is over, where it landed. `name` turns a
 * draggable id into a ticket key, `where` a droppable into "Ready" or "position 3".
 */
export function dndAccessibility(
  t: TFunction,
  name: (id: string | number) => string,
  where: (over: NonNullable<Over>) => string,
): NonNullable<DndContextProps['accessibility']> {
  return {
    announcements: {
      onDragStart: ({ active }) => t('board.dnd.picked', { key: name(active.id) }),
      onDragOver: ({ active, over }) =>
        over ? t('board.dnd.over', { key: name(active.id), column: where(over) }) : t('board.dnd.nowhere'),
      onDragEnd: ({ active, over }) =>
        over ? t('board.dnd.dropped', { key: name(active.id), column: where(over) }) : t('board.dnd.cancelled'),
      onDragCancel: () => t('board.dnd.cancelled'),
    },
    screenReaderInstructions: { draggable: t('board.dnd.instructions') },
  };
}
