import type { TranslatedParagraph } from './translation';

/** The providers the extension supports, in support order. */
export const PROVIDER_IDS = ['opencode-go', 'opencode-zen', 'gemini'] as const;

/** The providers the extension supports, in support order. */
export type ProviderId = (typeof PROVIDER_IDS)[number];

/** Whether a value is a supported provider ID. */
export function isProviderId(value: string): value is ProviderId {
  return (PROVIDER_IDS as readonly string[]).includes(value);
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
