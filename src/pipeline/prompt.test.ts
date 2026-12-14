import { expect, test } from 'vitest';
import type { Catalog, TermPair } from '@/domain/types';
import { serializeCatalog } from './prompt';

/** Builds a catalog with the defaults of an empty one. */
function catalog(overrides: Partial<Catalog> = {}): Catalog {
  return {
    version: 1,
    workId: '101',
    name: 'テスト作品',
    style: null,
    terms: [],
    notes: [],
    updatedAtMs: 0,
    ...overrides,
  };
}

const pairCases: Array<[string, TermPair, boolean]> = [
  ['EnabledPair', { source: '魔法', target: '魔術', enabled: true }, true],
  ['DisabledPair', { source: '魔法', target: '魔術', enabled: false }, false],
];

// TR-14: an enabled pair is included and a disabled one is not. The function takes no
// episode, so no enabled pair can be filtered by occurrence.
test.each(pairCases)(
  'TestSerializeCatalog_%s_Serialized_IncludedAsExpected',
  (_case, term, expected) => {
    expect(serializeCatalog(catalog({ terms: [term] })).includes(term.source)).toBe(expected);
  },
);

const catalogCases: Array<[string, Partial<Catalog>, string]> = [
  [
    'FullCatalog',
    {
      style: '丁寧な文体',
      terms: [
        { source: '魔法', target: '魔術', enabled: true },
        { source: '剣', target: '劍', enabled: false },
        { source: '勇者', target: '勇者', enabled: true },
      ],
      notes: ['主人公は一人称', '関西弁'],
    },
    [
      '## Translation rules',
      '### Style\n丁寧な文体',
      '### Terms\n魔法 → 魔術\n勇者 → 勇者',
      '### Notes\n主人公は一人称\n関西弁',
    ].join('\n\n'),
  ],
  [
    'TermsOnly',
    { terms: [{ source: '魔法', target: '魔術', enabled: true }] },
    ['## Translation rules', '### Terms\n魔法 → 魔術'].join('\n\n'),
  ],
  ['EmptyCatalog', {}, ''],
];

// TR-15: the style, the enabled pairs and the notes are serialized in their stored order.
test.each(catalogCases)(
  'TestSerializeCatalog_%s_Serialized_MatchesExpected',
  (_case, overrides, expected) => {
    expect(serializeCatalog(catalog(overrides))).toBe(expected);
  },
);
