import type { TranslatedItem } from '@/domain/provider';
import type { ViewMode } from '@/domain/settings';
import { copy } from '@/ui/copy';

/** What the in-page surface shows. */
export interface InPageView {
  /** Injects or updates one translation item, by item ID. */
  showTranslation(translation: TranslatedItem): void;
  /** Marks one translation item the provider refused. */
  showRefused(id: string): void;
}

/** What the in-page translation is given. */
export interface InPageOptions {
  /** The page element of one translation item, by item ID. */
  readonly host: (id: string) => HTMLElement | null;
  /** Translation-item IDs whose shaped source text is blank (TR-110). */
  readonly blankSources: ReadonlySet<string>;
  /** The reserved episode-title item ID (TR-92). */
  readonly titleId: string;
  /** The body reading-column element the title block aligns with (TR-126). */
  readonly readingColumn: () => HTMLElement | null;
  readonly initialView: ViewMode;
}

/** The in-page translation: the injected blocks only (TR-40, UI-16). */
export interface InPageTranslation extends InPageView {
  /** The root the content script appends to the page. */
  readonly element: HTMLElement;
  /** Applies one view to the injected blocks and their sources. */
  setView(view: ViewMode): void;
  /** Removes all injected blocks and restores source visibility, keeping the view (TR-127, UI-17). */
  clear(): void;
}

/** One injected element: a translation or a refusal marker (TR-48). */
interface Injected {
  readonly element: HTMLElement;
  readonly kind: 'translation' | 'refused';
}

/**
 * One item's in-page state: its source, then its injected element, each with
 * the inline display saved when a view hid it (null when it is shown).
 */
interface ItemState {
  source: HTMLElement | null;
  sourceDisplay: string | null;
  injected: Injected | null;
  injectedDisplay: string | null;
}

/** The title block's state; its source title margin is tracked separately across leave motion (TR-126). */
type TitleState = ItemState;

/** The source title's relocated margin state while a title block is shown or leaving (TR-126). */
interface TitleMargin {
  readonly source: HTMLElement;
  readonly saved: string;
  readonly captured: string;
}

/** The title-specific styling marker on the title translation block (TR-48). */
const TITLE_CLASS = 'bunkodeck-title';

/** The small gap between the original and translated title (TR-126). */
const TITLE_GAP = '0.25rem';

/** The CSS custom property carrying the captured title block-end margin (TR-126, UI-17). */
const TITLE_MARGIN_PROPERTY = '--bd-title-margin-end';

/** Reads one computed style property safely, trimmed, or empty when absent. */
function styleValue(style: CSSStyleDeclaration, property: string): string {
  const value = (style as unknown as Record<string, unknown>)[property];
  return typeof value === 'string' ? value.trim() : '';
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

/** Builds one injected block with its class, item ID and language. */
function injectedBlock(id: string, text: string, className: string): HTMLElement {
  const block = document.createElement('p');
  block.className = className;
  block.dataset.id = id;
  block.lang = 'zh-Hant';
  block.textContent = text;
  return block;
}

/** Applies the source title's typography and reading-column geometry to the title block (TR-126, UI-16, UI-37). */
function applyTitlePresentation(
  block: HTMLElement,
  source: HTMLElement,
  readingColumn: () => HTMLElement | null,
): void {
  const sourceStyle = getComputedStyle(source);
  const fontFamily = styleValue(sourceStyle, 'fontFamily');
  if (fontFamily !== '') {
    block.style.fontFamily = fontFamily;
  }
  const fontSize = styleValue(sourceStyle, 'fontSize');
  if (fontSize !== '') {
    block.style.fontSize = fontSize;
  }
  const fontWeight = styleValue(sourceStyle, 'fontWeight');
  if (fontWeight !== '') {
    block.style.fontWeight = fontWeight;
  }
  const lineHeight = styleValue(sourceStyle, 'lineHeight');
  if (lineHeight !== '') {
    block.style.lineHeight = lineHeight;
  }
  const textAlign = styleValue(sourceStyle, 'textAlign');
  if (textAlign !== '') {
    block.style.textAlign = textAlign;
  }

  const parent = block.parentElement;
  if (parent === null) {
    return;
  }
  const column = readingColumn() ?? source;
  const vertical = styleValue(getComputedStyle(block), 'writingMode').startsWith('vertical');
  const columnRect = column.getBoundingClientRect();
  const columnStyle = getComputedStyle(column);
  const columnBorderStart = vertical
    ? Number.parseFloat(styleValue(columnStyle, 'borderTopWidth')) || 0
    : Number.parseFloat(styleValue(columnStyle, 'borderLeftWidth')) || 0;
  const columnBorderEnd = vertical
    ? Number.parseFloat(styleValue(columnStyle, 'borderBottomWidth')) || 0
    : Number.parseFloat(styleValue(columnStyle, 'borderRightWidth')) || 0;
  const columnPaddingStart = vertical
    ? Number.parseFloat(styleValue(columnStyle, 'paddingTop')) || 0
    : Number.parseFloat(styleValue(columnStyle, 'paddingLeft')) || 0;
  const columnPaddingEnd = vertical
    ? Number.parseFloat(styleValue(columnStyle, 'paddingBottom')) || 0
    : Number.parseFloat(styleValue(columnStyle, 'paddingRight')) || 0;
  const columnStart =
    (vertical ? columnRect.top : columnRect.left) + columnBorderStart + columnPaddingStart;
  const columnSize =
    (vertical ? columnRect.height : columnRect.width) -
    columnBorderStart -
    columnBorderEnd -
    columnPaddingStart -
    columnPaddingEnd;
  if (columnSize <= 0) {
    return;
  }
  const parentRect = parent.getBoundingClientRect();
  const parentStyle = getComputedStyle(parent);
  const borderStart = vertical
    ? Number.parseFloat(styleValue(parentStyle, 'borderTopWidth')) || 0
    : Number.parseFloat(styleValue(parentStyle, 'borderLeftWidth')) || 0;
  const paddingStart = vertical
    ? Number.parseFloat(styleValue(parentStyle, 'paddingTop')) || 0
    : Number.parseFloat(styleValue(parentStyle, 'paddingLeft')) || 0;
  const parentStart = (vertical ? parentRect.top : parentRect.left) + borderStart + paddingStart;
  block.style.inlineSize = `${columnSize}px`;
  block.style.marginInlineStart = `${columnStart - parentStart}px`;
}

/**
 * Creates the in-page translation: a root for the view state and the injected
 * translation blocks, which sit after their source elements.
 */
export function createInPageTranslation({
  host,
  blankSources,
  titleId,
  readingColumn,
  initialView,
}: InPageOptions): InPageTranslation {
  const element = document.createElement('div');
  element.className = 'bunkodeck';
  const items = new Map<string, ItemState>();
  const entering = new Map<HTMLElement, () => void>();
  const leaving = new Map<HTMLElement, () => void>();
  let view: ViewMode = initialView;

  // Title state: the source margin spans leave motion and its geometry observers.
  let titleState: TitleState | null = null;
  let titleMargin: TitleMargin | null = null;
  let titleMarginGeneration = 0;
  let titleResizeObserver: ResizeObserver | null = null;
  let titleResizeListener: (() => void) | null = null;

  /** One paragraph item's state, created on first use. */
  function itemOf(id: string): ItemState {
    const existing = items.get(id);
    if (existing !== undefined) {
      return existing;
    }
    const created: ItemState = {
      source: null,
      sourceDisplay: null,
      injected: null,
      injectedDisplay: null,
    };
    items.set(id, created);
    return created;
  }

  /** The title block's state, created on first use. */
  function titleOf(): TitleState {
    if (titleState === null) {
      titleState = {
        source: null,
        sourceDisplay: null,
        injected: null,
        injectedDisplay: null,
      };
    }
    return titleState;
  }

  /** Applies a view's rule to one source; it hides only with a block and never when blank (TR-40). */
  function setSourceDisplay(id: string, state: ItemState, next: ViewMode = view): void {
    if (state.source === null) {
      return;
    }
    state.sourceDisplay = setHidden(
      state.source,
      next === 'translation' && state.injected !== null && !blankSources.has(id),
      state.sourceDisplay,
    );
  }

  /** Applies a view's rule to one item's injected block (TR-40). */
  function setInjectedDisplay(state: ItemState, next: ViewMode = view): void {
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
  function dismiss(element: HTMLElement, afterRemoved?: () => void): void {
    entering.get(element)?.();
    const style = getComputedStyle(element);
    const duration = transitionDurationMs(element);
    if (style.display === 'none' || duration <= 0) {
      element.remove();
      afterRemoved?.();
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
      afterRemoved?.();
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

  /** Shows the source title while measuring so geometry never reads a hidden source (TR-126). */
  function showSourceForMeasurement(title: TitleState): void {
    if (title.source === null) {
      return;
    }
    title.sourceDisplay = setHidden(title.source, false, title.sourceDisplay);
  }

  /** Recomputes the shown title block's presentation after a resize or reflow (TR-126). */
  function refreshTitlePresentation(): void {
    const title = titleState;
    const block = title?.injected?.element ?? null;
    if (title === null || title.source === null || block === null || view === 'original') {
      return;
    }
    showSourceForMeasurement(title);
    applyTitlePresentation(block, title.source, readingColumn);
    setSourceDisplay(titleId, title, view);
  }

  /** Stops observing the title parent and reading column for layout changes (TR-126). */
  function stopTitleResize(): void {
    if (titleResizeObserver !== null) {
      titleResizeObserver.disconnect();
      titleResizeObserver = null;
    }
    if (titleResizeListener !== null) {
      window.removeEventListener('resize', titleResizeListener);
      titleResizeListener = null;
    }
  }

  /** Observes the title block's parent and reading column while the block is shown (TR-126). */
  function startTitleResize(block: HTMLElement): void {
    stopTitleResize();
    const parent = block.parentElement;
    if (parent === null) {
      return;
    }
    const refresh = (): void => {
      refreshTitlePresentation();
    };
    titleResizeListener = refresh;
    window.addEventListener('resize', refresh);
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(refresh);
    observer.observe(parent);
    const column = readingColumn() ?? titleState?.source ?? null;
    if (column !== null && column !== parent) {
      observer.observe(column);
    }
    titleResizeObserver = observer;
  }

  /** Captures and relocates the title source's block-end margin below the title block (TR-126). */
  function syncTitleMargin(showBlock: boolean): void {
    const title = titleState;
    if (title === null || title.source === null) {
      return;
    }
    const block = title.injected?.element ?? null;
    if (showBlock && block !== null) {
      if (titleMargin === null || titleMargin.source !== title.source) {
        if (titleMargin !== null) {
          titleMargin.source.style.marginBlockEnd = titleMargin.saved;
        }
        const computed = styleValue(getComputedStyle(title.source), 'marginBlockEnd');
        titleMargin = {
          source: title.source,
          saved: title.source.style.marginBlockEnd,
          captured: computed === '' ? '0px' : computed,
        };
      }
      titleMarginGeneration += 1;
      title.source.style.marginBlockEnd = TITLE_GAP;
      block.style.setProperty(TITLE_MARGIN_PROPERTY, titleMargin.captured);
      return;
    }
    if (title.injected !== null && titleMargin !== null) {
      titleMargin.source.style.marginBlockEnd = titleMargin.saved;
      title.injected.element.style.removeProperty(TITLE_MARGIN_PROPERTY);
      titleMargin = null;
      titleMarginGeneration += 1;
    }
  }

  /** Dismisses a title block and restores the source margin once its leave motion ends (TR-126, UI-17). */
  function dismissTitleBlock(element: HTMLElement): void {
    const generation = ++titleMarginGeneration;
    const margin = titleMargin;
    dismiss(element, () => {
      if (generation !== titleMarginGeneration || margin === null) {
        return;
      }
      margin.source.style.marginBlockEnd = margin.saved;
      if (titleMargin === margin) {
        titleMargin = null;
      }
    });
  }

  /** Applies the current view and presentation to the title block and its source (TR-40, TR-48, TR-126). */
  function syncTitle(next: ViewMode): void {
    const title = titleState;
    if (title === null) {
      stopTitleResize();
      return;
    }
    setInjectedDisplay(title, next);
    if (title.source === null) {
      return;
    }
    const block = title.injected?.element ?? null;
    if (block !== null && next !== 'original') {
      showSourceForMeasurement(title);
      applyTitlePresentation(block, title.source, readingColumn);
      syncTitleMargin(true);
      startTitleResize(block);
    } else {
      syncTitleMargin(false);
      stopTitleResize();
    }
    setSourceDisplay(titleId, title, next);
  }

  /** Inserts the title block after its source; no source injects no block (TR-48). */
  function insertTitle(block: HTMLElement, kind: Injected['kind']): void {
    const source = host(titleId);
    if (source === null) {
      return;
    }
    const title = titleOf();
    block.classList.add(TITLE_CLASS);
    block.classList.add('bunkodeck-entering');
    source.after(block);
    title.source = source;
    title.injected = { element: block, kind };
    showSourceForMeasurement(title);
    applyTitlePresentation(block, source, readingColumn);
    syncTitleMargin(view !== 'original');
    if (view !== 'original') {
      startTitleResize(block);
    } else {
      stopTitleResize();
    }
    setSourceDisplay(titleId, title);
    setInjectedDisplay(title);
    enter(block);
  }

  /** Removes the title block and schedules restoring the source margin after leave (TR-126). */
  function removeTitle(): void {
    const title = titleState;
    if (title === null || title.injected === null) {
      return;
    }
    const element = title.injected.element;
    title.injected = null;
    title.injectedDisplay = null;
    stopTitleResize();
    dismissTitleBlock(element);
  }

  /** Shows or updates the title translation block; an empty translation restores the source (TR-48, TR-110). */
  function showTitle(translation: TranslatedItem): void {
    const title = titleOf();
    if (translation.text === '') {
      removeTitle();
      const source = title.source ?? host(titleId);
      if (source !== null) {
        title.source = source;
        setSourceDisplay(titleId, title);
      }
      return;
    }
    if (title.injected?.kind === 'translation') {
      title.injected.element.textContent = translation.text;
      if (title.source !== null) {
        if (view !== 'original') {
          showSourceForMeasurement(title);
          applyTitlePresentation(title.injected.element, title.source, readingColumn);
          syncTitleMargin(true);
          startTitleResize(title.injected.element);
        } else {
          syncTitleMargin(false);
        }
        setSourceDisplay(titleId, title, view);
      }
      return;
    }
    removeTitle();
    const block = injectedBlock(titleId, translation.text, 'bunkodeck-translation');
    insertTitle(block, 'translation');
  }

  /** Shows the title refusal block in the title slot (FR-ERR-02, TR-48, TR-126). */
  function showTitleRefused(): void {
    const title = titleOf();
    if (title.injected?.kind === 'refused') {
      return;
    }
    removeTitle();
    const block = injectedBlock(titleId, copy.refused, 'bunkodeck-refused');
    insertTitle(block, 'refused');
  }

  /** Removes the title block and its saved state, restoring the source title and its margin (TR-126, TR-127). */
  function clearTitle(): void {
    const title = titleState;
    if (title === null) {
      return;
    }
    stopTitleResize();
    if (title.injected !== null) {
      const element = title.injected.element;
      title.injected = null;
      title.injectedDisplay = null;
      dismissTitleBlock(element);
    }
    if (title.source !== null) {
      setHidden(title.source, false, title.sourceDisplay);
    }
    titleState = null;
  }

  /** Inserts one paragraph block after its source; an item with no source injects no block (TR-48). */
  function insert(id: string, block: HTMLElement, kind: Injected['kind']): void {
    const source = host(id);
    if (source === null) {
      return;
    }
    const state = itemOf(id);
    block.classList.add('bunkodeck-entering');
    source.after(block);
    state.source = source;
    state.injected = { element: block, kind };
    setSourceDisplay(id, state);
    setInjectedDisplay(state);
    enter(block);
  }

  /** Removes one paragraph item's injected element and its saved display. */
  function remove(id: string): void {
    const state = items.get(id);
    if (state === undefined || state.injected === null) {
      return;
    }
    const element = state.injected.element;
    state.injected = null;
    state.injectedDisplay = null;
    dismiss(element);
  }

  /** Applies one view to the title and paragraph blocks and their sources (TR-40). */
  function setView(next: ViewMode): void {
    view = next;
    element.dataset.view = next;
    syncTitle(next);
    for (const [id, state] of items) {
      setInjectedDisplay(state, next);
      setSourceDisplay(id, state, next);
    }
    if (next === 'original') {
      for (const finish of [...leaving.values()]) {
        finish();
      }
    }
  }

  /** Removes every injected block and restores its source, keeping the current view. */
  function clear(): void {
    for (const finish of [...leaving.values()]) {
      finish();
    }
    clearTitle();
    for (const state of items.values()) {
      if (state.injected !== null) {
        dismiss(state.injected.element);
      }
      if (state.source !== null) {
        setHidden(state.source, false, state.sourceDisplay);
      }
    }
    items.clear();
  }

  setView(initialView);
  return {
    element,
    setView,
    clear,
    showTranslation(translation) {
      if (translation.id === titleId) {
        showTitle(translation);
        return;
      }
      const state = itemOf(translation.id);
      if (translation.text === '') {
        // An empty translation injects no block; remove a stale marker and
        // keep the source governed by the current view (TR-110, TR-40, TR-48).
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
      insert(translation.id, block, 'translation');
    },
    showRefused(id) {
      if (id === titleId) {
        showTitleRefused();
        return;
      }
      const state = itemOf(id);
      if (state.injected?.kind === 'refused') {
        return;
      }
      remove(id);
      const block = injectedBlock(id, copy.refused, 'bunkodeck-refused');
      insert(id, block, 'refused');
    },
  };
}
