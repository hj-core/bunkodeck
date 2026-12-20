import { expect, test } from 'vitest';
import type { Episode, Paragraph } from '@/domain/translation';
import { sourceFingerprint } from './source-fingerprint';

const textParagraph: Paragraph = {
  id: '202:0',
  parts: [{ kind: 'text', text: '太郎は扉を開けた。' }],
};

const rubyParagraph: Paragraph = {
  id: '202:1',
  parts: [{ kind: 'ruby', base: '強敵', reading: 'とも' }],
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
      paragraphs: [
        { id: '202:0', parts: [{ kind: 'text', text: '太郎は窓を開けた。' }] },
        rubyParagraph,
      ],
    },
    false,
  ],
  [
    'ChangedRubyReading',
    {
      ...episode,
      paragraphs: [
        textParagraph,
        { id: '202:1', parts: [{ kind: 'ruby', base: '強敵', reading: 'きょうてき' }] },
      ],
    },
    false,
  ],
  [
    'InsertedParagraph',
    {
      ...episode,
      paragraphs: [
        ...episode.paragraphs,
        { id: '202:2', parts: [{ kind: 'text', text: '追記。' }] },
      ],
    },
    false,
  ],
  ['ReorderedParagraphs', { ...episode, paragraphs: [rubyParagraph, textParagraph] }, false],
  [
    'ChangedParagraphID',
    { ...episode, paragraphs: [{ id: '202:9', parts: textParagraph.parts }, rubyParagraph] },
    false,
  ],
];

// TR-28: the fingerprint is stable for one source and changes with the body.
test.each(variants)('TestSourceFingerprint_%s_Computed_MatchesExpected', (_case, variant, same) => {
  expect(sourceFingerprint(variant) === sourceFingerprint(episode)).toBe(same);
});

// TR-28: tagged parts keep different text-and-ruby sequences apart.
test('TestSourceFingerprint_DifferentPartSplit_Computed_Different', () => {
  const split: Episode = {
    ...episode,
    paragraphs: [
      {
        id: '202:0',
        parts: [
          { kind: 'text', text: 'a' },
          { kind: 'ruby', base: 'bc', reading: 'x' },
        ],
      },
    ],
  };
  const merged: Episode = {
    ...episode,
    paragraphs: [
      {
        id: '202:0',
        parts: [
          { kind: 'text', text: 'ab' },
          { kind: 'ruby', base: 'c', reading: 'x' },
        ],
      },
    ],
  };
  expect(sourceFingerprint(split)).not.toBe(sourceFingerprint(merged));
});

// TR-28: a fixed source keeps its digest, so a silent algorithm change fails.
test('TestSourceFingerprint_FixedEpisode_Computed_GoldenDigest', () => {
  expect(sourceFingerprint(episode)).toBe('5b11f61b9f64ff1c');
});
