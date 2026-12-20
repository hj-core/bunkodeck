import { type ModelChoice, PROVIDER_IDS, type ProviderId } from '@/domain/provider';
import type { KeyHint } from '@/domain/settings';

/** Runs an action, keeping the caller's state when it fails. */
export async function attempted(run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch {
    // The caller keeps its state; there is no copy for a failed request.
  }
}

// API keys

/** The key to write: the draft without surrounding whitespace. */
export function keyToWrite(draft: string): string {
  return draft.trim();
}

/** Whether a key draft can be written: at least 4 characters after trimming (TR-06). */
export function isKeyValid(draft: string): boolean {
  return keyToWrite(draft).length >= 4;
}

/** The masked value shown for a saved key: dots and its last 4 characters (FR-KEY-02). */
export function maskedKey(hint: KeyHint | undefined): string {
  return hint?.present === true ? `${'•'.repeat(8)}${hint.last4}` : '';
}

// The model dropdown

/** One provider's models in the model dropdown. */
export interface ModelGroup {
  provider: ProviderId;
  models: string[];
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
  if (!(PROVIDER_IDS as readonly string[]).includes(provider)) {
    return null;
  }
  return { provider: provider as ProviderId, model: value.slice(index + 1) };
}

/** The model lists of the providers with a saved key and at least one model, in registry order (D-4). */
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

/** The merged groups, keeping the active model even when no saved key lists it (D-4). */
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
