import type { ViewMode } from '@/domain/settings';
import { copy } from './copy';

/** The view switch entries, in display order: the mode and its copy (FR-VIEW-01). */
export const VIEW_OPTIONS: ReadonlyArray<readonly [ViewMode, string]> = [
  ['bilingual', copy.bilingual],
  ['translation', copy.translationOnly],
  ['original', copy.originalOnly],
];
