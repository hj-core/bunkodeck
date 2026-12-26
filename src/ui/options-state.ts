import {
  isProviderId,
  type KeyId,
  keyIdOf,
  type ModelChoice,
  type ProviderId,
} from '@/domain/provider';
import {
  API_KEY_MIN_LENGTH,
  DEFAULT_SETTINGS,
  type KeyHint,
  type Settings,
} from '@/domain/settings';
import type { WorkerReply } from '@/messaging/protocol';
import { copy } from './copy';
import { type FailureCopyContext, failureCopy } from './failure-copy';

/** The copy context for page-level failures, with C-08 settings as the resource fallback (TR-90). */
const pageFailureCopyCtx: FailureCopyContext = {
  translationSection: false,
  fallbackResource: copy.settings,
};

/** The copy context for key-row failures, with C-09 API key as the resource fallback (TR-90). */
const keyFailureCopyCtx: FailureCopyContext = {
  translationSection: false,
  fallbackResource: copy.apiKey,
};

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
      : { kind: 'failed', message: failureCopy(reply.failure, pageFailureCopyCtx) };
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
  return reply.type === 'failure' ? failureCopy(reply.failure, keyFailureCopyCtx) : null;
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
