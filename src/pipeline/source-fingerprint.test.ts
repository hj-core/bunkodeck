import { expect, test } from 'vitest';
import type { RawEpisode, RawParagraph, SourcePart } from '@/domain/site';
import { shapeEpisode } from './episode';
import { sourceFingerprint } from './source-fingerprint';

const textPart = (text: string): SourcePart => ({ kind: 'text', text });
const rubyPart = (base: string, reading: string): SourcePart => ({
  kind: 'ruby',
  base,
  reading,
});

const bodyParagraph = (index: number, parts: SourcePart[]): RawParagraph => ({
  id: `202:body:${index}`,
  section: 'body',
  parts,
});

const episode: RawEpisode = {
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
  workTitle: [textPart('作品名')],
  episodeTitle: { id: '202:title', section: 'title', parts: [textPart('第一話')] },
  preface: [],
  body: [
    bodyParagraph(0, [textPart('太郎は扉を開けた。')]),
    bodyParagraph(1, [rubyPart('強敵', 'とも')]),
  ],
  afterword: [],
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
      body: [
        episode.body[0] ?? bodyParagraph(0, []),
        bodyParagraph(1, [rubyPart(' 強敵 ', ' とも ')]),
      ],
    },
    true,
  ],
  [
    'TextWhitespace',
    {
      ...episode,
      body: [
        bodyParagraph(0, [textPart('太郎は扉を開けた。 ')]),
        episode.body[1] ?? bodyParagraph(1, []),
      ],
    },
    false,
  ],
  [
    'LineBreak',
    {
      ...episode,
      body: [
        bodyParagraph(0, [textPart('太郎は扉を開けた。'), textPart('\n')]),
        episode.body[1] ?? bodyParagraph(1, []),
      ],
    },
    false,
  ],
  [
    'SplitAdjacentTextParts',
    {
      ...episode,
      body: [
        bodyParagraph(0, [textPart('太郎は'), textPart('扉を開けた。')]),
        episode.body[1] ?? bodyParagraph(1, []),
      ],
    },
    false,
  ],
  [
    'ChangedRubyReading',
    {
      ...episode,
      body: [
        episode.body[0] ?? bodyParagraph(0, []),
        bodyParagraph(1, [rubyPart('強敵', 'きょうてき')]),
      ],
    },
    false,
  ],
  [
    'ChangedRubyBase',
    {
      ...episode,
      body: [episode.body[0] ?? bodyParagraph(0, []), bodyParagraph(1, [rubyPart('強豪', 'とも')])],
    },
    false,
  ],
  [
    'InsertedParagraph',
    {
      ...episode,
      body: [...episode.body, bodyParagraph(2, [textPart('追記。')])],
    },
    false,
  ],
  ['RemovedParagraph', { ...episode, body: episode.body.slice(0, 1) }, false],
  ['ReorderedParagraphs', { ...episode, body: [...episode.body].reverse() }, false],
  [
    'ChangedBodyID',
    {
      ...episode,
      body: [
        { id: '202:body:9', section: 'body', parts: episode.body[0]?.parts ?? [] },
        episode.body[1] ?? bodyParagraph(1, []),
      ],
    },
    false,
  ],
  [
    'ChangedSectionIdentity',
    {
      ...episode,
      body: [
        { ...(episode.body[0] ?? bodyParagraph(0, [])), section: 'preface' },
        episode.body[1] ?? bodyParagraph(1, []),
      ],
    },
    false,
  ],
  [
    'InsertedPrefaceParagraph',
    {
      ...episode,
      preface: [{ id: '202:preface:0', section: 'preface', parts: [textPart('前書き')] }],
    },
    false,
  ],
  [
    'InsertedAfterwordParagraph',
    {
      ...episode,
      afterword: [{ id: '202:afterword:0', section: 'afterword', parts: [textPart('後書き')] }],
    },
    false,
  ],
];

// FR-CACHE-02, TR-28, TR-74, TR-75: the fingerprint is stable for one raw source
// and changes with its raw parts, section identity, section membership and IDs.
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
  expect(sourceFingerprint(episode)).toBe('48bf91ebe620ff25');
});
