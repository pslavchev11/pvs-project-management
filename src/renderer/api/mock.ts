import type { z } from 'zod';
import {
  type AppInfo,
  type EventName,
  type EventPayload,
  events,
  type PpmApi,
  type PpmHandlers,
  type SettingEntry,
  type ToolsReport,
} from '../../shared/api';
import { dispatch } from '../../shared/dispatch';
import { PpmFailure } from '../../shared/result';

type Json = SettingEntry['value'];

export interface MockSeed {
  settings?: Record<string, Json>;
  tools?: ToolsReport['tools'];
  /** Artificial latency, to see loading states in the browser. */
  delayMs?: number;
}

/** The space shown in the top-left switcher until plan 3 adds real spaces. */
export const MOCK_SPACE = { key: 'TRV', name: 'Travelmc' } as const;

const MOCK_TOOLS: ToolsReport['tools'] = [
  { name: 'git', status: 'ok', path: '/usr/bin/git', version: '2.47.1', minVersion: null, message: null },
  { name: 'gh', status: 'ok', path: '/opt/homebrew/bin/gh', version: '2.63.0', minVersion: null, message: null },
  { name: 'worca', status: 'ok', path: '/opt/homebrew/bin/worca', version: '1.22.0', minVersion: null, message: null },
  { name: 'claude', status: 'missing', path: null, version: null, minVersion: null, message: null },
  {
    name: 'node',
    status: 'ok',
    path: '/opt/homebrew/bin/node',
    version: '24.16.0',
    minVersion: '22.19.0',
    message: null,
  },
];

/** Placeholder until the mock implements tickets with the shared workflow engine. */
const notInMockYet = <C extends keyof PpmHandlers>(channels: C[]) =>
  Object.fromEntries(
    channels.map((c) => [
      c,
      () => {
        throw new PpmFailure('INTERNAL', `${c} is not in the browser mock yet`);
      },
    ]),
  ) as unknown as Pick<PpmHandlers, C>;

/**
 * An in-memory PpmApi for the renderer running in a plain browser (dev:web, design tools, component tests). It
 * implements the same PpmHandlers type as main and runs through the same dispatch (zod both ways), so a contract
 * change breaks it at compile time and a bad payload fails here exactly as it would in Electron.
 */
export function createMockApi(seed: MockSeed = {}): PpmApi & { handlers: PpmHandlers } {
  const settings = new Map<string, Json>(Object.entries(seed.settings ?? {}));
  const listeners = new Map<EventName, Set<(payload: unknown) => void>>();

  const emit = <E extends EventName>(event: E, payload: EventPayload<E>) => {
    for (const l of listeners.get(event) ?? []) l(payload);
  };

  const appInfo: AppInfo = {
    name: 'ppm',
    productName: 'PVS Project Management',
    version: '0.0.0',
    runtime: 'mock',
    versions: { electron: '-', chrome: navigator.userAgent.match(/Chrome\/([\d.]+)/)?.[1] ?? '-', node: '-' },
    platform: 'browser',
    arch: '-',
    isPackaged: false,
    paths: { userData: '(in memory)', db: '(in memory)', logs: '(console)' },
  };

  const handlers: PpmHandlers = {
    'app.getInfo': () => appInfo,
    'tools.check': () => {
      const tools = seed.tools ?? MOCK_TOOLS;
      return {
        tools,
        worcaCanRun: tools.find((t) => t.name === 'node')?.status === 'ok',
        checkedAt: new Date().toISOString(),
      };
    },
    'settings.get': ({ key }) =>
      settings.has(key) ? { key, found: true, value: settings.get(key) ?? null } : { key, found: false, value: null },
    'settings.set': ({ key, value }) => {
      settings.set(key, value);
      emit('settings.changed', { key, value });
      return { key, value };
    },
    ...notInMockYet([
      'spaces.list',
      'spaces.create',
      'tickets.list',
      'tickets.get',
      'tickets.create',
      'tickets.update',
      'tickets.transition',
      'tickets.reorder',
      'tickets.events',
    ]),
  };

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  return {
    handlers,
    async invoke(channel, input) {
      if (seed.delayMs) await sleep(seed.delayMs);
      // biome-ignore lint/suspicious/noExplicitAny: dispatch validated the value with this channel's output schema
      return (await dispatch(handlers, channel, input)) as any;
    },
    on(event, listener) {
      const set = listeners.get(event) ?? new Set();
      const wrapped = (payload: unknown) => {
        const parsed = (events[event] as z.ZodType).safeParse(payload);
        if (parsed.success) listener(parsed.data as EventPayload<typeof event>);
      };
      set.add(wrapped);
      listeners.set(event, set);
      return () => {
        set.delete(wrapped);
      };
    },
  };
}
