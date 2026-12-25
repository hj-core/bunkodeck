import { expect, test } from 'vitest';
import type { BadgeState } from '@/messaging/protocol';
import { badgeText, setBadge } from './badge';

const cases: Array<[string, BadgeState, string]> = [
  ['Idle', 'idle', ''],
  ['Running', 'running', '...'],
  ['Stale', 'stale', '!'],
];

// UI-35: each badge state has its glyph.
test.each(cases)('TestBadgeText_%s_Computed_MatchesExpected', (_case, state, text) => {
  expect(badgeText(state)).toBe(text);
});

// TR-45: a failing action call settles the badge setter without a rejection or a lost tab target.
test('TestSetBadge_ActionRejects_Settles_NoRejection', async () => {
  const texts: Array<{ text: string; tabId?: number }> = [];
  const colors: Array<{ color: string; tabId?: number }> = [];
  const action = {
    setBadgeText: (details: { text: string; tabId?: number }) => {
      texts.push(details);
      return Promise.reject(new Error('tab closed'));
    },
    setBadgeBackgroundColor: (details: { color: string; tabId?: number }) => {
      colors.push(details);
      return Promise.reject(new Error('tab closed'));
    },
  };
  await expect(setBadge(action, 'stale', 1)).resolves.toBeUndefined();
  expect(texts).toEqual([{ text: '!', tabId: 1 }]);
  expect(colors).toHaveLength(1);
  expect(colors[0]?.tabId).toBe(1);
  expect(colors[0]?.color).not.toBe('');
});
