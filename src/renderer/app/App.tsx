import { QueryClientProvider } from '@tanstack/react-query';
import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PpmApi } from '../../shared/api';
import { ToastProvider, TooltipProvider } from '../components/ui';
import { useAgentsSync } from '../data/agents';
import { createQueryClient, useTicketSync } from '../data/queries';
import { SpaceProvider } from '../data/space';
import { useSystemsSync } from '../data/systems';
import { PendingProvider } from '../data/writes';
import { WorcaBanner } from '../features/agent/WorcaBanner';
import { BoardPage } from '../features/board/BoardPage';
import { NewTicketDialog } from '../features/new-ticket/NewTicketDialog';
import { SettingsPage } from '../features/settings/SettingsPage';
import { TicketDrawer } from '../features/ticket/TicketDrawer';
import { TicketTable } from '../features/tickets/TicketTable';
import { NotFound } from '../pages/NotFound';
import { Placeholder } from '../pages/Placeholder';
import { ApiProvider, PreferencesProvider } from './preferences';
import { isSettings, type Match, ROUTES, useRoute } from './router';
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
  if (isSettings(route.id)) return <SettingsPage id={route.id} />;
  if (route.id === 'board' || route.id === 'backlog') return <BoardPage route={route} />;
  if (route.id === 'myTickets' || route.id === 'allTickets') return <TicketTable mine={route.id === 'myTickets'} />;
  const def = ROUTES.find((r) => r.id === route.id);
  return <Placeholder titleKey={def?.labelKey ?? 'nav.board'} />;
}

function Shell({ mock }: { mock: boolean }) {
  const { t } = useTranslation();
  const route = useRoute();
  useTicketSync();
  useSystemsSync();
  useAgentsSync();
  const [newTicket, setNewTicket] = useState(false);
  return (
    <div className="flex h-full flex-col bg-bg-page text-fg">
      <TopBar route={route} onNewTicket={() => setNewTicket(true)} />
      <NewTicketDialog open={newTicket} onOpenChange={setNewTicket} />
      <TicketDrawer />
      <WorcaBanner />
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
  // One cache per App (tests mount several), created once.
  const [queryClient] = useState(createQueryClient);
  return (
    <ApiProvider value={api}>
      <QueryClientProvider client={queryClient}>
        <PreferencesProvider api={api}>
          <SpaceProvider>
            <PendingProvider>
              <TooltipProvider>
                <ToastProvider>
                  <Shell mock={mock} />
                </ToastProvider>
              </TooltipProvider>
            </PendingProvider>
          </SpaceProvider>
        </PreferencesProvider>
      </QueryClientProvider>
    </ApiProvider>
  );
}
