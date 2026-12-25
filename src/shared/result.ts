import { z } from 'zod';

/**
 * Error codes that cross the IPC boundary. Electron flattens a thrown Error to a string, so every handler answers
 * with a Result instead and the code survives.
 */
export const ERROR_CODES = [
  /** The request did not match the channel's input schema. */
  'VALIDATION',
  /** The handler answered with something that does not match the channel's output schema (a bug in main). */
  'BAD_OUTPUT',
  /** No handler for this channel. */
  'UNKNOWN_CHANNEL',
  /** The request came from a frame that is not the app's own page. */
  'FORBIDDEN',
  'NOT_FOUND',
  /**
   * Someone else changed the record first (optimistic `version` check). `details.ticket` is the current state: show
   * it, do not retry.
   */
  'CONFLICT',
  /** The workflow refused the change. `details` says why: `{ code, reason, message }` (see workflow/machine.ts). */
  'REFUSED',
  /**
   * The request needs the agent bridge (start a worca run, merge a PR on GitHub), which is not set up yet. Until
   * PLAN-worca-bridge, every such request answers this after the usual version and workflow checks.
   */
  'AGENT_NOT_CONFIGURED',
  /**
   * No GitHub token: gh is missing or signed out, and no PAT is stored (or GitHub refused the token). `details.fix`
   * is the command to run, e.g. `gh auth login`.
   */
  'NOT_CONNECTED',
  /** GitHub's rate limit. `details.resetAt` (ISO time) is when a retry can work; PPM does not retry in a loop. */
  'RATE_LIMITED',
  /**
   * The request names a repo that is not one of the cached personal repos. Organisation repos are never accessed;
   * `details.fullName` names the repo.
   */
  'ORG_REPO',
  /** A tool (git, gh, worca) or GitHub failed; `message` says which and how, `details` may carry more. */
  'EXTERNAL',
  /** Anything a handler threw that was not a PpmFailure. */
  'INTERNAL',
] as const;

export const ErrorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const PpmErrorSchema = z.object({
  code: ErrorCodeSchema,
  message: z.string(),
  /** Structured context, e.g. zod issues for VALIDATION. Must be JSON. */
  details: z.json().nullable(),
});
export type PpmError = z.infer<typeof PpmErrorSchema>;

export type Ok<T> = { ok: true; value: T };
export type Err = { ok: false; error: PpmError };
export type Result<T> = Ok<T> | Err;

export const ok = <T>(value: T): Ok<T> => ({ ok: true, value });

export const err = (code: ErrorCode, message: string, details: z.core.util.JSONType | null = null): Err => ({
  ok: false,
  error: { code, message, details },
});

/** The zod schema of a Result whose value matches `value`. */
export const resultSchema = <T extends z.ZodType>(value: T) =>
  z.discriminatedUnion('ok', [
    z.object({ ok: z.literal(true), value }),
    z.object({ ok: z.literal(false), error: PpmErrorSchema }),
  ]);

/** Throw this from a handler to answer with a specific code instead of INTERNAL. */
export class PpmFailure extends Error {
  readonly code: ErrorCode;
  readonly details: z.core.util.JSONType | null;

  constructor(code: ErrorCode, message: string, details: z.core.util.JSONType | null = null) {
    super(message);
    this.name = 'PpmFailure';
    this.code = code;
    this.details = details;
  }
}
