import { expect, test } from 'vitest';
import type { Catalog, TermPair } from '@/domain/catalog';
import type { ProviderMessage, ProviderReply } from '@/domain/provider';
import type { ParagraphSection } from '@/domain/site';
import type { EpisodeTitle, Paragraph } from '@/domain/translation';
import { buildPrefix, buildPrompt, followUpMissing, serializeCatalog } from './prompt';

/** Builds a catalog with the defaults of an empty one. */
function catalog(overrides: Partial<Catalog> = {}): Catalog {
  return {
    version: 3,
    site: 'kakuyomu',
    workId: '101',
    name: 'テスト作品',
    style: null,
    terms: [],
    notes: null,
    updatedAtMs: 0,
    ...overrides,
  };
}

/** Builds a body paragraph item of plain text. */
function textItem(id: string, text: string): Paragraph {
  return { id, section: 'body', text };
}

/** Builds a section paragraph item of plain text. */
function sectionItem(id: string, section: ParagraphSection, text: string): Paragraph {
  return { id, section, text };
}

/** Builds the title item. */
function titleItem(text: string): EpisodeTitle {
  return { id: '202:title', section: 'title', text };
}

const catalogFixture = catalog({
  style: '丁寧な文体',
  terms: [['魔法', '魔術']],
  notes: '主人公は一人称',
});

const contextNote = [
  '## Context',
  'The paragraphs below come before the batch and are already handled. Do not',
  'translate them and do not return them.',
].join('\n');

// FR-CAT-02, TR-14, TR-15: every term pair is included in stored order.
test('TestSerializeCatalog_Terms_Serialized_IncludesEveryPair', () => {
  const terms: TermPair[] = [
    ['魔法', '魔術'],
    ['剣', '劍'],
  ];
  const serialized = serializeCatalog(catalog({ terms }));
  for (const [source, target] of terms) {
    expect(serialized).toContain(source);
    expect(serialized).toContain(target);
  }
  expect(serialized.indexOf('魔法')).toBeLessThan(serialized.indexOf('剣'));
});

const catalogCases: Array<[string, Partial<Catalog>, string[]]> = [
  [
    'FullCatalog',
    {
      style: '丁寧な文体',
      terms: [
        ['魔法', '魔術'],
        ['剣', '劍'],
        ['勇者', '勇者'],
      ],
      notes: '主人公は一人称\n関西弁',
    },
    ['丁寧な文体', '魔法', '魔術', '剣', '劍', '勇者', '主人公は一人称', '関西弁'],
  ],
  ['TermsOnly', { terms: [['魔法', '魔術']] }, ['魔法', '魔術']],
];

// FR-CAT-12, FR-CAT-13, FR-CAT-14, FR-CAT-02, TR-15: the style, the pairs and the notes text are serialized in order.
test.each(catalogCases)(
  'TestSerializeCatalog_%s_Serialized_OrdersIncludedParts',
  (_case, overrides, orderedParts) => {
    const serialized = serializeCatalog(catalog(overrides));
    const positions = orderedParts.map((part) => serialized.indexOf(part));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((left, right) => left - right));
  },
);

const emptyPartCases: Array<[string, Partial<Catalog>, Partial<Catalog>]> = [
  ['BlankStyleAndNotes', { style: '   ', notes: ' \n ' }, {}],
  [
    'BlankStyleAndNotesWithTerms',
    { style: '   ', notes: ' \n ', terms: [['魔法', '魔術']] },
    { terms: [['魔法', '魔術']] },
  ],
  ['EmptyCatalog', {}, {}],
];

// TR-15: blank style and notes are omitted like absent ones.
test.each(emptyPartCases)(
  'TestSerializeCatalog_%s_Serialized_SameAsOmittedParts',
  (_case, overrides, omitted) => {
    expect(serializeCatalog(catalog(overrides))).toBe(serializeCatalog(catalog(omitted)));
  },
);

// TR-14: the serialized catalog is part of the stable prefix.
test('TestBuildPrefix_Catalog_Returned_ContainsSerializedCatalog', () => {
  expect(buildPrefix(catalogFixture)).toContain(serializeCatalog(catalogFixture));
});

const instructionCases: Array<[string, string]> = [
  ['Divider', 'repeat it unchanged'],
  ['RubyDoubleMeaning', 'keep both senses'],
  ['RubyDoubleMeaningExample', '強敵（とも） → 勁敵（好友）'],
  ['RubyPhoneticGloss', 'translate the base once and omit the parenthesized'],
  ['RubyPhoneticGlossExample', '東京（とうきょう） → 東京'],
];

// TR-106, TR-109, FR-TRANS-02, FR-TRANS-03, FR-TRANS-14: the prefix carries the divider rule
// and the two-sense ruby rule.
test.each(instructionCases)('TestBuildPrefix_%sInstruction_Returned_Present', (_case, fragment) => {
  expect(buildPrefix(catalogFixture)).toContain(fragment);
});

// TR-14: the prefix is byte-identical across batches, and only the suffix varies.
test('TestBuildPrompt_DifferentBatches_Prompted_ShareExactPrefixWithDifferentSuffixes', () => {
  const prefix = buildPrefix(catalogFixture);
  const first = buildPrompt({
    catalog: catalogFixture,
    context: [],
    items: [textItem('900:body:0', '一つ目。')],
  });
  const second = buildPrompt({
    catalog: catalogFixture,
    context: [textItem('900:body:0', '一つ目。')],
    items: [textItem('900:body:1', '二つ目。')],
  });
  expect(first.startsWith(prefix)).toBe(true);
  expect(second.startsWith(prefix)).toBe(true);
  expect(first.slice(prefix.length)).not.toBe(second.slice(prefix.length));
});

const renderCases: Array<[string, string]> = [
  ['Ruby', '強敵（とも）'],
  ['Mixed', '前剣（つるぎ）後'],
];

// TR-12: the prompt sends each shaped item's rendered text after its ID.
test.each(renderCases)('TestBuildPrompt_%sText_Prompted_Rendered', (_case, expected) => {
  const prompt = buildPrompt({
    catalog: catalogFixture,
    context: [],
    items: [{ id: '900:body:0', section: 'body', text: expected }],
  });
  expect(prompt).toBe(
    [buildPrefix(catalogFixture), `## Items to translate\n[900:body:0] ${expected}`].join('\n\n'),
  );
});

// TR-14, TR-110: an empty source item renders as its ID with no text after it.
test('TestBuildPrompt_EmptyItem_Prompted_RendersIDWithoutText', () => {
  const prompt = buildPrompt({
    catalog: catalogFixture,
    context: [],
    items: [{ id: '900:body:0', section: 'body', text: '' }],
  });
  expect(prompt).toBe(
    [buildPrefix(catalogFixture), '## Items to translate\n[900:body:0]'].join('\n\n'),
  );
});

// TR-14, TR-108: the prompt names translation items and keeps the item ID format.
test('TestBuildPrompt_ItemHeading_Prompted_NamesItems', () => {
  const prompt = buildPrompt({
    catalog: catalogFixture,
    context: [textItem('900:body:0', '前の段落。')],
    items: [
      { id: '202:title', section: 'title', text: '第一話' },
      textItem('900:body:1', '次の段落。'),
    ],
  });
  expect(prompt).toBe(
    [
      buildPrefix(catalogFixture),
      `${contextNote}\n\n前の段落。`,
      '## Items to translate\n[202:title] 第一話\n[900:body:1] 次の段落。',
    ].join('\n\n'),
  );
});

// TR-57: the context is rendered before the batch and its IDs are not returned.
test('TestBuildPrompt_WithContext_Prompted_ContextBeforeBatchWithoutItsID', () => {
  const prompt = buildPrompt({
    catalog: catalogFixture,
    context: [textItem('900:body:0', '前の段落。')],
    items: [textItem('900:body:1', '次の段落。')],
  });
  expect(prompt).toBe(
    [
      buildPrefix(catalogFixture),
      `${contextNote}\n\n前の段落。`,
      '## Items to translate\n[900:body:1] 次の段落。',
    ].join('\n\n'),
  );
});

// FR-TRANS-05, TR-17: a follow-up keeps the earlier messages and adds only the reply and the missing IDs.
test('TestFollowUpMissing_Conversation_Appended_KeepsEarlierMessagesAndAddsMissingIDs', () => {
  const messages: ProviderMessage[] = [
    { role: 'user', content: '最初の依頼。' },
    { role: 'assistant', content: '{"translations":[]}' },
  ];
  const reply: ProviderReply = { translations: [{ id: '900:body:0', text: '訳文' }] };
  const next = followUpMissing(messages, reply, ['900:body:1', '900:body:2']);
  expect(next.slice(0, messages.length)).toEqual(messages);
  expect(messages).toHaveLength(2);
  expect(next).toHaveLength(messages.length + 2);
  expect(next.at(-2)?.role).toBe('assistant');
  expect(JSON.parse(next.at(-2)?.content ?? '')).toEqual(reply);
  expect(next.at(-1)).toMatchObject({ role: 'user' });
  expect(next.at(-1)?.content).toBe(
    'These item IDs are missing from your reply: 900:body:1, 900:body:2. Translate only them and return the same JSON shape.',
  );
});

// TR-109: the item rules describe sectioned ID prefixes and rule relevance, and the examples use sectioned IDs.
test('TestBuildPrefix_SectionRelevance_Returned_DescribesIDPrefixesAndRules', () => {
  const prefix = buildPrefix(catalogFixture);
  expect(prefix).toContain('Item IDs follow the episode structure');
  expect(prefix).toContain('<episodeId>:title');
  expect(prefix).toContain('<episodeId>:preface:<index>');
  expect(prefix).toContain('<episodeId>:body:<index>');
  expect(prefix).toContain('<episodeId>:afterword:<index>');
  expect(prefix).toContain('The items to translate are a sequential extraction of the episode in');
  expect(prefix).toContain('they may cover part or all of the episode');
  expect(prefix).toContain('Always apply the translation rules to the title and body');
  expect(prefix).toContain('preface and afterword when relevant');
  expect(prefix).toContain('[12:body:0] 太郎は静かに扉を開けた。');
  expect(prefix).not.toMatch(/\[12:\d+\]/);
});

// TR-14, TR-108: the suffix keeps context as plain paragraphs and items as one flat ordered list with the title first.
test('TestBuildPrompt_SectionItems_Prompted_KeepsFlatItemsWithTitleFirst', () => {
  const prompt = buildPrompt({
    catalog: catalogFixture,
    context: [sectionItem('900:body:0', 'body', '前の段落。')],
    items: [
      titleItem('第一話'),
      sectionItem('900:preface:0', 'preface', '前書き。'),
      sectionItem('900:body:1', 'body', '本文。'),
      sectionItem('900:afterword:0', 'afterword', '後書き。'),
    ],
  });
  expect(prompt).toBe(
    [
      buildPrefix(catalogFixture),
      `${contextNote}\n\n前の段落。`,
      '## Items to translate\n[202:title] 第一話\n[900:preface:0] 前書き。\n[900:body:1] 本文。\n[900:afterword:0] 後書き。',
    ].join('\n\n'),
  );
});

// TR-14: the prefix stays byte-identical across batches with different sections and catalogs only change it.
test('TestBuildPrompt_SectionBatches_Prompted_ShareExactPrefix', () => {
  const prefix = buildPrefix(catalogFixture);
  const first = buildPrompt({
    catalog: catalogFixture,
    context: [],
    items: [titleItem('第一話'), sectionItem('900:preface:0', 'preface', '前書き。')],
  });
  const second = buildPrompt({
    catalog: catalogFixture,
    context: [],
    items: [sectionItem('900:afterword:0', 'afterword', '後書き。')],
  });
  expect(first.startsWith(prefix)).toBe(true);
  expect(second.startsWith(prefix)).toBe(true);
  expect(first.slice(prefix.length)).not.toBe(second.slice(prefix.length));
});

// FR-TRANS-11, TR-93, TR-94: prompt items and context trim outer whitespace while keeping internal whitespace.
test('TestBuildPrompt_IndentedText_Prompted_TrimsOuterAndKeepsInternal', () => {
  const prompt = buildPrompt({
    catalog: catalogFixture,
    context: [textItem('900:body:0', '　前\n  の段落。 ')],
    items: [textItem('900:body:1', '\n  次\n  の段落。  ')],
  });
  expect(prompt).toBe(
    [
      buildPrefix(catalogFixture),
      `${contextNote}\n\n前\n  の段落。`,
      '## Items to translate\n[900:body:1] 次\n  の段落。',
    ].join('\n\n'),
  );
});
