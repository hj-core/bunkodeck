import type { BadgeState } from '@/messaging/protocol';

/** The badge text of one state (TR-45, UI-35). */
export function badgeText(state: BadgeState): string {
  switch (state) {
    case 'idle':
      return '';
    case 'running':
      return '...';
    case 'stale':
      return '!';
  }
}

/** The badge colour of one state (TR-45). */
export function badgeColor(state: BadgeState): string {
  return state === 'stale' ? '#b45309' : '#2563eb';
}

/** The action calls the badge setter needs (TR-45). */
export interface BadgeAction {
  setBadgeText(details: { text: string; tabId?: number }): Promise<unknown>;
  setBadgeBackgroundColor(details: { color: string; tabId?: number }): Promise<unknown>;
}

/**
 * Sets both parts of one tab's badge and settles even when the action API
 * fails, since the badge is cosmetic and a closed tab must not reject a run
 * (TR-45).
 */
export async function setBadge(
  action: BadgeAction,
  state: BadgeState,
  tabId?: number,
): Promise<void> {
  await Promise.all([
    action.setBadgeText({ text: badgeText(state), tabId }),
    action.setBadgeBackgroundColor({ color: badgeColor(state), tabId }),
  ]).catch(() => undefined);
}
