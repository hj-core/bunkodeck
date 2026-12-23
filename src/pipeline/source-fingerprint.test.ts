import { expect, test } from 'vitest';
import type { Episode, Paragraph, ParagraphPart, RawEpisode } from '@/domain/translation';
import { shapeEpisode } from './paragraph';
import { sourceFingerprint } from './source-fingerprint';

const textParagraph: Paragraph = {
  id: '202:0',
  text: '太郎は扉を開けた。',
};

const rubyParagraph: Paragraph = {
  id: '202:1',
  text: '強敵（とも）',
};

const episode: Episode = {
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
  title: '第一話',
  paragraphs: [textParagraph, rubyParagraph],
};

const variants: Array<[string, Episode, boolean]> = [
  ['SameSource', { ...episode, paragraphs: [{ ...textParagraph }, { ...rubyParagraph }] }, true],
  ['Title', { ...episode, title: '別の題' }, true],
  ['AnotherSite', { ...episode, site: 'narou' }, true],
  [
    'ChangedText',
    {
      ...episode,
      paragraphs: [{ id: '202:0', text: '太郎は窓を開けた。' }, rubyParagraph],
    },
    false,
  ],
  [
    'ChangedRubyReading',
    {
      ...episode,
      paragraphs: [textParagraph, { id: '202:1', text: '強敵（きょうてき）' }],
    },
    false,
  ],
  [
    'InsertedParagraph',
    {
      ...episode,
      paragraphs: [...episode.paragraphs, { id: '202:2', text: '追記。' }],
    },
    false,
  ],
  ['ReorderedParagraphs', { ...episode, paragraphs: [rubyParagraph, textParagraph] }, false],
  [
    'ChangedParagraphID',
    { ...episode, paragraphs: [{ id: '202:9', text: textParagraph.text }, rubyParagraph] },
    false,
  ],
];

// TR-28: the fingerprint is stable for one source and changes with the body.
test.each(variants)('TestSourceFingerprint_%s_Computed_MatchesExpected', (_case, variant, same) => {
  expect(sourceFingerprint(variant) === sourceFingerprint(episode)).toBe(same);
});

const rawEpisode = (parts: ParagraphPart[]): RawEpisode => ({
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
  title: '第一話',
  paragraphs: [{ id: '202:0', parts }],
});

// TR-28: raw part splits that render the same text share a fingerprint.
test('TestSourceFingerprint_DifferentRawPartSplits_Shaped_SameFingerprint', () => {
  const split = shapeEpisode(
    rawEpisode([
      { kind: 'text', text: 'a' },
      { kind: 'ruby', base: 'bc', reading: 'x' },
    ]),
  );
  const merged = shapeEpisode(
    rawEpisode([
      { kind: 'text', text: 'ab' },
      { kind: 'ruby', base: 'c', reading: 'x' },
    ]),
  );
  expect(sourceFingerprint(split)).toBe(sourceFingerprint(merged));
});

// TR-28: a fixed source keeps its digest, so a silent algorithm change fails.
test('TestSourceFingerprint_FixedEpisode_Computed_GoldenDigest', () => {
  expect(sourceFingerprint(episode)).toBe('ce76d80b245c6c3c');
});
