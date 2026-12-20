// Runs in <head>, before the first paint, so a launch never flashes the wrong theme. A classic script file (not
// inline) because the CSP allows only 'self' scripts. In Electron the preload put the stored preference on
// window.ppm.initialTheme; in a plain browser (mock API) there is none and the OS decides.
(() => {
  const pref = window.ppm?.initialTheme;
  const preference = pref === 'dark' || pref === 'light' ? pref : 'system';
  const theme =
    preference === 'system'
      ? window.matchMedia('(prefers-color-scheme: light)').matches
        ? 'light'
        : 'dark'
      : preference;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
})();
