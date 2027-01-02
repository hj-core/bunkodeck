// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import type { TranslatedItem } from '@/domain/provider';
import type { ViewMode } from '@/domain/settings';
import { copy } from '@/ui/copy';
import { createInPageTranslation, type InPageTranslation } from './in-page';

/** The in-page translation over an episode title and two source elements. */
function setup(
  initialView: ViewMode = 'bilingual',
  blankIds: readonly string[] = [],
  includeTitleHost = true,
): {
  inPage: InPageTranslation;
  title: HTMLElement;
  first: HTMLElement;
  second: HTMLElement;
  body: HTMLElement;
} {
  const body = document.createElement('div');
  document.body.replaceChildren();
  const title = document.createElement('h1');
  title.id = '202:title';
  title.textContent = '第一話';
  const first = document.createElement('p');
  first.id = '202:0';
  const second = document.createElement('p');
  second.id = '202:1';
  body.append(first, second);
  document.body.append(title, body);
  const hosts = new Map<string, HTMLElement>([
    ['202:0', first],
    ['202:1', second],
  ]);
  if (includeTitleHost) {
    hosts.set('202:title', title);
  }
  const inPage = createInPageTranslation({
    host: (id) => hosts.get(id) ?? null,
    blankSources: new Set(blankIds),
    titleId: '202:title',
    readingColumn: () => body,
    initialView,
  });
  document.body.append(inPage.element);
  return { inPage, title, first, second, body };
}

/** Asserts that the source title's margin is reduced to a non-empty gap distinct from the saved margin. */
function expectReducedTitleGap(source: HTMLElement, originalMargin: string): void {
  const gap = source.style.marginBlockEnd.trim();
  expect(gap).not.toBe('');
  expect(gap).not.toBe(originalMargin);
  expect(Number.parseFloat(gap)).toBeGreaterThan(0);
}

const translated: TranslatedItem = { id: '202:0', text: '訳文' };

// TR-40: a translation is injected right after its source element.
test('TestCreateInPageTranslation_ShowTranslation_Injected_AfterSource', () => {
  const { inPage, first } = setup();
  inPage.showTranslation(translated);
  const block = first.nextElementSibling;
  expect(block?.textContent).toBe('訳文');
});

// FR-TRANS-11, UI-16: paragraph translation blocks keep leading indentation and internal line breaks.
test('TestCreateInPageTranslation_IndentedTranslation_Injected_KeepsWhitespace', () => {
  const { inPage, first } = setup();
  const text = '　訳\n  文';
  inPage.showTranslation({ id: '202:0', text });
  const block = first.nextElementSibling as HTMLElement | null;
  expect(block?.textContent).toBe(text);
  expect(block?.classList.contains('bunkodeck-title')).toBe(false);
});

// TR-40: a repeated ID updates its block instead of adding another.
test('TestCreateInPageTranslation_ShowTranslationTwice_Updated_OneBlock', () => {
  const { inPage } = setup();
  inPage.showTranslation(translated);
  inPage.showTranslation({ id: '202:0', text: '第二訳' });
  expect(inPage.element.ownerDocument.querySelectorAll('.bunkodeck-translation')).toHaveLength(1);
  expect(document.querySelector('.bunkodeck-translation')?.textContent).toBe('第二訳');
});

// TR-48: an item with no source element injects no block.
test('TestCreateInPageTranslation_ShowTranslationWithoutHost_Injected_NoBlock', () => {
  const { inPage } = setup();
  inPage.showTranslation({ id: '202:9', text: '孤立' });
  expect(document.querySelectorAll('.bunkodeck-translation')).toHaveLength(0);
});

// TR-48: a refusal for an item with no source element injects no block.
test('TestCreateInPageTranslation_ShowRefusedWithoutHost_Injected_NoBlock', () => {
  const { inPage } = setup();
  inPage.showRefused('202:9');
  expect(document.querySelectorAll('.bunkodeck-refused')).toHaveLength(0);
});

// FR-VIEW-05, TR-110, TR-40, TR-48: an empty translation injects no block, on a run or a stored reopen.
test('TestCreateInPageTranslation_ShowTranslationEmpty_Injected_NoBlock', () => {
  const { inPage, second } = setup();
  inPage.showTranslation({ id: '202:1', text: '' });
  expect(second.nextElementSibling).toBeNull();
  expect(document.querySelectorAll('.bunkodeck-translation')).toHaveLength(0);
});

// UI-50: the block carries no frozen writing mode, so it inherits its source's.
test('TestCreateInPageTranslation_ShowTranslation_Injected_NoInlineWritingMode', () => {
  const { inPage, first } = setup();
  first.style.writingMode = 'vertical-rl';
  inPage.showTranslation(translated);
  const block = first.nextElementSibling as HTMLElement | null;
  expect(block?.style.writingMode).toBe('');
});

// TR-40: original-only hides the translation, translation-only hides the source, bilingual shows both.
test('TestCreateInPageTranslation_SetView_Toggled_HidesNamedText', () => {
  const { inPage, first } = setup();
  inPage.showTranslation(translated);
  const block = first.nextElementSibling as HTMLElement;
  inPage.setView('original');
  expect(block.style.display).toBe('none');
  expect(first.style.display).toBe('');
  inPage.setView('translation');
  expect(block.style.display).toBe('');
  expect(first.style.display).toBe('none');
  inPage.setView('bilingual');
  expect(block.style.display).toBe('');
  expect(first.style.display).toBe('');
});

// TR-40: a prior inline display is restored, not cleared.
test('TestCreateInPageTranslation_SetViewWithPriorDisplay_Restored_Display', () => {
  const { inPage, first } = setup();
  first.style.display = 'inline';
  inPage.showTranslation(translated);
  inPage.setView('translation');
  inPage.setView('bilingual');
  expect(first.style.display).toBe('inline');
});

// FR-ERR-02, C-28: a refusal marker carries the item's refusal text.
test('TestCreateInPageTranslation_ShowRefused_Appended_Marker', () => {
  const { inPage, second } = setup();
  inPage.showRefused('202:1');
  const marker = second.nextElementSibling as HTMLElement | null;
  expect(marker?.textContent).toBe(copy.refused);
});

// FR-ERR-02: a repeated refusal updates nothing and adds no marker.
test('TestCreateInPageTranslation_ShowRefusedTwice_Appended_OneMarker', () => {
  const { inPage, second } = setup();
  inPage.showRefused('202:1');
  inPage.showRefused('202:1');
  expect(second.parentElement?.querySelectorAll('.bunkodeck-refused')).toHaveLength(1);
});

// TR-40: a block inserted in the original-only view is hidden, and a later view shows it.
test('TestCreateInPageTranslation_OriginalViewWithInsertion_Hidden_Block', () => {
  const { inPage, first } = setup('original');
  inPage.showTranslation(translated);
  const block = first.nextElementSibling as HTMLElement | null;
  expect(block?.style.display).toBe('none');
  inPage.setView('bilingual');
  expect(block?.style.display).toBe('');
});

// TR-40: a source inserted in the translation-only view is hidden, and a later view shows it.
test('TestCreateInPageTranslation_TranslationViewWithInsertion_Hidden_Source', () => {
  const { inPage, first } = setup('translation');
  inPage.showTranslation(translated);
  expect(first.style.display).toBe('none');
  inPage.setView('bilingual');
  expect(first.style.display).toBe('');
});

// TR-40: a source shared by a translation and a refusal keeps its prior display.
test('TestCreateInPageTranslation_SharedSource_PriorDisplay_Restored', () => {
  const { inPage, first } = setup('translation');
  first.style.display = 'inline';
  inPage.showTranslation(translated);
  inPage.showRefused('202:0');
  expect(first.style.display).toBe('none');
  inPage.setView('bilingual');
  expect(first.style.display).toBe('inline');
});

// UI-40: a translation declares the language of its text.
test('TestCreateInPageTranslation_ShowTranslation_Injected_WithChineseLanguage', () => {
  const { inPage, first } = setup();
  inPage.showTranslation(translated);
  expect((first.nextElementSibling as HTMLElement | null)?.lang).toBe('zh-Hant');
});

// UI-40: a refusal marker declares the language of its text.
test('TestCreateInPageTranslation_ShowRefused_Appended_WithChineseLanguage', () => {
  const { inPage, second } = setup();
  inPage.showRefused('202:1');
  expect((second.nextElementSibling as HTMLElement | null)?.lang).toBe('zh-Hant');
});

// TR-48: the style is the bundled content-script CSS, not an injected element.
test('TestCreateInPageTranslation_Element_Injected_NoStyle', () => {
  const { inPage } = setup();
  inPage.showTranslation(translated);
  inPage.showTranslation({ id: '202:1', text: '別' });
  expect(document.querySelectorAll('style')).toHaveLength(0);
});

// UI-16, UI-40, TR-48: the injected block carries its presentation class and language with no inline style.
test('TestCreateInPageTranslation_ShowTranslation_Injected_StyledByBundle', () => {
  const { inPage, first } = setup();
  inPage.showTranslation(translated);
  const block = first.nextElementSibling as HTMLElement | null;
  expect(block?.classList.contains('bunkodeck-translation')).toBe(true);
  expect(block?.lang).toBe('zh-Hant');
  expect(block?.getAttribute('style')).toBeNull();
  expect(document.querySelectorAll('style')).toHaveLength(0);
});

// UI-06, TR-48: the in-page surface holds no controls.
test('TestCreateInPageTranslation_ShowRefused_Injected_HoldsNoControls', () => {
  const { inPage } = setup();
  inPage.showTranslation(translated);
  inPage.showRefused('202:1');
  expect(document.querySelectorAll('button, input, select, textarea, a')).toHaveLength(0);
});

// TR-48: a translation replaces its item's refusal marker.
test('TestCreateInPageTranslation_ShowTranslationAfterRefused_Replaced_OneTranslation', () => {
  const { inPage, first } = setup();
  inPage.showRefused('202:0');
  inPage.showTranslation(translated);
  expect(first.parentElement?.querySelectorAll('.bunkodeck-refused')).toHaveLength(0);
  expect(first.parentElement?.querySelectorAll('.bunkodeck-translation')).toHaveLength(1);
});

// UI-17: with motion preferred, a removed block stays until its transition ends.
test('TestCreateInPageTranslation_MotionPreferred_Remove_LeavesOnTransitionEnd', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '100ms',
  } as CSSStyleDeclaration);
  try {
    const { inPage, first } = setup();
    inPage.showTranslation(translated);
    const block = first.nextElementSibling as HTMLElement;
    inPage.showTranslation({ id: '202:0', text: '' });
    expect(first.nextElementSibling).toBe(block);
    block.dispatchEvent(new Event('transitionend'));
    expect(first.parentElement?.querySelectorAll('.bunkodeck-translation')).toHaveLength(0);
  } finally {
    style.mockRestore();
  }
});

// UI-51: with reduced motion, a removed block leaves immediately.
test('TestCreateInPageTranslation_ReducedMotion_Remove_Immediate', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '0s',
  } as CSSStyleDeclaration);
  try {
    const { inPage, first } = setup();
    inPage.showTranslation(translated);
    inPage.showTranslation({ id: '202:0', text: '' });
    expect(first.parentElement?.querySelectorAll('.bunkodeck-translation')).toHaveLength(0);
  } finally {
    style.mockRestore();
  }
});

// UI-17: with motion preferred, a refusal marker stays until its transition ends.
test('TestCreateInPageTranslation_MotionPreferred_RefusalRemoved_LeavesOnTransitionEnd', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '100ms',
  } as CSSStyleDeclaration);
  try {
    const { inPage, first } = setup();
    inPage.showRefused('202:0');
    const marker = first.nextElementSibling as HTMLElement;
    inPage.showTranslation({ id: '202:0', text: '' });
    expect(first.nextElementSibling).toBe(marker);
    marker.dispatchEvent(new Event('transitionend'));
    expect(first.parentElement?.querySelectorAll('.bunkodeck-refused')).toHaveLength(0);
  } finally {
    style.mockRestore();
  }
});

// UI-17: with motion preferred, a replacement keeps the old block until its transition ends and shows the new one.
test('TestCreateInPageTranslation_MotionPreferred_Replace_LeavesOldThenShowsNew', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '100ms',
  } as CSSStyleDeclaration);
  try {
    const { inPage, first } = setup();
    inPage.showTranslation(translated);
    const oldTranslation = first.nextElementSibling as HTMLElement;
    inPage.showRefused('202:0');
    const refusal = first.parentElement?.querySelector<HTMLElement>('.bunkodeck-refused');
    expect(oldTranslation.isConnected).toBe(true);
    expect(refusal).not.toBeNull();
    oldTranslation.dispatchEvent(new Event('transitionend'));
    expect(first.parentElement?.querySelectorAll('.bunkodeck-translation')).toHaveLength(0);
    expect(first.parentElement?.querySelectorAll('.bunkodeck-refused')).toHaveLength(1);

    inPage.showTranslation({ id: '202:0', text: '新訳' });
    const newTranslation = [
      ...(first.parentElement?.querySelectorAll<HTMLElement>('.bunkodeck-translation') ?? []),
    ].find((element) => element.textContent === '新訳');
    expect(newTranslation).toBeDefined();
    refusal?.dispatchEvent(new Event('transitionend'));
    expect(first.parentElement?.querySelectorAll('.bunkodeck-refused')).toHaveLength(0);
    expect(first.parentElement?.querySelectorAll('.bunkodeck-translation')).toHaveLength(1);
  } finally {
    style.mockRestore();
  }
});

// TR-48: a refusal replaces its item's translation.
test('TestCreateInPageTranslation_ShowRefusedAfterItem_Replaced_OneMarker', () => {
  const { inPage, first } = setup();
  inPage.showTranslation(translated);
  inPage.showRefused('202:0');
  expect(first.parentElement?.querySelectorAll('.bunkodeck-translation')).toHaveLength(0);
  expect(first.parentElement?.querySelectorAll('.bunkodeck-refused')).toHaveLength(1);
});

// FR-ERR-02, FR-VIEW-05, TR-110, TR-40, TR-48: an empty translation after a refusal removes the marker and keeps the view.
test('TestCreateInPageTranslation_EmptyAfterRefusal_ShownBilingual_MarkerRemovedAndSourceShown', () => {
  const { inPage, first } = setup('bilingual');
  inPage.showRefused('202:0');
  inPage.showTranslation({ id: '202:0', text: '' });
  expect(first.parentElement?.querySelectorAll('.bunkodeck-refused')).toHaveLength(0);
  expect(first.parentElement?.querySelectorAll('.bunkodeck-translation')).toHaveLength(0);
  expect(first.style.display).toBe('');
});

// FR-ERR-02, FR-VIEW-01, FR-VIEW-05, TR-110, TR-40, TR-48: an empty translation after a refusal shows the source in original-only.
test('TestCreateInPageTranslation_EmptyAfterRefusal_ShownOriginal_MarkerRemovedAndSourceShown', () => {
  const { inPage, first } = setup('original');
  inPage.showRefused('202:0');
  inPage.showTranslation({ id: '202:0', text: '' });
  expect(first.parentElement?.querySelectorAll('.bunkodeck-refused')).toHaveLength(0);
  expect(first.parentElement?.querySelectorAll('.bunkodeck-translation')).toHaveLength(0);
  expect(first.style.display).toBe('');
});

// FR-ERR-02, FR-VIEW-05, TR-110, TR-40, TR-48: an empty translation after a refusal leaves no block, so the source stays visible in translation-only.
test('TestCreateInPageTranslation_EmptyAfterRefusal_TranslationOnly_SourceVisible', () => {
  const { inPage, first } = setup('translation');
  inPage.showRefused('202:0');
  inPage.showTranslation({ id: '202:0', text: '' });
  expect(first.parentElement?.querySelectorAll('.bunkodeck-refused')).toHaveLength(0);
  expect(first.style.display).toBe('');
});

// TR-127, UI-17: clearing removes every injected translation and refusal block.
test('TestCreateInPageTranslation_WithBlocks_Clear_RemovesAllBlocks', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '0s',
  } as CSSStyleDeclaration);
  try {
    const { inPage } = setup();
    inPage.showTranslation(translated);
    inPage.showRefused('202:1');
    inPage.clear();
    expect(document.querySelectorAll('.bunkodeck-translation')).toHaveLength(0);
    expect(document.querySelectorAll('.bunkodeck-refused')).toHaveLength(0);
  } finally {
    style.mockRestore();
  }
});

// TR-40, TR-127: clearing restores a source hidden by the translation-only view.
test('TestCreateInPageTranslation_TranslationView_Clear_ShowsSource', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '0s',
  } as CSSStyleDeclaration);
  try {
    const { inPage, first } = setup('translation');
    inPage.showTranslation(translated);
    expect(first.style.display).toBe('none');
    inPage.clear();
    expect(first.style.display).toBe('');
  } finally {
    style.mockRestore();
  }
});

// TR-40: clearing restores a source's prior inline display.
test('TestCreateInPageTranslation_PriorSourceDisplay_Clear_Restored', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '0s',
  } as CSSStyleDeclaration);
  try {
    const { inPage, first } = setup('translation');
    first.style.display = 'inline';
    inPage.showTranslation(translated);
    expect(first.style.display).toBe('none');
    inPage.clear();
    expect(first.style.display).toBe('inline');
  } finally {
    style.mockRestore();
  }
});

// TR-127: clearing an empty in-page translation is safe.
test('TestCreateInPageTranslation_Empty_Clear_NoBlocks', () => {
  const { inPage } = setup();
  expect(() => inPage.clear()).not.toThrow();
  expect(document.querySelectorAll('.bunkodeck-translation, .bunkodeck-refused')).toHaveLength(0);
});

// TR-127: clearing keeps the current view state for later insertions.
test('TestCreateInPageTranslation_OriginalView_Clear_KeepsViewState', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '0s',
  } as CSSStyleDeclaration);
  try {
    const { inPage, first } = setup('original');
    inPage.showTranslation(translated);
    inPage.clear();
    expect(inPage.element.dataset.view).toBe('original');
    inPage.showTranslation(translated);
    expect((first.nextElementSibling as HTMLElement | null)?.style.display).toBe('none');
  } finally {
    style.mockRestore();
  }
});

// UI-17: with motion preferred, clearing leaves blocks until their transitions end.
test('TestCreateInPageTranslation_MotionPreferred_Clear_LeavesOnTransitionEnd', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '100ms',
  } as CSSStyleDeclaration);
  try {
    const { inPage, first, second } = setup();
    inPage.showTranslation(translated);
    inPage.showRefused('202:1');
    const translation = first.nextElementSibling as HTMLElement;
    const refusal = second.nextElementSibling as HTMLElement;
    inPage.clear();
    expect(translation.isConnected).toBe(true);
    expect(refusal.isConnected).toBe(true);
    translation.dispatchEvent(new Event('transitionend'));
    refusal.dispatchEvent(new Event('transitionend'));
    expect(document.querySelectorAll('.bunkodeck-translation')).toHaveLength(0);
    expect(document.querySelectorAll('.bunkodeck-refused')).toHaveLength(0);
  } finally {
    style.mockRestore();
  }
});

// UI-17: a block hidden by the current view is removed immediately.
test('TestCreateInPageTranslation_HiddenBlock_Removed_Immediate', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '100ms',
    display: 'none',
  } as CSSStyleDeclaration);
  try {
    const { inPage, first } = setup();
    inPage.showTranslation(translated);
    const block = first.nextElementSibling as HTMLElement;
    inPage.showTranslation({ id: '202:0', text: '' });
    expect(block.isConnected).toBe(false);
  } finally {
    style.mockRestore();
  }
});

// UI-17: a cancelled transition removes the leaving block.
test('TestCreateInPageTranslation_MotionPreferred_TransitionCancelled_Removed', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '100ms',
  } as CSSStyleDeclaration);
  try {
    const { inPage, first } = setup();
    inPage.showTranslation(translated);
    const block = first.nextElementSibling as HTMLElement;
    inPage.showTranslation({ id: '202:0', text: '' });
    expect(block.isConnected).toBe(true);
    block.dispatchEvent(new Event('transitioncancel'));
    expect(block.isConnected).toBe(false);
  } finally {
    style.mockRestore();
  }
});

// UI-17, TR-40: switching to the original view removes a leaving block immediately.
test('TestCreateInPageTranslation_LeavingBlock_ViewSwitchedOriginal_Removed', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '100ms',
  } as CSSStyleDeclaration);
  try {
    const { inPage, first } = setup();
    inPage.showTranslation(translated);
    const block = first.nextElementSibling as HTMLElement;
    inPage.showTranslation({ id: '202:0', text: '' });
    expect(block.isConnected).toBe(true);
    inPage.setView('original');
    expect(block.isConnected).toBe(false);
  } finally {
    style.mockRestore();
  }
});

// UI-17: clearing finishes a block that is already leaving.
test('TestCreateInPageTranslation_LeavingBlock_Cleared_Removed', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '100ms',
  } as CSSStyleDeclaration);
  try {
    const { inPage, first } = setup();
    inPage.showTranslation(translated);
    const block = first.nextElementSibling as HTMLElement;
    inPage.showTranslation({ id: '202:0', text: '' });
    expect(block.isConnected).toBe(true);
    inPage.clear();
    expect(block.isConnected).toBe(false);
  } finally {
    style.mockRestore();
  }
});

// UI-51: with reduced motion, the entering class is removed immediately.
test('TestCreateInPageTranslation_ReducedMotion_EnteringClass_RemovedImmediately', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '0s',
  } as CSSStyleDeclaration);
  try {
    const { inPage, first } = setup();
    inPage.showTranslation(translated);
    const block = first.nextElementSibling as HTMLElement;
    expect(block.classList.contains('bunkodeck-entering')).toBe(false);
  } finally {
    style.mockRestore();
  }
});

// UI-17: with motion preferred, the entering class is removed when the transition ends.
test('TestCreateInPageTranslation_MotionPreferred_EnteringClass_RemovedOnTransitionEnd', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '100ms',
  } as CSSStyleDeclaration);
  try {
    const { inPage, first } = setup();
    inPage.showTranslation(translated);
    const block = first.nextElementSibling as HTMLElement;
    expect(block.classList.contains('bunkodeck-entering')).toBe(true);
    block.dispatchEvent(new Event('transitionend'));
    expect(block.classList.contains('bunkodeck-entering')).toBe(false);
  } finally {
    style.mockRestore();
  }
});

// FR-VIEW-05, TR-40, TR-48: a non-blank source with no block stays visible in translation-only view.
test('TestCreateInPageTranslation_EmptyFirstInsert_TranslationView_SourceVisible', () => {
  const { inPage, first } = setup('translation');
  inPage.showTranslation({ id: '202:0', text: '' });
  expect(first.style.display).toBe('');
});

// FR-VIEW-05, TR-40: an item with no translation or refusal block stays visible beside a translated item in translation-only view.
test('TestCreateInPageTranslation_UntranslatedItem_TranslationView_SourceVisible', () => {
  const { inPage, first, second } = setup('translation');
  inPage.showTranslation(translated);
  expect(first.style.display).toBe('none');
  expect(second.style.display).toBe('');
});

// FR-VIEW-01, FR-VIEW-04, FR-ERR-02, TR-40: a refused non-blank item hides its source in translation-only and shows the marker.
test('TestCreateInPageTranslation_RefusedItem_TranslationView_SourceHiddenMarkerShown', () => {
  const { inPage, second } = setup('translation');
  inPage.showRefused('202:1');
  expect(second.style.display).toBe('none');
  expect(second.nextElementSibling?.classList.contains('bunkodeck-refused')).toBe(true);
});

// FR-VIEW-05, TR-110, TR-40, TR-48: a blank source stays visible in translation-only view with no injected block.
test('TestCreateInPageTranslation_BlankSourceEmpty_TranslationView_SourceVisible', () => {
  const { inPage, first } = setup('translation', ['202:0']);
  inPage.showTranslation({ id: '202:0', text: '' });
  expect(first.style.display).toBe('');
  expect(first.parentElement?.querySelectorAll('.bunkodeck-translation')).toHaveLength(0);
});

// FR-VIEW-05, TR-110, TR-40: a blank source stays visible in every view.
test('TestCreateInPageTranslation_BlankSource_ViewSwitched_SourceVisible', () => {
  const { inPage, first } = setup('bilingual', ['202:0']);
  inPage.showTranslation({ id: '202:0', text: '' });
  for (const view of ['translation', 'original', 'bilingual'] as const) {
    inPage.setView(view);
    expect(first.style.display).toBe('');
  }
});

// FR-VIEW-05, FR-ERR-02, TR-110, TR-40, TR-48: a refusal marker on a blank source keeps the source visible.
test('TestCreateInPageTranslation_BlankSourceRefused_TranslationView_SourceVisible', () => {
  const { inPage, first } = setup('translation', ['202:0']);
  inPage.showRefused('202:0');
  expect(first.style.display).toBe('');
  expect(first.nextElementSibling?.classList.contains('bunkodeck-refused')).toBe(true);
});

// FR-TRANS-10, TR-48, UI-37, UI-48: the translated title is injected after the original title with the translation presentation.
test('TestCreateInPageTranslation_ShowTitle_Injected_AfterTitleWithPresentation', () => {
  const { inPage, title } = setup();
  inPage.showTranslation({ id: '202:title', text: '譯題' });
  const block = title.nextElementSibling as HTMLElement | null;
  expect(block?.textContent).toBe('譯題');
  expect(block?.classList.contains('bunkodeck-translation')).toBe(true);
  expect(block?.lang).toBe('zh-Hant');
});

// UI-50: the title block carries no frozen writing mode, so it inherits its source's.
test('TestCreateInPageTranslation_ShowTitle_Injected_NoInlineWritingMode', () => {
  const { inPage, title } = setup();
  title.style.writingMode = 'vertical-rl';
  inPage.showTranslation({ id: '202:title', text: '譯題' });
  const block = title.nextElementSibling as HTMLElement | null;
  expect(block?.style.writingMode).toBe('');
});

// FR-VIEW-01, FR-VIEW-04, FR-TRANS-10, TR-40, UI-37: each view shows or hides the two titles.
test('TestCreateInPageTranslation_TitleViews_Toggled_HidesNamedText', () => {
  const { inPage, title } = setup();
  inPage.showTranslation({ id: '202:title', text: '譯題' });
  const block = title.nextElementSibling as HTMLElement;
  inPage.setView('original');
  expect(title.style.display).toBe('');
  expect(block.style.display).toBe('none');
  inPage.setView('translation');
  expect(title.style.display).toBe('none');
  expect(block.style.display).toBe('');
  inPage.setView('bilingual');
  expect(title.style.display).toBe('');
  expect(block.style.display).toBe('');
});

// FR-VIEW-05, FR-TRANS-10, TR-40, UI-37: an empty title translation injects no block and keeps the original title visible in translation-only.
test('TestCreateInPageTranslation_EmptyTitle_TranslationView_TitleVisible', () => {
  const { inPage, title } = setup('translation');
  inPage.showTranslation({ id: '202:title', text: '' });
  expect(title.style.display).toBe('');
  expect(title.nextElementSibling?.classList.contains('bunkodeck-translation')).toBe(false);
});

// FR-ERR-02, FR-VIEW-01, FR-VIEW-04, FR-TRANS-10, TR-40, UI-37: a refused title hides in translation-only and shows the refusal marker.
test('TestCreateInPageTranslation_RefusedTitle_TranslationView_TitleHiddenMarkerShown', () => {
  const { inPage, title } = setup('translation');
  inPage.showRefused('202:title');
  expect(title.style.display).toBe('none');
  expect(title.nextElementSibling?.classList.contains('bunkodeck-refused')).toBe(true);
  expect(title.nextElementSibling?.textContent).toBe(copy.refused);
});

// FR-VIEW-01, FR-VIEW-04, FR-TRANS-10, TR-40, TR-127, UI-37: clearing the title block restores the original title.
test('TestCreateInPageTranslation_TitleTranslationView_Clear_RestoresTitle', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '0s',
  } as CSSStyleDeclaration);
  try {
    const { inPage, title } = setup('translation');
    inPage.showTranslation({ id: '202:title', text: '譯題' });
    expect(title.style.display).toBe('none');
    inPage.clear();
    expect(title.style.display).toBe('');
    expect(title.nextElementSibling?.classList.contains('bunkodeck-translation')).not.toBe(true);
  } finally {
    style.mockRestore();
  }
});

// FR-VIEW-05, FR-TRANS-10, TR-110, TR-40, UI-37: a blank title stays visible in every view.
test('TestCreateInPageTranslation_BlankTitle_ViewSwitched_TitleVisible', () => {
  const { inPage, title } = setup('bilingual', ['202:title']);
  title.textContent = '';
  inPage.showTranslation({ id: '202:title', text: '' });
  for (const view of ['translation', 'original', 'bilingual'] as const) {
    inPage.setView(view);
    expect(title.style.display).toBe('');
  }
});

// FR-VIEW-05, FR-TRANS-10, TR-110, TR-40, TR-48, UI-37: a refused blank title with no host stays visible in translation-only without an in-page marker.
test('TestCreateInPageTranslation_BlankTitleRefused_TranslationView_TitleVisibleNoMarker', () => {
  const { inPage, title } = setup('translation', ['202:title'], false);
  title.textContent = '';
  inPage.showRefused('202:title');
  expect(title.style.display).toBe('');
  expect(document.querySelectorAll('.bunkodeck-refused')).toHaveLength(0);
});

// TR-48, UI-37, UI-48: the title block carries the title styling marker; a paragraph block does not.
test('TestCreateInPageTranslation_ShowTitle_Injected_HasTitleMarker', () => {
  const { inPage, title, first } = setup();
  inPage.showTranslation({ id: '202:title', text: '譯題' });
  inPage.showTranslation(translated);
  const titleBlock = title.nextElementSibling as HTMLElement | null;
  const paragraphBlock = first.nextElementSibling as HTMLElement | null;
  expect(titleBlock?.classList.contains('bunkodeck-title')).toBe(true);
  expect(paragraphBlock?.classList.contains('bunkodeck-title')).toBe(false);
});

// TR-126, UI-37, UI-48: the title block follows the source title's computed typography and alignment.
test('TestCreateInPageTranslation_ShowTitle_SourceStyle_AppliedToBlock', () => {
  const original = window.getComputedStyle.bind(window);
  const { inPage, title } = setup();
  const sourceStyle = {
    fontFamily: 'Georgia, serif',
    fontSize: '28px',
    fontWeight: '700',
    lineHeight: '36px',
    textAlign: 'center',
  } as unknown as CSSStyleDeclaration;
  const spy = vi
    .spyOn(window, 'getComputedStyle')
    .mockImplementation((element) => (element === title ? sourceStyle : original(element)));
  try {
    inPage.showTranslation({ id: '202:title', text: '譯題' });
    const block = title.nextElementSibling as HTMLElement | null;
    expect(block?.style.fontFamily).toBe('Georgia, serif');
    expect(block?.style.fontSize).toBe('28px');
    expect(block?.style.fontWeight).toBe('700');
    expect(block?.style.lineHeight).toBe('36px');
    expect(block?.style.textAlign).toBe('center');
  } finally {
    spy.mockRestore();
  }
});

// TR-126, UI-37, UI-48: the title block spans the body reading column and starts at its inline edge.
test('TestCreateInPageTranslation_ShowTitle_ReadingColumn_Aligned', () => {
  const { inPage, title, body } = setup();
  const rect = (left: number, width: number): DOMRect =>
    ({
      x: left,
      y: 0,
      left,
      top: 0,
      width,
      height: 100,
      right: left + width,
      bottom: 100,
      toJSON: () => ({}),
    }) as DOMRect;
  const parentRect = vi.spyOn(document.body, 'getBoundingClientRect').mockReturnValue(rect(0, 600));
  const columnRect = vi.spyOn(body, 'getBoundingClientRect').mockReturnValue(rect(65, 400));
  try {
    inPage.showTranslation({ id: '202:title', text: '譯題' });
    const block = title.nextElementSibling as HTMLElement | null;
    expect(block?.style.inlineSize).toBe('400px');
    expect(block?.style.marginInlineStart).toBe('65px');
  } finally {
    parentRect.mockRestore();
    columnRect.mockRestore();
  }
});

// TR-126, UI-71: the title source's block-end margin moves below the title block and is restored in original-only.
test('TestCreateInPageTranslation_TitleMargin_ViewSwitched_RelocatedAndRestored', () => {
  const { inPage, title } = setup();
  title.style.marginBlockEnd = '60px';
  inPage.showTranslation({ id: '202:title', text: '譯題' });
  const block = title.nextElementSibling as HTMLElement;
  expectReducedTitleGap(title, '60px');
  expect(block.style.getPropertyValue('--bd-title-margin-end')).toBe('60px');
  expect(block.style.marginBottom).toBe('');
  inPage.setView('original');
  expect(title.style.marginBlockEnd).toBe('60px');
  expect(block.style.getPropertyValue('--bd-title-margin-end')).toBe('');
  inPage.setView('bilingual');
  expectReducedTitleGap(title, '60px');
  expect(block.style.getPropertyValue('--bd-title-margin-end')).toBe('60px');
});

// TR-126, UI-37, UI-71: inserting the title block in original-only keeps the source margin until the block is shown.
test('TestCreateInPageTranslation_TitleOriginalView_Shown_MarginRelocated', () => {
  const { inPage, title } = setup('original');
  title.style.marginBlockEnd = '60px';
  inPage.showTranslation({ id: '202:title', text: '譯題' });
  const block = title.nextElementSibling as HTMLElement;
  expect(block.style.display).toBe('none');
  expect(title.style.marginBlockEnd).toBe('60px');
  expect(block.style.getPropertyValue('--bd-title-margin-end')).toBe('');
  inPage.setView('bilingual');
  expectReducedTitleGap(title, '60px');
  expect(block.style.getPropertyValue('--bd-title-margin-end')).toBe('60px');
});

// TR-126, TR-127, UI-37, UI-71: clearing the title block restores the source title's saved margin.
test('TestCreateInPageTranslation_TitleTranslation_Clear_RestoresMargin', () => {
  const { inPage, title } = setup();
  title.style.marginBlockEnd = '60px';
  inPage.showTranslation({ id: '202:title', text: '譯題' });
  expectReducedTitleGap(title, '60px');
  inPage.clear();
  expect(title.style.marginBlockEnd).toBe('60px');
  expect(document.querySelectorAll('.bunkodeck-title')).toHaveLength(0);
});

// TR-126, TR-127, UI-37, UI-71: an empty title translation restores the source title's margin.
test('TestCreateInPageTranslation_TitleEmpty_Shown_RestoresMargin', () => {
  const { inPage, title } = setup();
  title.style.marginBlockEnd = '60px';
  inPage.showTranslation({ id: '202:title', text: '譯題' });
  inPage.showTranslation({ id: '202:title', text: '' });
  expect(title.style.marginBlockEnd).toBe('60px');
  expect(title.nextElementSibling?.classList.contains('bunkodeck-title')).not.toBe(true);
});

// TR-126, UI-37, UI-48, UI-71: a refused title uses the title presentation and margin handling with the refusal class.
test('TestCreateInPageTranslation_RefusedTitle_Injected_HasTitlePresentation', () => {
  const { inPage, title } = setup();
  title.style.marginBlockEnd = '20px';
  inPage.showRefused('202:title');
  const block = title.nextElementSibling as HTMLElement | null;
  expect(block?.classList.contains('bunkodeck-title')).toBe(true);
  expect(block?.classList.contains('bunkodeck-refused')).toBe(true);
  expectReducedTitleGap(title, '20px');
  expect(block?.style.getPropertyValue('--bd-title-margin-end')).toBe('20px');
});

// TR-126, UI-37, UI-48: the title block aligns to the reading column's content box inside its padding and border.
test('TestCreateInPageTranslation_ShowTitle_PaddedColumn_AlignedContentBox', () => {
  const { inPage, title, body } = setup();
  body.style.paddingLeft = '12px';
  body.style.paddingRight = '8px';
  body.style.borderLeftWidth = '4px';
  body.style.borderRightWidth = '2px';
  const rect = (left: number, width: number): DOMRect =>
    ({
      x: left,
      y: 0,
      left,
      top: 0,
      width,
      height: 100,
      right: left + width,
      bottom: 100,
      toJSON: () => ({}),
    }) as DOMRect;
  const parentRect = vi.spyOn(document.body, 'getBoundingClientRect').mockReturnValue(rect(0, 600));
  const columnRect = vi.spyOn(body, 'getBoundingClientRect').mockReturnValue(rect(65, 400));
  try {
    inPage.showTranslation({ id: '202:title', text: '譯題' });
    const block = title.nextElementSibling as HTMLElement | null;
    expect(block?.style.inlineSize).toBe('374px');
    expect(block?.style.marginInlineStart).toBe('81px');
  } finally {
    inPage.clear();
    parentRect.mockRestore();
    columnRect.mockRestore();
  }
});

// TR-126, UI-48: a viewport resize recomputes the title block's column alignment.
test('TestCreateInPageTranslation_ShowTitle_Resized_Recomputed', () => {
  const { inPage, title, body } = setup();
  const rect = (left: number, width: number): DOMRect =>
    ({
      x: left,
      y: 0,
      left,
      top: 0,
      width,
      height: 100,
      right: left + width,
      bottom: 100,
      toJSON: () => ({}),
    }) as DOMRect;
  const parentRect = vi.spyOn(document.body, 'getBoundingClientRect');
  const columnRect = vi.spyOn(body, 'getBoundingClientRect');
  parentRect.mockReturnValue(rect(0, 600));
  columnRect.mockReturnValue(rect(65, 400));
  try {
    inPage.showTranslation({ id: '202:title', text: '譯題' });
    const block = title.nextElementSibling as HTMLElement | null;
    expect(block?.style.inlineSize).toBe('400px');
    parentRect.mockReturnValue(rect(0, 500));
    columnRect.mockReturnValue(rect(50, 300));
    window.dispatchEvent(new Event('resize'));
    expect(block?.style.inlineSize).toBe('300px');
    expect(block?.style.marginInlineStart).toBe('50px');
  } finally {
    inPage.clear();
    parentRect.mockRestore();
    columnRect.mockRestore();
  }
});

// TR-126, TR-127, UI-17, UI-71: clearing with motion keeps the reduced margin until the leaving block is removed.
test('TestCreateInPageTranslation_TitleClearWithMotion_Margin_StaysReducedUntilLeave', () => {
  const original = window.getComputedStyle.bind(window);
  const spy = vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
    const base = original(element);
    return new Proxy(base, {
      get(target, property, receiver) {
        if (property === 'transitionDuration') {
          return '100ms';
        }
        const value = Reflect.get(target, property, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as CSSStyleDeclaration;
  });
  try {
    const { inPage, title } = setup();
    title.style.marginBlockEnd = '60px';
    inPage.showTranslation({ id: '202:title', text: '譯題' });
    const block = title.nextElementSibling as HTMLElement;
    expectReducedTitleGap(title, '60px');
    inPage.clear();
    expect(title.style.display).toBe('');
    expectReducedTitleGap(title, '60px');
    expect(block.isConnected).toBe(true);
    block.dispatchEvent(new Event('transitionend'));
    expect(block.isConnected).toBe(false);
    expect(title.style.marginBlockEnd).toBe('60px');
  } finally {
    spy.mockRestore();
  }
});

// FR-ERR-02, TR-48, TR-126, UI-37, UI-48: replacing a refused title in translation view keeps the source hidden and presentation applied.
test('TestCreateInPageTranslation_RefusedTitle_Replaced_TranslationPresentation', () => {
  const { inPage, title } = setup('translation');
  title.style.fontSize = '30px';
  title.style.marginBlockEnd = '20px';
  inPage.showRefused('202:title');
  inPage.showTranslation({ id: '202:title', text: '譯題' });
  const block = title.nextElementSibling as HTMLElement;
  expect(block.classList.contains('bunkodeck-translation')).toBe(true);
  expect(block.classList.contains('bunkodeck-title')).toBe(true);
  expect(block.style.fontSize).toBe('30px');
  expect(title.style.display).toBe('none');
  expectReducedTitleGap(title, '20px');
  expect(block.style.getPropertyValue('--bd-title-margin-end')).toBe('20px');
});

// FR-ERR-02, TR-48, TR-126, UI-37, UI-48: replacing a title translation in translation view keeps the source hidden and presentation applied.
test('TestCreateInPageTranslation_TitleTranslation_Replaced_RefusalPresentation', () => {
  const { inPage, title } = setup('translation');
  title.style.fontSize = '28px';
  inPage.showTranslation({ id: '202:title', text: '譯題' });
  inPage.showRefused('202:title');
  const block = title.nextElementSibling as HTMLElement;
  expect(block.classList.contains('bunkodeck-refused')).toBe(true);
  expect(block.classList.contains('bunkodeck-title')).toBe(true);
  expect(block.style.fontSize).toBe('28px');
  expect(title.style.display).toBe('none');
});

// TR-126, UI-48: a title-only episode aligns the title block to the body reading column.
test('TestCreateInPageTranslation_TitleOnly_ShowTitle_AlignedToBodyColumn', () => {
  const body = document.createElement('div');
  const header = document.createElement('div');
  const title = document.createElement('h1');
  title.id = '202:title';
  title.textContent = '第一話';
  header.append(title);
  document.body.replaceChildren(header, body);
  const inPage = createInPageTranslation({
    host: (id) => (id === '202:title' ? title : null),
    blankSources: new Set(),
    titleId: '202:title',
    readingColumn: () => body,
    initialView: 'bilingual',
  });
  document.body.append(inPage.element);
  const rect = (left: number, width: number): DOMRect =>
    ({
      x: left,
      y: 0,
      left,
      top: 0,
      width,
      height: 100,
      right: left + width,
      bottom: 100,
      toJSON: () => ({}),
    }) as DOMRect;
  const headerRect = vi.spyOn(header, 'getBoundingClientRect').mockReturnValue(rect(0, 600));
  const columnRect = vi.spyOn(body, 'getBoundingClientRect').mockReturnValue(rect(65, 400));
  try {
    inPage.showTranslation({ id: '202:title', text: '譯題' });
    const block = title.nextElementSibling as HTMLElement | null;
    expect(block?.style.inlineSize).toBe('400px');
    expect(block?.style.marginInlineStart).toBe('65px');
  } finally {
    inPage.clear();
    headerRect.mockRestore();
    columnRect.mockRestore();
  }
});

// UI-71, TR-126: the vertical-writing title margin uses logical block-end properties.
test('TestCreateInPageTranslation_ShowTitle_VerticalWriting_MarginUsesLogicalProperty', () => {
  const { inPage, title } = setup();
  title.style.writingMode = 'vertical-rl';
  title.style.marginBlockEnd = '30px';
  inPage.showTranslation({ id: '202:title', text: '譯題' });
  const block = title.nextElementSibling as HTMLElement;
  expectReducedTitleGap(title, '30px');
  expect(title.style.marginBottom).toBe('');
  expect(block.style.getPropertyValue('--bd-title-margin-end')).toBe('30px');
  expect(block.style.marginBlockEnd).toBe('');
  expect(block.style.marginBottom).toBe('');
});

// UI-37, UI-48: the title rule reserves the matching end padding so its centered axis stays aligned.
test('TestInPageCSS_Title_Read_CenteredAxisPadding', () => {
  const css = readFileSync('src/content/in-page.css', 'utf8');
  expect(css).toMatch(
    /p\.bunkodeck-title\[lang\]\s*\{[^}]*box-sizing:\s*border-box[^}]*padding-inline-end:\s*[^;}]+/,
  );
});

// TR-126, UI-71: the title rule reads its block-end margin from the custom property.
test('TestInPageCSS_Title_Read_UsesBlockEndMarginVariable', () => {
  const css = readFileSync('src/content/in-page.css', 'utf8');
  expect(css).toMatch(
    /p\.bunkodeck-title\[lang\]\s*\{[^}]*margin-block-end:\s*var\(--bd-title-margin-end/,
  );
  expect(css).not.toContain('margin-bottom');
});

// UI-17: overflow clip applies only while a block is entering or leaving.
test('TestInPageCSS_Overflow_Read_ScopedToMotion', () => {
  // happy-dom rewrites import.meta.url to an http URL, so read from the project root.
  const css = readFileSync('src/content/in-page.css', 'utf8');
  const baseRule =
    /p\.bunkodeck-translation\[lang\],\s*p\.bunkodeck-refused\[lang\]\s*\{([^}]*)\}/.exec(
      css,
    )?.[1] ?? '';
  expect(baseRule).not.toContain('overflow: clip');
  expect(css).toMatch(/\.bunkodeck-entering\[lang\][\s\S]*?\{[^}]*overflow:\s*clip/);
  expect(css).toMatch(/\.bunkodeck-leaving\[lang\][\s\S]*?\{[^}]*overflow:\s*clip/);
});

// FR-TRANS-11, UI-16: paragraph translation blocks preserve whitespace while the title block keeps its presentation.
test('TestInPageCSS_ParagraphWhitespace_Read_ScopedToParagraphTranslations', () => {
  const css = readFileSync('src/content/in-page.css', 'utf8');
  expect(css).toMatch(
    /p\.bunkodeck-translation\[lang\]:not\(\.bunkodeck-title\)\s*\{[^}]*white-space:\s*(?!normal\b)[^;}]+/,
  );
});

// UI-49: the rule and refusal colours derive from the host's current text colour with a muted mix.
test('TestInPageCSS_Colours_Read_DeriveFromHostCurrentColor', () => {
  const css = readFileSync('src/content/in-page.css', 'utf8');
  const baseRule =
    /p\.bunkodeck-translation\[lang\],\s*p\.bunkodeck-refused\[lang\]\s*\{([^}]*)\}/.exec(
      css,
    )?.[1] ?? '';
  expect(baseRule).toMatch(/border-inline-start:[^;]*currentColor/);
  expect(css).toMatch(
    /p\.bunkodeck-refused\[lang\]\s*\{[^}]*color:\s*color-mix\([^;]*currentColor/,
  );
});
