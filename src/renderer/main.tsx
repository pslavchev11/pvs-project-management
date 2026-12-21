import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { getApi, isMockApi } from './api';
import { App } from './app/App';
import { initI18n } from './i18n';
// Inter, bundled (Latin + Cyrillic): no font request leaves the machine and BG text renders like EN.
import '@fontsource-variable/inter';
import './styles/app.css';

initI18n();

const root = document.getElementById('root');
if (!root) throw new Error('#root missing from index.html');

const api = getApi();
// dev:web only: lets the e2e tests play "someone else" (an agent moving a card) against the in-memory mock.
if (import.meta.env.DEV && isMockApi()) (window as { __ppmMock?: unknown }).__ppmMock = api;

createRoot(root).render(
  <StrictMode>
    <App api={api} mock={isMockApi()} />
  </StrictMode>,
);
