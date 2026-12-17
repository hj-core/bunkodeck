import { expect, test } from 'vitest';
import type { RunState } from '@/messaging/protocol';
import { hintOf, popupState, progressText, startLabel } from './popup-state';

const idle: RunState = {
  workId: '101',
  running: false,
  done: 1,
  total: 2,
  error: null,
  stale: false,
  view: 'bilingual',
  model: null,
  refused: [],
  keyPresent: true,
  catalogName: null,
};

// FR-SITE-01: no session answer means the unsupported state.
test('TestPopupState_NoRun_Read_Unsupported', () => {
  expect(popupState(null)).toEqual({ kind: 'unsupported' });
});

// TR-31: a run answer means the episode state.
test('TestPopupState_Run_Read_Episode', () => {
  expect(popupState(idle)).toEqual({ kind: 'episode', run: idle });
});

// TR-31: the start control reads Translate while idle and Stop while running.
test('TestStartLabel_Idle_Running_ReadsLabel', () => {
  expect(startLabel(false)).toBe('翻譯此章節');
  expect(startLabel(true)).toBe('停止翻譯');
});

// TR-45: the hint is the error, then the stale hint, then the key prompt.
test('TestHintOf_States_Read_OneHint', () => {
  expect(hintOf(idle)).toBeNull();
  expect(hintOf({ ...idle, keyPresent: false })).toBe('請先設定 API 金鑰。');
  expect(hintOf({ ...idle, stale: true })).toBe('原文已更新');
  expect(hintOf({ ...idle, stale: true, running: true })).toBeNull();
  expect(hintOf({ ...idle, stale: true, error: 'provider' })).toBe('翻譯失敗，請稍後再試。');
});

// FR-TRANS-04: progress fills the count.
test('TestProgressText_Count_Read_Filled', () => {
  expect(progressText(idle)).toBe('翻譯進度 1/2');
});
