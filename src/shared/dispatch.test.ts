import { describe, expect, it } from 'vitest';
import { api, events, type PpmHandlers } from './api';
import { dispatch } from './dispatch';
import { isWellFormedName } from './ipc-channels';
import { PpmFailure } from './result';

const info = {
  name: 'ppm',
  productName: 'PVS Project Management',
  version: '0.0.0',
  runtime: 'electron' as const,
  versions: { electron: '45.8.0', chrome: '1', node: '24.24.0' },
  platform: 'win32',
  arch: 'x64',
  isPackaged: false,
  paths: { userData: 'C:\\u', db: 'C:\\u\\ppm.db', logs: 'C:\\u\\logs' },
};

/** Only the channels these tests call; the ticket channels have their own tests (test/tickets). */
const handlers = (over: Partial<PpmHandlers> = {}): PpmHandlers =>
  ({
    'app.getInfo': () => info,
    'tools.check': () => ({ tools: [], worcaCanRun: false, checkedAt: new Date(0).toISOString() }),
    'settings.get': ({ key }) => ({ key, found: false, value: null }),
    'settings.set': (entry) => entry,
    ...over,
  }) as PpmHandlers;

describe('dispatch', () => {
  it('answers ok with the validated output', async () => {
    expect(await dispatch(handlers(), 'app.getInfo', null)).toEqual({ ok: true, value: info });
  });

  it('refuses an unknown channel', async () => {
    const r = await dispatch(handlers(), 'app.nope', null);
    expect(r).toMatchObject({ ok: false, error: { code: 'UNKNOWN_CHANNEL' } });
  });

  it('refuses input that does not match the schema, with the zod issues as details', async () => {
    const r = await dispatch(handlers(), 'settings.set', { key: 'Bad Key', value: 1 });
    expect(r).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    if (!r.ok) expect(r.error.details).toEqual([{ path: 'key', message: 'dotted lower-case key' }]);
  });

  it('refuses a value that is not JSON', async () => {
    const r = await dispatch(handlers(), 'settings.set', { key: 'a.b', value: () => 1 });
    expect(r).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });

  it('keeps the code of a PpmFailure', async () => {
    const r = await dispatch(
      handlers({
        'settings.get': () => {
          throw new PpmFailure('NOT_FOUND', 'no such key', { key: 'x' });
        },
      }),
      'settings.get',
      { key: 'a.b' },
    );
    expect(r).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: 'no such key', details: { key: 'x' } } });
  });

  it('turns any other throw (sync or async) into INTERNAL and never throws', async () => {
    const r = await dispatch(
      handlers({
        'tools.check': async () => {
          throw new Error('boom');
        },
      }),
      'tools.check',
      null,
    );
    expect(r).toEqual({ ok: false, error: { code: 'INTERNAL', message: 'boom', details: null } });
  });

  it('catches a handler that answers outside the contract', async () => {
    const bad = handlers({ 'app.getInfo': () => ({ ...info, runtime: 'other' }) as never });
    const r = await dispatch(bad, 'app.getInfo', null);
    expect(r).toMatchObject({ ok: false, error: { code: 'BAD_OUTPUT' } });
  });
});

describe('contract names', () => {
  it('are all accepted by the preload name check', () => {
    for (const name of [...Object.keys(api), ...Object.keys(events)]) expect(isWellFormedName(name), name).toBe(true);
  });

  it('the preload refuses anything else', () => {
    for (const bad of ['', 'app', 'app.', '../x', 'app.getInfo\n', 'a b.c', 42, null]) {
      expect(isWellFormedName(bad)).toBe(false);
    }
  });
});
