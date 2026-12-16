import { type EventName, type EventPayload, events } from '../../shared/api';
import { eventChannel } from '../../shared/ipc-channels';
import type { Logger } from '../log';

/** The part of WebContents the bus needs; lets tests pass a fake. */
export interface EventTarget {
  isDestroyed(): boolean;
  send(channel: string, payload: unknown): void;
}

export interface EventBus {
  emit<E extends EventName>(event: E, payload: EventPayload<E>): void;
}

/** Typed main → renderer push. Payloads are validated with the contract's schema before they leave main. */
export function createEventBus(options: { targets: () => readonly EventTarget[]; log: Logger }): EventBus {
  return {
    emit(event, payload) {
      const parsed = events[event].safeParse(payload);
      if (!parsed.success) {
        options.log.error(`event ${event}: payload does not match the contract`, parsed.error.issues);
        return;
      }
      for (const target of options.targets()) {
        if (!target.isDestroyed()) target.send(eventChannel(event), parsed.data);
      }
    },
  };
}
