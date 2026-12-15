// @vitest-environment happy-dom
import { expect, test } from 'vitest';
import type { TranslatedParagraph } from '@/domain/types';
import type { PanelActions, ViewMode } from './panel';
import { applyWritingMode, createPanel } from './panel';

/** Actions that record their calls. */
function recordingActions(): PanelActions & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    translate() {
      calls.push('translate');
    },
    stop() {
      calls.push('stop');
    },
    refresh() {
      calls.push('refresh');
    },
    keep() {
      calls.push('keep');
    },
    setView(view: ViewMode) {
      calls.push(`view:${view}`);
    },
  };
}

/** The panel and its parts. */
function setup(): {
  panel: ReturnType<typeof createPanel>;
  actions: ReturnType<typeof recordingActions>;
  original: HTMLElement;
} {
  const actions = recordingActions();
  const original = document.createElement('div');
  document.body.append(original);
  const panel = createPanel({ actions, initialView: 'bilingual', original });
  document.body.append(panel.element);
  return { panel, actions, original };
}

/** Finds a button by its label. */
function control(panel: ReturnType<typeof createPanel>, label: string): HTMLButtonElement {
  const found = [...panel.element.querySelectorAll('button')].find(
    (element) => element.textContent === label,
  );
  if (found === undefined) {
    throw new Error(`no control ${label}`);
  }
  return found;
}

// FR-TRANS-01, TR-31, TR-32: Translate asks the content script to start.
test('TestCreatePanel_Translate_Clicked_CallsAction', () => {
  const { panel, actions } = setup();
  control(panel, '翻譯此章節').click();
  expect(actions.calls).toEqual(['translate']);
});

// FR-TRANS-04, TR-31: Stop asks the content script to stop.
test('TestCreatePanel_Stop_Clicked_CallsAction', () => {
  const { panel, actions } = setup();
  control(panel, '停止翻譯').click();
  expect(actions.calls).toEqual(['stop']);
});

// FR-VIEW-01, TR-31, TR-40: the original-only view hides the translation and keeps the original.
test('TestCreatePanel_SetViewOriginal_Toggled_TranslationHidden', () => {
  const { panel, original } = setup();
  panel.setView('original');
  const translations = panel.element.querySelector('.translations');
  expect(translations?.classList).toContain('view-original');
  expect((translations as HTMLElement | null)?.hidden).toBe(true);
  expect(original.style.display).toBe('');
});

// FR-VIEW-01, TR-40: the translation-only view hides the original and keeps the translation.
test('TestCreatePanel_SetViewTranslation_Toggled_OriginalHidden', () => {
  const { panel, original } = setup();
  panel.setView('translation');
  expect(panel.element.querySelector('.translations')?.classList).not.toContain('view-original');
  expect(original.style.display).toBe('none');
});

// FR-VIEW-01: the bilingual view shows both.
test('TestCreatePanel_SetViewBilingual_Toggled_BothShown', () => {
  const { panel, original } = setup();
  panel.setView('translation');
  panel.setView('bilingual');
  expect(original.style.display).toBe('');
  expect(panel.element.querySelector('.translations')?.classList).not.toContain('view-original');
});

// FR-CACHE-04: the stale hint shows C-36 and Keep hides it.
test('TestCreatePanel_ShowStale_Shown_KeepHidesIt', () => {
  const { panel, actions } = setup();
  panel.showStale({
    version: 2,
    workId: '101',
    episodeId: '202',
    sourceFingerprint: 'a1b2c3d4e5f60718',
    paragraphs: [],
    translatedBy: { provider: 'opencode-go', model: 'm1' },
    updatedAtMs: 1,
  });
  const status = panel.element.querySelector('.status');
  expect(status?.textContent).toBe('原文已更新');
  const keep = control(panel, '保留');
  expect(keep.hidden).toBe(false);
  keep.click();
  expect(actions.calls).toEqual(['keep']);
  expect(keep.hidden).toBe(true);
  expect(status?.textContent).toBe('');
});

// FR-TRANS-04: progress shows the count out of the total.
test('TestCreatePanel_ShowProgress_Shown_Filled', () => {
  const { panel } = setup();
  panel.showProgress(1, 2);
  expect(panel.element.querySelector('.status')?.textContent).toBe('翻譯進度 1/2');
});

// FR-CACHE-04: a later status withdraws the stale hint's Keep control.
test('TestCreatePanel_StaleThenProgress_Shown_KeepWithdrawn', () => {
  const { panel } = setup();
  panel.showStale({
    version: 2,
    workId: '101',
    episodeId: '202',
    sourceFingerprint: 'a1b2c3d4e5f60718',
    paragraphs: [],
    translatedBy: { provider: 'opencode-go', model: 'm1' },
    updatedAtMs: 1,
  });
  panel.showProgress(1, 2);
  expect(control(panel, '保留').hidden).toBe(true);
});

// FR-ERR-01: each failure code shows its copy.
test('TestCreatePanel_ShowError_Shown_CopyForCode', () => {
  const { panel } = setup();
  const status = panel.element.querySelector('.status');
  panel.showError('invalid-key');
  expect(status?.textContent).toBe('API 金鑰無效。');
  panel.showError('rate-limit');
  expect(status?.textContent).toBe('已達請求上限，請稍後再試。');
  panel.showError('provider');
  expect(status?.textContent).toBe('翻譯失敗，請稍後再試。');
});

// FR-TRANS-01: a paragraph is injected once per ID, with its latest text.
test('TestCreatePanel_ShowParagraph_Appended_ByID', () => {
  const { panel } = setup();
  const first: TranslatedParagraph = { id: '202:0', text: '第一' };
  const second: TranslatedParagraph = { id: '202:0', text: '第二' };
  panel.showParagraph(first);
  panel.showParagraph(second);
  const blocks = panel.element.querySelectorAll('.translation');
  expect(blocks).toHaveLength(1);
  expect(blocks[0]?.textContent).toBe('第二');
});

// FR-ERR-02: a refused paragraph shows its marker with its ID.
test('TestCreatePanel_ShowRefused_Appended_Marker', () => {
  const { panel } = setup();
  panel.showRefused('202:1');
  const marker = panel.element.querySelector('.refused');
  expect(marker?.textContent).toBe('此段無法翻譯。');
  expect((marker as HTMLElement | null)?.dataset.id).toBe('202:1');
});

// FR-KEY-04, TR-38: the key prompt shows C-27.
test('TestCreatePanel_ShowKeyPrompt_Shown_KeyCopy', () => {
  const { panel } = setup();
  panel.showKeyPrompt();
  expect(panel.element.querySelector('.status')?.textContent).toBe('請先設定 API 金鑰。');
});

// FR-VIEW-01: a prior inline display of the original is restored.
test('TestCreatePanel_OriginalWithDisplay_Views_RestoresDisplay', () => {
  const original = document.createElement('div');
  original.style.display = 'flex';
  const panel = createPanel({ actions: recordingActions(), initialView: 'bilingual', original });
  panel.setView('translation');
  expect(original.style.display).toBe('none');
  panel.setView('bilingual');
  expect(original.style.display).toBe('flex');
});

// TR-41: the container takes the host's writing mode.
test('TestApplyWritingMode_VerticalHost_Copied_WritingMode', () => {
  const host = document.createElement('p');
  host.style.writingMode = 'vertical-rl';
  document.body.append(host);
  const container = document.createElement('div');
  applyWritingMode(host, container);
  expect(container.style.writingMode).toBe('vertical-rl');
});

// TR-41: the panel applies the host's writing mode to its translations.
test('TestCreatePanel_VerticalHost_Mounted_TranslationsInheritWritingMode', () => {
  const original = document.createElement('div');
  original.style.writingMode = 'vertical-rl';
  document.body.append(original);
  const panel = createPanel({ actions: recordingActions(), initialView: 'bilingual', original });
  const translations = panel.element.querySelector('.translations');
  expect((translations as HTMLElement | null)?.style.writingMode).toBe('vertical-rl');
});
