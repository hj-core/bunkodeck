import { expect, test } from 'vitest';
import { touchesWatchedKey } from './session-context';

// TR-24: the session watches the catalog, the key hint and the episode record, never the full key.
test('TestTouchesWatchedKey_ChangedKeys_Checked_MatchesWatchedKey', () => {
  const keys = [
    'settings',
    'catalog:kakuyomu:101',
    'keyHint:opencode-go',
    'translation:kakuyomu:101:202',
  ];
  const cases: Array<[string, boolean]> = [
    ['keyHint:opencode-go', true],
    ['settings', true],
    ['catalog:kakuyomu:101', true],
    ['translation:kakuyomu:101:202', true],
    ['key:opencode-go', false],
  ];
  for (const [changed, expected] of cases) {
    expect(touchesWatchedKey(keys, [changed]), changed).toBe(expected);
  }
});
