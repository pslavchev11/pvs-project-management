import fs from 'node:fs';
import path from 'node:path';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface Logger {
  readonly file: string;
  debug(message: string, data?: unknown): void;
  info(message: string, data?: unknown): void;
  warn(message: string, data?: unknown): void;
  error(message: string, data?: unknown): void;
}

export interface LoggerOptions {
  /** Folder for the log files: `app.getPath('userData')/logs` in the app. Created if missing. */
  dir: string;
  fileName?: string;
  /** Rotate when the current file would grow past this. */
  maxBytes?: number;
  /** Rotated files to keep: ppm.1.log … ppm.<keep>.log. */
  keep?: number;
  /** Also write to the console (dev). */
  echo?: boolean;
  now?: () => Date;
}

const serialize = (data: unknown): string => {
  if (data === undefined) return '';
  if (data instanceof Error) return ` ${JSON.stringify({ name: data.name, message: data.message, stack: data.stack })}`;
  try {
    return ` ${JSON.stringify(data)}`;
  } catch {
    return ` ${String(data)}`;
  }
};

/**
 * A small synchronous file logger with size-based rotation. Synchronous on purpose: the app writes little, and a log
 * line written just before a crash must not be lost in a buffer.
 */
export function createLogger(options: LoggerOptions): Logger {
  const { dir, fileName = 'ppm.log', maxBytes = 1_000_000, keep = 3, echo = false, now = () => new Date() } = options;
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, fileName);
  const ext = path.extname(fileName);
  const base = fileName.slice(0, fileName.length - ext.length);
  const rotated = (n: number) => path.join(dir, `${base}.${n}${ext}`);

  let size = fs.existsSync(file) ? fs.statSync(file).size : 0;

  const rotate = () => {
    fs.rmSync(rotated(keep), { force: true });
    for (let n = keep - 1; n >= 1; n -= 1) {
      if (fs.existsSync(rotated(n))) fs.renameSync(rotated(n), rotated(n + 1));
    }
    if (fs.existsSync(file)) fs.renameSync(file, rotated(1));
    size = 0;
  };

  const write = (level: LogLevel, message: string, data: unknown) => {
    const line = `${now().toISOString()} ${level.toUpperCase().padEnd(5)} ${message}${serialize(data)}\n`;
    const bytes = Buffer.byteLength(line);
    try {
      if (size > 0 && size + bytes > maxBytes) rotate();
      fs.appendFileSync(file, line);
      size += bytes;
    } catch (e) {
      // Logging must never take the app down.
      console.error('[log] write failed', e);
    }
    if (echo) (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(line.trimEnd());
  };

  return {
    file,
    debug: (m, d) => write('debug', m, d),
    info: (m, d) => write('info', m, d),
    warn: (m, d) => write('warn', m, d),
    error: (m, d) => write('error', m, d),
  };
}

/** Logger used before the real one exists, and in tests. */
export const consoleLogger: Logger = {
  file: '',
  debug: (m, d) => console.debug(m, d ?? ''),
  info: (m, d) => console.info(m, d ?? ''),
  warn: (m, d) => console.warn(m, d ?? ''),
  error: (m, d) => console.error(m, d ?? ''),
};
