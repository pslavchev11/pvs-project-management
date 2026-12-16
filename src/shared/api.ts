/**
 * The PpmApi contract: every request, response and event that crosses between the renderer and the main process.
 *
 * The main process (src/main/ipc) and the in-memory mock (src/renderer/api/mock.ts) both implement `PpmHandlers`,
 * so a change here breaks both at compile time. Both validate input and output with these same schemas at runtime.
 */
import { z } from 'zod';
import type { Result } from './result';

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
} as const satisfies Record<string, { input: z.ZodType; output: z.ZodType }>;

export type Api = typeof api;
export type Channel = keyof Api;
export type Input<C extends Channel> = z.infer<Api[C]['input']>;
export type Output<C extends Channel> = z.infer<Api[C]['output']>;

// ---------------------------------------------------------------------------------------------------------------
// Events (main → renderer)

export const events = {
  'settings.changed': SettingEntrySchema,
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
  invoke<C extends Channel>(channel: C, input: Input<C>): Promise<Result<Output<C>>>;
  /** Returns the unsubscribe function. */
  on<E extends EventName>(event: E, listener: (payload: EventPayload<E>) => void): () => void;
}

/** What the preload exposes as `window.ppm`: untyped, two functions, no raw ipcRenderer. */
export interface PpmBridge {
  invoke(channel: string, input: unknown): Promise<unknown>;
  on(event: string, listener: (payload: unknown) => void): () => void;
}

export const isChannel = (name: unknown): name is Channel => typeof name === 'string' && Object.hasOwn(api, name);
export const isEventName = (name: unknown): name is EventName =>
  typeof name === 'string' && Object.hasOwn(events, name);
