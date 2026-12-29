/** The providers the extension supports, in support order. */
export const PROVIDER_IDS = ['opencode-go', 'opencode-zen', 'gemini', 'vercel'] as const;

/** The providers the extension supports, in support order. */
export type ProviderId = (typeof PROVIDER_IDS)[number];

/** Whether a value is a supported provider ID. */
export function isProviderId(value: string): value is ProviderId {
  return (PROVIDER_IDS as readonly string[]).includes(value);
}

/** The API-key identities (FR-KEY-01). */
export const KEY_IDS = ['opencode', 'gemini', 'vercel'] as const;

/** One API-key identity (FR-KEY-01). */
export type KeyId = (typeof KEY_IDS)[number];

/** Whether a value is a supported key ID. */
export function isKeyId(value: string): value is KeyId {
  return (KEY_IDS as readonly string[]).includes(value);
}

/** The key identity a provider uses: the OpenCode entries share `opencode` (FR-KEY-06). */
export function keyIdOf(provider: ProviderId): KeyId {
  switch (provider) {
    case 'opencode-go':
    case 'opencode-zen':
      return 'opencode';
    case 'gemini':
      return 'gemini';
    case 'vercel':
      return 'vercel';
  }
}

/** The providers a key identity serves (FR-KEY-06). */
export function providerIdsOfKey(keyId: KeyId): readonly ProviderId[] {
  switch (keyId) {
    case 'opencode':
      return ['opencode-go', 'opencode-zen'];
    case 'gemini':
      return ['gemini'];
    case 'vercel':
      return ['vercel'];
  }
}

/** One provider's selected model. */
export interface ModelChoice {
  readonly provider: ProviderId;
  readonly model: string;
}

/** Whether 2 model choices name the same provider and model. */
export function matchesModelChoice(left: ModelChoice, right: ModelChoice): boolean {
  return left.provider === right.provider && left.model === right.model;
}

/** One message of a provider conversation. */
export interface ProviderMessage {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

/** One provider request: the model, the conversation and an optional abort signal. */
export interface ProviderRequest {
  readonly model: string;
  readonly messages: ProviderMessage[];
  readonly signal?: AbortSignal;
}

/** One translated paragraph. */
export interface TranslatedParagraph {
  readonly id: string;
  readonly text: string;
}

/** A provider reply carrying one entry per translated paragraph. */
export interface ProviderReply {
  readonly translations: TranslatedParagraph[];
}

/**
 * One provider adapter: it translates a conversation and lists the models it
 * offers.
 */
export interface Provider {
  translate(request: ProviderRequest): Promise<ProviderReply>;
  /** Lists the models this provider offers. */
  listModels(): Promise<string[]>;
}
