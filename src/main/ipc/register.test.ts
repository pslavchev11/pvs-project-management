import { describe, expect, it, vi } from 'vitest';
import { api, type PpmHandlers } from '../../shared/api';
import { invokeChannel } from '../../shared/ipc-channels';
import { openDatabase } from '../db/client';
import type { Logger } from '../log';
import { createTicketService } from '../tickets/service';
import { createTicketHandlers } from './handlers/tickets';
import { registerIpc } from './register';

type Listener = (event: { senderFrame?: { url: string } | null }, raw: unknown) => Promise<unknown>;

const fakeIpc = () => {
  const handlers = new Map<string, Listener>();
  return {
    handlers,
    handle: vi.fn((channel: string, listener: Listener) => {
      if (handlers.has(channel)) throw new Error(`Attempted to register a second handler for '${channel}'`);
      handlers.set(channel, listener);
    }),
  };
};

const log: Logger = { file: '', debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };

/** Every channel this test does not call throws. */
const unused = Object.fromEntries(
  Object.keys(api).map((c) => [
    c,
    () => {
      throw new Error('not in this test');
    },
  ]),
) as unknown as PpmHandlers;

const handlers: PpmHandlers = {
  ...unused,
  'app.getInfo': () => {
    throw new Error('not in this test');
  },
  'app.openExternal': () => ({ opened: false }),
  'tools.check': () => ({ tools: [], worcaCanRun: false, checkedAt: '2026-12-16T00:00:00.000Z' }),
  'settings.get': ({ key }) => ({ key, found: false, value: null }),
  'settings.set': (e) => e,
  ...createTicketHandlers({
    service: createTicketService({ db: openDatabase(':memory:').db }),
    agents: { requestStart: unused['tickets.requestAgentStart'], merge: unused['tickets.mergePr'] } as never,
  }),
};

const APP = 'file:///app/index.html';
const isTrustedSender = (url: string | undefined) => url?.startsWith(APP) ?? false;

describe('registerIpc', () => {
  it('registers exactly one handler per contract channel, once', () => {
    const ipc = fakeIpc();
    // biome-ignore lint/suspicious/noExplicitAny: fake ipcMain
    const opts = { ipc: ipc as any, handlers, isTrustedSender, log };
    expect(registerIpc(opts)).toBe(true);
    expect(registerIpc(opts)).toBe(false); // a second window or a reload must not register twice
    expect([...ipc.handlers.keys()].sort()).toEqual(
      Object.keys(api)
        .map((c) => invokeChannel(c as never))
        .sort(),
    );
  });

  it('answers Results, and refuses frames that are not the app', async () => {
    const ipc = fakeIpc();
    // biome-ignore lint/suspicious/noExplicitAny: fake ipcMain
    registerIpc({ ipc: ipc as any, handlers, isTrustedSender, log });
    const call = (channel: string, raw: unknown, url = `${APP}#/board`) =>
      ipc.handlers.get(`ppm:invoke:${channel}`)?.({ senderFrame: { url } }, raw);

    expect(await call('settings.get', { key: 'ui.theme' })).toEqual({
      ok: true,
      value: { key: 'ui.theme', found: false, value: null },
    });
    expect(await call('settings.get', {})).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    expect(await call('app.getInfo', null)).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    expect(log.error).toHaveBeenCalled();
    expect(await call('tools.check', null, 'https://evil.example/')).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
  });
});
