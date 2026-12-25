/** Words the agent bridge shares between main, the mock and the renderer: run states, problems and settings keys. */

export const RUN_STATES = [
  'queued',
  'starting',
  'running',
  'waiting',
  'paused',
  'interrupted',
  'stopped',
  'error',
  'done',
] as const;
export type RunState = (typeof RUN_STATES)[number];

/** Unfinished: a ticket has at most one of these (the agent_runs_one_active index says the same). */
export const ACTIVE_STATES: readonly RunState[] = ['queued', 'starting', 'running', 'waiting', 'paused', 'interrupted'];
/** States that take one of the `agents.maxConcurrent` slots. */
export const SLOT_STATES: readonly RunState[] = ['starting', 'running', 'waiting'];

export const isActiveState = (s: RunState): boolean => ACTIVE_STATES.includes(s);
export const takesSlot = (s: RunState): boolean => SLOT_STATES.includes(s);

/** Why a run needs a person, or why it never started. */
export const RUN_PROBLEMS = [
  /** worca is not installed, did not come up, or is a version PPM does not drive. */
  'WORCA_UNAVAILABLE',
  /** worca refused the start; the message is worca's. */
  'START_REFUSED',
  /** The start got no answer and no run with the ticket's tag showed up. */
  'START_NOT_CONFIRMED',
  /** The clone is gone, or is no longer the top of a git repo. */
  'PROJECT_DIR_INVALID',
  /** The run finished, but there is no PR for its branch. */
  'PR_NOT_OPENED',
  /** Requested changes: the branch has other commits on GitHub or in the clone, so the work does not fit on top. */
  'PR_BRANCH_MOVED',
  /** Requested changes: worca could not put the work on the PR's branch in the clone (checked out elsewhere, …). */
  'NOT_MERGED_BACK',
  /** Requested changes: git push was refused. */
  'PUSH_FAILED',
  /** Requested changes: the run ended without a new commit on the PR. */
  'PR_NOT_UPDATED',
  /** Requested changes: the PR was closed or merged on GitHub before the run started. */
  'PR_NOT_OPEN',
] as const;
export type RunProblem = (typeof RUN_PROBLEMS)[number];

/** Finished runs whose work is safe on a branch: Retry looks for the PR (or pushes) again instead of a new run. */
export const FINISHABLE_PROBLEMS: readonly RunProblem[] = ['PR_NOT_OPENED', 'NOT_MERGED_BACK', 'PUSH_FAILED'];

/** worca paused the run because its server was stopping, and resumes it by itself at its next start. */
export const PAUSE_DRAIN = 'drain';
export const PAUSE_USAGE_LIMIT = 'usage_limit';

/** Question kinds PPM answers itself; every other kind is answered in worca. */
export const ANSWERABLE_KINDS: readonly string[] = ['clarify', 'questions'];

export const TAG_KEY = 'ppm-ticket';
export const ticketTag = (key: string): string => `${TAG_KEY}:${key}`;

export const SETTING_MAX_CONCURRENT = 'agents.maxConcurrent';
export const SETTING_MOCK_MODE = 'agents.mockMode';
export const SETTING_DELETE_BRANCH = 'agents.deleteBranchOnMerge';
export const SETTING_KEEP_WORCA = 'worca.keepRunning';

export const DEFAULT_MAX_CONCURRENT = 2;
export const MAX_CONCURRENT_LIMIT = 8;

/** A stored setting is whatever was written; anything but a whole number in range means the default. */
export const readMaxConcurrent = (value: unknown): number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_CONCURRENT_LIMIT
    ? value
    : DEFAULT_MAX_CONCURRENT;
