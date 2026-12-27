import { expect, test } from 'vitest';
import { buildFileName, MAX_FILE_NAME_LENGTH, sanitizeFileNamePart } from './file-name';

// FR-EXPORT-01, FR-CAT-07, TR-52: unsafe characters in a filename part become underscores.
test('TestSanitizeFileNamePart_UnsafeCharacters_Replaced_WithUnderscores', () => {
  expect(sanitizeFileNamePart('a/b c:1._-')).toBe('a_b_c_1._-');
});

const nameCases: Array<[string, string, string, string, string]> = [
  ['Episode', 'episode-kakuyomu-', '101-202', '.html', 'episode-kakuyomu-101-202.html'],
  ['Catalog', 'catalog-kakuyomu-', '101', '.json', 'catalog-kakuyomu-101.json'],
  ['Rescue', 'catalog-narou-', 'n1234ab', '-raw.json', 'catalog-narou-n1234ab-raw.json'],
  ['Unsafe', 'catalog-kakuyomu-', 'a/b c', '.json', 'catalog-kakuyomu-a_b_c.json'],
];

// FR-EXPORT-01, FR-CAT-07, TR-52: the shared filename helper keeps the prefix, sanitized body and suffix.
test.each(nameCases)('TestBuildFileName_%s_Read_Named', (_case, prefix, body, suffix, expected) => {
  expect(buildFileName(prefix, body, suffix)).toBe(expected);
});

// FR-EXPORT-01, FR-CAT-07: a long body is capped while the prefix and suffix stay intact.
test('TestBuildFileName_LongBody_Read_CappedWithSuffix', () => {
  const name = buildFileName('episode-kakuyomu-', '1'.repeat(200), '.html');
  expect(name).toHaveLength(MAX_FILE_NAME_LENGTH);
  expect(name.startsWith('episode-kakuyomu-')).toBe(true);
  expect(name.endsWith('.html')).toBe(true);
});
