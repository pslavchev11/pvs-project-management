/**
 * Where PPM's GitHub token comes from: 1) `gh auth token` (worca already needs gh to open PRs, so one sign-in serves
 * both), 2) a pasted personal access token, encrypted with Electron safeStorage in its own file under userData.
 *
 * The token is read again for every batch of requests and lives only in main: it is never sent to the renderer,
 * never logged, and never written to the database (the settings table is readable over IPC, so the PAT is not there).
 */
import fs from 'node:fs';
import path from 'node:path';
import { firstLine, ToolMissing, type ToolRunner } from '../env/run';
import type { Logger } from '../log';

export type TokenSourceKind = 'gh' | 'pat';

export interface Token {
  token: string;
  source: TokenSourceKind;
}

/** The part of Electron's safeStorage PPM uses; tests pass a fake. */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
  /** Linux only. */
  getSelectedStorageBackend?(): string;
}

/** Why a PAT can't be stored safely here; the UI explains each. */
export type PatRefusal = 'ENCRYPTION_UNAVAILABLE' | 'PLAINTEXT_BACKEND' | 'BAD_FORMAT';

export class PatRefused extends Error {
  readonly reason: PatRefusal;
  constructor(reason: PatRefusal, message: string) {
    super(message);
    this.name = 'PatRefused';
    this.reason = reason;
  }
}

/** Classic (ghp_), fine-grained (github_pat_) and OAuth (gho_) tokens. Rejects pasted whitespace or a URL. */
export const looksLikeToken = (s: string): boolean =>
  /^(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})$/.test(s);

export interface PatStore {
  /** Throws PatRefused when it can't be stored encrypted. */
  save(token: string): void;
  load(): string | null;
  clear(): void;
  has(): boolean;
}

export function createPatStore(options: {
  file: string;
  safeStorage: SafeStorageLike;
  platform?: NodeJS.Platform;
}): PatStore {
  const { file, safeStorage, platform = process.platform } = options;
  const usable = () => {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new PatRefused('ENCRYPTION_UNAVAILABLE', 'the OS offers no encrypted storage for the token');
    }
    // Linux without a keyring: "encryption" with a hard-coded key. That would be a token in plain text on disk.
    if (platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text') {
      throw new PatRefused(
        'PLAINTEXT_BACKEND',
        'no keyring (gnome-libsecret or kwallet) is available to encrypt the token',
      );
    }
  };
  return {
    save(token) {
      const trimmed = token.trim();
      if (!looksLikeToken(trimmed)) throw new PatRefused('BAD_FORMAT', 'that does not look like a GitHub token');
      usable();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, safeStorage.encryptString(trimmed), { mode: 0o600 });
    },
    load() {
      if (!fs.existsSync(file)) return null;
      try {
        usable();
        return safeStorage.decryptString(fs.readFileSync(file));
      } catch {
        return null;
      }
    },
    clear() {
      fs.rmSync(file, { force: true });
    },
    has: () => fs.existsSync(file),
  };
}

export interface GhAuthStatus {
  /** gh is installed and signed in to github.com. */
  ok: boolean;
  /** gh is not on PATH. */
  missing: boolean;
  /** Its own first line when not ok, for the tooltip. */
  message: string | null;
}

export interface TokenProvider {
  /** The token to use now, or null when neither gh nor a stored PAT has one. */
  getToken(): Promise<Token | null>;
  /** `gh auth status`, which git operations (worca's push) rely on. */
  ghStatus(): Promise<GhAuthStatus>;
  pat: PatStore;
}

export function createTokenProvider(deps: {
  gh: ToolRunner;
  pat: PatStore;
  log?: Pick<Logger, 'warn'>;
}): TokenProvider {
  return {
    async getToken() {
      try {
        const r = await deps.gh(['auth', 'token', '--hostname', 'github.com'], { timeoutMs: 15_000 });
        const token = r.stdout.trim();
        if (r.code === 0 && token) return { token, source: 'gh' };
      } catch (e) {
        // gh missing, hung (a credential prompt, a slow keyring) or unable to start: a stored PAT still works.
        if (!(e instanceof ToolMissing))
          deps.log?.warn('gh auth token failed', redact(e instanceof Error ? e.message : String(e)));
      }
      const stored = deps.pat.load();
      return stored ? { token: stored, source: 'pat' } : null;
    },
    async ghStatus() {
      try {
        const r = await deps.gh(['auth', 'status', '--hostname', 'github.com'], { timeoutMs: 15_000 });
        // Never pass the output through: `gh auth status --show-token` would print it, and future versions may too.
        return { ok: r.code === 0, missing: false, message: r.code === 0 ? null : redact(firstLine(r)) };
      } catch (e) {
        if (e instanceof ToolMissing) return { ok: false, missing: true, message: null };
        throw e;
      }
    },
    pat: deps.pat,
  };
}

/** Masks anything token-shaped, for text that goes to logs or the renderer. */
export const redact = (text: string): string => text.replace(/\b(gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g, '$1***');
