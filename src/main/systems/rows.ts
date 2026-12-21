/** Rows of `systems` (with the 0003_github columns) as the contract's System, and their stored health. */
import type { CloneProgress, System, SystemHealthInfo } from '../../shared/api';
import { CLONE_STATES, type CloneState, isHealthCode } from '../../shared/systems';
import type { WorkflowSystem } from '../../shared/workflow/guards';
import type { GitHubRepoRow } from '../github/repos';
import type { SystemRow } from '../tickets/repo';

/** `health_json` → health; '{}' (never checked) or anything unreadable → null, which the guard reads as not ready. */
export function parseHealth(json: string | undefined): SystemHealthInfo | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json) as { ready?: unknown; reasons?: unknown; checkedAt?: unknown };
    if (typeof v.ready !== 'boolean' || !Array.isArray(v.reasons) || typeof v.checkedAt !== 'string') return null;
    const reasons = v.reasons.filter(isHealthCode);
    // A stored "ready" with reasons is contradictory: trust the reasons.
    const ready = v.ready && reasons.length === 0;
    return { ready, reason: reasons[0] ?? null, reasons, checkedAt: v.checkedAt };
  } catch {
    return null;
  }
}

/** What the workflow engine needs: ready, and the first reason as the refusal. */
export function workflowSystem(row: SystemRow): WorkflowSystem {
  const h = parseHealth(row.health_json);
  return { id: row.id, health: h ? (h.reason ? { ready: h.ready, reason: h.reason } : { ready: h.ready }) : null };
}

const cloneState = (s: string | undefined): CloneState =>
  (CLONE_STATES as readonly string[]).includes(s ?? '') ? (s as CloneState) : 'none';

export function toSystem(
  row: SystemRow,
  repo: GitHubRepoRow | undefined = undefined,
  progress: CloneProgress | null = null,
): System {
  return {
    id: row.id,
    spaceId: row.space_id,
    name: row.name,
    githubRepoId: row.github_repo_id ?? null,
    fullName: repo?.full_name ?? row.full_name ?? null,
    htmlUrl: repo?.html_url ?? null,
    private: repo ? repo.private === 1 : null,
    forkOf: repo?.fork ? repo.parent_full_name : null,
    localPath: row.local_path ?? null,
    clonedByPpm: row.cloned_by_ppm === 1,
    clone: { state: cloneState(row.clone_state), error: row.clone_error ?? null, progress },
    worcaProjectName: row.worca_project_name ?? null,
    health: parseHealth(row.health_json),
  };
}
