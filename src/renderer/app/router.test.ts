import { describe, expect, it } from 'vitest';
import { matchPath, pathFromHash } from './router';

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
