import { expect, test } from 'vitest';
import { copy, fill } from './copy';

/** One shipped string and the PRD text it must be. */
interface CopyCase {
  name: string;
  actual: string;
  expected: string;
}

const cases: CopyCase[] = [
  { name: 'Translate', actual: copy.translate, expected: '翻譯此章節' },
  { name: 'Stop', actual: copy.stop, expected: '停止翻譯' },
  { name: 'Bilingual', actual: copy.bilingual, expected: '雙語' },
  { name: 'TranslationOnly', actual: copy.translationOnly, expected: '僅譯文' },
  { name: 'OriginalOnly', actual: copy.originalOnly, expected: '僅原文' },
  { name: 'ExportHTML', actual: copy.exportHtml, expected: '匯出 HTML' },
  { name: 'ExportMarkdown', actual: copy.exportMarkdown, expected: '匯出 Markdown' },
  { name: 'Settings', actual: copy.settings, expected: '設定' },
  { name: 'APIKey', actual: copy.apiKey, expected: 'API 金鑰' },
  { name: 'ClearTranslations', actual: copy.clearTranslations, expected: '清除翻譯' },
  { name: 'TranslationFailed', actual: copy.translationFailed, expected: '翻譯失敗，請稍後再試。' },
  { name: 'InvalidKey', actual: copy.invalidKey, expected: 'API 金鑰無效。' },
  { name: 'RequestLimit', actual: copy.requestLimit, expected: '已達請求上限，請稍後再試。' },
  { name: 'UnsupportedPage', actual: copy.unsupportedPage, expected: '不支援此頁面。' },
  { name: 'PersonalUse', actual: copy.personalUse, expected: '匯出內容僅供個人閱讀使用。' },
  { name: 'Progress', actual: copy.progress, expected: '翻譯進度{done}/{total}' },
  { name: 'Save', actual: copy.save, expected: '儲存' },
  { name: 'Cancel', actual: copy.cancel, expected: '取消' },
  { name: 'Delete', actual: copy.delete, expected: '刪除' },
  { name: 'AddTerm', actual: copy.addTerm, expected: '新增詞彙' },
  { name: 'Style', actual: copy.style, expected: '翻譯風格' },
  { name: 'KeyPrompt', actual: copy.keyPrompt, expected: '請先設定 API 金鑰。' },
  { name: 'Refused', actual: copy.refused, expected: '此段無法翻譯。' },
  { name: 'Provider', actual: copy.provider, expected: '服務提供者' },
  { name: 'Model', actual: copy.model, expected: '模型' },
  { name: 'Refresh', actual: copy.refresh, expected: '重新翻譯' },
  { name: 'Notes', actual: copy.notes, expected: '備註' },
  { name: 'Catalog', actual: copy.catalog, expected: '譯文規則' },
  { name: 'SourceChanged', actual: copy.sourceChanged, expected: '原文已更新' },
  { name: 'MoveUp', actual: copy.moveUp, expected: '上移' },
  { name: 'MoveDown', actual: copy.moveDown, expected: '下移' },
  { name: 'CreateCatalog', actual: copy.createCatalog, expected: '建立譯文規則' },
  { name: 'Edit', actual: copy.edit, expected: '編輯' },
  { name: 'DefaultView', actual: copy.defaultView, expected: '預設顯示模式' },
  { name: 'DefaultModel', actual: copy.defaultModel, expected: '預設模型' },
  {
    name: 'StorageUnreadable',
    actual: copy.storageUnreadable,
    expected: '{record}無法讀取（{detail}），已略過。',
  },
  { name: 'StorageFull', actual: copy.storageFull, expected: '儲存空間已滿，無法儲存{record}。' },
  {
    name: 'CatalogDamaged',
    actual: copy.catalogDamaged,
    expected: '{record}已損毀（{detail}），請修正標示的內容後儲存。',
  },
  { name: 'RangeHour', actual: copy.rangeHour, expected: '1 小時以前' },
  { name: 'RangeDay', actual: copy.rangeDay, expected: '1 天以前' },
  { name: 'RangeWeek', actual: copy.rangeWeek, expected: '7 天以前' },
  { name: 'RangeAll', actual: copy.rangeAll, expected: '全部' },
  { name: 'Storage', actual: copy.storage, expected: '儲存空間' },
  { name: 'DefaultStyle', actual: copy.defaultStyle, expected: '預設翻譯風格' },
  { name: 'ResetDefaultStyle', actual: copy.resetDefaultStyle, expected: '重設為預設' },
  {
    name: 'InheritDefaultStyle',
    actual: copy.inheritDefaultStyle,
    expected: '未設定時，將沿用預設翻譯風格。',
  },
  { name: 'ExportCatalog', actual: copy.exportCatalog, expected: '匯出' },
  { name: 'ImportCatalog', actual: copy.importCatalog, expected: '匯入' },
  {
    name: 'CatalogFileUnreadable',
    actual: copy.catalogFileUnreadable,
    expected: '無法讀取譯文規則（{detail}）。',
  },
  {
    name: 'CatalogFileDamaged',
    actual: copy.catalogFileDamaged,
    expected: '譯文規則已損毀（{detail}），請修正標示的內容後儲存。',
  },
  { name: 'Replace', actual: copy.replace, expected: '取代' },
  { name: 'CatalogName', actual: copy.catalogName, expected: '名稱' },
  { name: 'SourceTerm', actual: copy.sourceTerm, expected: '原文' },
  { name: 'TargetTerm', actual: copy.targetTerm, expected: '譯文' },
  { name: 'Unset', actual: copy.unset, expected: '未選擇' },
  { name: 'ViewMode', actual: copy.viewMode, expected: '顯示模式' },
  { name: 'ClearRange', actual: copy.clearRange, expected: '清除範圍' },
  { name: 'NoCatalogs', actual: copy.noCatalogs, expected: '尚無譯文規則' },
  {
    name: 'DeleteCatalogQuestion',
    actual: copy.deleteCatalogQuestion,
    expected: '確定刪除譯文規則「{name}」？',
  },
  {
    name: 'DeleteCatalogOnlyQuestion',
    actual: copy.deleteCatalogOnlyQuestion,
    expected: '確定刪除這筆譯文規則？',
  },
  {
    name: 'DeleteKeyQuestion',
    actual: copy.deleteKeyQuestion,
    expected: '確定刪除{provider}的 API 金鑰？',
  },
  {
    name: 'ClearScopeQuestion',
    actual: copy.clearScopeQuestion,
    expected: '確定清除所選範圍（{range}）的翻譯？',
  },
  {
    name: 'RangeThreeHours',
    actual: copy.rangeThreeHours,
    expected: '3 小時以前',
  },
  {
    name: 'RangeTwelveHours',
    actual: copy.rangeTwelveHours,
    expected: '12 小時以前',
  },
  {
    name: 'RangeThreeDays',
    actual: copy.rangeThreeDays,
    expected: '3 天以前',
  },
  { name: 'TermsHeader', actual: copy.termsHeader, expected: '詞彙表' },
  { name: 'Translation', actual: copy.translation, expected: '翻譯' },
  { name: 'ActionHeader', actual: copy.actionHeader, expected: '動作' },
  { name: 'NotSet', actual: copy.notSet, expected: '未設定' },
  { name: 'CannotAccess', actual: copy.cannotAccess, expected: '無法存取{resource}，請稍後再試。' },
  { name: 'ModelList', actual: copy.modelList, expected: '模型清單' },
  { name: 'RefreshModels', actual: copy.refreshModels, expected: '重新整理模型清單' },
  { name: 'PrefaceHeading', actual: copy.prefaceHeading, expected: '前書き' },
  { name: 'BodyHeading', actual: copy.bodyHeading, expected: '本文' },
  { name: 'AfterwordHeading', actual: copy.afterwordHeading, expected: '後書き' },
];

// FR-UI-01; C-01–C-09, C-11–C-20, C-22, C-24, C-27–C-32, C-34, C-36–C-82:
// every shipped string is the PRD's exact text (PRD-001 §6).
test.each(cases.map((item) => [item.name, item] as const))(
  'TestCopy_%s_Read_IsPRDText',
  (_case, item) => {
    expect(item.actual).toBe(item.expected);
  },
);

const fillCases: Array<[string, string, Record<string, string | number>, string]> = [
  ['Progress', '翻譯進度{done}/{total}', { done: 1, total: 2 }, '翻譯進度 1/2'],
  [
    'RecordBeforeCJK',
    '{record}無法讀取（{detail}），已略過。',
    { record: 'translation:kakuyomu:101:202', detail: 'version: invalid_value' },
    'translation:kakuyomu:101:202 無法讀取（version: invalid_value），已略過。',
  ],
  ['LatinBetweenCJK', '無法讀取{record}的內容', { record: 'settings' }, '無法讀取 settings 的內容'],
  ['DigitsBetweenCJK', '第{done}回', { done: 12 }, '第 12 回'],
  [
    'CJKProvider',
    '確定刪除{provider}的 API 金鑰？',
    { provider: '繁體' },
    '確定刪除繁體的 API 金鑰？',
  ],
  [
    'MixedProvider',
    '確定刪除{provider}的 API 金鑰？',
    { provider: 'OpenCode 繁體' },
    '確定刪除 OpenCode 繁體的 API 金鑰？',
  ],
  [
    'LatinProvider',
    '確定刪除{provider}的 API 金鑰？',
    { provider: 'opencode' },
    '確定刪除 opencode 的 API 金鑰？',
  ],
  ['CJKCJKBoundary', '前{value}後', { value: '繁體' }, '前繁體後'],
  [
    'PunctuationBoundary',
    '確定刪除譯文規則「{name}」？',
    { name: 'foo' },
    '確定刪除譯文規則「foo」？',
  ],
  ['ParenthesisBoundary', '（{value}）', { value: 'API' }, '（API）'],
  ['ExistingWhitespace', '進度 {done} 回', { done: 1 }, '進度 1 回'],
  ['NonBMPLiteralBefore', '𠀀{value}', { value: 'A' }, '𠀀 A'],
  ['NonBMPLiteralAfter', '{value}𠀀', { value: 'A' }, 'A 𠀀'],
  ['NonBMPPlaceholderValue', 'A{value}', { value: '𠀀' }, 'A 𠀀'],
  ['ValueImmutability', '值{value}值', { value: ' A 1 ' }, '值 A 1 值'],
  [
    'StorageFull',
    '儲存空間已滿，無法儲存{record}。',
    { record: 'settings' },
    '儲存空間已滿，無法儲存 settings。',
  ],
  [
    'CatalogDamaged',
    '{record}已損毀（{detail}），請修正標示的內容後儲存。',
    { record: 'catalog:kakuyomu:101', detail: 'name: blank' },
    'catalog:kakuyomu:101 已損毀（name: blank），請修正標示的內容後儲存。',
  ],
  [
    'CannotAccessLatinLabel',
    '無法存取{resource}，請稍後再試。',
    { resource: 'API 金鑰' },
    '無法存取 API 金鑰，請稍後再試。',
  ],
  [
    'CannotAccessCJKLabel',
    '無法存取{resource}，請稍後再試。',
    { resource: '模型清單' },
    '無法存取模型清單，請稍後再試。',
  ],
  ['UnknownPlaceholder', '{unknown}', {}, '{unknown}'],
];

// TDD-001 TR-55; PRD-001 §6; C-17, C-43, C-44, C-45, C-73, C-77:
// fill adds boundary spaces only between CJK and ASCII letter/digit boundaries.
test.each(fillCases)('TestFill_%s_Filled_BoundarySpaced', (_case, template, values, expected) => {
  expect(fill(template, values)).toBe(expected);
});
