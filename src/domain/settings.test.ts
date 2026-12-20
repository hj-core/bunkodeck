import { expect, test } from 'vitest';
import { DEFAULT_TRANSLATION_STYLE, resolveDefaultStyle, type Settings } from './settings';

const settings: Settings = {
  version: 2,
  view: 'bilingual',
  activeModel: null,
  defaultStyle: '預設風格',
};

const defaultCases: Array<[string, Settings | null, string | null]> = [
  ['Absent', null, DEFAULT_TRANSLATION_STYLE],
  ['NullField', { ...settings, defaultStyle: null }, null],
  ['Text', { ...settings, defaultStyle: '冷靜' }, '冷靜'],
];

// FR-CAT-06, TR-50: an absent record resolves to the shipped text, and a stored field is kept.
test.each(defaultCases)(
  'TestResolveDefaultStyle_%s_Read_ShippedOrDefault',
  (_case, record, expected) => {
    expect(resolveDefaultStyle(record)).toBe(expected);
  },
);
