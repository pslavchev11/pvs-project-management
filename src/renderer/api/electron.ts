import type { z } from 'zod';
import { api, type EventPayload, events, type PpmApi, type PpmBridge } from '../../shared/api';
import { err, resultSchema } from '../../shared/result';

/** PpmApi over the preload bridge. Main already validated both ways; this re-checks the envelope and the event. */
export function createElectronApi(bridge: PpmBridge): PpmApi {
  return {
    async invoke(channel, input) {
      try {
        const raw = await bridge.invoke(channel, input);
        const parsed = resultSchema(api[channel].output).safeParse(raw);
        // biome-ignore lint/suspicious/noExplicitAny: the schema above is this channel's own output schema
        if (parsed.success) return parsed.data as any;
        return err('BAD_OUTPUT', `unexpected answer on ${channel}`);
      } catch (e) {
        // ipcRenderer.invoke rejects only when no handler exists or the bridge refused the name.
        return err('UNKNOWN_CHANNEL', e instanceof Error ? e.message : String(e));
      }
    },
    on(event, listener) {
      return bridge.on(event, (payload) => {
        // The cast is safe: this is the event's own schema, so the parsed data is its payload.
        const parsed = (events[event] as z.ZodType).safeParse(payload);
        if (parsed.success) listener(parsed.data as EventPayload<typeof event>);
        else console.error(`[ppm] dropped malformed ${event} event`, parsed.error.issues);
      });
    },
  };
}
