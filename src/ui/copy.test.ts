import { expect, test } from 'vitest';
import { copy, fill } from './copy';

const cases: Array<[string, string, string]> = [
  ['Translate', copy.translate, '翻譯此章節'],
  ['Stop', copy.stop, '停止翻譯'],
  ['Bilingual', copy.bilingual, '雙語'],
  ['TranslationOnly', copy.translationOnly, '僅譯文'],
  ['OriginalOnly', copy.originalOnly, '僅原文'],
  ['Settings', copy.settings, '設定'],
  ['APIKey', copy.apiKey, 'API 金鑰'],
  ['ClearTranslations', copy.clearTranslations, '清除翻譯'],
  ['TranslationFailed', copy.translationFailed, '翻譯失敗，請稍後再試。'],
  ['InvalidKey', copy.invalidKey, 'API 金鑰無效。'],
  ['RequestLimit', copy.requestLimit, '已達請求上限，請稍後再試。'],
  ['UnsupportedPage', copy.unsupportedPage, '不支援此頁面。'],
  ['Progress', copy.progress, '翻譯進度 {done}/{total}'],
  ['Save', copy.save, '儲存'],
  ['Cancel', copy.cancel, '取消'],
  ['Delete', copy.delete, '刪除'],
  ['Rename', copy.rename, '重新命名'],
  ['AddTerm', copy.addTerm, '新增詞彙'],
  ['Style', copy.style, '翻譯風格'],
  ['KeyPrompt', copy.keyPrompt, '請先設定 API 金鑰。'],
  ['Refused', copy.refused, '此段無法翻譯。'],
  ['Provider', copy.provider, '服務提供者'],
  ['Model', copy.model, '模型'],
  ['Refresh', copy.refresh, '重新翻譯'],
  ['Notes', copy.notes, '備註'],
  ['Catalog', copy.catalog, '譯文規則'],
  ['SourceChanged', copy.sourceChanged, '原文已更新'],
  ['MoveUp', copy.moveUp, '上移'],
  ['MoveDown', copy.moveDown, '下移'],
  ['CreateCatalog', copy.createCatalog, '建立譯文規則'],
  ['Edit', copy.edit, '編輯'],
  ['DefaultView', copy.defaultView, '預設顯示模式'],
  ['DefaultModel', copy.defaultModel, '預設模型'],
  ['StorageUnreadable', copy.storageUnreadable, '{record}無法讀取（{detail}），已略過。'],
  ['StorageFull', copy.storageFull, '儲存空間已滿，無法儲存{record}。'],
  ['CatalogDamaged', copy.catalogDamaged, '{record}已損毀（{detail}），請修正標示的內容後儲存。'],
  ['RangeHour', copy.rangeHour, '1 小時'],
  ['RangeDay', copy.rangeDay, '24 小時'],
  ['RangeWeek', copy.rangeWeek, '7 天'],
  ['RangeAll', copy.rangeAll, '全部'],
  ['Storage', copy.storage, '儲存空間'],
  ['DefaultStyle', copy.defaultStyle, '預設翻譯風格'],
  ['ResetDefaultStyle', copy.resetDefaultStyle, '重設為預設'],
  ['InheritDefaultStyle', copy.inheritDefaultStyle, '未設定時，將沿用預設翻譯風格。'],
];

// FR-UI-01: every shipped string is the PRD's exact text (PRD-001 §6).
test.each(cases)('TestCopy_%s_Read_IsPRDText', (_case, actual, expected) => {
  expect(actual).toBe(expected);
});

// C-17: a placeholder is filled with its value, and an unknown one is kept.
test('TestFill_Placeholders_Filled_KnownOnly', () => {
  expect(fill('翻譯進度 {done}/{total}', { done: 1, total: 2 })).toBe('翻譯進度 1/2');
  expect(fill('{unknown}', {})).toBe('{unknown}');
});
