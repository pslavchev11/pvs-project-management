import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createLogger } from './log';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppm log-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it('writes lines with level and data, and rotates by size keeping `keep` files', () => {
  const log = createLogger({ dir: path.join(dir, 'logs'), maxBytes: 200, keep: 2, now: () => new Date(0) });
  log.info('hello', { a: 1 });
  expect(fs.readFileSync(log.file, 'utf8')).toBe('1970-01-01T00:00:00.000Z INFO  hello {"a":1}\n');

  for (let i = 0; i < 20; i += 1) log.warn(`line ${i} ${'x'.repeat(40)}`);
  const files = fs.readdirSync(path.join(dir, 'logs')).sort();
  expect(files).toEqual(['ppm.1.log', 'ppm.2.log', 'ppm.log']);
  for (const f of files) expect(fs.statSync(path.join(dir, 'logs', f)).size).toBeLessThanOrEqual(200);
  expect(fs.readFileSync(log.file, 'utf8')).toContain('line 19');
});

it('logs errors with their stack', () => {
  const log = createLogger({ dir });
  log.error('failed', new Error('boom'));
  expect(fs.readFileSync(log.file, 'utf8')).toMatch(/ERROR failed \{"name":"Error","message":"boom","stack":/);
});
