import { expect, test } from 'vitest';
import type { RawEpisode, SourcePart } from '@/domain/site';
import { shapeEpisode } from './paragraph';
import { sourceFingerprint } from './source-fingerprint';

const textPart = (text: string): SourcePart => ({ kind: 'text', text });
const rubyPart = (base: string, reading: string): SourcePart => ({
  kind: 'ruby',
  base,
  reading,
});

const episode: RawEpisode = {
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
  workTitle: [textPart('作品名')],
  episodeTitle: { id: '202:title', parts: [textPart('第一話')] },
  paragraphs: [
    { id: '202:0', parts: [textPart('太郎は扉を開けた。')] },
    { id: '202:1', parts: [rubyPart('強敵', 'とも')] },
  ],
};

const variants: Array<[string, RawEpisode, boolean]> = [
  ['SameSource', episode, true],
  [
    'EpisodeTitle',
    { ...episode, episodeTitle: { ...episode.episodeTitle, parts: [textPart('別の題')] } },
    false,
  ],
  [
    'EpisodeTitleRubyReadingChanged',
    {
      ...episode,
      episodeTitle: {
        ...episode.episodeTitle,
        parts: [rubyPart('第一話', 'だいいちわ')],
      },
    },
    false,
  ],
  [
    'EpisodeTitleTextWhitespace',
    {
      ...episode,
      episodeTitle: { ...episode.episodeTitle, parts: [textPart('第一話 ')] },
    },
    false,
  ],
  ['WorkTitle', { ...episode, workTitle: [textPart('別作品')] }, true],
  ['AnotherSite', { ...episode, site: 'narou' }, true],
  [
    'RubyPadding',
    {
      ...episode,
      paragraphs: [
        episode.paragraphs[0] ?? { id: '202:0', parts: [] },
        { id: '202:1', parts: [rubyPart(' 強敵 ', ' とも ')] },
      ],
    },
    true,
  ],
  [
    'TextWhitespace',
    {
      ...episode,
      paragraphs: [
        { id: '202:0', parts: [textPart('太郎は扉を開けた。 ')] },
        episode.paragraphs[1] ?? { id: '202:1', parts: [] },
      ],
    },
    false,
  ],
  [
    'LineBreak',
    {
      ...episode,
      paragraphs: [
        { id: '202:0', parts: [textPart('太郎は扉を開けた。'), textPart('\n')] },
        episode.paragraphs[1] ?? { id: '202:1', parts: [] },
      ],
    },
    false,
  ],
  [
    'SplitAdjacentTextParts',
    {
      ...episode,
      paragraphs: [
        { id: '202:0', parts: [textPart('太郎は'), textPart('扉を開けた。')] },
        episode.paragraphs[1] ?? { id: '202:1', parts: [] },
      ],
    },
    false,
  ],
  [
    'ChangedRubyReading',
    {
      ...episode,
      paragraphs: [
        episode.paragraphs[0] ?? { id: '202:0', parts: [] },
        { id: '202:1', parts: [rubyPart('強敵', 'きょうてき')] },
      ],
    },
    false,
  ],
  [
    'ChangedRubyBase',
    {
      ...episode,
      paragraphs: [
        episode.paragraphs[0] ?? { id: '202:0', parts: [] },
        { id: '202:1', parts: [rubyPart('強豪', 'とも')] },
      ],
    },
    false,
  ],
  [
    'InsertedParagraph',
    {
      ...episode,
      paragraphs: [...episode.paragraphs, { id: '202:2', parts: [textPart('追記。')] }],
    },
    false,
  ],
  ['RemovedParagraph', { ...episode, paragraphs: episode.paragraphs.slice(0, 1) }, false],
  ['ReorderedParagraphs', { ...episode, paragraphs: [...episode.paragraphs].reverse() }, false],
  [
    'ChangedParagraphID',
    {
      ...episode,
      paragraphs: [
        { id: '202:9', parts: episode.paragraphs[0]?.parts ?? [] },
        episode.paragraphs[1] ?? { id: '202:1', parts: [] },
      ],
    },
    false,
  ],
];

// FR-CACHE-02, TR-28, TR-74, TR-75: the fingerprint is stable for one raw source
// and changes with its raw parts.
test.each(variants)('TestSourceFingerprint_%s_Computed_MatchesExpected', (_case, variant, same) => {
  expect(sourceFingerprint(variant) === sourceFingerprint(episode)).toBe(same);
});

// FR-CACHE-02, TR-28, TR-75: shaping carries the fingerprint computed from the raw parts on the episode.
test('TestSourceFingerprint_ShapedEpisode_Carries_RawDigest', () => {
  expect(shapeEpisode(episode).sourceFingerprint).toBe(sourceFingerprint(episode));
});

// TR-75: trimming a ruby title's base and reading does not change the digest.
test('TestSourceFingerprint_TitleRubyPadding_Computed_SameAsUnpadded', () => {
  const rubyTitle: RawEpisode = {
    ...episode,
    episodeTitle: { ...episode.episodeTitle, parts: [rubyPart('第一話', 'だいいちわ')] },
  };
  const paddedTitle: RawEpisode = {
    ...episode,
    episodeTitle: {
      ...episode.episodeTitle,
      parts: [rubyPart(' 第一話 ', ' だいいちわ ')],
    },
  };
  expect(sourceFingerprint(paddedTitle)).toBe(sourceFingerprint(rubyTitle));
});

// TR-75: a fixed raw source keeps its digest, so a silent algorithm change fails.
test('TestSourceFingerprint_FixedEpisode_Computed_GoldenDigest', () => {
  expect(sourceFingerprint(episode)).toBe('2e2b71b649cbecdd');
});
