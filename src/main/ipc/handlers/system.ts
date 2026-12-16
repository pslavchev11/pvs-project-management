import type { AppInfo, PpmHandlers, ToolsReport } from '../../../shared/api';

export function createSystemHandlers(deps: {
  appInfo: () => AppInfo;
  checkTools: () => Promise<ToolsReport>;
}): Pick<PpmHandlers, 'app.getInfo' | 'tools.check'> {
  return {
    'app.getInfo': () => deps.appInfo(),
    'tools.check': () => deps.checkTools(),
  };
}
