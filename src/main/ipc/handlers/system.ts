import type { AppInfo, PpmHandlers, ToolsReport } from '../../../shared/api';

export function createSystemHandlers(deps: {
  appInfo: () => AppInfo;
  checkTools: () => Promise<ToolsReport>;
  /** Opens `url` in the OS browser if the allow-list passes it; returns whether it did. */
  openExternal: (url: string) => boolean;
}): Pick<PpmHandlers, 'app.getInfo' | 'app.openExternal' | 'tools.check'> {
  return {
    'app.getInfo': () => deps.appInfo(),
    'app.openExternal': ({ url }) => ({ opened: deps.openExternal(url) }),
    'tools.check': () => deps.checkTools(),
  };
}
