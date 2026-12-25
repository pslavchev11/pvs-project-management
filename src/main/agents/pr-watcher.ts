/** Looks at the PRs of tickets in In review every two minutes: merged on GitHub moves the ticket to Done. */
export function createPrWatcher(deps: { poll: () => Promise<void>; everyMs?: number }) {
  const { everyMs = 120_000 } = deps;
  let timer: NodeJS.Timeout | null = null;
  let busy: Promise<void> | null = null;
  const check = (): Promise<void> => {
    busy ??= deps.poll().finally(() => {
      busy = null;
    });
    return busy;
  };
  return {
    check,
    start(): void {
      timer ??= setInterval(() => void check(), everyMs);
      void check();
    },
    stop(): void {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
