import { expect, test } from 'vitest';
import { darkScheme, lightScheme, themeCss } from './theme';

/** The custom property names declared in one section of the stylesheet. */
function propertyNames(css: string): string[] {
  return [...css.matchAll(/--bd-([a-z-]+):/g)].map((match) => match[1] ?? '');
}

// NFR-UI-01: each scheme declares every colour token exactly once.
test('TestThemeCss_Schemes_Declared_CompleteTokenSets', () => {
  const split = themeCss.indexOf('@media');
  const light = propertyNames(themeCss.slice(0, split));
  const dark = propertyNames(themeCss.slice(split));
  for (const name of Object.keys(lightScheme)) {
    expect(light.filter((token) => token === name)).toHaveLength(1);
    expect(dark.filter((token) => token === name)).toHaveLength(1);
  }
  expect(Object.keys(darkScheme)).toEqual(Object.keys(lightScheme));
});

// NFR-UI-01: the shared style carries no decoration.
test('TestThemeCss_Shared_Read_NoDecoration', () => {
  expect(themeCss).not.toMatch(/box-shadow|text-shadow|gradient|background-image/);
});

// NFR-UI-01: the pressed state and the message classes come from the tokens.
test('TestThemeCss_States_Read_Themed', () => {
  expect(themeCss).toMatch(/\[aria-pressed="true"\]/);
  expect(themeCss).toMatch(/\.error\s*\{\s*color: var\(--bd-danger\);/);
  expect(themeCss).toMatch(/\.hint, \.muted\s*\{\s*color: var\(--bd-muted\);/);
});
