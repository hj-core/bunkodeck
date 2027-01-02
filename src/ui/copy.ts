/**
 * The shipped copy of PRD-001 §6, by meaning. Each entry names its C ID; the
 * string is exact and is never retranslated or paraphrased.
 */
export const copy = {
  translate: '翻譯此章節', // C-01
  stop: '停止翻譯', // C-02
  bilingual: '雙語', // C-03
  translationOnly: '僅譯文', // C-04
  originalOnly: '僅原文', // C-05
  exportHtml: '匯出 HTML', // C-06
  exportMarkdown: '匯出 Markdown', // C-07
  settings: '設定', // C-08
  apiKey: 'API 金鑰', // C-09
  clearTranslations: '清除翻譯', // C-11
  translationFailed: '翻譯失敗，請稍後再試。', // C-12
  invalidKey: 'API 金鑰無效。', // C-13
  requestLimit: '已達請求上限，請稍後再試。', // C-14
  unsupportedPage: '不支援此頁面。', // C-15
  personalUse: '匯出內容僅供個人閱讀使用。', // C-16
  progress: '翻譯進度{done}/{total}', // C-17
  save: '儲存', // C-18
  cancel: '取消', // C-19
  delete: '刪除', // C-20
  addTerm: '新增詞彙', // C-22
  style: '翻譯風格', // C-24
  keyPrompt: '請先設定 API 金鑰。', // C-27
  refused: '此段無法翻譯。', // C-28
  provider: '服務提供者', // C-29
  model: '模型', // C-30
  refresh: '重新翻譯', // C-31
  notes: '備註', // C-32
  catalog: '譯文規則', // C-34
  sourceChanged: '原文已更新', // C-36
  moveUp: '上移', // C-37
  moveDown: '下移', // C-38
  createCatalog: '建立譯文規則', // C-39
  edit: '編輯', // C-40
  defaultView: '預設顯示模式', // C-41
  defaultModel: '預設模型', // C-42
  storageUnreadable: '{record}無法讀取（{detail}），已略過。', // C-43
  storageFull: '儲存空間已滿，無法儲存{record}。', // C-44
  catalogDamaged: '{record}已損毀（{detail}），請修正標示的內容後儲存。', // C-45
  rangeHour: '1 小時以前', // C-46
  rangeDay: '1 天以前', // C-47
  rangeWeek: '7 天以前', // C-48
  rangeAll: '全部', // C-49
  storage: '儲存空間', // C-50
  defaultStyle: '預設翻譯風格', // C-51
  resetDefaultStyle: '重設為預設', // C-52
  inheritDefaultStyle: '未設定時，將沿用預設翻譯風格。', // C-53
  exportCatalog: '匯出', // C-54
  importCatalog: '匯入', // C-55
  catalogFileUnreadable: '無法讀取譯文規則（{detail}）。', // C-56
  catalogFileDamaged: '譯文規則已損毀（{detail}），請修正標示的內容後儲存。', // C-57
  replace: '取代', // C-58
  catalogName: '名稱', // C-59
  sourceTerm: '原文', // C-60
  targetTerm: '譯文', // C-61
  unset: '未選擇', // C-62
  viewMode: '顯示模式', // C-63
  clearRange: '清除範圍', // C-64
  noCatalogs: '尚無譯文規則', // C-65
  deleteCatalogQuestion: '確定刪除譯文規則「{name}」？', // C-71
  deleteCatalogOnlyQuestion: '確定刪除這筆譯文規則？', // C-72
  deleteKeyQuestion: '確定刪除{provider}的 API 金鑰？', // C-73
  clearScopeQuestion: '確定清除所選範圍（{range}）的翻譯？', // C-74
  rangeThreeHours: '3 小時以前', // C-66
  rangeTwelveHours: '12 小時以前', // C-67
  rangeThreeDays: '3 天以前', // C-68
  termsHeader: '詞彙表', // C-69
  translation: '翻譯', // C-70
  actionHeader: '動作', // C-75
  notSet: '未設定', // C-76
  cannotAccess: '無法存取{resource}，請稍後再試。', // C-77
  modelList: '模型清單', // C-78
  refreshModels: '重新整理模型清單', // C-79
  prefaceHeading: '前書き', // C-80
  bodyHeading: '本文', // C-81
  afterwordHeading: '後書き', // C-82
} as const;

/** Whether a character is a Han/CJK character. */
function isCjkCharacter(character: string): boolean {
  return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(character);
}

/** Whether a character is an ASCII letter or digit. */
function isAsciiLetterOrDigit(character: string): boolean {
  return /[A-Za-z0-9]/.test(character);
}

/** Whether a placeholder value and adjacent literal need one boundary space (PRD-001 §6). */
function needsBoundarySpace(left: string, right: string): boolean {
  if (left === '' || right === '' || /\s/.test(left) || /\s/.test(right)) {
    return false;
  }
  return (
    (isCjkCharacter(left) && isAsciiLetterOrDigit(right)) ||
    (isAsciiLetterOrDigit(left) && isCjkCharacter(right))
  );
}

/**
 * Fills a copy string's `{name}` placeholders, adding the CJK/Latin boundary
 * space of PRD-001 §6; an unknown placeholder is left as is.
 */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(
    /\{(\w+)\}/g,
    (placeholder: string, name: string, offset: number, source: string): string => {
      const value = values[name];
      if (value === undefined) {
        return placeholder;
      }
      const text = String(value);
      if (text === '') {
        return '';
      }
      const characters = [...text];
      const before = [...source.slice(0, offset)].at(-1) ?? '';
      const after = [...source.slice(offset + placeholder.length)][0] ?? '';
      const prefix = needsBoundarySpace(before, characters[0] ?? '') ? ' ' : '';
      const suffix = needsBoundarySpace(characters[characters.length - 1] ?? '', after) ? ' ' : '';
      return `${prefix}${text}${suffix}`;
    },
  );
}
