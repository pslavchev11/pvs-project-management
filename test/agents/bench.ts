/** A real in-memory database with a space, a healthy system and agent tickets, for the bridge tests. */
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../src/main/db/client';
import { createTicketService, type TicketServiceDeps } from '../../src/main/tickets/service';
import type { Ticket } from '../../src/shared/api';
import { localHuman } from '../../src/shared/workflow/machine';

export const REPO = 'octo/widgets';
export const me = localHuman();

export function createBench(options: { projectDir?: string; deps?: Partial<TicketServiceDeps>; file?: string } = {}) {
  const { db } = openDatabase(options.file ?? ':memory:');
  const tickets = createTicketService({ db, ...options.deps });
  const space = tickets.listSpaces()[0] ?? tickets.createSpace({ key: 'TRV', name: 'Travelmc' });
  const existing = tickets.listSystems(space.id)[0];
  const systemId = existing?.id ?? tickets.createSystem({ spaceId: space.id, name: 'widgets' }).id;
  const setHealth = (reasons: string[]) =>
    db
      .prepare('UPDATE systems SET health_json = ? WHERE id = ?')
      .run(JSON.stringify({ ready: reasons.length === 0, reasons, checkedAt: '2026-12-01T00:00:00.000Z' }), systemId);
  if (!existing) {
    db.prepare("UPDATE systems SET full_name = ?, local_path = ?, clone_state = 'ready' WHERE id = ?").run(
      REPO,
      options.projectDir ?? 'C:/repo',
      systemId,
    );
    setHealth([]);
  }
  /** An agent ticket at the bottom of Ready. */
  const readyTicket = (title: string, extra: { agentAskQuestions?: boolean } = {}): Ticket => {
    const t = tickets.create(
      {
        spaceId: space.id,
        title,
        descriptionMd: `Do ${title}.`,
        type: 'bug',
        route: 'agent',
        systemId,
        owner: null,
        agentAskQuestions: true,
        agentPrMode: 'ready',
        ...extra,
      },
      me,
    );
    tickets.transition({ id: t.id, action: 'approve' }, me);
    return tickets.transition({ id: t.id, action: 'mark_ready' }, me).ticket;
  };
  return { db: db as DatabaseSync, tickets, space, systemId, setHealth, readyTicket, close: () => db.close() };
}
export type Bench = ReturnType<typeof createBench>;
