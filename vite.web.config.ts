import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { rendererPlugins } from './vite.shared.ts';

/** The renderer alone in a plain browser, against the mock API (no window.ppm). */
export default defineConfig({
  root: resolve(import.meta.dirname, 'src/renderer'),
  plugins: rendererPlugins(),
  server: { port: 5173, strictPort: true, host: 'localhost' },
  build: { outDir: resolve(import.meta.dirname, 'out/web'), emptyOutDir: true },
});
