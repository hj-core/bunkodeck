import type { ModelChoice, ProviderId } from './provider';

/** The schema version of the settings record. */
export type SettingsRecordVersion = 2;

/** The schema version of the key-hint record. */
export type KeyHintRecordVersion = 1;

/**
 * The extension-wide settings: the active provider and model, or null, the
 * default translation style, and the view mode.
 */
export interface Settings {
  version: SettingsRecordVersion;
  view: 'bilingual' | 'translation' | 'original';
  activeModel: ModelChoice | null;
  /** The style a catalog with none inherits, or null (FR-CAT-06). */
  defaultStyle: string | null;
}

/** The non-secret summary of a saved API key. */
export interface KeyHint {
  version: KeyHintRecordVersion;
  present: boolean;
  last4: string;
}

/**
 * Reads and writes settings, writes and deletes API keys, and reads the key hint.
 * Only the service worker's storage implementation reads a full key; this port exposes the hint.
 * @throws {StorageError} when the storage operation fails.
 */
export interface SettingsStore {
  /** Returns the stored settings, or null when none are stored. */
  read(): Promise<Settings | null>;
  write(settings: Settings): Promise<void>;
  writeKey(provider: ProviderId, key: string): Promise<void>;
  deleteKey(provider: ProviderId): Promise<void>;
  readKeyHint(provider: ProviderId): Promise<KeyHint>;
  /** Derives the hint from the key record and writes it back, best effort; the worker only. */
  healKeyHint(provider: ProviderId): Promise<KeyHint>;
}

/**
 * The translation style shipped as the default: a catalog with no style
 * inherits it, and the reset control restores it (FR-CAT-06).
 */
export const DEFAULT_TRANSLATION_STYLE = [
  'Translate Japanese web novel prose into **natural, idiomatic Traditional Chinese (台灣繁體中文習慣)** suitable for light novel reading. Prioritize readability, pacing, and character voice over literal word-for-word mirroring.',
  '',
  '### 1. Natural Prose & Anti-Translation-ese (去除翻譯腔)',
  '- Avoid stiff passive constructions (`被……了`, `受到……`) when active voice reads more naturally in Chinese.',
  '- Cut awkward literal nominalizations (`……這件事`, `……這個人`, `作為……`, `進行……`, `有著……的……`).',
  '- Respect Japanese subject omission: do not force redundant pronouns (`我`, `他`, `她`, `他們`) into every sentence when context is already clear.',
  '- Break or merge overly long Japanese modifier chains (`A的B的C`) into smooth, rhythmic Chinese clauses.',
  '',
  '### 2. Traditional Chinese Localization (繁中用語習慣)',
  '- Use natural Traditional Chinese vocabulary (avoid Mainland China phrasing / 簡轉繁 leakage):',
  '  - Prefer `影片`/`影音` over `視頻`, `品質` over `質量`, `馬上`/`立刻` over `立馬`, `地下城`/`迷宮` over `副本`, `螢幕` over `屏幕`, `訊息` over `信息`.',
  '- Use standard Traditional Chinese punctuation: full-width quotes `「」` / `『』`, ellipsis `……`, em-dash `——`. Do not add extra spaces between Chinese and punctuation.',
  '',
  '### 3. Kanji False Friends (避免同形異義誤譯)',
  '- Never blindly copy Japanese kanji whose Chinese meaning differs:',
  '  - e.g. `勉強`→讀書/學習/用功, `手紙`→信件, `大丈夫`→沒問題/不要緊, `怪我`→受傷, `新聞`→報紙, `愛人`→情婦/情人, `真面目`→認真/正經, `迷惑`→困擾/添麻煩.',
  '',
  '### 4. Character Voice, Register & Wordplay',
  "- Preserve each speaker's personality and social distance inferred from pronouns (`俺`/`僕`/`私`/`わし`/`余`), honorifics (`〜さん`, `〜様`, `〜ちゃん`), and sentence-ending particles (`〜ですわ`, `〜だぜ`, `〜じゃ`, `〜っす`).",
  '- Keep dialogue punchy and natural to speak aloud; avoid flattening every character into identical neutral Mandarin.',
  '- When the input contains creative ruby notation like `強敵（とも）` or `切り札（ジョーカー）`, preserve the double meaning naturally in Traditional Chinese (e.g., `勁敵（摯友）` or `王牌（鬼牌）`) whenever helpful for the joke or emphasis.',
  '',
  '### 5. Onomatopoeia & Nuance (擬聲擬態詞)',
  '- Translate mimetic/state words (`ドキドキ`, `ニヤリ`, `ギラリ`, `スッと`, `ボロボロ`) by their visual/emotional effect (`心跳加速`, `勾起嘴角`, `目光一凜`, `輕巧地`, `破破爛爛`) rather than awkward phonetic transcriptions.',
  '- Keep pure sound effects natural and sparing inside action beats.',
].join('\n');

/**
 * The default style of the settings: the shipped text when no record is
 * stored, and the stored field otherwise (FR-CAT-06, TR-50).
 */
export function resolveDefaultStyle(settings: Settings | null): string | null {
  return settings === null ? DEFAULT_TRANSLATION_STYLE : settings.defaultStyle;
}
