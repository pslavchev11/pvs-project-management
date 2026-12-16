import { describe, expect, it, vi } from 'vitest';
import type { Logger } from '../log';
import { createEventBus } from './bus';

const log: Logger = { file: '', debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };

describe('event bus', () => {
  it('sends validated payloads to every live target on the event channel', () => {
    const live = { isDestroyed: () => false, send: vi.fn() };
    const dead = { isDestroyed: () => true, send: vi.fn() };
    const bus = createEventBus({ targets: () => [live, dead], log });
    bus.emit('settings.changed', { key: 'ui.theme', value: 'dark' });
    expect(live.send).toHaveBeenCalledWith('ppm:event:settings.changed', { key: 'ui.theme', value: 'dark' });
    expect(dead.send).not.toHaveBeenCalled();
  });

  it('drops a payload that breaks the contract', () => {
    const live = { isDestroyed: () => false, send: vi.fn() };
    const bus = createEventBus({ targets: () => [live], log });
    bus.emit('settings.changed', { key: 'Bad Key', value: 1 });
    expect(live.send).not.toHaveBeenCalled();
    expect(log.error).toHaveBeenCalled();
  });
});
