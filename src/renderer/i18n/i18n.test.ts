import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import bg from './bg.json';
import en from './en.json';

type Tree = { [k: string]: string | Tree };

/** `{ a: { b: 'x' } }` → `{ 'a.b': 'x' }` */
function flatten(tree: Tree, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out[key] = v;
    else Object.assign(out, flatten(v, key));
  }
  return out;
}

const EN = flatten(en);
const BG = flatten(bg);
const placeholders = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();

describe('i18n', () => {
  it('en.json and bg.json have exactly the same keys', () => {
    const onlyEn = Object.keys(EN).filter((k) => !(k in BG));
    const onlyBg = Object.keys(BG).filter((k) => !(k in EN));
    expect({ onlyEn, onlyBg }).toEqual({ onlyEn: [], onlyBg: [] });
  });

  it('no translation is empty, and both languages use the same {{placeholders}}', () => {
    for (const [key, value] of Object.entries(EN)) {
      expect(value.trim(), `en ${key}`).not.toBe('');
      expect(BG[key]?.trim(), `bg ${key}`).not.toBe('');
      expect(placeholders(BG[key] ?? ''), key).toEqual(placeholders(value));
    }
  });

  it('every literal key used in the renderer exists', () => {
    const dir = path.resolve(import.meta.dirname, '..');
    const files = fs
      .readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));
    const used = new Set<string>();
    for (const f of files) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      for (const m of src.matchAll(/\bt\(\s*'([a-zA-Z][\w.-]*)'/g)) used.add(m[1] as string);
      for (const m of src.matchAll(/(?:labelKey|titleKey):\s*'([a-zA-Z][\w.-]*)'/g)) used.add(m[1] as string);
      for (const m of src.matchAll(/\['(settings\.[\w.]+)'/g)) used.add(m[1] as string);
    }
    expect(used.size).toBeGreaterThan(20);
    expect([...used].filter((k) => !(k in EN))).toEqual([]);
  });
});
