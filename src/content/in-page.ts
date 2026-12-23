import type { ViewMode } from '@/domain/settings';
import type { TranslatedParagraph } from '@/domain/translation';
import { copy } from '@/ui/copy';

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

/** Builds one injected block with its class, paragraph ID and language. */
function injectedBlock(id: string, text: string, className: string): HTMLElement {
  const block = document.createElement('p');
  block.className = className;
  block.dataset.id = id;
  block.lang = 'zh-Hant';
  block.textContent = text;
  return block;
}

/** One injected element: a translation or a refusal marker (TR-48). */
interface Injected {
  element: HTMLElement;
  kind: 'translation' | 'refused';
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
  const injected = new Map<string, Injected>();
  const sources = new Set<HTMLElement>();
  const displays: Displays = new Map();
  let view: ViewMode = initialView;

  function setView(next: ViewMode): void {
    view = next;
    element.dataset.view = next;
    for (const { element: block } of injected.values()) {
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
      setHidden(source, view === 'translation', displays);
    } else if (body !== null) {
      body.append(block);
    }
    setHidden(block, view === 'original', displays);
  }

  /** Removes one paragraph's injected element and its view record. */
  function remove(id: string): void {
    const entry = injected.get(id);
    if (entry === undefined) {
      return;
    }
    displays.delete(entry.element);
    entry.element.remove();
    injected.delete(id);
  }

  setView(initialView);
  return {
    element,
    setView,
    showParagraph(translation) {
      if (translation.text === '') {
        return;
      }
      const entry = injected.get(translation.id);
      if (entry?.kind === 'translation') {
        entry.element.textContent = translation.text;
        return;
      }
      remove(translation.id);
      const block = injectedBlock(translation.id, translation.text, 'bunkodeck-translation');
      injected.set(translation.id, { element: block, kind: 'translation' });
      insert(translation.id, block);
    },
    showRefused(id) {
      const entry = injected.get(id);
      if (entry?.kind === 'refused') {
        return;
      }
      remove(id);
      const block = injectedBlock(id, copy.refused, 'bunkodeck-refused');
      injected.set(id, { element: block, kind: 'refused' });
      insert(id, block);
    },
  };
}
