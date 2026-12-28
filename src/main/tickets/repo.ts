/**
 * SQL for spaces, systems, tickets and ticket events. Rows only, no rules: the workflow lives in src/shared/workflow
 * and transactions in service.ts. Nothing here updates or deletes ticket_events.
 */
import type { DatabaseSync } from 'node:sqlite';

export interface SpaceRow {
  id: string;
  key: string;
  name: string;
  next_number: number;
  created_at: string;
}

export interface SystemRow {
  id: string;
  space_id: string;
  name: string;
  created_at: string;
  // From 0003_github (PLAN-github-systems); a row inserted by insertSystem gets the column defaults.
  github_repo_id?: number | null;
  full_name?: string | null;
  local_path?: string | null;
  cloned_by_ppm?: number;
  clone_state?: string;
  clone_error?: string | null;
  worca_project_name?: string | null;
  health_json?: string;
}

export interface TicketRow {
  id: string;
  space_id: string;
  number: number;
  title: string;
  description_md: string;
  type: string;
  status: string;
  route: string;
  system_id: string | null;
  requester: string;
  owner: string | null;
  rank: string | null;
  agent_ask_questions: number;
  agent_pr_mode: string;
  version: number;
  created_at: string;
  updated_at: string;
}

/** A ticket row joined with its space's key. */
export type TicketWithKeyRow = TicketRow & { space_key: string };

export interface TicketEventRow {
  id: number;
  ticket_id: string;
  at: string;
  actor_kind: string;
  actor: string;
  role: string | null;
  action: string;
  from_status: string | null;
  to_status: string | null;
  payload_json: string;
}

/** Columns a ticket update may change. `version` and `updated_at` are set by `updateTicket` itself. */
export const UPDATABLE_COLUMNS = [
  'title',
  'description_md',
  'type',
  'status',
  'route',
  'system_id',
  'owner',
  'rank',
  'agent_ask_questions',
  'agent_pr_mode',
] as const;
export type TicketUpdate = Partial<Pick<TicketRow, (typeof UPDATABLE_COLUMNS)[number]>>;

const TICKET_SELECT = 'SELECT t.*, s.key AS space_key FROM tickets t JOIN spaces s ON s.id = t.space_id';

export type TicketsRepo = ReturnType<typeof createTicketsRepo>;

export function createTicketsRepo(db: DatabaseSync) {
  const q = {
    insertSpace: db.prepare('INSERT INTO spaces (id, key, name, next_number, created_at) VALUES (?, ?, ?, 1, ?)'),
    getSpace: db.prepare('SELECT * FROM spaces WHERE id = ?'),
    listSpaces: db.prepare('SELECT * FROM spaces ORDER BY name, key'),
    takeNumber: db.prepare(
      'UPDATE spaces SET next_number = next_number + 1 WHERE id = ? RETURNING next_number - 1 AS number',
    ),
    insertSystem: db.prepare('INSERT INTO systems (id, space_id, name, created_at) VALUES (?, ?, ?, ?)'),
    getSystem: db.prepare('SELECT * FROM systems WHERE id = ?'),
    listSystems: db.prepare('SELECT * FROM systems WHERE space_id = ? ORDER BY name'),
    insertTicket: db.prepare(
      `INSERT INTO tickets (id, space_id, number, title, description_md, type, status, route, system_id, requester,
         owner, rank, agent_ask_questions, agent_pr_mode, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    getTicket: db.prepare(`${TICKET_SELECT} WHERE t.id = ?`),
    listTickets: db.prepare(`${TICKET_SELECT} WHERE t.space_id = ? ORDER BY t.status, t.rank, t.updated_at DESC`),
    countByStatusAndRoute: db.prepare(
      'SELECT status, route, COUNT(*) AS count FROM tickets WHERE space_id = ? GROUP BY status, route',
    ),
    lastRank: db.prepare('SELECT MAX(rank) AS rank FROM tickets WHERE space_id = ? AND status = ?'),
    insertEvent: db.prepare(
      `INSERT INTO ticket_events (ticket_id, at, actor_kind, actor, role, action, from_status, to_status, payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    listEvents: db.prepare('SELECT * FROM ticket_events WHERE ticket_id = ? ORDER BY id'),
  };

  return {
    insertSpace(row: Omit<SpaceRow, 'next_number'>): void {
      q.insertSpace.run(row.id, row.key, row.name, row.created_at);
    },
    getSpace: (id: string) => q.getSpace.get(id) as SpaceRow | undefined,
    listSpaces: () => q.listSpaces.all() as unknown as SpaceRow[],

    /** Take the space's next ticket number and advance it. Call inside the transaction that inserts the ticket. */
    takeTicketNumber(spaceId: string): number | null {
      const row = q.takeNumber.get(spaceId) as { number: number } | undefined;
      return row ? row.number : null;
    },

    insertSystem(row: SystemRow): void {
      q.insertSystem.run(row.id, row.space_id, row.name, row.created_at);
    },
    getSystem: (id: string) => q.getSystem.get(id) as SystemRow | undefined,
    listSystems: (spaceId: string) => q.listSystems.all(spaceId) as unknown as SystemRow[],

    insertTicket(row: TicketRow): void {
      q.insertTicket.run(
        row.id,
        row.space_id,
        row.number,
        row.title,
        row.description_md,
        row.type,
        row.status,
        row.route,
        row.system_id,
        row.requester,
        row.owner,
        row.rank,
        row.agent_ask_questions,
        row.agent_pr_mode,
        row.version,
        row.created_at,
        row.updated_at,
      );
    },
    getTicket: (id: string) => q.getTicket.get(id) as TicketWithKeyRow | undefined,
    listTickets: (spaceId: string) => q.listTickets.all(spaceId) as unknown as TicketWithKeyRow[],

    countByStatusAndRoute: (spaceId: string) =>
      q.countByStatusAndRoute.all(spaceId) as unknown as { status: string; route: string; count: number }[],

    /**
     * Set `fields`, bump `version` and `updated_at`, but only if the row is still at `expectedVersion`.
     * Returns false when nothing changed (wrong version or no such ticket).
     */
    updateTicket(id: string, expectedVersion: number, fields: TicketUpdate, updatedAt: string): boolean {
      const columns = UPDATABLE_COLUMNS.filter((c) => Object.hasOwn(fields, c));
      const sets = [...columns.map((c) => `${c} = ?`), 'version = version + 1', 'updated_at = ?'];
      const values = columns.map((c) => fields[c] ?? null);
      const result = db
        .prepare(`UPDATE tickets SET ${sets.join(', ')} WHERE id = ? AND version = ?`)
        .run(...values, updatedAt, id, expectedVersion);
      return Number(result.changes) === 1;
    },

    /** The highest rank in one column of a space, or null when the column has no ranked card. */
    lastRank(spaceId: string, status: string): string | null {
      return (q.lastRank.get(spaceId, status) as { rank: string | null }).rank;
    },

    insertEvent(row: Omit<TicketEventRow, 'id'>): number {
      const r = q.insertEvent.run(
        row.ticket_id,
        row.at,
        row.actor_kind,
        row.actor,
        row.role,
        row.action,
        row.from_status,
        row.to_status,
        row.payload_json,
      );
      return Number(r.lastInsertRowid);
    },
    listEvents: (ticketId: string) => q.listEvents.all(ticketId) as unknown as TicketEventRow[],
  };
}
