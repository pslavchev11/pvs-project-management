/**
 * worca's WebSocket. It reconnects by itself, asking for the endpoint each time (a restarted server has a new token
 * and may have a new port), and hands on only the frames PPM reads.
 */
import { WebSocket } from 'ws';
import type { Logger } from '../log';
import type { WorcaEndpoint } from './client';
import { ContractError, type Frame, parseFrame } from './contract';

/** The bulk of the traffic: dropped before parsing the JSON. worca writes `type` first or after the run id. */
const NOISE = /"type":"(token|log)"/;

export interface WorcaSocketOptions {
  /** Look the server up again; null while there is none. */
  endpoint: () => Promise<WorcaEndpoint | null>;
  onFrame: (frame: Frame) => void;
  onOpen?: () => void;
  onClose?: () => void;
  log: Logger;
  minDelayMs?: number;
  maxDelayMs?: number;
  /** A ping that gets no pong within this time means a dead connection (sleep, a killed server). */
  pingMs?: number;
}

export type WorcaSocket = ReturnType<typeof createWorcaSocket>;

export function createWorcaSocket(options: WorcaSocketOptions) {
  const { log, minDelayMs = 1000, maxDelayMs = 30_000, pingMs = 20_000 } = options;
  let ws: WebSocket | null = null;
  let timer: NodeJS.Timeout | null = null;
  let running = false;
  let connecting = false;
  let open = false;
  let delay = minDelayMs;
  let badFrames = 0;

  const schedule = () => {
    if (!running || timer) return;
    timer = setTimeout(() => {
      timer = null;
      void connect();
    }, delay);
    delay = Math.min(delay * 2, maxDelayMs);
  };

  async function connect(): Promise<void> {
    if (!running || ws || connecting) return;
    connecting = true;
    const ep = await options.endpoint().catch(() => null);
    connecting = false;
    if (!running) return;
    if (!ep) return schedule();

    const socket = new WebSocket(`ws://${ep.host}:${ep.port}/ws`, {
      headers: { 'x-worca-ui-token': ep.token },
      handshakeTimeout: 10_000,
      maxPayload: 256 * 1024 * 1024,
    });
    ws = socket;
    let alive = true;
    const ping = setInterval(() => {
      if (!alive) return socket.terminate();
      alive = false;
      if (socket.readyState === WebSocket.OPEN) socket.ping();
    }, pingMs);
    socket.on('pong', () => {
      alive = true;
    });
    socket.on('open', () => {
      open = true;
      delay = minDelayMs;
      options.onOpen?.();
    });
    socket.on('message', (data, isBinary) => {
      alive = true;
      if (isBinary) return;
      const raw = data.toString();
      if (NOISE.test(raw.slice(0, 200))) return;
      let frame: Frame | null;
      try {
        frame = parseFrame(JSON.parse(raw));
      } catch (e) {
        if (e instanceof ContractError || e instanceof SyntaxError) {
          // A few lines are enough to diagnose it; a changed worca could send thousands.
          if (badFrames++ < 5) log.warn('worca sent a frame PPM cannot read', { message: e.message });
          return;
        }
        throw e;
      }
      if (frame) options.onFrame(frame);
    });
    socket.on('error', (e) => log.debug(`worca socket: ${e.message}`));
    socket.on('close', () => {
      clearInterval(ping);
      if (ws !== socket) return;
      ws = null;
      const was = open;
      open = false;
      if (was) options.onClose?.();
      schedule();
    });
  }

  return {
    isOpen: () => open,
    start(): void {
      running = true;
      void connect();
    },
    /** Connect now instead of at the next try: worca has just been started, or the computer woke up. */
    kick(): void {
      if (!running || open) return;
      if (timer) clearTimeout(timer);
      timer = null;
      delay = minDelayMs;
      void connect();
    },
    /** After sleep a socket can look open and be dead: drop it and connect again. */
    reset(): void {
      if (ws) ws.terminate();
      else this.kick();
    },
    stop(): void {
      running = false;
      if (timer) clearTimeout(timer);
      timer = null;
      ws?.terminate();
    },
  };
}
