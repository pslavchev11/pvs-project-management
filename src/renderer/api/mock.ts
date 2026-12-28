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
import { isAllowedExternalUrl } from '../../shared/external-url';
import { createMockAgents, type MockAgentSeed } from './mock-agents';
import { createMockSystems, type MockGitHubSeed } from './mock-systems';
import { createMockTickets } from './mock-tickets';

type Json = SettingEntry['value'];

export interface MockSeed {
  settings?: Record<string, Json>;
  tools?: ToolsReport['tools'];
  /** Seed the Travelmc space with systems and tickets. Default true. */
  tickets?: boolean;
  /** GitHub: signed in or not, the repo list, clone speed. */
  github?: MockGitHubSeed;
  /** The pretend agent: how long each of its steps takes, and what is wrong with worca. */
  agent?: MockAgentSeed;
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

/**
 * An in-memory PpmApi for the renderer running in a plain browser (dev:web, design tools, component tests). It
 * implements the same PpmHandlers type as main and runs through the same dispatch (zod both ways), so a contract
 * change breaks it at compile time and a bad payload fails here exactly as it would in Electron.
 */
export function createMockApi(seed: MockSeed = {}): PpmApi & {
  handlers: PpmHandlers;
  setPr: ReturnType<typeof createMockTickets>['setPr'];
  agent: ReturnType<typeof createMockAgents>['play'];
} {
  const settings = new Map<string, Json>(Object.entries(seed.settings ?? {}));
  const listeners = new Map<EventName, Set<(payload: unknown) => void>>();

  const emit = <E extends EventName>(event: E, payload: EventPayload<E>) => {
    for (const l of listeners.get(event) ?? []) l(payload);
  };

  // The two need each other: the workflow asks whether the agent is at work, the agent moves tickets.
  let agents: ReturnType<typeof createMockAgents> | null = null;
  const { systems, setPr, bridge, spaceExists, ticketsUsing, ...ticketHandlers } = createMockTickets({
    emit,
    seed: seed.tickets !== false,
    agentAtWork: (id) => agents?.atWork(id) ?? false,
    onMoved: (ticket, action) => agents?.onMoved(ticket, action),
  });
  agents = createMockAgents({
    emit,
    tickets: bridge,
    setting: (key) => settings.get(key),
    openUrl: (url) => handlers['app.openExternal']({ url }) as { opened: boolean },
    ...(seed.agent ? { seed: seed.agent } : {}),
  });
  const systemHandlers = createMockSystems({
    emit,
    systems,
    spaceExists,
    ticketsUsing,
    ...(seed.github ? { seed: seed.github } : {}),
  });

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
    // A plain browser has no main process: the browser's own new tab stands in for the OS browser, behind the same
    // allow-list. Renderer code never calls window.open itself; it goes through this channel.
    'app.openExternal': ({ url }) => {
      if (!isAllowedExternalUrl(url) || typeof window === 'undefined') return { opened: false };
      window.open(url, '_blank', 'noopener,noreferrer');
      return { opened: true };
    },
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
    ...ticketHandlers,
    ...systemHandlers,
    ...agents.handlers,
  };

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  return {
    handlers,
    setPr,
    agent: agents.play,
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
