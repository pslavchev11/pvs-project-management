import { describe, expect, it } from 'vitest';
import type { Ticket } from '../../shared/api';
import { DEFAULT_FILTERS, isFiltered, matchesFilters, parseFilters, writeFilters } from './filters';
import { keyFromName } from './space';

const ticket = (over: Partial<Ticket> = {}): Ticket => ({
  id: 't1',
  spaceId: 's',
  key: 'TRV-1',
  number: 1,
  title: 'x',
  descriptionMd: '',
  type: 'bug',
  status: 'backlog',
  route: 'agent',
  systemId: 'web',
  requester: 'me',
  owner: null,
  rank: 'a0',
  agentAskQuestions: true,
  agentPrMode: 'ready',
  version: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...over,
});

describe('filters <-> URL', () => {
  it('parses what it writes, keeps other parameters and leaves defaults out', () => {
    const q = new URLSearchParams('ticket=TRV-3&type=chore');
    writeFilters(q, { ...DEFAULT_FILTERS, system: 'web', type: 'bug', owner: 'none', mine: true });
    expect(q.toString()).toBe('ticket=TRV-3&type=bug&system=web&owner=none&mine=1');
    expect(parseFilters(q.toString())).toEqual({
      system: 'web',
      type: 'bug',
      requester: 'all',
      owner: 'none',
      mine: true,
      status: 'all',
      route: 'all',
    });
    writeFilters(q, DEFAULT_FILTERS);
    expect(q.toString()).toBe('ticket=TRV-3');
  });

  it('ignores an unknown type and treats empty values as all', () => {
    expect(parseFilters('type=epic&system=&mine=yes')).toEqual(DEFAULT_FILTERS);
    expect(isFiltered(DEFAULT_FILTERS)).toBe(false);
  });

  it('matches system, type, requester, owner (incl. none) and mine', () => {
    const f = (over: Partial<typeof DEFAULT_FILTERS>) => ({ ...DEFAULT_FILTERS, ...over });
    expect(matchesFilters(ticket(), f({ system: 'web', type: 'bug' }))).toBe(true);
    expect(matchesFilters(ticket(), f({ system: 'api' }))).toBe(false);
    expect(matchesFilters(ticket({ systemId: null }), f({ system: 'none' }))).toBe(true);
    expect(matchesFilters(ticket(), f({ owner: 'none' }))).toBe(true);
    expect(matchesFilters(ticket({ owner: 'ana' }), f({ owner: 'none' }))).toBe(false);
    expect(matchesFilters(ticket({ requester: 'ana' }), f({ requester: 'me' }))).toBe(false);
  });

  it('keeps a status and a route, and ignores unknown ones', () => {
    const q = new URLSearchParams();
    writeFilters(q, { ...DEFAULT_FILTERS, status: 'ready', route: 'agent' });
    expect(q.toString()).toBe('status=ready&route=agent');
    const f = parseFilters(q.toString());
    expect(isFiltered(f)).toBe(true);
    expect(matchesFilters(ticket({ status: 'ready', route: 'agent' }), f)).toBe(true);
    expect(matchesFilters(ticket({ status: 'ready', route: 'person' }), f)).toBe(false);
    expect(matchesFilters(ticket({ status: 'backlog', route: 'agent' }), f)).toBe(false);
    expect(parseFilters('status=lost&route=robot')).toEqual(DEFAULT_FILTERS);
  });

  it('"Mine" is requester or owner', () => {
    const mine = { ...DEFAULT_FILTERS, mine: true };
    expect(matchesFilters(ticket({ requester: 'me' }), mine)).toBe(true);
    expect(matchesFilters(ticket({ requester: 'ana', owner: 'me' }), mine)).toBe(true);
    expect(matchesFilters(ticket({ requester: 'ana', owner: 'bob' }), mine)).toBe(false);
  });
});

describe('keyFromName', () => {
  it.each([
    ['Default', [], 'DEF'],
    ['Travel MC', [], 'TRA'],
    ['42 things', [], 'THI'],
    ['Пътувания', [], 'PPM'],
    ['Default', ['DEF'], 'DEF2'],
    ['Default', ['DEF', 'DEF2'], 'DEF3'],
  ] as const)('%s (taken %j) → %s', (name, taken, key) => {
    expect(keyFromName(name, taken)).toBe(key);
    expect(key).toMatch(/^[A-Z][A-Z0-9]{1,5}$/);
  });
});
