import { describe, expect, it, vi } from 'vitest';
import { createMockApi, MOCK_SPACE } from './mock';

describe('mock PpmApi', () => {
  it('answers every channel with contract-valid Results', async () => {
    const api = createMockApi();
    const info = await api.invoke('app.getInfo', null);
    expect(info).toMatchObject({ ok: true, value: { runtime: 'mock', productName: 'PVS Project Management' } });
    const tools = await api.invoke('tools.check', null);
    expect(tools.ok && tools.value.tools.map((t) => t.name)).toEqual(['git', 'gh', 'worca', 'claude', 'node']);
  });

  it('stores settings in memory and pushes settings.changed', async () => {
    const api = createMockApi({ settings: { 'ui.theme': 'dark' } });
    const seen = vi.fn();
    const off = api.on('settings.changed', seen);
    expect(await api.invoke('settings.get', { key: 'ui.theme' })).toEqual({
      ok: true,
      value: { key: 'ui.theme', found: true, value: 'dark' },
    });
    await api.invoke('settings.set', { key: 'ui.language', value: 'bg' });
    expect(seen).toHaveBeenCalledWith({ key: 'ui.language', value: 'bg' });
    off();
    await api.invoke('settings.set', { key: 'ui.language', value: 'en' });
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('validates input exactly like main', async () => {
    const api = createMockApi();
    // @ts-expect-error: the contract refuses this at compile time too
    const r = await api.invoke('settings.get', { nope: 1 });
    expect(r).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });

  it('has the Travelmc space for the switcher', () => {
    expect(MOCK_SPACE.name).toBe('Travelmc');
  });
});
