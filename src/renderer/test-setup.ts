/** jsdom lacks a few browser APIs Radix measures with; these stand-ins do nothing, which is all the tests need. */
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
