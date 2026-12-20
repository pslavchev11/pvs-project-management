/**
 * DESIGN.md's frontmatter is the token spec; src/renderer/styles/tokens.css is what the app compiles. They must agree,
 * and the pairs the design relies on must keep their contrast in both themes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { PAGE_BACKGROUND } from '../src/shared/theme';

const ROOT = path.resolve(import.meta.dirname, '..');
const designMd = fs.readFileSync(path.join(ROOT, 'DESIGN.md'), 'utf8');
const tokensCss = fs.readFileSync(path.join(ROOT, 'src/renderer/styles/tokens.css'), 'utf8');

interface TypographyToken {
  fontFamily: string;
  fontSize: string;
  fontWeight: number;
  lineHeight: number;
}
interface Frontmatter {
  colors: Record<string, string>;
  typography: Record<string, TypographyToken>;
  rounded: Record<string, string>;
  spacing: Record<string, string>;
  components: Record<string, Record<string, string>>;
}

const frontmatterText = designMd.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)?.[1];
const fm = parse(frontmatterText ?? '') as Frontmatter;

/** `--name: value;` declarations inside the first block that starts with `selector`. */
function declarations(selector: string): Map<string, string> {
  const start = tokensCss.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no ${selector} block in tokens.css`);
  const end = tokensCss.indexOf('\n}', start);
  const body = tokensCss.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, '');
  const out = new Map<string, string>();
  for (const m of body.matchAll(/(--[\w-]+(?:\*)?)\s*:\s*([^;]+);/g)) out.set(m[1] as string, (m[2] as string).trim());
  return out;
}

const theme = declarations('@theme');
const light = declarations('[data-theme="light"]');

const darkColors = Object.entries(fm.colors).filter(([k]) => !k.startsWith('light-'));
const lightColors = Object.entries(fm.colors)
  .filter(([k]) => k.startsWith('light-'))
  .map(([k, v]) => [k.slice('light-'.length), v] as const);

const normFamily = (s: string) =>
  s
    .split(',')
    .map((f) => f.trim().replace(/^["']|["']$/g, ''))
    .join(', ');

describe('DESIGN.md frontmatter equals tokens.css', () => {
  it('parses', () => {
    expect(frontmatterText).toBeTruthy();
    expect(darkColors.length).toBeGreaterThan(20);
  });

  it('dark colours: every frontmatter colour is an @theme colour with the same value, and back', () => {
    for (const [name, value] of darkColors) expect(theme.get(`--color-${name}`), name).toBe(value.toLowerCase());
    const cssNames = [...theme.keys()].filter((k) => k.startsWith('--color-') && k !== '--color-*');
    expect(cssNames.sort()).toEqual(darkColors.map(([k]) => `--color-${k}`).sort());
  });

  it('light colours: the same names, redefined under [data-theme="light"]', () => {
    expect(lightColors.map(([k]) => k).sort()).toEqual(darkColors.map(([k]) => k).sort());
    for (const [name, value] of lightColors) expect(light.get(`--color-${name}`), name).toBe(value.toLowerCase());
    expect([...light.keys()].filter((k) => !k.startsWith('--color-'))).toEqual([]);
  });

  it('typography roles match --text-<role> size, line height and weight, and the font families', () => {
    for (const [role, t] of Object.entries(fm.typography)) {
      expect(theme.get(`--text-${role}`), role).toBe(t.fontSize);
      expect(theme.get(`--text-${role}--line-height`), role).toBe(String(t.lineHeight));
      expect(theme.get(`--text-${role}--font-weight`), role).toBe(String(t.fontWeight));
      const family = theme.get(role === 'mono' ? '--font-mono' : '--font-sans') ?? '';
      expect(normFamily(family), role).toBe(normFamily(t.fontFamily));
    }
  });

  it('radii match --radius-<key>', () => {
    for (const [key, value] of Object.entries(fm.rounded)) expect(theme.get(`--radius-${key}`), key).toBe(value);
  });

  it('spacing: the unit is --spacing and every step is a multiple of it', () => {
    const unit = Number.parseFloat(fm.spacing.unit ?? '');
    expect(theme.get('--spacing')).toBe(fm.spacing.unit);
    for (const [key, value] of Object.entries(fm.spacing)) {
      expect(Number.parseFloat(value) % unit, key).toBe(0);
    }
  });

  it('component tokens only reference tokens that exist', () => {
    for (const [component, props] of Object.entries(fm.components)) {
      for (const value of Object.values(props)) {
        for (const ref of String(value).matchAll(/\{(\w+)\.([\w-]+)\}/g)) {
          const group = (fm as unknown as Record<string, Record<string, unknown>>)[ref[1] as string];
          expect(group?.[ref[2] as string], `${component} → ${ref[0]}`).toBeDefined();
        }
      }
    }
  });

  it("the window background (shared/theme.ts) is each theme's bg-page", () => {
    expect(PAGE_BACKGROUND.dark).toBe(fm.colors['bg-page']);
    expect(PAGE_BACKGROUND.light).toBe(fm.colors['light-bg-page']);
  });
});

// --- contrast (WCAG 2.x relative luminance) ------------------------------------------------------------------------

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

/** [foreground, background, minimum]. Text needs 4.5 : 1; control edges, focus rings and status dots need 3 : 1. */
const PAIRS: [string, string, number][] = [
  ['fg', 'bg-page', 4.5],
  ['fg', 'bg-column', 4.5],
  ['fg', 'bg-control-hover', 4.5],
  ['fg', 'bg-raised', 4.5],
  ['fg', 'bg-banner', 4.5],
  ['fg', 'bg-pill', 4.5],
  ['fg-secondary', 'bg-page', 4.5],
  ['fg-secondary', 'bg-column', 4.5],
  ['fg-secondary', 'bg-control', 4.5],
  ['fg-secondary', 'bg-control-hover', 4.5],
  ['fg-secondary', 'bg-banner', 4.5],
  ['fg-secondary', 'group-agent-bg', 4.5],
  ['fg-secondary', 'group-person-bg', 4.5],
  ['fg-muted', 'bg-page', 4.5],
  ['fg-muted', 'bg-column', 4.5],
  ['fg-muted', 'bg-control', 4.5],
  ['fg-nav-active', 'bg-nav-active', 4.5],
  ['on-accent', 'accent', 4.5],
  ['on-accent', 'accent-hover', 4.5],
  ['accent', 'bg-page', 4.5],
  ['accent', 'bg-column', 4.5],
  ['danger', 'bg-page', 4.5],
  ['danger', 'bg-raised', 4.5],
  ['success', 'bg-page', 4.5],
  ['on-badge-attention', 'badge-attention', 4.5],
  ['on-avatar', 'avatar', 4.5],
  ['border-control', 'bg-page', 3],
  ['border-control', 'bg-column', 3],
  ['border-control', 'bg-control', 3],
  ['accent', 'bg-control', 3],
  ['group-agent-border', 'group-agent-bg', 3],
  ['group-person-border', 'group-person-bg', 3],
  ...(
    ['submitted', 'needs-info', 'backlog', 'ready', 'in-progress', 'needs-human', 'in-review', 'done'] as const
  ).flatMap((s): [string, string, number][] => [
    [`status-${s}`, 'bg-column', 3],
    [`status-${s}`, 'bg-control', 3],
  ]),
];

describe.each([
  ['dark', ''],
  ['light', 'light-'],
])('contrast in the %s theme', (_name, prefix) => {
  it.each(PAIRS)('%s on %s ≥ %d : 1', (fg, bg, min) => {
    const a = fm.colors[`${prefix}${fg}`];
    const b = fm.colors[`${prefix}${bg}`];
    expect(a, fg).toBeDefined();
    expect(b, bg).toBeDefined();
    expect(contrast(a as string, b as string)).toBeGreaterThanOrEqual(min);
  });
});
