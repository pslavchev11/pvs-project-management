import type { IpcMain } from 'electron';
import { api, type Channel, type PpmHandlers } from '../../shared/api';
import { dispatch } from '../../shared/dispatch';
import { invokeChannel } from '../../shared/ipc-channels';
import { err, type Result } from '../../shared/result';
import type { Logger } from '../log';

type Ipc = Pick<IpcMain, 'handle'>;

const registered = new WeakSet<Ipc>();

export interface RegisterOptions {
  ipc: Ipc;
  handlers: PpmHandlers;
  /** True when the URL is the app's own page. IPC from any other frame is refused. */
  isTrustedSender: (frameUrl: string | undefined) => boolean;
  log: Logger;
}

/**
 * One `ipc.handle` per contract channel. Input and output are validated with the same schemas the mock uses, and the
 * answer is always a Result: a thrown Error would reach the renderer as a bare string, without its code.
 *
 * Call once, at `app.whenReady`, not per window: a second window or a reload must not register twice (Electron
 * throws on a duplicate `handle`). A second call on the same ipc is ignored.
 */
export function registerIpc({ ipc, handlers, isTrustedSender, log }: RegisterOptions): boolean {
  if (registered.has(ipc)) {
    log.warn('registerIpc called twice; ignored');
    return false;
  }
  registered.add(ipc);
  for (const channel of Object.keys(api) as Channel[]) {
    ipc.handle(invokeChannel(channel), async (event, raw: unknown): Promise<Result<unknown>> => {
      const frameUrl = event.senderFrame?.url;
      if (!isTrustedSender(frameUrl)) {
        log.warn(`refused ${channel} from ${frameUrl ?? 'unknown frame'}`);
        return err('FORBIDDEN', 'request from a frame that is not the app');
      }
      const result = await dispatch(handlers, channel, raw);
      if (!result.ok && (result.error.code === 'INTERNAL' || result.error.code === 'BAD_OUTPUT')) {
        log.error(`${channel} failed: ${result.error.message}`, result.error.details);
      }
      return result;
    });
  }
  return true;
}
