/// <reference types="vite/client" />
import type { PpmBridge } from '../shared/api';

declare global {
  interface Window {
    /** Present only in Electron (set by the preload). The browser build uses the mock API instead. */
    ppm?: PpmBridge;
  }
}
