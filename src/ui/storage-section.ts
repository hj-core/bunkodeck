import type { StorageFailure } from '@/domain/storage';
import { copy, fill } from './copy';

/** One choice of the storage range select. */
export interface RangeOption {
  /** The cutoff in epoch milliseconds, or undefined for everything. */
  readonly cutoffMs?: number;
  readonly label: string;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** The range choices with their cutoff computed from now (FR-CACHE-03). */
export function storageRanges(now: number): RangeOption[] {
  return [
    { cutoffMs: now - HOUR_MS, label: copy.rangeHour },
    { cutoffMs: now - 3 * HOUR_MS, label: copy.rangeThreeHours },
    { cutoffMs: now - 12 * HOUR_MS, label: copy.rangeTwelveHours },
    { cutoffMs: now - DAY_MS, label: copy.rangeDay },
    { cutoffMs: now - 3 * DAY_MS, label: copy.rangeThreeDays },
    { cutoffMs: now - 7 * DAY_MS, label: copy.rangeWeek },
    { label: copy.rangeAll },
  ];
}

const UNITS = ['B', 'KB', 'MB', 'GB'] as const;

/** A byte count in its largest binary unit; the unit is data, not a label. */
export function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const text = unit === 0 ? String(Math.round(value)) : value.toFixed(1).replace(/\.0$/, '');
  return `${text} ${UNITS[unit] ?? 'B'}`;
}

/** The used share of the allowed bytes, as a whole percent. */
export function usagePercent(usedBytes: number, allowedBytes: number): number {
  return allowedBytes === 0 ? 0 : Math.round((usedBytes / allowedBytes) * 100);
}

/** The used and allowed bytes with their share; the figures are data, the heading is C-50. */
export function usageText(usedBytes: number, allowedBytes: number): string {
  return `${formatBytes(usedBytes)} / ${formatBytes(allowedBytes)} (${usagePercent(usedBytes, allowedBytes)}%)`;
}

/** The message of a storage failure; C-43 needs a detail, C-44 needs none. */
export function failureMessage(failure: StorageFailure): string {
  if (failure.code === 'corrupt') {
    return failure.detail === null
      ? copy.translationFailed
      : fill(copy.storageUnreadable, { record: failure.recordKey, detail: failure.detail });
  }
  if (failure.code === 'quota') {
    return fill(copy.storageFull, { record: failure.recordKey });
  }
  return copy.translationFailed;
}
