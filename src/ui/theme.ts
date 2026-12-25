/**
 * The shared visual tokens of the popup, the options page and the in-page
 * style (UI-01, UI-02). The direction is functional minimalism: decoration
 * appears only where it carries a control or a state.
 */

/** The light colour scheme; its names are the token set of every scheme. */
export const lightScheme = {
  text: '#1f2328',
  muted: '#6b6b6b',
  border: '#d0d4d9',
  surface: '#ffffff',
  background: '#f6f7f8',
  accent: '#3b5bdb',
  danger: '#b00020',
} as const;

/** One colour token name. */
export type SchemeToken = keyof typeof lightScheme;

/** The dark colour scheme, complete over the light scheme's names. */
export const darkScheme: Record<SchemeToken, string> = {
  text: '#e6e6e6',
  muted: '#a0a0a0',
  border: '#3a3f45',
  surface: '#1f2226',
  background: '#16181b',
  accent: '#8ba4ff',
  danger: '#ff7b8a',
};

/** The spacing scale. */
export const space = {
  xs: '0.25rem',
  sm: '0.5rem',
  md: '0.75rem',
  lg: '1rem',
} as const;

/** The corner radius of a control or a dialog. */
export const radius = '0.375rem';

/** One control height, shared by every button, input, select and textarea. */
export const controlHeight = '2rem';

/** The font stack: the system UI font, with a Traditional Chinese fallback. */
export const font = 'system-ui, -apple-system, "Segoe UI", "Noto Sans TC", sans-serif';

/** The base font size and line height. */
export const fontSize = '0.875rem';
export const lineHeight = '1.5';

/** One scheme's custom properties. */
function schemeCss(scheme: Record<string, string>): string {
  return Object.entries(scheme)
    .map(([name, value]) => `--bd-${name}: ${value};`)
    .join('\n    ');
}

/**
 * The shared stylesheet: the colour tokens of each scheme, the spacing and
 * type tokens, and the base element styles.
 */
export const themeCss = `:root {
    color-scheme: light dark;
    ${schemeCss(lightScheme)}
    --bd-space-xs: ${space.xs};
    --bd-space-sm: ${space.sm};
    --bd-space-md: ${space.md};
    --bd-space-lg: ${space.lg};
    --bd-radius: ${radius};
    --bd-control-height: ${controlHeight};
  }

  @media (prefers-color-scheme: dark) {
    :root {
      ${schemeCss(darkScheme)}
    }
  }

  *, *::before, *::after {
    box-sizing: border-box;
  }

  body {
    background: var(--bd-background);
    color: var(--bd-text);
    font-family: ${font};
    font-size: ${fontSize};
    line-height: ${lineHeight};
    margin: 0;
  }

  p {
    margin: 0;
  }

  button, input, select, textarea {
    background: var(--bd-surface);
    border: 1px solid var(--bd-border);
    border-radius: var(--bd-radius);
    color: inherit;
    font: inherit;
    min-height: var(--bd-control-height);
    padding: 0 var(--bd-space-sm);
  }

  button {
    padding: 0 var(--bd-space-md);
  }

  button:not(:disabled) {
    cursor: pointer;
  }

  textarea {
    padding-block: var(--bd-space-xs);
    resize: vertical;
  }

  button:not(:disabled):not([aria-pressed="true"]):not(.danger):hover {
    background: var(--bd-background);
  }

  button:not(:disabled):not([aria-pressed="true"]):not(.danger):active {
    background: var(--bd-border);
  }

  button.danger:not(:disabled):hover {
    opacity: 0.9;
  }

  button:disabled, input:disabled, select:disabled, textarea:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }

  button[aria-pressed="true"] {
    background: var(--bd-accent);
    border-color: var(--bd-accent);
    color: var(--bd-surface);
  }

  :focus-visible {
    outline: 2px solid var(--bd-accent);
    outline-offset: 2px;
  }

  .error {
    color: var(--bd-danger);
  }

  .danger {
    background: var(--bd-danger);
    border-color: var(--bd-danger);
    color: var(--bd-surface);
  }

  .hint, .muted {
    color: var(--bd-muted);
  }`;

/** Installs the shared stylesheet once per document. */
export function installTheme(): void {
  if (document.querySelector('style[data-bunkodeck="theme"]') !== null) {
    return;
  }
  const style = document.createElement('style');
  style.dataset.bunkodeck = 'theme';
  style.textContent = themeCss;
  document.head.append(style);
}
