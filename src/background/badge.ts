import type { BadgeState } from '@/messaging/protocol';

/** The badge text of one state (TR-45). */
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
