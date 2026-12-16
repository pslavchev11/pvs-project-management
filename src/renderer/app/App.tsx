import { useTranslation } from 'react-i18next';
import type { PpmApi } from '../../shared/api';
import { NotFound } from '../pages/NotFound';
import { Placeholder } from '../pages/Placeholder';
import { Settings } from '../pages/Settings';
import { ApiProvider, PreferencesProvider } from './preferences';
import { type Match, ROUTES, useRoute } from './router';
import { TopBar } from './TopBar';

function Page({ route }: { route: Match }) {
  if (route.id === 'notFound') return <NotFound path={route.path} />;
  if (route.id === 'settings') return <Settings />;
  const def = ROUTES.find((r) => r.id === route.id);
  return <Placeholder titleKey={def?.labelKey ?? 'nav.board'} />;
}

function Shell({ mock }: { mock: boolean }) {
  const { t } = useTranslation();
  const route = useRoute();
  return (
    <div className="flex h-full flex-col bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <TopBar route={route} />
      {mock && (
        <div
          data-testid="mock-banner"
          className="bg-indigo-50 px-4 py-1 text-center text-xs text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200"
        >
          {t('app.mockBanner')}
        </div>
      )}
      <main className="min-h-0 flex-1 overflow-auto" data-route={route.id}>
        <Page route={route} />
      </main>
    </div>
  );
}

export function App({ api, mock }: { api: PpmApi; mock: boolean }) {
  return (
    <ApiProvider value={api}>
      <PreferencesProvider api={api}>
        <Shell mock={mock} />
      </PreferencesProvider>
    </ApiProvider>
  );
}
