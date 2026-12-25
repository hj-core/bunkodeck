import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  controlHeight,
  darkScheme,
  font,
  fontSize,
  lightScheme,
  lineHeight,
  radius,
  space,
  themeCss,
} from './theme';

/** The custom property names declared in one section of the stylesheet. */
function propertyNames(css: string): string[] {
  return [...css.matchAll(/--bd-([a-z-]+):/g)].map((match) => match[1] ?? '');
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
  for (const name of Object.keys(lightScheme)) {
    expect(light.filter((token) => token === name)).toHaveLength(1);
    expect(dark.filter((token) => token === name)).toHaveLength(1);
  }
  expect(Object.keys(darkScheme)).toEqual(Object.keys(lightScheme));
});

// UI-01: the shared stylesheet adds no decoration.
test('TestThemeCSS_Shared_Read_NoDecoration', () => {
  expect(themeCss).not.toMatch(/box-shadow|text-shadow|gradient|background-image/);
});

// UI-03: control and feedback states use the shared tokens.
test('TestThemeCSS_States_Read_UseSharedTokens', () => {
  expect(themeCss).toContain('[aria-pressed="true"]');
  expect(themeCss).toContain(':focus-visible');
  expect(themeCss).toContain(':disabled');
  expect(themeCss).toContain('not-allowed');
  expect(themeCss).toContain('.error');
  expect(themeCss).toContain('.danger');
  expect(themeCss).toContain('.muted');
  for (const token of ['accent', 'danger', 'surface', 'muted']) {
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
