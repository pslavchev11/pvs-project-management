/**
 * The PpmApi contract: every request, response and event that crosses between the renderer and the main process.
 *
 * The main process (src/main/ipc) and the in-memory mock (src/renderer/api/mock.ts) both implement `PpmHandlers`,
 * so a change here breaks both at compile time. Both validate input and output with these same schemas at runtime.
 */
import { z } from 'zod';
import type { Result } from './result';
import { CLONE_STATES, HEALTH_CODES } from './systems';
import type { ThemePreference } from './theme';
import { ACTION_IDS, REQUIREMENTS } from './workflow/actions';
import { ACTOR_KINDS, PR_STATES, ROLES, ROUTES, STATUSES, TICKET_TYPES } from './workflow/statuses';

// ---------------------------------------------------------------------------------------------------------------
// Shapes

export const AppInfoSchema = z.object({
  name: z.string(),
  productName: z.string(),
  version: z.string(),
  /** 'electron' when served by main, 'mock' when the renderer runs in a plain browser. */
  runtime: z.enum(['electron', 'mock']),
  versions: z.object({ electron: z.string(), chrome: z.string(), node: z.string() }),
  platform: z.string(),
  arch: z.string(),
  isPackaged: z.boolean(),
  paths: z.object({ userData: z.string(), db: z.string(), logs: z.string() }),
});
export type AppInfo = z.infer<typeof AppInfoSchema>;

export const TOOL_NAMES = ['git', 'gh', 'worca', 'claude', 'node'] as const;
export const ToolNameSchema = z.enum(TOOL_NAMES);
export type ToolName = z.infer<typeof ToolNameSchema>;

export const ToolStatusSchema = z.object({
  name: ToolNameSchema,
  /** ok = found and new enough; missing = not on PATH; too-old = below `minVersion`; error = found but --version failed. */
  status: z.enum(['ok', 'missing', 'too-old', 'error']),
  path: z.string().nullable(),
  version: z.string().nullable(),
  minVersion: z.string().nullable(),
  message: z.string().nullable(),
});
export type ToolStatus = z.infer<typeof ToolStatusSchema>;

export const ToolsReportSchema = z.object({
  tools: z.array(ToolStatusSchema),
  /** False when node is missing or older than worca's minimum (22.19). */
  worcaCanRun: z.boolean(),
  checkedAt: z.iso.datetime(),
});
export type ToolsReport = z.infer<typeof ToolsReportSchema>;

/** Dotted lower-case keys, e.g. `ui.language`. */
export const SettingKeySchema = z
  .string()
  .regex(/^[a-z][a-z0-9]*(\.[a-z][a-zA-Z0-9]*)*$/, 'dotted lower-case key')
  .max(64);

export const SettingEntrySchema = z.object({ key: SettingKeySchema, value: z.json() });
export type SettingEntry = z.infer<typeof SettingEntrySchema>;

// --- tickets (PLAN-ticket-workflow-engine) ----------------------------------------------------------------------

export const StatusSchema = z.enum(STATUSES);
export const RouteSchema = z.enum(ROUTES);
export const RoleSchema = z.enum(ROLES);
export const ActorKindSchema = z.enum(ACTOR_KINDS);
export const TicketTypeSchema = z.enum(TICKET_TYPES);
export const ActionIdSchema = z.enum(ACTION_IDS);
export const RequirementSchema = z.enum(REQUIREMENTS);
export const AgentPrModeSchema = z.enum(['draft', 'ready']);

export const SpaceKeySchema = z
  .string()
  .regex(/^[A-Z][A-Z0-9]{1,5}$/, '2–6 capitals or digits, starting with a capital');

export const SpaceSchema = z.object({
  id: z.string(),
  key: SpaceKeySchema,
  name: z.string().min(1).max(100),
  createdAt: z.iso.datetime(),
});
export type Space = z.infer<typeof SpaceSchema>;

export const TicketSchema = z.object({
  id: z.string(),
  spaceId: z.string(),
  /** `TRV-12`: the space key and the ticket number. */
  key: z.string(),
  number: z.number().int().positive(),
  title: z.string().min(1).max(200),
  descriptionMd: z.string(),
  type: TicketTypeSchema,
  status: StatusSchema,
  route: RouteSchema,
  systemId: z.string().nullable(),
  requester: z.string(),
  owner: z.string().nullable(),
  /** Fractional index inside Backlog/Ready; null elsewhere. */
  rank: z.string().nullable(),
  agentAskQuestions: z.boolean(),
  agentPrMode: AgentPrModeSchema,
  /** Bumped on every change. Send it back as `expectedVersion`; a stale one answers CONFLICT. */
  version: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Ticket = z.infer<typeof TicketSchema>;

export const TicketEventSchema = z.object({
  id: z.number().int(),
  ticketId: z.string(),
  at: z.iso.datetime(),
  actorKind: ActorKindSchema,
  actor: z.string(),
  role: RoleSchema.nullable(),
  /** A workflow action id, or `created` / `edited`. */
  action: z.string(),
  from: StatusSchema.nullable(),
  to: StatusSchema.nullable(),
  payload: z.record(z.string(), z.json()),
});
export type TicketEvent = z.infer<typeof TicketEventSchema>;

export const RefusalSchema = z.object({
  code: z.string(),
  reason: z.string().nullable(),
  message: z.string(),
});

/** One action button in the ticket drawer: available, or refused with the reason (for the tooltip). */
export const ActionOptionSchema = z.object({
  action: ActionIdSchema,
  to: StatusSchema,
  requires: z.array(RequirementSchema),
  mode: z.enum(['apply', 'request']),
  optimistic: z.boolean(),
  refusal: RefusalSchema.nullable(),
});
export type ActionOption = z.infer<typeof ActionOptionSchema>;

export const DropTargetSchema = z.object({
  status: StatusSchema,
  action: ActionIdSchema,
  mode: z.enum(['apply', 'request']),
  optimistic: z.boolean(),
  requires: z.array(RequirementSchema),
});

export const HealthCodeSchema = z.enum(HEALTH_CODES);

export const SystemHealthSchema = z.object({
  ready: z.boolean(),
  /** The first of `reasons`: the one to fix first, and the one the dimmed Ready column shows. */
  reason: HealthCodeSchema.nullable(),
  reasons: z.array(HealthCodeSchema),
  checkedAt: z.iso.datetime(),
});
export type SystemHealthInfo = z.infer<typeof SystemHealthSchema>;

export const CloneProgressSchema = z.object({
  /** git's own phase, e.g. `Receiving objects`. */
  phase: z.string(),
  percent: z.number().min(0).max(100).nullable(),
});
export type CloneProgress = z.infer<typeof CloneProgressSchema>;

/** A system of a space: one of your personal GitHub repos, its local copy, and whether an agent ticket can run on it. */
export const SystemSchema = z.object({
  id: z.string(),
  spaceId: z.string(),
  name: z.string(),
  /** The GitHub repo id (stable across renames); null only for systems made before PLAN-github-systems. */
  githubRepoId: z.number().int().nullable(),
  /** Last known `owner/repo`: a label, the id is what counts. */
  fullName: z.string().nullable(),
  htmlUrl: z.string().nullable(),
  private: z.boolean().nullable(),
  /** `owner/repo` of the parent when the repo is a fork. */
  forkOf: z.string().nullable(),
  localPath: z.string().nullable(),
  /** False for a folder PPM found and reused: PPM only reads origin and HEAD there, never changes it. */
  clonedByPpm: z.boolean(),
  clone: z.object({
    state: z.enum(CLONE_STATES),
    error: z.string().nullable(),
    /** While cloning. */
    progress: CloneProgressSchema.nullable(),
  }),
  worcaProjectName: z.string().nullable(),
  /** Whether worca can run on it; null until the first check (agent route not ready). */
  health: SystemHealthSchema.nullable(),
});
export type System = z.infer<typeof SystemSchema>;

/** One of your personal repos, from the cache. Organisation repos never appear. */
export const GitHubRepoSchema = z.object({
  id: z.number().int(),
  fullName: z.string(),
  owner: z.string(),
  name: z.string(),
  private: z.boolean(),
  fork: z.boolean(),
  archived: z.boolean(),
  defaultBranch: z.string().nullable(),
  sizeKb: z.number().int().nullable(),
  canPush: z.boolean(),
  htmlUrl: z.string(),
  pushedAt: z.string().nullable(),
});
export type GitHubRepo = z.infer<typeof GitHubRepoSchema>;

export const GitHubStatusSchema = z.object({
  connected: z.boolean(),
  login: z.string().nullable(),
  /** Where the token came from: the GitHub CLI or a pasted PAT. Never the token itself. */
  source: z.enum(['gh', 'pat']).nullable(),
  scopes: z.array(z.string()),
  fineGrained: z.boolean(),
  /** `gh auth status`: worca pushes and opens PRs through gh, whatever token PPM itself uses. */
  gh: z.object({ ok: z.boolean(), missing: z.boolean(), message: z.string().nullable() }),
  patStored: z.boolean(),
  problem: z.enum(['NO_TOKEN', 'TOKEN_REJECTED', 'RATE_LIMITED', 'UNREACHABLE']).nullable(),
  resetAt: z.iso.datetime().nullable(),
  message: z.string().nullable(),
});
export type GitHubStatus = z.infer<typeof GitHubStatusSchema>;

export const RepoListSchema = z.object({
  repos: z.array(GitHubRepoSchema),
  /** When the cache was last filled; null if never. */
  fetchedAt: z.iso.datetime().nullable(),
  /** After a refresh: every page came back 304 (nothing changed, no rate limit spent). */
  notModified: z.boolean(),
});
export type RepoList = z.infer<typeof RepoListSchema>;

export const MERGE_METHODS = ['squash', 'merge', 'rebase'] as const;
export const MergeMethodSchema = z.enum(MERGE_METHODS);
export type MergeMethod = z.infer<typeof MergeMethodSchema>;

/** The ticket's pull request, as the review panel shows it. Null until plan 7 links PRs to tickets. */
export const PrSummarySchema = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  url: z.string(),
  state: z.enum(PR_STATES),
  draft: z.boolean(),
  baseBranch: z.string(),
  headBranch: z.string(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  changedFiles: z.number().int().nonnegative(),
  checks: z.object({
    passed: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    pending: z.number().int().nonnegative(),
  }),
  /** False while GitHub would refuse the merge; `blockers` says why, in GitHub's words. */
  canMerge: z.boolean(),
  blockers: z.array(z.string()),
  /** The method the repo allows and PPM uses by default. */
  mergeMethod: MergeMethodSchema,
});
export type PrSummary = z.infer<typeof PrSummarySchema>;

export const TicketDetailsSchema = z.object({
  ticket: TicketSchema,
  /** The ticket's PR, or null when it has none (always null until plan 7). */
  pr: PrSummarySchema.nullable(),
  /** Human actions from the ticket's current status on its route. */
  actions: z.array(ActionOptionSchema),
  /** Board columns the card may be dropped on, and the dimmed ones with a reason. */
  drops: z.object({
    targets: z.array(DropTargetSchema),
    refused: z.array(z.object({ status: StatusSchema, action: ActionIdSchema, refusal: RefusalSchema })),
  }),
});
export type TicketDetails = z.infer<typeof TicketDetailsSchema>;

export const TicketCreateSchema = z.object({
  spaceId: z.string(),
  title: z.string().trim().min(1).max(200),
  descriptionMd: z.string().default(''),
  type: TicketTypeSchema,
  route: RouteSchema,
  systemId: z.string().nullable().default(null),
  owner: z.string().nullable().default(null),
  agentAskQuestions: z.boolean().default(true),
  agentPrMode: AgentPrModeSchema.default('ready'),
});
/** After defaults: what main and the mock receive. */
export type TicketCreate = z.infer<typeof TicketCreateSchema>;

export const TicketPatchSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    descriptionMd: z.string(),
    type: TicketTypeSchema,
    /** Editable until the ticket is In progress; refused with ROUTE_LOCKED after. */
    route: RouteSchema,
    systemId: z.string().nullable(),
    owner: z.string().nullable(),
    agentAskQuestions: z.boolean(),
    agentPrMode: AgentPrModeSchema,
  })
  .partial();
export type TicketPatch = z.infer<typeof TicketPatchSchema>;

/** Where a dropped card lands in Backlog/Ready: the cards just above and below it (null at either end). */
export const DropPositionSchema = z.object({ prevId: z.string().nullable(), nextId: z.string().nullable() });
export type DropPosition = z.infer<typeof DropPositionSchema>;

export const TicketTransitionSchema = z.object({
  id: z.string(),
  action: ActionIdSchema,
  input: z.object({ question: z.string(), answer: z.string(), feedback: z.string() }).partial().default({}),
  expectedVersion: z.number().int().nonnegative(),
  position: DropPositionSchema.nullable().default(null),
});

export const TicketReorderSchema = z.object({
  id: z.string(),
  expectedVersion: z.number().int().nonnegative(),
  prevId: z.string().nullable(),
  nextId: z.string().nullable(),
});

// --- the agent bridge (PLAN-worca-bridge) ------------------------------------------------------------------------

export const WorcaStatusSchema = z.object({
  state: z.enum(['offline', 'starting', 'online']),
  /** `attached`: it was already running. `started`: PPM started it. */
  origin: z.enum(['attached', 'started']).nullable(),
  port: z.number().int().nullable(),
  /** The folder with worca's database and settings. */
  home: z.string(),
  version: z.string().nullable(),
  /** `untested`: a 1.x PPM was not checked against. `unsupported`: another major version; no agent starts. */
  support: z.enum(['ok', 'untested', 'unsupported']).nullable(),
  supported: z.string(),
  problem: z.enum(['NOT_INSTALLED', 'NO_PORT', 'START_FAILED', 'UNSUPPORTED_VERSION']).nullable(),
  message: z.string().nullable(),
});
export type WorcaStatus = z.infer<typeof WorcaStatusSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Request/response channels (renderer → main)

export const api = {
  'app.getInfo': { input: z.null(), output: AppInfoSchema },
  'tools.check': { input: z.null(), output: ToolsReportSchema },
  /** `found: false` (and value null) when the key was never set. */
  'settings.get': {
    input: z.object({ key: SettingKeySchema }),
    output: z.object({ key: SettingKeySchema, found: z.boolean(), value: z.json() }),
  },
  'settings.set': { input: SettingEntrySchema, output: SettingEntrySchema },
  /**
   * Open a link in the OS browser. Only GitHub and loopback URLs pass (shared/external-url.ts); anything else answers
   * `opened: false`. Markdown links go through here, never through window.open.
   */
  'app.openExternal': { input: z.object({ url: z.string().max(2048) }), output: z.object({ opened: z.boolean() }) },

  'spaces.list': { input: z.null(), output: z.array(SpaceSchema) },
  'spaces.create': {
    input: z.object({ key: SpaceKeySchema, name: z.string().trim().min(1).max(100) }),
    output: SpaceSchema,
  },

  // --- GitHub (PLAN-github-systems). Personal repos only; the token never crosses to the renderer. -------------

  /** Who PPM is signed in as, where the token comes from (gh or a PAT), and `gh auth status`. */
  'github.status': { input: z.null(), output: GitHubStatusSchema },
  /**
   * Store a personal access token, encrypted with the OS key store. Used only when gh has no token. Errs VALIDATION
   * with `details.code` ENCRYPTION_UNAVAILABLE, PLAINTEXT_BACKEND (Linux without a keyring) or BAD_FORMAT.
   */
  'github.setPat': { input: z.object({ token: z.string().max(400) }), output: GitHubStatusSchema },
  'github.clearPat': { input: z.null(), output: GitHubStatusSchema },
  /** The cached personal repos, newest push first. No request to GitHub. */
  'github.repos.list': { input: z.null(), output: RepoListSchema },
  /** Fetch the list again (ETags make an unchanged list free). Errs NOT_CONNECTED or RATE_LIMITED. */
  'github.repos.refresh': { input: z.null(), output: RepoListSchema },

  /** The space's systems, by name. */
  'systems.list': { input: z.object({ spaceId: z.string() }), output: z.array(SystemSchema) },
  /** A cached personal repo becomes a system of the space. Errs ORG_REPO, or VALIDATION (ARCHIVED, DUPLICATE). */
  'systems.add': {
    input: z.object({ spaceId: z.string(), githubRepoId: z.number().int().positive() }),
    output: SystemSchema,
  },
  /** Errs VALIDATION (IN_USE) while tickets use it. The folder and the worca project stay. */
  'systems.remove': { input: z.object({ id: z.string() }), output: z.object({ removed: z.literal(true) }) },
  /**
   * Find or clone the local copy, register it in worca, check its health. Answers at once; a clone goes on and
   * reports progress through `systems.changed`. Errs VALIDATION (NESTED_IN_REPO, DEST_EXISTS).
   */
  'systems.clone': { input: z.object({ id: z.string() }), output: SystemSchema },
  'systems.cancelClone': { input: z.object({ id: z.string() }), output: SystemSchema },
  /**
   * "Use an existing folder…": `path` null opens the folder picker (answers null if you cancel it). The folder must
   * be the top of a clone of this repo (VALIDATION: NOT_REPO_ROOT, ORIGIN_MISMATCH). PPM never changes it.
   */
  'systems.useFolder': {
    input: z.object({ id: z.string(), path: z.string().max(1024).nullable() }),
    output: SystemSchema.nullable(),
  },
  /** Register the local copy in worca again (after fixing what made it fail). */
  'systems.register': { input: z.object({ id: z.string() }), output: SystemSchema },
  /** Check the health of every system of the space again. */
  'systems.health': { input: z.object({ spaceId: z.string() }), output: z.array(SystemSchema) },
  /** Where new clones go: `<home>/PPM/repos` unless changed. */
  'systems.reposRoot.get': { input: z.null(), output: z.object({ path: z.string(), isDefault: z.boolean() }) },
  /** Errs VALIDATION (NOT_ABSOLUTE, NESTED_IN_REPO: worca refuses projects nested in another repo). */
  'systems.reposRoot.set': {
    input: z.object({ path: z.string().trim().min(1).max(1024) }),
    output: z.object({ path: z.string(), isDefault: z.boolean() }),
  },

  /** Every ticket of a space. The board groups by status and sorts with workflow/rank.ts `sortColumn`. */
  'tickets.list': { input: z.object({ spaceId: z.string() }), output: z.array(TicketSchema) },
  /** The ticket plus what the local user may do with it now (drawer buttons, board drop targets). */
  'tickets.get': { input: z.object({ id: z.string() }), output: TicketDetailsSchema },
  'tickets.create': { input: TicketCreateSchema, output: TicketSchema },
  'tickets.update': {
    input: z.object({ id: z.string(), expectedVersion: z.number().int().nonnegative(), patch: TicketPatchSchema }),
    output: TicketSchema,
  },
  /** Errs REFUSED (details: the engine's refusal) or CONFLICT (details.ticket: the current state). */
  'tickets.transition': {
    input: TicketTransitionSchema,
    output: z.object({ ticket: TicketSchema, event: TicketEventSchema.nullable() }),
  },
  /** Move a card inside Backlog or Ready. */
  'tickets.reorder': { input: TicketReorderSchema, output: TicketSchema },
  /**
   * Ask the agent to start on an agent-route card in Ready (the board drop on In progress). The card does not move:
   * plan 7 moves it once worca has really started. Checks the version and the workflow first (CONFLICT, REFUSED),
   * then answers AGENT_NOT_CONFIGURED until the bridge exists.
   */
  'tickets.requestAgentStart': {
    input: z.object({ id: z.string(), expectedVersion: z.number().int().nonnegative() }),
    output: TicketSchema,
  },
  /**
   * Merge the ticket's open PR on GitHub (the Merge button, or a drop on Done). The ticket moves to Done only once
   * GitHub confirms. Same checks as requestAgentStart, then AGENT_NOT_CONFIGURED until plan 7.
   */
  'tickets.mergePr': {
    input: z.object({ id: z.string(), expectedVersion: z.number().int().nonnegative(), method: MergeMethodSchema }),
    output: TicketSchema,
  },
  /** The ticket's history, oldest first. */
  'tickets.events': { input: z.object({ id: z.string() }), output: z.array(TicketEventSchema) },
} as const satisfies Record<string, { input: z.ZodType; output: z.ZodType }>;

export type Api = typeof api;
export type Channel = keyof Api;
/** What a handler receives: the input after validation, with defaults filled in. */
export type Input<C extends Channel> = z.infer<Api[C]['input']>;
/** What a caller sends: fields with a default may be left out. */
export type Request<C extends Channel> = z.input<Api[C]['input']>;
export type Output<C extends Channel> = z.infer<Api[C]['output']>;

// ---------------------------------------------------------------------------------------------------------------
// Events (main → renderer)

export const events = {
  'settings.changed': SettingEntrySchema,
  /** After every committed ticket change. Refetch the ticket if `version` is newer than the one shown. */
  'tickets.changed': z.object({ ticketId: z.string(), version: z.number().int().nonnegative() }),
  /**
   * A system was added, removed, cloned, registered or health-checked. During a clone it repeats with `progress`;
   * refetch the systems (and the drop targets of tickets on it) when `progress` is null.
   */
  'systems.changed': z.object({ systemId: z.string(), spaceId: z.string(), progress: CloneProgressSchema.nullable() }),
} as const satisfies Record<string, z.ZodType>;

export type Events = typeof events;
export type EventName = keyof Events;
export type EventPayload<E extends EventName> = z.infer<Events[E]>;

// ---------------------------------------------------------------------------------------------------------------
// Implementations

/** What the main process and the mock implement: one function per channel. Throw PpmFailure for a specific code. */
export type PpmHandlers = { [C in Channel]: (input: Input<C>) => Output<C> | Promise<Output<C>> };

/** What the renderer depends on. Never Electron directly. */
export interface PpmApi {
  invoke<C extends Channel>(channel: C, input: Request<C>): Promise<Result<Output<C>>>;
  /** Returns the unsubscribe function. */
  on<E extends EventName>(event: E, listener: (payload: EventPayload<E>) => void): () => void;
}

/** What the preload exposes as `window.ppm`: untyped, two functions, no raw ipcRenderer. */
export interface PpmBridge {
  invoke(channel: string, input: unknown): Promise<unknown>;
  on(event: string, listener: (payload: unknown) => void): () => void;
  /** The stored theme preference when the page loaded, read synchronously so the first paint is right. */
  readonly initialTheme: ThemePreference;
}

export const isChannel = (name: unknown): name is Channel => typeof name === 'string' && Object.hasOwn(api, name);
export const isEventName = (name: unknown): name is EventName =>
  typeof name === 'string' && Object.hasOwn(events, name);
