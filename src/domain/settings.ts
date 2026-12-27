import type { KeyId, ModelChoice, ProviderId } from './provider';
import { keyIdOf } from './provider';
import { isBlankText } from './text';

/** The schema version of the settings record. */
export const SETTINGS_RECORD_VERSION = 2 as const;

/** The type of the settings record's schema version. */
export type SettingsRecordVersion = typeof SETTINGS_RECORD_VERSION;

/** The views the user can switch between, in display order (FR-VIEW-01). */
export const VIEW_MODES = ['bilingual', 'translation', 'original'] as const;

/** One of the views (FR-VIEW-01). */
export type ViewMode = (typeof VIEW_MODES)[number];

/**
 * The extension-wide settings: the view mode, the active provider and model,
 * or null, and the default translation style.
 */
export interface Settings {
  readonly version: SettingsRecordVersion;
  readonly view: ViewMode;
  readonly activeModel: ModelChoice | null;
  /** The style a catalog with none inherits, or null (FR-CAT-09). */
  readonly defaultStyle: string | null;
}

// Settings record operations

/** Merges a change into the settings. */
export function mergeSettings(settings: Settings, patch: Partial<Settings>): Settings {
  return { ...settings, ...patch, version: SETTINGS_RECORD_VERSION };
}

/** The settings with this initial view (FR-VIEW-03). */
export function withInitialView(settings: Settings, view: Settings['view']): Settings {
  return mergeSettings(settings, { view });
}

/** The settings with this default model (FR-KEY-10, TR-61). */
export function withDefaultModel(
  settings: Settings,
  provider: ProviderId,
  model: string,
): Settings {
  return mergeSettings(settings, { activeModel: { provider, model } });
}

/** The settings with no default model (FR-KEY-10, TR-61). */
export function withoutDefaultModel(settings: Settings): Settings {
  return mergeSettings(settings, { activeModel: null });
}

/**
 * The settings without the default model of a deleted key's providers (FR-KEY-09, TR-37).
 * It returns a copy even when the key was not active.
 */
export function withoutModelOfDeletedKey(settings: Settings, deletedKey: KeyId): Settings {
  const activeModel =
    settings.activeModel !== null && keyIdOf(settings.activeModel.provider) === deletedKey
      ? null
      : settings.activeModel;
  return { ...settings, activeModel };
}

/**
 * The settings without an active model whose key has no saved key (FR-KEY-05, TR-62).
 * It returns a copy even when the model is backed or absent.
 */
export function withoutModelWithoutKey(
  settings: Settings,
  keyHints: Partial<Record<KeyId, KeyHint>>,
): Settings {
  const activeModel = settings.activeModel;
  const unbacked =
    activeModel !== null && keyHints[keyIdOf(activeModel.provider)]?.present !== true;
  return { ...settings, activeModel: unbacked ? null : activeModel };
}

/** The settings with the default style set, or cleared when the value is blank (FR-CAT-06). */
export function withDefaultStyle(settings: Settings, style: string | null): Settings {
  return mergeSettings(settings, { defaultStyle: isBlankText(style) ? null : style });
}

// The key hint

/** The schema version of the key-hint record. */
export const KEY_HINT_RECORD_VERSION = 1 as const;

/** The type of the key-hint record's schema version. */
export type KeyHintRecordVersion = typeof KEY_HINT_RECORD_VERSION;

/** The non-secret summary of a saved API key. */
export interface KeyHint {
  readonly version: KeyHintRecordVersion;
  readonly present: boolean;
  readonly last4: string;
}

/** The number of trailing key characters a hint keeps. */
export const KEY_HINT_SUFFIX_LENGTH = 4;

/** The shortest API key accepted, which the hint can show in full (TR-24, TR-68). */
export const API_KEY_MIN_LENGTH = 4;

/**
 * The hint of a key: the absent hint for null, otherwise present with its last
 * 4 characters, which is empty when the key is shorter.
 */
export function keyHintOf(key: string | null): KeyHint {
  if (key === null) {
    return { version: KEY_HINT_RECORD_VERSION, present: false, last4: '' };
  }
  return {
    version: KEY_HINT_RECORD_VERSION,
    present: true,
    last4: key.length >= KEY_HINT_SUFFIX_LENGTH ? key.slice(-KEY_HINT_SUFFIX_LENGTH) : '',
  };
}

/** Whether a hint has the record shape: exactly 4 characters when present, none when absent. */
export function isValidKeyHint(hint: KeyHint): boolean {
  return hint.present ? hint.last4.length === KEY_HINT_SUFFIX_LENGTH : hint.last4 === '';
}

// The port

// Storage identity

/** The storage key of the settings record. */
export const SETTINGS_KEY = 'settings';

/** Derives the storage key of one key identity's API key. */
export function apiKeyRecordKey(keyId: KeyId): string {
  return `key:${keyId}`;
}

/** Derives the storage key of one key identity's hint. */
export function keyHintRecordKey(keyId: KeyId): string {
  return `keyHint:${keyId}`;
}

/**
 * Reads and writes settings, writes and deletes API keys by key ID, and reads the key hint.
 * Only the service worker's storage implementation reads a full key; this port exposes the hint.
 * @throws A storage failure when the storage operation fails (TR-44).
 */
export interface SettingsStore {
  /** Returns the stored settings, or null when none are stored. */
  read(): Promise<Settings | null>;
  write(settings: Settings): Promise<void>;
  writeKey(keyId: KeyId, key: string): Promise<void>;
  deleteKey(keyId: KeyId): Promise<void>;
  readKeyHint(keyId: KeyId): Promise<KeyHint>;
  /** Derives the hint from the key record and writes it back, best effort; the worker only. */
  deriveKeyHint(keyId: KeyId): Promise<KeyHint>;
}

/** The settings read surface used outside the service worker; no key access (TR-24, TR-66). */
export type SettingsReader = Pick<SettingsStore, 'read'>;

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

/** The settings a missing record falls back to. */
export const DEFAULT_SETTINGS: Settings = {
  version: SETTINGS_RECORD_VERSION,
  view: 'bilingual',
  activeModel: null,
  defaultStyle: DEFAULT_TRANSLATION_STYLE,
};
