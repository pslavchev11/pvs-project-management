import type { z } from 'zod';
import { api, isChannel, type PpmHandlers } from './api';
import { err, ok, PpmFailure, type Result } from './result';

const issues = (error: z.ZodError) =>
  error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message }));

/**
 * Validate `rawInput` against the channel's input schema, run the handler, validate its answer against the output
 * schema. Never throws: every failure becomes an Err with a code. Used by both main's IPC registration and the mock,
 * so the two behave the same.
 */
export async function dispatch(handlers: PpmHandlers, channel: unknown, rawInput: unknown): Promise<Result<unknown>> {
  if (!isChannel(channel)) return err('UNKNOWN_CHANNEL', `unknown channel: ${String(channel)}`);
  const contract = api[channel];

  const input = contract.input.safeParse(rawInput);
  if (!input.success) return err('VALIDATION', `invalid input for ${channel}`, issues(input.error));

  let raw: unknown;
  try {
    // The cast is safe: `input.data` was parsed by this channel's own input schema.
    raw = await (handlers[channel] as (input: unknown) => unknown)(input.data);
  } catch (e) {
    if (e instanceof PpmFailure) return err(e.code, e.message, e.details);
    return err('INTERNAL', e instanceof Error ? e.message : String(e));
  }

  const output = contract.output.safeParse(raw);
  if (!output.success) return err('BAD_OUTPUT', `invalid output from ${channel}`, issues(output.error));
  return ok(output.data);
}
