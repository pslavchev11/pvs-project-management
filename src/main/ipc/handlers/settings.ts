import type { PpmHandlers } from '../../../shared/api';
import type { SettingsStore } from '../../db/settings';
import type { EventBus } from '../../events/bus';

export function createSettingsHandlers(deps: {
  store: SettingsStore;
  bus: EventBus;
}): Pick<PpmHandlers, 'settings.get' | 'settings.set'> {
  return {
    'settings.get': ({ key }) => ({ key, ...deps.store.get(key) }),
    'settings.set': ({ key, value }) => {
      deps.store.set(key, value);
      deps.bus.emit('settings.changed', { key, value });
      return { key, value };
    },
  };
}
