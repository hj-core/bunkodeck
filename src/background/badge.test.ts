import { expect, test } from 'vitest';
import type { BadgeState } from '@/messaging/protocol';
import { badgeColor, badgeText, setBadge } from './badge';

const cases: Array<[string, BadgeState, string, string]> = [
  ['Idle', 'idle', '', '#2563eb'],
  ['Running', 'running', '...', '#2563eb'],
  ['Stale', 'stale', '!', '#b45309'],
];

// TR-45: each badge state has its text.
test.each(cases)('TestBadgeText_%s_Computed_MatchesExpected', (_case, state, text) => {
  expect(badgeText(state)).toBe(text);
});

// TR-45: each badge state has its colour.
test.each(cases)('TestBadgeColor_%s_Computed_MatchesExpected', (_case, state, _text, colour) => {
  expect(badgeColor(state)).toBe(colour);
});

// TR-45: a failing action call settles the badge setter without a rejection.
test('TestSetBadge_ActionRejects_Settles_NoRejection', async () => {
  const calls: string[] = [];
  const action = {
    setBadgeText: (details: { text: string }) => {
      calls.push(`text:${details.text}`);
      return Promise.reject(new Error('tab closed'));
    },
    setBadgeBackgroundColor: (details: { color: string }) => {
      calls.push(`color:${details.color}`);
      return Promise.reject(new Error('tab closed'));
    },
  };
  await expect(setBadge(action, 'stale', 1)).resolves.toBeUndefined();
  expect(calls).toEqual(['text:!', 'color:#b45309']);
});
