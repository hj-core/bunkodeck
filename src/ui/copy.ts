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
  translationFailed: '翻譯失敗，請稍後再試。', // C-12
  invalidKey: 'API 金鑰無效。', // C-13
  requestLimit: '已達請求上限，請稍後再試。', // C-14
  progress: '翻譯進度 {done}/{total}', // C-17
  keyPrompt: '請先設定 API 金鑰。', // C-27
  refused: '此段無法翻譯。', // C-28
  refresh: '重新翻譯', // C-31
  keep: '保留', // C-35
  sourceChanged: '原文已更新', // C-36
} as const;

/** Fills a copy string's `{name}` placeholders; an unknown one is left as is. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (placeholder, name: string) => {
    const value = values[name];
    return value === undefined ? placeholder : String(value);
  });
}
