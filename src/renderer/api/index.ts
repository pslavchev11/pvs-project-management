import type { PpmApi } from '../../shared/api';
import { createElectronApi } from './electron';
import { createMockApi } from './mock';

let instance: PpmApi | null = null;

/** The app's PpmApi: Electron's bridge when the preload ran, otherwise the in-memory mock (plain browser). */
export function getApi(): PpmApi {
  if (!instance) {
    const bridge = typeof window !== 'undefined' ? window.ppm : undefined;
    instance = bridge ? createElectronApi(bridge) : createMockApi();
  }
  return instance;
}

export const isMockApi = (): boolean => typeof window === 'undefined' || !window.ppm;

/** Tests only. */
export function setApiForTests(api: PpmApi | null): void {
  instance = api;
}
