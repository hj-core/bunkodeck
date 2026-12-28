import type { Failure } from '@/domain/failure';
import {
  isProviderId,
  type KeyId,
  keyIdOf,
  type ModelChoice,
  type ProviderId,
  providerIdsOfKey,
} from '@/domain/provider';
import {
  API_KEY_MIN_LENGTH,
  DEFAULT_SETTINGS,
  type KeyHint,
  type Settings,
} from '@/domain/settings';
import type { WorkerReply } from '@/messaging/protocol';
import { copy } from './copy';
import { failureCopy } from './failure-copy';

/** What a settings read yields: the stored settings, a corrupt record, or another failure. */
export type SettingsOutcome =
  | { readonly kind: 'stored'; readonly settings: Settings }
  | { readonly kind: 'corrupt' }
  | { readonly kind: 'failed'; readonly message: string };

/**
 * Reads a settings reply into its outcome (TR-44, TR-84): a corrupt record falls back
 * to the defaults, another storage failure is reported, and a missing record
 * reads as the defaults.
 */
export function settingsOutcome(reply: WorkerReply): SettingsOutcome {
  if (reply.type === 'failure') {
    return reply.failure.cause.source === 'storage' && reply.failure.cause.code === 'corrupt'
      ? { kind: 'corrupt' }
      : { kind: 'failed', message: failureCopy(reply.failure) };
  }
  return {
    kind: 'stored',
    settings: (reply.type === 'settings' ? reply.settings : null) ?? DEFAULT_SETTINGS,
  };
}

// API keys

/** The key to write: the draft without surrounding whitespace. */
export function trimmedKey(draft: string): string {
  return draft.trim();
}

/** Whether a key draft can be written: at least the minimum length (TR-68, TR-80). */
export function isKeyDraftValid(draft: string): boolean {
  return trimmedKey(draft).length >= API_KEY_MIN_LENGTH;
}

/** The masked value shown for a saved key: dots and its last 4 characters (FR-KEY-02, UI-36). */
export function maskedKeyHint(hint: KeyHint | undefined): string {
  return hint?.present === true ? `${'•'.repeat(8)}${hint.last4}` : '';
}

/** The key row's hint text: the masked hint, or C-76 when no key is set (FR-KEY-01, FR-KEY-02, UI-11, UI-36). */
export function keyHintText(hint: KeyHint | undefined): string {
  return maskedKeyHint(hint) || copy.notSet;
}

/** Maps a key delete reply to the key section's failure message, or null when it succeeded (TR-44, TR-84, TR-90). */
export function keyDeleteOutcome(reply: WorkerReply): string | null {
  return reply.type === 'failure' ? failureCopy(reply.failure) : null;
}

// Model-list errors

/** Per-provider retained model-list failures (TR-64, TR-79). */
export type ModelListFailureMap = Partial<Record<ProviderId, Failure>>;

/** One provider's model-list read result for the retained-error update. */
export interface ModelListReadResult {
  readonly provider: ProviderId;
  readonly failure: Failure | null;
}

/** The priority rank of one model-list failure; rank 1 is the key error handled by the caller (TR-79, Reply D-5). */
function modelListFailureRank(failure: Failure): number {
  switch (`${failure.cause.source}:${failure.cause.code}`) {
    case 'provider:invalid-key':
      return 2;
    case 'storage:corrupt':
      return 3;
    case 'storage:quota':
      return 4;
    case 'provider:rate-limit':
      return 5;
    default:
      return 6;
  }
}

/** The next retained per-provider list failures after one read (TR-64, TR-79). */
export function nextModelListErrors(
  previous: ModelListFailureMap,
  keyedProviders: readonly ProviderId[],
  results: readonly ModelListReadResult[],
): ModelListFailureMap {
  const next: ModelListFailureMap = {};
  for (const provider of keyedProviders) {
    const result = results.find((entry) => entry.provider === provider);
    if (result === undefined) {
      const retained = previous[provider];
      if (retained !== undefined) {
        next[provider] = retained;
      }
    } else if (result.failure !== null) {
      next[provider] = result.failure;
    }
  }
  return next;
}

/** The single key-row alert for one key identity, or null (TR-64, TR-79, UI-14, UI-25). */
export function modelListRowError(
  keyId: KeyId,
  keyError: string | undefined,
  listErrors: ModelListFailureMap,
): string | null {
  if (keyError !== undefined) {
    return keyError;
  }
  let best: Failure | null = null;
  let bestRank = Number.POSITIVE_INFINITY;
  for (const provider of providerIdsOfKey(keyId)) {
    const failure = listErrors[provider];
    if (failure === undefined) {
      continue;
    }
    const rank = modelListFailureRank(failure);
    if (rank < bestRank) {
      best = failure;
      bestRank = rank;
    }
  }
  return best === null ? null : failureCopy(best);
}

// The model dropdown

/** One provider's models in the model dropdown. */
export interface ModelGroup {
  readonly provider: ProviderId;
  readonly models: string[];
}

/** A model option's value: the provider and the model joined by a slash. */
export function modelKey(choice: ModelChoice): string {
  return `${choice.provider}/${choice.model}`;
}

/** The model of an option value, or null when it is empty or malformed. */
export function parseModelKey(value: string): ModelChoice | null {
  const index = value.indexOf('/');
  if (index <= 0 || index === value.length - 1) {
    return null;
  }
  const provider = value.slice(0, index);
  if (!isProviderId(provider)) {
    return null;
  }
  return { provider, model: value.slice(index + 1) };
}

/** The derived provider display of the default model: the selected provider ID, or C-62 when unset (UI-24). */
export function defaultProviderLabel(active: ModelChoice | null): string {
  return active === null ? copy.unset : active.provider;
}

/** The model lists of the providers with a saved key and at least one model (FR-KEY-05, FR-KEY-06). */
export function mergedModels(
  providers: ProviderId[],
  hints: Partial<Record<KeyId, KeyHint>>,
  lists: Partial<Record<ProviderId, string[]>>,
): ModelGroup[] {
  return providers.flatMap((provider) => {
    const models = lists[provider] ?? [];
    return hints[keyIdOf(provider)]?.present === true && models.length > 0
      ? [{ provider, models }]
      : [];
  });
}

/** The merged groups, keeping the active model even when no saved key lists it (TDD-001 §10). */
export function modelOptions(groups: ModelGroup[], active: ModelChoice | null): ModelGroup[] {
  if (
    active === null ||
    groups.some(
      (group) => group.provider === active.provider && group.models.includes(active.model),
    )
  ) {
    return groups;
  }
  if (!groups.some((group) => group.provider === active.provider)) {
    return [...groups, { provider: active.provider, models: [active.model] }];
  }
  return groups.map((group) =>
    group.provider === active.provider
      ? { ...group, models: [active.model, ...group.models] }
      : group,
  );
}
