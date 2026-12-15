import type { RunView } from '@/content/run';
import type { TranslationErrorCode } from '@/domain/errors';
import type { StoredTranslation, TranslatedParagraph } from '@/domain/types';
import { copy, fill } from '@/ui/copy';

/** The three views of TR-40. */
export type ViewMode = 'bilingual' | 'translation' | 'original';

/** What the panel's controls ask the content script to do. */
export interface PanelActions {
  translate(): void;
  stop(): void;
  refresh(): void;
  keep(): void;
  setView(view: ViewMode): void;
}

/** What the panel is given. */
export interface PanelOptions {
  actions: PanelActions;
  /** The view applied on mount. */
  initialView: ViewMode;
  /** The episode body the views show or hide, if it is on the page. */
  original: HTMLElement | null;
}

/** The in-page panel: its controls and the run's output. */
export interface Panel extends RunView {
  readonly element: HTMLElement;
  /** Shows the key prompt instead of translating (TR-38). */
  showKeyPrompt(): void;
  /** Applies one view and updates the pressed controls. */
  setView(view: ViewMode): void;
}

/** Builds one control button. */
function button(label: string, onClick: () => void): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  element.addEventListener('click', onClick);
  return element;
}

/** Copies the host's writing mode onto the injected container (TR-41). */
export function applyWritingMode(host: HTMLElement, container: HTMLElement): void {
  container.style.writingMode = getComputedStyle(host).writingMode;
}

/** The panel's static elements. */
interface PanelElements {
  element: HTMLElement;
  controls: HTMLElement;
  status: HTMLElement;
  translations: HTMLElement;
  views: Record<ViewMode, HTMLButtonElement>;
}

/** Builds the panel's elements and its fixed controls. */
function createElements(actions: PanelActions): PanelElements {
  const element = document.createElement('section');
  element.className = 'panel';
  const status = document.createElement('p');
  status.className = 'status';
  const translations = document.createElement('div');
  translations.className = 'translations';
  const views: Record<ViewMode, HTMLButtonElement> = {
    bilingual: button(copy.bilingual, () => actions.setView('bilingual')),
    translation: button(copy.translationOnly, () => actions.setView('translation')),
    original: button(copy.originalOnly, () => actions.setView('original')),
  };
  const controls = document.createElement('div');
  controls.className = 'controls';
  controls.append(
    button(copy.translate, () => actions.translate()),
    button(copy.stop, () => actions.stop()),
    button(copy.refresh, () => actions.refresh()),
    ...Object.values(views),
  );
  element.append(controls, status, translations);
  return { element, controls, status, translations, views };
}

/** Applies one view: the class and visibility, the original, and the pressed controls (TR-40). */
function applyView(
  { translations, views }: PanelElements,
  original: HTMLElement | null,
  originalDisplay: string,
  next: ViewMode,
): void {
  translations.classList.toggle('view-original', next === 'original');
  translations.hidden = next === 'original';
  if (original !== null) {
    original.style.display = next === 'translation' ? 'none' : originalDisplay;
  }
  for (const [name, control] of Object.entries(views)) {
    control.setAttribute('aria-pressed', String(name === next));
  }
}

/** Inserts or updates one translation block, by paragraph ID. */
function upsertParagraph(container: HTMLElement, translation: TranslatedParagraph): void {
  const existing = container.querySelector(`[data-id="${translation.id}"]`);
  const block = existing instanceof HTMLElement ? existing : document.createElement('p');
  block.className = 'translation';
  block.dataset.id = translation.id;
  block.textContent = translation.text;
  if (existing === null) {
    container.append(block);
  }
}

/** Appends the refusal marker of one paragraph. */
function appendRefused(container: HTMLElement, id: string): void {
  const block = document.createElement('p');
  block.className = 'refused';
  block.dataset.id = id;
  block.textContent = copy.refused;
  container.append(block);
}

/** The copy of each failure code. */
const ERROR_COPY: Record<TranslationErrorCode, string> = {
  'invalid-key': copy.invalidKey,
  'rate-limit': copy.requestLimit,
  timeout: copy.translationFailed,
  refused: copy.refused,
  'bad-request': copy.translationFailed,
  provider: copy.translationFailed,
};

/**
 * Creates the in-page panel. The views toggle a class on the translations
 * container and hide the original body only in the translation-only view, so
 * the translation stays in the DOM (TR-40, TR-41).
 */
export function createPanel({ actions, initialView, original }: PanelOptions): Panel {
  const elements = createElements(actions);
  const { element, controls, status, translations } = elements;
  const originalDisplay = original?.style.display ?? '';
  const keep = button(copy.keep, () => {
    actions.keep();
    setStatus('');
  });
  keep.hidden = true;
  controls.append(keep);
  if (original !== null) {
    applyWritingMode(original, translations);
  }

  /** Shows one status and withdraws the stale hint's Keep control. */
  function setStatus(text: string): void {
    status.textContent = text;
    keep.hidden = true;
  }

  function setView(next: ViewMode): void {
    applyView(elements, original, originalDisplay, next);
  }
  setView(initialView);

  return {
    element,
    setView,
    showKeyPrompt() {
      setStatus(copy.keyPrompt);
    },
    showParagraph(translation: TranslatedParagraph) {
      upsertParagraph(translations, translation);
    },
    showProgress(done, total) {
      setStatus(fill(copy.progress, { done, total }));
    },
    showRefused(id) {
      appendRefused(translations, id);
    },
    showStale(_record: StoredTranslation) {
      status.textContent = copy.sourceChanged;
      keep.hidden = false;
    },
    showError(code) {
      setStatus(ERROR_COPY[code]);
    },
  };
}
