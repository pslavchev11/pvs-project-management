import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createAppUrlCheck, isAllowedExternalUrl } from './security';

describe('isAllowedExternalUrl', () => {
  it.each([
    'https://github.com/',
    'https://github.com/pslavchev11/pvs-project-management/pull/1',
    'http://127.0.0.1:4317/',
    'http://127.0.0.1/runs',
  ])('allows %s', (url) => expect(isAllowedExternalUrl(url)).toBe(true));

  it.each([
    'http://github.com/',
    'https://gist.github.com/',
    'https://github.com.evil.example/',
    'https://user:pw@github.com/',
    'http://127.0.0.1.evil.example/',
    'http://localhost:4317/',
    'https://127.0.0.1/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'not a url',
  ])('blocks %s', (url) => expect(isAllowedExternalUrl(url)).toBe(false));
});

describe('createAppUrlCheck', () => {
  const indexHtmlPath = path.resolve('some dir', 'out', 'renderer', 'index.html');

  it('packaged: only the index.html file, any hash', () => {
    const isApp = createAppUrlCheck({ indexHtmlPath });
    const href = pathToFileURL(indexHtmlPath).href;
    expect(isApp(href)).toBe(true);
    expect(isApp(`${href}#/board`)).toBe(true);
    expect(isApp(pathToFileURL(path.resolve('other.html')).href)).toBe(false);
    expect(isApp('https://example.com/')).toBe(false);
    expect(isApp(undefined)).toBe(false);
  });

  it('dev: the dev server origin only', () => {
    const isApp = createAppUrlCheck({ devServerUrl: 'http://localhost:5173', indexHtmlPath });
    expect(isApp('http://localhost:5173/#/settings')).toBe(true);
    expect(isApp('http://localhost:5174/')).toBe(false);
    expect(isApp(pathToFileURL(indexHtmlPath).href)).toBe(false);
  });
});
