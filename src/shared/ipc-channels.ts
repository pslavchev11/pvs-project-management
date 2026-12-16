/**
 * Electron channel names for the PpmApi contract.
 *
 * The names are derived from the keys of `api` and `events` in api.ts. This file imports them as types only, so the
 * sandboxed preload can use it without bundling zod.
 */
import type { Channel, EventName } from './api';

export const INVOKE_PREFIX = 'ppm:invoke:';
export const EVENT_PREFIX = 'ppm:event:';

export const invokeChannel = (channel: Channel): string => `${INVOKE_PREFIX}${channel}`;
export const eventChannel = (event: EventName): string => `${EVENT_PREFIX}${event}`;

/** Contract names are dotted identifiers; anything else is refused in the preload before it reaches ipcRenderer. */
export const isWellFormedName = (name: unknown): name is string =>
  typeof name === 'string' && /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/.test(name);
