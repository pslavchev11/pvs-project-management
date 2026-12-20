// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { href, matchPath, pathFromHash, queryFromHash, updateHashQuery } from './router';

describe('router', () => {
  it.each([
    ['', '/board'],
    ['#', '/board'],
    ['#/', '/board'],
    ['#/tickets/mine', '/tickets/mine'],
    ['#/tickets/all/', '/tickets/all'],
    ['#/workflow?x=1', '/workflow'],
  ])('pathFromHash(%j) = %s', (hash, path) => expect(pathFromHash(hash)).toBe(path));

  it('matches the four pages, settings and a fallback', () => {
    expect(matchPath('/board').id).toBe('board');
    expect(matchPath('/tickets/mine').id).toBe('myTickets');
    expect(matchPath('/tickets/all').id).toBe('allTickets');
    expect(matchPath('/workflow').id).toBe('workflow');
    expect(matchPath('/settings').id).toBe('settings');
    expect(matchPath('/nope')).toEqual({ id: 'notFound', path: '/nope' });
  });

  it('the design page exists in dev builds only', () => {
    expect(matchPath('/design', true).id).toBe('design');
    expect(matchPath('/design', false).id).toBe('notFound');
  });
});

describe('hash query', () => {
  it('reads the query and leaves the path alone', () => {
    expect(queryFromHash('#/board?type=bug&ticket=TRV-2')).toBe('type=bug&ticket=TRV-2');
    expect(queryFromHash('#/board')).toBe('');
    expect(pathFromHash('#/board/backlog?mine=1')).toBe('/board/backlog');
    expect(matchPath('/board/backlog').id).toBe('backlog');
    expect(href('/board', new URLSearchParams('a=1'))).toBe('#/board?a=1');
    expect(href('/board', '')).toBe('#/board');
  });

  it('updateHashQuery replaces the entry by default and pushes on request', () => {
    window.location.hash = '#/board';
    const before = window.history.length;
    updateHashQuery((q) => q.set('type', 'bug'));
    expect(window.location.hash).toBe('#/board?type=bug');
    expect(window.history.length).toBe(before);
    updateHashQuery((q) => q.set('ticket', 'TRV-1'), { push: true });
    expect(window.location.hash).toBe('#/board?type=bug&ticket=TRV-1');
    expect(window.history.length).toBe(before + 1);
    window.location.hash = '';
  });
});
