import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const themeCss = readFileSync(new URL('./theme.css', import.meta.url), 'utf8');

const lightScheme = {
  text: '#1f2328',
  muted: '#6b6b6b',
  border: '#d0d4d9',
  surface: '#ffffff',
  background: '#f6f7f8',
  accent: '#3b5bdb',
  danger: '#b00020',
} as const;

const darkScheme = {
  text: '#e6e6e6',
  muted: '#a0a0a0',
  border: '#3a3f45',
  surface: '#1f2226',
  background: '#16181b',
  accent: '#8ba4ff',
  danger: '#ff7b8a',
} as const;

const space = {
  xs: '0.25rem',
  sm: '0.5rem',
  md: '0.75rem',
  lg: '1rem',
} as const;

const radius = '0.375rem';
const controlHeight = '2rem';
const font = 'system-ui, -apple-system, "Segoe UI", "Noto Sans TC", sans-serif';
const fontSize = '0.875rem';
const lineHeight = '1.5';

/** The custom property names declared in one section of the stylesheet. */
function propertyNames(css: string): string[] {
  return [...css.matchAll(/--bd-([a-z-]+):/g)].map((match) => match[1] ?? '');
}

/** The custom property values declared in one section of the stylesheet. */
function propertyValues(css: string): Map<string, string> {
  return new Map(
    [...css.matchAll(/--bd-([a-z-]+):\s*([^;]+);/g)].map((match) => [
      match[1] ?? '',
      (match[2] ?? '').trim(),
    ]),
  );
}

// UI-02: each light and dark scheme declares the full colour token set once.
test('TestThemeCSS_Schemes_Declared_CompleteTokenSets', () => {
  const split = themeCss.indexOf('@media');
  const light = propertyNames(themeCss.slice(0, split));
  const dark = propertyNames(themeCss.slice(split));
  expect(Object.keys(lightScheme).sort()).toEqual([
    'accent',
    'background',
    'border',
    'danger',
    'muted',
    'surface',
    'text',
  ]);
  expect(Object.keys(darkScheme)).toEqual(Object.keys(lightScheme));
  for (const name of [...Object.keys(lightScheme), 'warning']) {
    expect(light.filter((token) => token === name)).toHaveLength(1);
    expect(dark.filter((token) => token === name)).toHaveLength(1);
  }
});

// UI-02: the static stylesheet declares the shared token values.
test('TestThemeCSS_Tokens_Read_DeclaredValues', () => {
  const split = themeCss.indexOf('@media');
  const light = propertyValues(themeCss.slice(0, split));
  const dark = propertyValues(themeCss.slice(split));
  for (const [name, value] of Object.entries(lightScheme)) {
    expect(light.get(name)).toBe(value);
    expect(dark.get(name)).toBe(darkScheme[name as keyof typeof darkScheme]);
  }
  expect(light.get('space-xs')).toBe(space.xs);
  expect(light.get('space-sm')).toBe(space.sm);
  expect(light.get('space-md')).toBe(space.md);
  expect(light.get('space-lg')).toBe(space.lg);
  expect(light.get('radius')).toBe(radius);
  expect(light.get('control-height')).toBe(controlHeight);
  expect(light.get('font')).toBe(font);
  expect(light.get('font-size')).toBe(fontSize);
  expect(light.get('line-height')).toBe(lineHeight);
});

// UI-01: the shared stylesheet adds no decoration.
test('TestThemeCSS_Shared_Read_NoDecoration', () => {
  expect(themeCss).not.toMatch(/box-shadow|text-shadow|gradient|background-image/);
});

// UI-02: headings have explicit typography and zero user-agent margins.
test('TestThemeCSS_Headings_Read_ExplicitRules', () => {
  expect(themeCss).toMatch(/h1,\s*h2\s*\{[^}]*margin:\s*0/);
  expect(themeCss).toMatch(/h1,\s*h2\s*\{[^}]*line-height:\s*var\(--bd-line-height\)/);
  expect(themeCss).toMatch(/h1\s*\{[^}]*font-size:\s*calc\(var\(--bd-font-size\)/);
  expect(themeCss).toMatch(/h2\s*\{[^}]*font-size:\s*calc\(var\(--bd-font-size\)/);
});

// UI-03: control and feedback states use the shared tokens.
test('TestThemeCSS_States_Read_UseSharedTokens', () => {
  expect(themeCss).toContain('[aria-pressed="true"]');
  expect(themeCss).toContain(':focus-visible');
  expect(themeCss).toContain(':disabled');
  expect(themeCss).toContain('not-allowed');
  expect(themeCss).toContain('.error');
  expect(themeCss).toContain('.warning');
  expect(themeCss).toContain('.danger');
  expect(themeCss).toContain('.muted');
  expect(themeCss).toContain('.import');
  expect(themeCss).toContain('position: relative');
  expect(themeCss).toContain('button.danger:not(:disabled):active');
  for (const token of ['accent', 'danger', 'warning', 'surface', 'muted']) {
    expect(themeCss).toContain(`var(--bd-${token})`);
  }
});

// UI-02, UI-04: one shared spacing and type scale serves both pages and the in-page style.
test('TestThemeTokens_Scale_Read_SharedAcrossSurfaces', () => {
  expect(Object.keys(space)).toEqual(['xs', 'sm', 'md', 'lg']);
  for (const value of [
    radius,
    controlHeight,
    font,
    fontSize,
    lineHeight,
    ...Object.values(space),
  ]) {
    expect(value).not.toBe('');
  }
  expect(font).toContain('system-ui');
  expect(font).toMatch(/TC|Hei|Ming|Song/);
  const inPageCss = readFileSync(new URL('../content/in-page.css', import.meta.url), 'utf8');
  expect(inPageCss).toContain(space.xs);
  expect(inPageCss).toContain(space.sm);
  expect(inPageCss).not.toMatch(/font-size\s*:/);
});
