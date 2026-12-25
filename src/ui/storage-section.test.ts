import { expect, test } from 'vitest';
import { formatBytes, storageRanges, usageText } from './storage-section';

const HOUR = 60 * 60 * 1000;

// FR-CACHE-03, UI-33; C-46–C-49, C-66–C-68: the ranges are 1 hour, 3 hours,
// 12 hours, 1 day, 3 days, 7 days and all.
test('TestStorageRanges_Now_Read_CutoffPerRange', () => {
  const now = 1_800_000_000_000;
  const ranges = storageRanges(now);
  expect(ranges[0]?.cutoffMs).toBe(now - HOUR);
  expect(ranges[1]?.cutoffMs).toBe(now - 3 * HOUR);
  expect(ranges[2]?.cutoffMs).toBe(now - 12 * HOUR);
  expect(ranges[3]?.cutoffMs).toBe(now - 24 * HOUR);
  expect(ranges[4]?.cutoffMs).toBe(now - 3 * 24 * HOUR);
  expect(ranges[5]?.cutoffMs).toBe(now - 7 * 24 * HOUR);
  expect(ranges[6]?.cutoffMs).toBeUndefined();
  expect(ranges.map((range) => range.label)).toEqual([
    '1 小時以前',
    '3 小時以前',
    '12 小時以前',
    '1 天以前',
    '3 天以前',
    '7 天以前',
    '全部',
  ]);
});

const byteCases: Array<[number, string]> = [
  [512, '512 B'],
  [1536, '1.5 KB'],
  [1048576, '1 MB'],
  [10485760, '10 MB'],
];

// FR-STOR-03, UI-33: a byte count reads in its largest binary unit.
test.each(byteCases)('TestFormatBytes_%i_Read_UnitText', (bytes, expected) => {
  expect(formatBytes(bytes)).toBe(expected);
});

const usageCases: Array<[number, number, string]> = [
  [0, 10485760, '0 B / 10 MB (0%)'],
  [512, 10485760, '512 B / 10 MB (0%)'],
  [1048576, 10485760, '1 MB / 10 MB (10%)'],
  [9437184, 10485760, '9 MB / 10 MB (90%)'],
  [10485760, 10485760, '10 MB / 10 MB (100%)'],
  [2, 3, '2 B / 3 B (67%)'],
  [5, 0, '5 B / 0 B (0%)'],
];

// FR-STOR-03, UI-33: the usage line joins the figures and their share, which reads across units.
test.each(usageCases)('TestUsageText_%iOf%i_Read_JoinedWithPercent', (used, allowed, expected) => {
  expect(usageText(used, allowed)).toBe(expected);
});
