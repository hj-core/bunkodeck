import { expect, test } from 'vitest';
import type { ProviderReply, ProviderRequest } from '@/domain/ports';
import type { Catalog, Paragraph, ParagraphPart, TermPair } from '@/domain/types';
import { buildPrefix, buildPrompt, followUpMissing, serializeCatalog } from './prompt';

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

/** Builds a paragraph of plain text. */
function textParagraph(id: string, text: string): Paragraph {
  return { id, parts: [{ kind: 'text', text }] };
}

const catalogFixture = catalog({
  style: '丁寧な文体',
  terms: [{ source: '魔法', target: '魔術', enabled: true }],
  notes: ['主人公は一人称'],
});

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

// TR-14: the serialized catalog is part of the stable prefix.
test('TestBuildPrefix_Catalog_Returned_ContainsSerializedCatalog', () => {
  expect(buildPrefix(catalogFixture)).toContain(serializeCatalog(catalogFixture));
});

const instructionCases: Array<[string, string]> = [
  ['Divider', 'repeat it unchanged'],
  ['RubyDoubleMeaning', 'Keep both senses'],
];

// TR-11, TR-12: the prefix carries the divider rule and the two-sense ruby rule.
test.each(instructionCases)('TestBuildPrefix_%sInstruction_Returned_Present', (_case, fragment) => {
  expect(buildPrefix(catalogFixture)).toContain(fragment);
});

// TR-14: the prefix is byte-identical across batches, and only the suffix varies.
test('TestBuildPrompt_DifferentBatches_Prompted_ShareExactPrefixWithDifferentSuffixes', () => {
  const prefix = buildPrefix(catalogFixture);
  const first = buildPrompt({
    catalog: catalogFixture,
    context: [],
    paragraphs: [textParagraph('900:0', '一つ目。')],
  });
  const second = buildPrompt({
    catalog: catalogFixture,
    context: [textParagraph('900:0', '一つ目。')],
    paragraphs: [textParagraph('900:1', '二つ目。')],
  });
  expect(first.startsWith(prefix)).toBe(true);
  expect(second.startsWith(prefix)).toBe(true);
  expect(first.slice(prefix.length)).not.toBe(second.slice(prefix.length));
});

const renderCases: Array<[string, ParagraphPart[], string]> = [
  ['Ruby', [{ kind: 'ruby', base: '強敵', reading: 'とも' }], '強敵（とも）'],
  [
    'Mixed',
    [
      { kind: 'text', text: '前' },
      { kind: 'ruby', base: '剣', reading: 'つるぎ' },
      { kind: 'text', text: '後' },
    ],
    '前剣（つるぎ）後',
  ],
];

// TR-12: a ruby part renders as base（reading）.
test.each(renderCases)('TestBuildPrompt_%sParts_Prompted_Rendered', (_case, parts, expected) => {
  const prompt = buildPrompt({
    catalog: catalogFixture,
    context: [],
    paragraphs: [{ id: '900:0', parts }],
  });
  expect(prompt).toContain(`[900:0] ${expected}`);
});

// TR-16: an empty source paragraph renders as its ID with no text after it.
test('TestBuildPrompt_EmptyParagraph_Prompted_RendersIDWithoutText', () => {
  const prompt = buildPrompt({
    catalog: catalogFixture,
    context: [],
    paragraphs: [{ id: '900:0', parts: [] }],
  });
  expect(prompt).toContain('[900:0]');
  expect(prompt).not.toContain('[900:0] ');
});

// TR-13: the context is rendered before the batch and its IDs are not returned.
test('TestBuildPrompt_WithContext_Prompted_ContextBeforeBatchWithoutItsID', () => {
  const prompt = buildPrompt({
    catalog: catalogFixture,
    context: [textParagraph('900:0', '前の段落。')],
    paragraphs: [textParagraph('900:1', '次の段落。')],
  });
  expect(prompt).toContain('前の段落。');
  expect(prompt.indexOf('前の段落。')).toBeLessThan(prompt.indexOf('## Paragraphs to translate'));
  expect(prompt).not.toContain('900:0');
  expect(prompt).toContain('[900:1] 次の段落。');
});

// TR-13: without context the prompt has no context section.
test('TestBuildPrompt_NoContext_Prompted_NoContextSection', () => {
  const prompt = buildPrompt({
    catalog: catalogFixture,
    context: [],
    paragraphs: [textParagraph('900:0', '一文。')],
  });
  expect(prompt).not.toContain('## Context');
});

// TR-17: a follow-up keeps the earlier messages, the model and the signal, and adds only
// the reply and the missing IDs.
test('TestFollowUpMissing_Conversation_Appended_KeepsEarlierMessagesAndAddsMissingIDs', () => {
  const request: ProviderRequest = {
    model: 'model-1',
    messages: [
      { role: 'user', content: '最初の依頼。' },
      { role: 'assistant', content: '{"translations":[]}' },
    ],
    signal: new AbortController().signal,
  };
  const reply: ProviderReply = { translations: [{ id: '900:0', text: '訳文' }] };
  const next = followUpMissing(request, reply, ['900:1', '900:2']);
  expect(next.model).toBe(request.model);
  expect(next.signal).toBe(request.signal);
  expect(next.messages.slice(0, request.messages.length)).toEqual(request.messages);
  expect(next.messages).toHaveLength(request.messages.length + 2);
  expect(next.messages.at(-2)).toEqual({ role: 'assistant', content: JSON.stringify(reply) });
  expect(next.messages.at(-1)).toMatchObject({ role: 'user' });
  expect(next.messages.at(-1)?.content).toContain('900:1');
  expect(next.messages.at(-1)?.content).toContain('900:2');
  expect(next.messages.at(-1)?.content).not.toContain('900:0');
});
