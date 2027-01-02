import { expect, test } from 'vitest';
import type { Catalog, CatalogFileRead } from '@/domain/catalog';
import { parseCatalogFile, serializeCatalogFile } from './catalog-file';

const catalog: Catalog = {
  version: 3,
  site: 'kakuyomu',
  workId: '123',
  name: '作品',
  style: '風格',
  terms: [['勇者', '勇者']],
  notes: '備註',
  updatedAtMs: 1,
};

/** The current time the fallback uses. */
const now = 1000;

const file = JSON.parse(serializeCatalogFile(catalog)) as Record<string, unknown>;

/** A catalog with some fields replaced. */
function withCatalog(fields: Partial<Catalog>): Catalog {
  return { ...catalog, ...fields };
}

/** One file variant and the exact read it must yield. */
interface FileCase {
  name: string;
  text: string;
  expected: CatalogFileRead;
}

const cases: FileCase[] = [
  {
    name: 'Valid',
    text: serializeCatalogFile(catalog),
    expected: { kind: 'valid', catalog },
  },
  {
    name: 'UnknownKey',
    text: JSON.stringify({ ...file, extra: 1 }),
    expected: { kind: 'valid', catalog },
  },
  {
    name: 'StorageTimeKept',
    text: JSON.stringify({ ...file, updatedAtMs: 5 }),
    expected: { kind: 'valid', catalog: withCatalog({ updatedAtMs: 5 }) },
  },
  {
    name: 'MissingTime',
    text: JSON.stringify({ ...file, updatedAtMs: undefined }),
    expected: { kind: 'valid', catalog: withCatalog({ updatedAtMs: now }) },
  },
  {
    name: 'InvalidTime',
    text: JSON.stringify({ ...file, updatedAtMs: -1 }),
    expected: { kind: 'valid', catalog: withCatalog({ updatedAtMs: now }) },
  },
  {
    name: 'EmptyName',
    text: JSON.stringify({ ...file, name: '' }),
    expected: {
      kind: 'repair',
      catalog: withCatalog({ name: '' }),
      issues: ['name: blank'],
    },
  },
  {
    name: 'RepairWithInvalidTime',
    text: JSON.stringify({ ...file, name: '', updatedAtMs: -1 }),
    expected: {
      kind: 'repair',
      catalog: withCatalog({ name: '', updatedAtMs: now }),
      issues: ['name: blank'],
    },
  },
  {
    name: 'EmptyTermValue',
    text: JSON.stringify({ ...file, terms: [['a', '']] }),
    expected: {
      kind: 'repair',
      catalog: withCatalog({ terms: [['a', '']] }),
      issues: ['terms.0.1: blank'],
    },
  },
  {
    name: 'WhitespaceName',
    text: JSON.stringify({ ...file, name: '   ' }),
    expected: {
      kind: 'repair',
      catalog: withCatalog({ name: '   ' }),
      issues: ['name: blank'],
    },
  },
  {
    name: 'WhitespaceTermValue',
    text: JSON.stringify({ ...file, terms: [['   ', 'b']] }),
    expected: {
      kind: 'repair',
      catalog: withCatalog({ terms: [['   ', 'b']] }),
      issues: ['terms.0.0: blank'],
    },
  },
  {
    name: 'WhitespaceTermTarget',
    text: JSON.stringify({ ...file, terms: [['a', '   ']] }),
    expected: {
      kind: 'repair',
      catalog: withCatalog({ terms: [['a', '   ']] }),
      issues: ['terms.0.1: blank'],
    },
  },
  {
    name: 'WhitespaceStyle',
    text: JSON.stringify({ ...file, style: '   ' }),
    expected: {
      kind: 'repair',
      catalog: withCatalog({ style: '   ' }),
      issues: ['style: blank'],
    },
  },
  {
    name: 'WhitespaceNotes',
    text: JSON.stringify({ ...file, notes: '   ' }),
    expected: {
      kind: 'repair',
      catalog: withCatalog({ notes: '   ' }),
      issues: ['notes: blank'],
    },
  },
  {
    name: 'WrongTypedName',
    text: JSON.stringify({ ...file, name: 42 }),
    expected: {
      kind: 'repair',
      catalog: withCatalog({ name: '42' }),
      issues: ['name: invalid_type'],
    },
  },
  {
    name: 'WrongTypedTermValue',
    text: JSON.stringify({ ...file, terms: [['a', 42]] }),
    expected: {
      kind: 'repair',
      catalog: withCatalog({ terms: [['a', '42']] }),
      issues: ['terms.0.1: invalid_type'],
    },
  },
  {
    name: 'OldVersion',
    text: JSON.stringify({ ...file, version: 2 }),
    expected: { kind: 'unreadable', detail: 'version: invalid_value' },
  },
  {
    name: 'UnknownSite',
    text: JSON.stringify({ ...file, site: 'other' }),
    expected: { kind: 'unreadable', detail: 'site: invalid_value' },
  },
  {
    name: 'WorkIDSeparator',
    text: JSON.stringify({ ...file, workId: 'a:b' }),
    expected: { kind: 'unreadable', detail: 'workId: invalid_format' },
  },
  {
    name: 'EmptyWorkID',
    text: JSON.stringify({ ...file, workId: '' }),
    expected: { kind: 'unreadable', detail: 'workId: too_small; workId: invalid_format' },
  },
  {
    name: 'MissingTerms',
    text: JSON.stringify({ ...file, terms: undefined }),
    expected: { kind: 'unreadable', detail: 'terms: invalid_type' },
  },
  {
    name: 'TermNotPair',
    text: JSON.stringify({ ...file, terms: [['a', 'b', 'c']] }),
    expected: { kind: 'unreadable', detail: 'terms.0: too_big' },
  },
  {
    name: 'ContainerAsText',
    text: JSON.stringify({ ...file, name: {} }),
    expected: { kind: 'unreadable', detail: 'name: invalid_type' },
  },
  {
    name: 'ContainerInTerm',
    text: JSON.stringify({ ...file, terms: [['a', {}]] }),
    expected: { kind: 'unreadable', detail: 'terms.0.1: invalid_type' },
  },
  { name: 'NotJSON', text: '{', expected: { kind: 'unreadable', detail: 'file: invalid_json' } },
];

/** Normalizes issue and detail ordering, which is not part of the file result contract. */
function normalizeOutcome(outcome: CatalogFileRead): CatalogFileRead {
  if (outcome.kind === 'unreadable') {
    return { ...outcome, detail: outcome.detail.split('; ').sort().join('; ') };
  }
  if (outcome.kind === 'repair') {
    return { ...outcome, issues: [...outcome.issues].sort() };
  }
  return outcome;
}

// FR-CAT-10, FR-CAT-11, FR-CAT-16, TR-51, TR-85, TR-86: each file variant is classified as its expected outcome.
test.each(cases.map((item) => [item.name, item] as const))(
  'TestParseCatalogFile_%s_Parsed_Classified',
  (_case, item) => {
    expect(normalizeOutcome(parseCatalogFile(item.text, now))).toEqual(
      normalizeOutcome(item.expected),
    );
  },
);

// FR-CAT-07, TR-51: a stored catalog is written with its time and reads back unchanged.
test('TestSerializeCatalogFile_StoredCatalog_Written_RoundTrips', () => {
  const text = serializeCatalogFile(catalog);
  expect(text).toContain('updatedAtMs');
  expect(parseCatalogFile(text, now)).toEqual({ kind: 'valid', catalog });
});
