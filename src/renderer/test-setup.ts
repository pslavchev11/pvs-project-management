import { configure } from '@testing-library/react';

/** jsdom lacks a few browser APIs Radix measures with; these stand-ins do nothing, which is all the tests need. */
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

// Whole-app renders share the machine with the other test files: a wait may take longer than the default second.
configure({ asyncUtilTimeout: 5000 });
