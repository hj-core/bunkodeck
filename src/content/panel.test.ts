// @vitest-environment happy-dom
import { expect, test } from 'vitest';
import type { TranslatedParagraph } from '@/domain/types';
import { createPanel, type Panel, type ViewMode } from './panel';

/** The panel over two source paragraphs. */
function setup(initialView: ViewMode = 'bilingual'): {
  panel: Panel;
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
  const panel = createPanel({
    host: (id) => hosts.get(id) ?? null,
    body,
    initialView,
  });
  document.body.append(panel.element);
  return { panel, body, first, second };
}

const translated: TranslatedParagraph = { id: '202:0', text: '訳文' };

// TR-40: a translation is injected right after its source paragraph.
test('TestCreatePanel_ShowParagraph_Injected_AfterSource', () => {
  const { panel, first } = setup();
  panel.showParagraph(translated);
  const block = first.nextElementSibling;
  expect(block?.textContent).toBe('訳文');
  expect((block as HTMLElement | null)?.dataset.id).toBe('202:0');
});

// TR-40: a repeated ID updates its block instead of adding another.
test('TestCreatePanel_ShowParagraphTwice_Updated_OneBlock', () => {
  const { panel } = setup();
  panel.showParagraph(translated);
  panel.showParagraph({ id: '202:0', text: '第二訳' });
  expect(panel.element.ownerDocument.querySelectorAll('.bunkodeck-translation')).toHaveLength(1);
  expect(document.querySelector('.bunkodeck-translation')?.textContent).toBe('第二訳');
});

// TR-40: a paragraph without a source element falls back to the body.
test('TestCreatePanel_ShowParagraphWithoutHost_Appended_ToBody', () => {
  const { panel, body } = setup();
  panel.showParagraph({ id: '202:9', text: '孤立' });
  expect(body.lastElementChild?.textContent).toBe('孤立');
});

// TR-41: the block copies its source paragraph's writing mode.
test('TestCreatePanel_ShowParagraph_Copied_WritingMode', () => {
  const { panel, first } = setup();
  first.style.writingMode = 'vertical-rl';
  panel.showParagraph(translated);
  expect((first.nextElementSibling as HTMLElement | null)?.style.writingMode).toBe('vertical-rl');
});

// TR-40: original-only hides the translation, translation-only hides the source, bilingual shows both.
test('TestCreatePanel_SetView_Toggled_HidesNamedText', () => {
  const { panel, first } = setup();
  panel.showParagraph(translated);
  const block = first.nextElementSibling as HTMLElement;
  panel.setView('original');
  expect(block.style.display).toBe('none');
  expect(first.style.display).toBe('');
  panel.setView('translation');
  expect(block.style.display).toBe('');
  expect(first.style.display).toBe('none');
  panel.setView('bilingual');
  expect(block.style.display).toBe('');
  expect(first.style.display).toBe('');
});

// TR-40: a prior inline display is restored, not cleared.
test('TestCreatePanel_SetViewWithPriorDisplay_Restored_Display', () => {
  const { panel, first } = setup();
  first.style.display = 'inline';
  panel.showParagraph(translated);
  panel.setView('translation');
  panel.setView('bilingual');
  expect(first.style.display).toBe('inline');
});

// FR-ERR-02: a refusal marker carries the paragraph ID and C-28.
test('TestCreatePanel_ShowRefused_Appended_Marker', () => {
  const { panel, second } = setup();
  panel.showRefused('202:1');
  const marker = second.nextElementSibling as HTMLElement | null;
  expect(marker?.textContent).toBe('此段無法翻譯。');
  expect(marker?.dataset.id).toBe('202:1');
});

// FR-ERR-02: a repeated refusal updates nothing and adds no marker.
test('TestCreatePanel_ShowRefusedTwice_Appended_OneMarker', () => {
  const { panel, second } = setup();
  panel.showRefused('202:1');
  panel.showRefused('202:1');
  expect(second.parentElement?.querySelectorAll('.bunkodeck-refused')).toHaveLength(1);
});

// TR-40: a block inserted in the original-only view is hidden, and a later view shows it.
test('TestCreatePanel_OriginalViewWithInsertion_Hidden_Block', () => {
  const { panel, first } = setup('original');
  panel.showParagraph(translated);
  const block = first.nextElementSibling as HTMLElement | null;
  expect(block?.style.display).toBe('none');
  panel.setView('bilingual');
  expect(block?.style.display).toBe('');
});

// TR-40: a source inserted in the translation-only view is hidden, and a later view shows it.
test('TestCreatePanel_TranslationViewWithInsertion_Hidden_Source', () => {
  const { panel, first } = setup('translation');
  panel.showParagraph(translated);
  expect(first.style.display).toBe('none');
  panel.setView('bilingual');
  expect(first.style.display).toBe('');
});

// TR-40: a source shared by a translation and a refusal keeps its prior display.
test('TestCreatePanel_SharedSource_PriorDisplay_Restored', () => {
  const { panel, first } = setup('translation');
  first.style.display = 'inline';
  panel.showParagraph(translated);
  panel.showRefused('202:0');
  expect(first.style.display).toBe('none');
  panel.setView('bilingual');
  expect(first.style.display).toBe('inline');
});
