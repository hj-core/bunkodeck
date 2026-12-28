import type { TranslatedParagraph } from '@/domain/provider';
import type { ViewMode } from '@/domain/settings';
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
  readonly host: (id: string) => HTMLElement | null;
  /** The episode body element, the fallback host when a paragraph has no source. */
  readonly body: HTMLElement | null;
  /** Paragraph IDs whose shaped source text is blank (TR-16). */
  readonly blankSources: ReadonlySet<string>;
  readonly initialView: ViewMode;
}

/** The in-page translation: the injected blocks only (TR-40, TR-41). */
export interface InPageTranslation extends InPageView {
  /** The root the content script appends to the page. */
  readonly element: HTMLElement;
  /** Applies one view to the injected blocks and their sources. */
  setView(view: ViewMode): void;
  /** Removes all injected blocks and restores source visibility, keeping the view (TR-48, UI-17). */
  clear(): void;
}

/** One injected element: a translation or a refusal marker (TR-48). */
interface Injected {
  readonly element: HTMLElement;
  readonly kind: 'translation' | 'refused';
}

/**
 * One paragraph's in-page state: its source, then its injected element, each
 * with the inline display saved when a view hid it (null when it is shown).
 */
interface ParagraphState {
  source: HTMLElement | null;
  sourceDisplay: string | null;
  injected: Injected | null;
  injectedDisplay: string | null;
}

/**
 * Hides or shows one element and returns the saved display to keep: the prior
 * value while hidden, null once it is shown again.
 */
function setHidden(element: HTMLElement, hidden: boolean, saved: string | null): string | null {
  if (hidden) {
    const prior = saved ?? element.style.display;
    element.style.display = 'none';
    return prior;
  }
  if (saved !== null) {
    element.style.display = saved;
  }
  return null;
}

/** The longest computed transition duration in milliseconds, or 0 when none. */
function transitionDurationMs(element: HTMLElement): number {
  const duration = getComputedStyle(element).transitionDuration;
  let longest = 0;
  for (const part of duration.split(',')) {
    const value = part.trim();
    const number = Number.parseFloat(value);
    if (!Number.isFinite(number)) {
      continue;
    }
    const ms = value.endsWith('ms') ? number : value.endsWith('s') ? number * 1000 : 0;
    longest = Math.max(longest, ms);
  }
  return longest;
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

/**
 * Creates the in-page translation: a root for the view state and the injected
 * translation blocks, which sit after their source paragraphs.
 */
export function createInPageTranslation({
  host,
  body,
  blankSources,
  initialView,
}: InPageOptions): InPageTranslation {
  const element = document.createElement('div');
  element.className = 'bunkodeck';
  const paragraphs = new Map<string, ParagraphState>();
  const entering = new Map<HTMLElement, () => void>();
  const leaving = new Map<HTMLElement, () => void>();
  let view: ViewMode = initialView;

  /** One paragraph's state, created on first use. */
  function paragraphOf(id: string): ParagraphState {
    const existing = paragraphs.get(id);
    if (existing !== undefined) {
      return existing;
    }
    const created: ParagraphState = {
      source: null,
      sourceDisplay: null,
      injected: null,
      injectedDisplay: null,
    };
    paragraphs.set(id, created);
    return created;
  }

  /** Applies a view's rule to one paragraph source; blank sources stay visible (TR-40). */
  function setSourceDisplay(id: string, state: ParagraphState, next: ViewMode = view): void {
    if (state.source === null) {
      return;
    }
    state.sourceDisplay = setHidden(
      state.source,
      next === 'translation' && !blankSources.has(id),
      state.sourceDisplay,
    );
  }

  /** Applies a view's rule to one paragraph's injected block (TR-40). */
  function setInjectedDisplay(state: ParagraphState, next: ViewMode = view): void {
    if (state.injected === null) {
      return;
    }
    if (next === 'original') {
      entering.get(state.injected.element)?.();
    }
    state.injectedDisplay = setHidden(
      state.injected.element,
      next === 'original',
      state.injectedDisplay,
    );
  }

  function setView(next: ViewMode): void {
    view = next;
    element.dataset.view = next;
    for (const [id, state] of paragraphs) {
      setInjectedDisplay(state, next);
      setSourceDisplay(id, state, next);
    }
    if (next === 'original') {
      for (const finish of [...leaving.values()]) {
        finish();
      }
    }
  }

  /** Inserts one block after its source, or into the body, and applies the view to it. */
  function insert(id: string, block: HTMLElement): void {
    const state = paragraphOf(id);
    const source = host(id);
    block.classList.add('bunkodeck-entering');
    if (source !== null) {
      source.after(block);
      state.source = source;
      setSourceDisplay(id, state);
    } else if (body !== null) {
      body.append(block);
    }
    setInjectedDisplay(state);
    enter(block);
  }

  /** Tracks one entering block and removes its entering class when the transition ends. */
  function enter(element: HTMLElement): void {
    const style = getComputedStyle(element);
    const duration = transitionDurationMs(element);
    if (style.display === 'none' || duration <= 0) {
      element.classList.remove('bunkodeck-entering');
      return;
    }
    let finished = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (): void => {
      if (finished) {
        return;
      }
      finished = true;
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      element.removeEventListener('transitionend', onTransitionEnd);
      element.removeEventListener('transitioncancel', onTransitionCancel);
      element.classList.remove('bunkodeck-entering');
      entering.delete(element);
    };
    const onTransitionEnd = (event: TransitionEvent): void => {
      if (event.target === element) {
        finish();
      }
    };
    const onTransitionCancel = (event: TransitionEvent): void => {
      if (event.target === element) {
        finish();
      }
    };
    entering.set(element, finish);
    element.addEventListener('transitionend', onTransitionEnd);
    element.addEventListener('transitioncancel', onTransitionCancel);
    timer = setTimeout(finish, duration + 60);
  }

  /**
   * Removes one injected element: immediately when it is hidden or has no
   * transition, or after its collapse transition finishes (UI-17).
   */
  function dismiss(element: HTMLElement): void {
    entering.get(element)?.();
    const style = getComputedStyle(element);
    const duration = transitionDurationMs(element);
    if (style.display === 'none' || duration <= 0) {
      element.remove();
      return;
    }
    if (leaving.has(element)) {
      return;
    }
    element.classList.add('bunkodeck-leaving');
    let finished = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (): void => {
      if (finished) {
        return;
      }
      finished = true;
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      element.removeEventListener('transitionend', onTransitionEnd);
      element.removeEventListener('transitioncancel', onTransitionCancel);
      leaving.delete(element);
      element.remove();
    };
    const onTransitionEnd = (event: TransitionEvent): void => {
      if (event.target === element) {
        finish();
      }
    };
    const onTransitionCancel = (event: TransitionEvent): void => {
      if (event.target === element) {
        finish();
      }
    };
    leaving.set(element, finish);
    element.addEventListener('transitionend', onTransitionEnd);
    element.addEventListener('transitioncancel', onTransitionCancel);
    timer = setTimeout(finish, duration + 60);
  }

  /** Removes one paragraph's injected element and its saved display. */
  function remove(id: string): void {
    const state = paragraphs.get(id);
    if (state === undefined || state.injected === null) {
      return;
    }
    const element = state.injected.element;
    state.injected = null;
    state.injectedDisplay = null;
    dismiss(element);
  }

  /** Removes every injected block and restores its source, keeping the current view. */
  function clear(): void {
    for (const finish of [...leaving.values()]) {
      finish();
    }
    for (const state of paragraphs.values()) {
      if (state.injected !== null) {
        dismiss(state.injected.element);
      }
      if (state.source !== null) {
        setHidden(state.source, false, state.sourceDisplay);
      }
    }
    paragraphs.clear();
  }

  setView(initialView);
  return {
    element,
    setView,
    clear,
    showParagraph(translation) {
      const state = paragraphOf(translation.id);
      if (translation.text === '') {
        // An empty translation injects no block; remove a stale marker and
        // keep the source governed by the current view (TR-16, TR-40, TR-48).
        remove(translation.id);
        const source = state.source ?? host(translation.id);
        if (source !== null) {
          state.source = source;
          setSourceDisplay(translation.id, state);
        }
        return;
      }
      if (state.injected?.kind === 'translation') {
        state.injected.element.textContent = translation.text;
        return;
      }
      remove(translation.id);
      const block = injectedBlock(translation.id, translation.text, 'bunkodeck-translation');
      state.injected = { element: block, kind: 'translation' };
      insert(translation.id, block);
    },
    showRefused(id) {
      const state = paragraphOf(id);
      if (state.injected?.kind === 'refused') {
        return;
      }
      remove(id);
      const block = injectedBlock(id, copy.refused, 'bunkodeck-refused');
      state.injected = { element: block, kind: 'refused' };
      insert(id, block);
    },
  };
}
