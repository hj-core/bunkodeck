// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import type { TranslatedParagraph } from '@/domain/provider';
import type { ViewMode } from '@/domain/settings';
import { copy } from '@/ui/copy';
import { createInPageTranslation, type InPageTranslation } from './in-page';

/** The in-page translation over two source paragraphs. */
function setup(
  initialView: ViewMode = 'bilingual',
  blankIds: readonly string[] = [],
): {
  inPage: InPageTranslation;
  body: HTMLElement;
  first: HTMLElement;
  second: HTMLElement;
} {
  const body = document.createElement('div');
  document.body.replaceChildren();
  const first = document.createElement('p');
  first.id = '202:0';
  const second = document.createElement('p');
  second.id = '202:1';
  body.append(first, second);
  document.body.append(body);
  const hosts = new Map([
    ['202:0', first],
    ['202:1', second],
  ]);
  const inPage = createInPageTranslation({
    host: (id) => hosts.get(id) ?? null,
    body,
    blankSources: new Set(blankIds),
    initialView,
  });
  document.body.append(inPage.element);
  return { inPage, body, first, second };
}

const translated: TranslatedParagraph = { id: '202:0', text: '訳文' };

// TR-40: a translation is injected right after its source paragraph.
test('TestCreateInPageTranslation_ShowParagraph_Injected_AfterSource', () => {
  const { inPage, first } = setup();
  inPage.showParagraph(translated);
  const block = first.nextElementSibling;
  expect(block?.textContent).toBe('訳文');
});

// TR-40: a repeated ID updates its block instead of adding another.
test('TestCreateInPageTranslation_ShowParagraphTwice_Updated_OneBlock', () => {
  const { inPage } = setup();
  inPage.showParagraph(translated);
  inPage.showParagraph({ id: '202:0', text: '第二訳' });
  expect(inPage.element.ownerDocument.querySelectorAll('.bunkodeck-translation')).toHaveLength(1);
  expect(document.querySelector('.bunkodeck-translation')?.textContent).toBe('第二訳');
});

// TR-40: a paragraph without a source element falls back to the body.
test('TestCreateInPageTranslation_ShowParagraphWithoutHost_Appended_ToBody', () => {
  const { inPage, body } = setup();
  inPage.showParagraph({ id: '202:9', text: '孤立' });
  expect(body.lastElementChild?.textContent).toBe('孤立');
});

// FR-ERR-02, FR-VIEW-01, TR-16, TR-40, TR-48: an empty translation injects no block, on a run or a stored reopen.
test('TestCreateInPageTranslation_ShowParagraphEmpty_Injected_NoBlock', () => {
  const { inPage, second } = setup();
  inPage.showParagraph({ id: '202:1', text: '' });
  expect(second.nextElementSibling).toBeNull();
  expect(document.querySelectorAll('.bunkodeck-translation')).toHaveLength(0);
});

// TR-41: the block carries no frozen writing mode, so it inherits its source's.
test('TestCreateInPageTranslation_ShowParagraph_Injected_NoInlineWritingMode', () => {
  const { inPage, first } = setup();
  first.style.writingMode = 'vertical-rl';
  inPage.showParagraph(translated);
  const block = first.nextElementSibling as HTMLElement | null;
  expect(block?.style.writingMode).toBe('');
});

// TR-40: original-only hides the translation, translation-only hides the source, bilingual shows both.
test('TestCreateInPageTranslation_SetView_Toggled_HidesNamedText', () => {
  const { inPage, first } = setup();
  inPage.showParagraph(translated);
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
  inPage.showParagraph(translated);
  inPage.setView('translation');
  inPage.setView('bilingual');
  expect(first.style.display).toBe('inline');
});

// FR-ERR-02, C-28: a refusal marker carries the paragraph's refusal text.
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
  inPage.showParagraph(translated);
  const block = first.nextElementSibling as HTMLElement | null;
  expect(block?.style.display).toBe('none');
  inPage.setView('bilingual');
  expect(block?.style.display).toBe('');
});

// TR-40: a source inserted in the translation-only view is hidden, and a later view shows it.
test('TestCreateInPageTranslation_TranslationViewWithInsertion_Hidden_Source', () => {
  const { inPage, first } = setup('translation');
  inPage.showParagraph(translated);
  expect(first.style.display).toBe('none');
  inPage.setView('bilingual');
  expect(first.style.display).toBe('');
});

// TR-40: a source shared by a translation and a refusal keeps its prior display.
test('TestCreateInPageTranslation_SharedSource_PriorDisplay_Restored', () => {
  const { inPage, first } = setup('translation');
  first.style.display = 'inline';
  inPage.showParagraph(translated);
  inPage.showRefused('202:0');
  expect(first.style.display).toBe('none');
  inPage.setView('bilingual');
  expect(first.style.display).toBe('inline');
});

// TR-48: a translation declares the language of its text.
test('TestCreateInPageTranslation_ShowParagraph_Injected_WithChineseLanguage', () => {
  const { inPage, first } = setup();
  inPage.showParagraph(translated);
  expect((first.nextElementSibling as HTMLElement | null)?.lang).toBe('zh-Hant');
});

// TR-48: a refusal marker declares the language of its text.
test('TestCreateInPageTranslation_ShowRefused_Appended_WithChineseLanguage', () => {
  const { inPage, second } = setup();
  inPage.showRefused('202:1');
  expect((second.nextElementSibling as HTMLElement | null)?.lang).toBe('zh-Hant');
});

// TR-48: the style is the bundled content-script CSS, not an injected element.
test('TestCreateInPageTranslation_Element_Injected_NoStyle', () => {
  const { inPage } = setup();
  inPage.showParagraph(translated);
  inPage.showParagraph({ id: '202:1', text: '別' });
  expect(document.querySelectorAll('style')).toHaveLength(0);
});

// UI-16, TR-48: the injected block carries its presentation class and language with no inline style.
test('TestCreateInPageTranslation_ShowParagraph_Injected_StyledByBundle', () => {
  const { inPage, first } = setup();
  inPage.showParagraph(translated);
  const block = first.nextElementSibling as HTMLElement | null;
  expect(block?.classList.contains('bunkodeck-translation')).toBe(true);
  expect(block?.lang).toBe('zh-Hant');
  expect(block?.getAttribute('style')).toBeNull();
  expect(document.querySelectorAll('style')).toHaveLength(0);
});

// UI-06, TR-48: the in-page surface holds no controls.
test('TestCreateInPageTranslation_ShowRefused_Injected_HoldsNoControls', () => {
  const { inPage } = setup();
  inPage.showParagraph(translated);
  inPage.showRefused('202:1');
  expect(document.querySelectorAll('button, input, select, textarea, a')).toHaveLength(0);
});

// TR-48: a translation replaces its paragraph's refusal marker.
test('TestCreateInPageTranslation_ShowParagraphAfterRefused_Replaced_OneTranslation', () => {
  const { inPage, first } = setup();
  inPage.showRefused('202:0');
  inPage.showParagraph(translated);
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
    inPage.showParagraph(translated);
    const block = first.nextElementSibling as HTMLElement;
    inPage.showParagraph({ id: '202:0', text: '' });
    expect(first.nextElementSibling).toBe(block);
    block.dispatchEvent(new Event('transitionend'));
    expect(first.parentElement?.querySelectorAll('.bunkodeck-translation')).toHaveLength(0);
  } finally {
    style.mockRestore();
  }
});

// UI-17: with reduced motion, a removed block leaves immediately.
test('TestCreateInPageTranslation_ReducedMotion_Remove_Immediate', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '0s',
  } as CSSStyleDeclaration);
  try {
    const { inPage, first } = setup();
    inPage.showParagraph(translated);
    inPage.showParagraph({ id: '202:0', text: '' });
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
    inPage.showParagraph({ id: '202:0', text: '' });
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
    inPage.showParagraph(translated);
    const oldTranslation = first.nextElementSibling as HTMLElement;
    inPage.showRefused('202:0');
    const refusal = first.parentElement?.querySelector<HTMLElement>('.bunkodeck-refused');
    expect(oldTranslation.isConnected).toBe(true);
    expect(refusal).not.toBeNull();
    oldTranslation.dispatchEvent(new Event('transitionend'));
    expect(first.parentElement?.querySelectorAll('.bunkodeck-translation')).toHaveLength(0);
    expect(first.parentElement?.querySelectorAll('.bunkodeck-refused')).toHaveLength(1);

    inPage.showParagraph({ id: '202:0', text: '新訳' });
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

// TR-48: a refusal replaces its paragraph's translation.
test('TestCreateInPageTranslation_ShowRefusedAfterParagraph_Replaced_OneMarker', () => {
  const { inPage, first } = setup();
  inPage.showParagraph(translated);
  inPage.showRefused('202:0');
  expect(first.parentElement?.querySelectorAll('.bunkodeck-translation')).toHaveLength(0);
  expect(first.parentElement?.querySelectorAll('.bunkodeck-refused')).toHaveLength(1);
});

// FR-ERR-02, FR-VIEW-01, TR-16, TR-40, TR-48: an empty translation after a refusal removes the marker and keeps the view.
test('TestCreateInPageTranslation_EmptyAfterRefusal_ShownBilingual_MarkerRemovedAndSourceShown', () => {
  const { inPage, first } = setup('bilingual');
  inPage.showRefused('202:0');
  inPage.showParagraph({ id: '202:0', text: '' });
  expect(first.parentElement?.querySelectorAll('.bunkodeck-refused')).toHaveLength(0);
  expect(first.parentElement?.querySelectorAll('.bunkodeck-translation')).toHaveLength(0);
  expect(first.style.display).toBe('');
});

// FR-ERR-02, FR-VIEW-01, TR-16, TR-40, TR-48: an empty translation after a refusal shows the source in original-only.
test('TestCreateInPageTranslation_EmptyAfterRefusal_ShownOriginal_MarkerRemovedAndSourceShown', () => {
  const { inPage, first } = setup('original');
  inPage.showRefused('202:0');
  inPage.showParagraph({ id: '202:0', text: '' });
  expect(first.parentElement?.querySelectorAll('.bunkodeck-refused')).toHaveLength(0);
  expect(first.parentElement?.querySelectorAll('.bunkodeck-translation')).toHaveLength(0);
  expect(first.style.display).toBe('');
});

// FR-ERR-02, FR-VIEW-01, TR-16, TR-40, TR-48: an empty translation after a refusal keeps the source hidden in translation-only and shows it on view switch.
test('TestCreateInPageTranslation_EmptyAfterRefusal_TranslationOnly_SourceStaysHiddenThenShown', () => {
  const { inPage, first } = setup('translation');
  inPage.showRefused('202:0');
  inPage.showParagraph({ id: '202:0', text: '' });
  expect(first.parentElement?.querySelectorAll('.bunkodeck-refused')).toHaveLength(0);
  expect(first.style.display).toBe('none');
  inPage.setView('bilingual');
  expect(first.style.display).toBe('');
});

// TR-48, UI-17: clearing removes every injected translation and refusal block.
test('TestCreateInPageTranslation_WithBlocks_Clear_RemovesAllBlocks', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '0s',
  } as CSSStyleDeclaration);
  try {
    const { inPage } = setup();
    inPage.showParagraph(translated);
    inPage.showRefused('202:1');
    inPage.clear();
    expect(document.querySelectorAll('.bunkodeck-translation')).toHaveLength(0);
    expect(document.querySelectorAll('.bunkodeck-refused')).toHaveLength(0);
  } finally {
    style.mockRestore();
  }
});

// TR-40, TR-48: clearing restores a source hidden by the translation-only view.
test('TestCreateInPageTranslation_TranslationView_Clear_ShowsSource', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '0s',
  } as CSSStyleDeclaration);
  try {
    const { inPage, first } = setup('translation');
    inPage.showParagraph(translated);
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
    inPage.showParagraph(translated);
    expect(first.style.display).toBe('none');
    inPage.clear();
    expect(first.style.display).toBe('inline');
  } finally {
    style.mockRestore();
  }
});

// TR-48: clearing an empty in-page translation is safe.
test('TestCreateInPageTranslation_Empty_Clear_NoBlocks', () => {
  const { inPage } = setup();
  expect(() => inPage.clear()).not.toThrow();
  expect(document.querySelectorAll('.bunkodeck-translation, .bunkodeck-refused')).toHaveLength(0);
});

// TR-48: clearing keeps the current view state for later insertions.
test('TestCreateInPageTranslation_OriginalView_Clear_KeepsViewState', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '0s',
  } as CSSStyleDeclaration);
  try {
    const { inPage, first } = setup('original');
    inPage.showParagraph(translated);
    inPage.clear();
    expect(inPage.element.dataset.view).toBe('original');
    inPage.showParagraph(translated);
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
    inPage.showParagraph(translated);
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
    inPage.showParagraph(translated);
    const block = first.nextElementSibling as HTMLElement;
    inPage.showParagraph({ id: '202:0', text: '' });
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
    inPage.showParagraph(translated);
    const block = first.nextElementSibling as HTMLElement;
    inPage.showParagraph({ id: '202:0', text: '' });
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
    inPage.showParagraph(translated);
    const block = first.nextElementSibling as HTMLElement;
    inPage.showParagraph({ id: '202:0', text: '' });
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
    inPage.showParagraph(translated);
    const block = first.nextElementSibling as HTMLElement;
    inPage.showParagraph({ id: '202:0', text: '' });
    expect(block.isConnected).toBe(true);
    inPage.clear();
    expect(block.isConnected).toBe(false);
  } finally {
    style.mockRestore();
  }
});

// UI-17: with reduced motion, the entering class is removed immediately.
test('TestCreateInPageTranslation_ReducedMotion_EnteringClass_RemovedImmediately', () => {
  const style = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    transitionDuration: '0s',
  } as CSSStyleDeclaration);
  try {
    const { inPage, first } = setup();
    inPage.showParagraph(translated);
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
    inPage.showParagraph(translated);
    const block = first.nextElementSibling as HTMLElement;
    expect(block.classList.contains('bunkodeck-entering')).toBe(true);
    block.dispatchEvent(new Event('transitionend'));
    expect(block.classList.contains('bunkodeck-entering')).toBe(false);
  } finally {
    style.mockRestore();
  }
});

// FR-VIEW-01, TR-40, TR-48: a non-blank source with an empty translation still hides in translation-only view.
test('TestCreateInPageTranslation_EmptyFirstInsert_TranslationView_SourceHidden', () => {
  const { inPage, first } = setup('translation');
  inPage.showParagraph({ id: '202:0', text: '' });
  expect(first.style.display).toBe('none');
});

// FR-VIEW-01, TR-16, TR-40, TR-48: a blank source stays visible in translation-only view with no injected block.
test('TestCreateInPageTranslation_BlankSourceEmpty_TranslationView_SourceVisible', () => {
  const { inPage, first } = setup('translation', ['202:0']);
  inPage.showParagraph({ id: '202:0', text: '' });
  expect(first.style.display).toBe('');
  expect(first.parentElement?.querySelectorAll('.bunkodeck-translation')).toHaveLength(0);
});

// FR-VIEW-01, TR-16, TR-40: a blank source stays visible in every view.
test('TestCreateInPageTranslation_BlankSource_ViewSwitched_SourceVisible', () => {
  const { inPage, first } = setup('bilingual', ['202:0']);
  inPage.showParagraph({ id: '202:0', text: '' });
  for (const view of ['translation', 'original', 'bilingual'] as const) {
    inPage.setView(view);
    expect(first.style.display).toBe('');
  }
});

// FR-VIEW-01, TR-16, TR-40, TR-48: a refusal marker on a blank source keeps the source visible.
test('TestCreateInPageTranslation_BlankSourceRefused_TranslationView_SourceVisible', () => {
  const { inPage, first } = setup('translation', ['202:0']);
  inPage.showRefused('202:0');
  expect(first.style.display).toBe('');
  expect(first.nextElementSibling?.classList.contains('bunkodeck-refused')).toBe(true);
});

// UI-16, UI-17: overflow clip applies only while a block is entering or leaving.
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
