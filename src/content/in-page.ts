import type { ViewMode } from '@/domain/settings';
import type { TranslatedParagraph } from '@/domain/translation';
import { copy } from '@/ui/copy';
import { lightScheme, space } from '@/ui/theme';

/** What the in-page surface shows. */
export interface InPageView {
  /** Injects or updates one translation, by paragraph ID. */
  showParagraph(translation: TranslatedParagraph): void;
  /** Marks one paragraph the provider refused. */
  showRefused(id: string): void;
}

/** What the in-page translation is given. */
export interface InPageOptions {
  /** The page element of one paragraph, by paragraph ID. */
  host: (id: string) => HTMLElement | null;
  /** The episode body: the writing-mode source and the fallback host. */
  body: HTMLElement | null;
  initialView: ViewMode;
}

/** The in-page translation: the injected blocks only (TR-40, TR-41). */
export interface InPageTranslation extends InPageView {
  /** The root the content script appends to the page. */
  readonly element: HTMLElement;
  /** Applies one view to the injected blocks and their sources. */
  setView(view: ViewMode): void;
}

/** Copies the host's writing mode onto the injected block (TR-41). */
export function applyWritingMode(host: HTMLElement, block: HTMLElement): void {
  block.style.writingMode = getComputedStyle(host).writingMode;
}

/** The prior inline display of each element a view hid. */
type Displays = Map<HTMLElement, string>;

/** Hides or shows one element, keeping its prior display. */
function setHidden(element: HTMLElement, hidden: boolean, displays: Displays): void {
  if (hidden) {
    if (!displays.has(element)) {
      displays.set(element, element.style.display);
    }
    element.style.display = 'none';
  } else if (displays.has(element)) {
    element.style.display = displays.get(element) ?? '';
    displays.delete(element);
  }
}

/** The in-page style: a quiet rule, a small margin and the source's size (TR-48, NFR-UI-01). */
const STYLE = `
.bunkodeck-translation, .bunkodeck-refused {
  border-inline-start: 2px solid ${lightScheme.border};
  margin-block: ${space.xs};
  padding-inline-start: ${space.sm};
}

.bunkodeck-refused {
  border-inline-start-color: ${lightScheme.muted};
  color: ${lightScheme.muted};
}
`;

/** Builds one injected block with its class, paragraph ID and language. */
function injectedBlock(id: string, text: string, className: string): HTMLElement {
  const block = document.createElement('p');
  block.className = className;
  block.dataset.id = id;
  block.lang = 'zh-Hant';
  block.textContent = text;
  return block;
}

/**
 * Creates the in-page translation: a root for the view state and the injected
 * translation blocks, which sit after their source paragraphs.
 */
export function createInPageTranslation({
  host,
  body,
  initialView,
}: InPageOptions): InPageTranslation {
  const element = document.createElement('div');
  element.className = 'bunkodeck';
  const style = document.createElement('style');
  style.textContent = STYLE;
  element.append(style);
  const blocks = new Map<string, HTMLElement>();
  const markers: HTMLElement[] = [];
  const sources = new Set<HTMLElement>();
  const displays: Displays = new Map();
  let view: ViewMode = initialView;

  function setView(next: ViewMode): void {
    view = next;
    element.dataset.view = next;
    for (const block of [...blocks.values(), ...markers]) {
      setHidden(block, next === 'original', displays);
    }
    for (const source of sources) {
      setHidden(source, next === 'translation', displays);
    }
  }

  /** Inserts one block after its source, or into the body, and applies the view to it. */
  function insert(id: string, block: HTMLElement): void {
    const source = host(id);
    if (source !== null) {
      source.after(block);
      sources.add(source);
      applyWritingMode(source, block);
      setHidden(source, view === 'translation', displays);
    } else if (body !== null) {
      body.append(block);
      applyWritingMode(body, block);
    }
    setHidden(block, view === 'original', displays);
  }

  setView(initialView);
  return {
    element,
    setView,
    showParagraph(translation) {
      if (translation.text === '') {
        return;
      }
      const existing = blocks.get(translation.id);
      if (existing !== undefined) {
        existing.textContent = translation.text;
        return;
      }
      const block = injectedBlock(translation.id, translation.text, 'bunkodeck-translation');
      blocks.set(translation.id, block);
      insert(translation.id, block);
    },
    showRefused(id) {
      if (markers.some((marker) => marker.dataset.id === id)) {
        return;
      }
      const block = injectedBlock(id, copy.refused, 'bunkodeck-refused');
      markers.push(block);
      insert(id, block);
    },
  };
}
