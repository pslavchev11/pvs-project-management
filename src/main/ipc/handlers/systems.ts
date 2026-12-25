import type { PpmHandlers } from '../../../shared/api';
import { SETTING_REPOS_ROOT, type SystemService } from '../../systems/service';

type SystemChannels =
  | 'systems.list'
  | 'systems.add'
  | 'systems.remove'
  | 'systems.clone'
  | 'systems.cancelClone'
  | 'systems.useFolder'
  | 'systems.register'
  | 'systems.health'
  | 'systems.reposRoot.get'
  | 'systems.reposRoot.set';

export function createSystemsHandlers(deps: {
  systems: SystemService;
  /** The native folder picker; null when cancelled. */
  pickFolder: () => Promise<string | null>;
  /** Whether the repos root setting was ever set. */
  hasSetting: (key: string) => boolean;
}): Pick<PpmHandlers, SystemChannels> {
  const { systems } = deps;
  const root = () => ({ path: systems.reposRoot(), isDefault: !deps.hasSetting(SETTING_REPOS_ROOT) });
  return {
    'systems.list': ({ spaceId }) => systems.list(spaceId),
    'systems.add': (input) => systems.add(input),
    'systems.remove': ({ id }) => systems.remove(id),
    'systems.clone': ({ id }) => systems.setUp(id),
    'systems.cancelClone': ({ id }) => systems.cancelClone(id),
    'systems.useFolder': async ({ id, path }) => {
      systems.get(id); // NOT_FOUND before a dialog opens
      const dir = path ?? (await deps.pickFolder());
      return dir === null ? null : systems.adoptFolder(id, dir);
    },
    'systems.register': ({ id }) => systems.register(id),
    'systems.health': ({ spaceId }) => {
      systems.list(spaceId); // NOT_FOUND for an unknown space
      return systems.checkAll(spaceId);
    },
    'systems.reposRoot.get': () => root(),
    'systems.reposRoot.set': async ({ path }) => {
      await systems.setReposRoot(path);
      return root();
    },
  };
}
