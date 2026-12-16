import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import type { Plugin, PluginOption } from 'vite';

/**
 * index.html carries the production CSP. The dev server needs more: Vite's HMR websocket, the React refresh
 * preamble (an inline script) and HMR-injected <style> tags. This widens the meta tag in `serve` only.
 */
export function devCsp(): Plugin {
  return {
    name: 'ppm-dev-csp',
    apply: 'serve',
    transformIndexHtml(html) {
      return html.replace(
        "connect-src 'self';",
        "connect-src 'self' ws://localhost:* ws://127.0.0.1:*; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline';",
      );
    },
  };
}

export const rendererPlugins = (): PluginOption[] => [react(), tailwindcss(), devCsp()];
