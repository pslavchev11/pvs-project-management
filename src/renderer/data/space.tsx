/**
 * The current space (the top-left switcher). The choice is stored in settings (`ui.space`), so it survives a
 * restart. On first run, when no space exists, a "Default" space is created so the board is never empty-handed.
 */
import { useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Space } from '../../shared/api';
import { useApi } from '../app/preferences';
import { call, keys, useSpaces } from './queries';

export const SETTING_SPACE = 'ui.space';
export const FIRST_SPACE_NAME = 'Default';

/**
 * A ticket-key prefix from a space name: its first Latin letters and digits, upper-cased, 2–6 long, starting with a
 * letter ("Default" → "DEF", "Travel MC" → "TRA"). Falls back to "PPM" (e.g. for a Cyrillic name). A key already
 * taken gets a digit ("DEF2").
 */
export function keyFromName(name: string, taken: readonly string[] = []): string {
  const letters = name
    .normalize('NFKD')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/^[0-9]+/, '');
  let base = letters.slice(0, 3);
  if (base.length < 2) base = 'PPM';
  if (!taken.includes(base)) return base;
  for (let n = 2; n < 1000; n++) {
    const candidate = `${base.slice(0, 6 - String(n).length)}${n}`;
    if (!taken.includes(candidate)) return candidate;
  }
  throw new Error(`no free key for ${name}`);
}

interface SpaceState {
  spaces: readonly Space[];
  /** Null while loading (and if creating the first space failed). */
  space: Space | null;
  setSpace(id: string): void;
  error: string | null;
}

const SpaceContext = createContext<SpaceState | null>(null);

export function SpaceProvider({ children }: { children: ReactNode }) {
  const api = useApi();
  const qc = useQueryClient();
  const spaces = useSpaces();
  const [stored, setStored] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const creating = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void api.invoke('settings.get', { key: SETTING_SPACE }).then((r) => {
      if (!cancelled) setStored(r.ok && typeof r.value.value === 'string' ? r.value.value : null);
    });
    return () => {
      cancelled = true;
    };
  }, [api]);

  // First run: no space at all. StrictMode runs effects twice, hence the ref.
  useEffect(() => {
    if (!spaces.data || spaces.data.length > 0 || creating.current) return;
    creating.current = true;
    void (async () => {
      try {
        const space = await call(api, 'spaces.create', { key: keyFromName(FIRST_SPACE_NAME), name: FIRST_SPACE_NAME });
        qc.setQueryData<Space[]>(keys.spaces, [space]);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [api, qc, spaces.data]);

  const setSpace = useCallback(
    (id: string) => {
      setStored(id);
      void api.invoke('settings.set', { key: SETTING_SPACE, value: id });
    },
    [api],
  );

  const list = useMemo(() => spaces.data ?? [], [spaces.data]);
  const space = stored === undefined ? null : (list.find((s) => s.id === stored) ?? list[0] ?? null);
  const value = useMemo<SpaceState>(
    () => ({
      spaces: list,
      space,
      setSpace,
      error: error ?? (spaces.error ? spaces.error.message : null),
    }),
    [list, space, setSpace, error, spaces.error],
  );
  return <SpaceContext.Provider value={value}>{children}</SpaceContext.Provider>;
}

export function useSpace(): SpaceState {
  const ctx = useContext(SpaceContext);
  if (!ctx) throw new Error('useSpace outside SpaceProvider');
  return ctx;
}
