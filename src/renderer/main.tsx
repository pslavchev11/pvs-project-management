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

createRoot(root).render(
  <StrictMode>
    <App api={getApi()} mock={isMockApi()} />
  </StrictMode>,
);
