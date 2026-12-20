import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import type { PpmApi } from '../../shared/api';
import { ToastProvider, TooltipProvider } from '../components/ui';
import { NotFound } from '../pages/NotFound';
import { Placeholder } from '../pages/Placeholder';
import { Settings } from '../pages/Settings';
import { ApiProvider, PreferencesProvider } from './preferences';
import { type Match, ROUTES, useRoute } from './router';
import { TopBar } from './TopBar';

// Dev builds only (the route does not match otherwise), and lazy so a production bundle leaves it out.
const DesignPage = import.meta.env.DEV ? lazy(() => import('../pages/DesignPage')) : null;

function Page({ route }: { route: Match }) {
  if (route.id === 'notFound') return <NotFound path={route.path} />;
  if (route.id === 'design' && DesignPage) {
    return (
      <Suspense fallback={null}>
        <DesignPage />
      </Suspense>
    );
  }
  if (route.id === 'settings') return <Settings />;
  const def = ROUTES.find((r) => r.id === route.id);
  return <Placeholder titleKey={def?.labelKey ?? 'nav.board'} />;
}

function Shell({ mock }: { mock: boolean }) {
  const { t } = useTranslation();
  const route = useRoute();
  return (
    <div className="flex h-full flex-col bg-bg-page text-fg">
      <TopBar route={route} />
      {mock && (
        <div data-testid="mock-banner" className="bg-bg-banner px-4 py-1 text-center text-caption text-fg-secondary">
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
        <TooltipProvider>
          <ToastProvider>
            <Shell mock={mock} />
          </ToastProvider>
        </TooltipProvider>
      </PreferencesProvider>
    </ApiProvider>
  );
}
