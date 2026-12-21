import { expect, test } from 'vitest';
import { VIEW_MODES } from '@/domain/settings';
import { VIEW_OPTIONS } from './view-options';

// FR-VIEW-01: the view switch lists every view once, in display order.
test('TestViewOptions_AllModes_Read_CompleteInOrder', () => {
  expect(VIEW_OPTIONS.map(([mode]) => mode)).toEqual([...VIEW_MODES]);
});
