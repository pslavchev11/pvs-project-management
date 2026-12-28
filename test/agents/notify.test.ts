import { describe, expect, it } from 'vitest';
import { createNotifier, type Notice, noticeFor } from '../../src/main/notify';
import type { Ticket } from '../../src/shared/api';

const ticket = { key: 'TRV-1', title: 'Fix it', status: 'needs_human', spaceId: 'S2' } as Ticket;

describe('notifications', () => {
  it('speak the UI language, and only for the two hand-backs', () => {
    expect(noticeFor(ticket, 'en')).toEqual({ title: 'TRV-1 · Needs you', body: 'Fix it' });
    expect(noticeFor({ ...ticket, status: 'in_review' }, 'bg')?.title).toBe('TRV-1 · Готов за преглед');
    expect(noticeFor({ ...ticket, status: 'in_progress' }, 'en')).toBeNull();
  });

  it('stay quiet while the window has the focus; a click opens the ticket', () => {
    const shown: Notice[] = [];
    const opened: string[] = [];
    let focused = true;
    const notify = createNotifier({
      language: () => null,
      isFocused: () => focused,
      show: (n, onClick) => {
        shown.push(n);
        onClick();
      },
      open: (t) => opened.push(`${t.spaceId} ${t.key}`),
    });
    notify(ticket);
    expect(shown).toEqual([]);
    focused = false;
    notify(ticket);
    expect(shown).toHaveLength(1);
    expect(opened).toEqual(['S2 TRV-1']);
  });
});
