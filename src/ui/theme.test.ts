import { expect, test } from 'vitest';
import { darkScheme, lightScheme, themeCss } from './theme';

/** The custom property names declared in one section of the stylesheet. */
function propertyNames(css: string): string[] {
  return [...css.matchAll(/--bd-([a-z-]+):/g)].map((match) => match[1] ?? '');
}

// NFR-UI-01: each scheme declares every colour token exactly once.
test('TestThemeCSS_Schemes_Declared_CompleteTokenSets', () => {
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
test('TestThemeCSS_Shared_Read_NoDecoration', () => {
  expect(themeCss).not.toMatch(/box-shadow|text-shadow|gradient|background-image/);
});

// NFR-UI-01: the pressed state and the message classes come from the tokens.
test('TestThemeCSS_States_Read_Themed', () => {
  expect(themeCss).toMatch(/\[aria-pressed="true"\]/);
  expect(themeCss).toMatch(/\.error\s*\{\s*color: var\(--bd-danger\);/);
  expect(themeCss).toMatch(
    /\.danger\s*\{\s*background: var\(--bd-danger\);\s*border-color: var\(--bd-danger\);\s*color: var\(--bd-surface\);/,
  );
  expect(themeCss).toMatch(/\.hint, \.muted\s*\{\s*color: var\(--bd-muted\);/);
});

// NFR-UI-01: the base styles size every box, reset the page margins and give a
// disabled control and a textarea their own state.
test('TestThemeCSS_Base_Styled_BoxSizedResetAndDisabled', () => {
  expect(themeCss).toMatch(/\*, \*::before, \*::after\s*\{\s*box-sizing: border-box;/);
  expect(themeCss).toMatch(/body\s*\{[^}]*margin: 0;/);
  expect(themeCss).toMatch(/\bp\s*\{\s*margin: 0;/);
  expect(themeCss).toMatch(
    /textarea\s*\{\s*padding-block: var\(--bd-space-xs\);\s*resize: vertical;/,
  );
  expect(themeCss).toMatch(/button:not\(:disabled\)\s*\{\s*cursor: pointer;/);
  expect(themeCss).toMatch(
    /button:not\(:disabled\):not\(\[aria-pressed="true"\]\):not\(\.danger\):hover/,
  );
  expect(themeCss).toMatch(
    /button:not\(:disabled\):not\(\[aria-pressed="true"\]\):not\(\.danger\):active/,
  );
  expect(themeCss).toMatch(/:disabled\s*\{\s*cursor: not-allowed;\s*opacity: 0\.5;/);
});
