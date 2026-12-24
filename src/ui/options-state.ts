import { isProviderId, type ModelChoice, type ProviderId } from '@/domain/provider';
import {
  API_KEY_MIN_LENGTH,
  DEFAULT_SETTINGS,
  type KeyHint,
  type Settings,
} from '@/domain/settings';
import { StorageError } from '@/domain/storage';
import type { WorkerReply } from '@/messaging/protocol';
import { copy } from './copy';
import { failureMessage } from './storage-section';

/** Runs an action and reports its failure message: its storage message, or C-12 (TR-44). */
export async function runReporting(
  run: () => Promise<void>,
  report: (message: string) => void,
): Promise<void> {
  try {
    await run();
  } catch (error) {
    report(error instanceof StorageError ? failureMessage(error.failure) : copy.translationFailed);
  }
}

/** What a settings read yields: the stored settings, a corrupt record, or another failure. */
export type SettingsOutcome =
  | { readonly kind: 'stored'; readonly settings: Settings }
  | { readonly kind: 'corrupt' }
  | { readonly kind: 'failed'; readonly message: string };

/**
 * Reads a settings reply into its outcome (TR-44): a corrupt record falls back
 * to the defaults, another storage failure is reported, and a missing record
 * reads as the defaults.
 */
export function settingsOutcome(reply: WorkerReply): SettingsOutcome {
  if (reply.type === 'storageError') {
    return reply.failure.code === 'corrupt'
      ? { kind: 'corrupt' }
      : { kind: 'failed', message: failureMessage(reply.failure) };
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

/** Whether a key draft can be written: at least the minimum length (TR-24). */
export function isKeyDraftValid(draft: string): boolean {
  return trimmedKey(draft).length >= API_KEY_MIN_LENGTH;
}

/** The masked value shown for a saved key: dots and its last 4 characters (FR-KEY-02). */
export function maskedKeyHint(hint: KeyHint | undefined): string {
  return hint?.present === true ? `${'•'.repeat(8)}${hint.last4}` : '';
}

/** Maps a key delete reply to the key section's failure message, or null when it succeeded (TR-44). */
export function keyDeleteOutcome(reply: WorkerReply): string | null {
  return reply.type === 'storageError' ? failureMessage(reply.failure) : null;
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

/** The model lists of the providers with a saved key and at least one model, in registry order (TR-21). */
export function mergedModels(
  providers: ProviderId[],
  hints: Partial<Record<ProviderId, KeyHint>>,
  lists: Partial<Record<ProviderId, string[]>>,
): ModelGroup[] {
  return providers.flatMap((provider) => {
    const models = lists[provider] ?? [];
    return hints[provider]?.present === true && models.length > 0 ? [{ provider, models }] : [];
  });
}

/** The merged groups, keeping the active model even when no saved key lists it (TR-21). */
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
