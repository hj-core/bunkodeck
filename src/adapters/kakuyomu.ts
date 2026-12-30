import type { EpisodeUrl, RawEpisode, SiteAdapter } from '@/domain/site';
import { createEpisodeReading, type EpisodeSelectors, type PageKind } from './reading';

const EPISODE_PATH = /^\/works\/(\d+)\/episodes\/(\d+)\/?$/;

const SELECTORS: EpisodeSelectors = {
  workTitle: ['#contentMain-header-workTitle'],
  episodeTitle: ['.widget-episodeTitle', '.widget-episodeHeader h1'],
  body: '.widget-episodeBody',
  bodyParagraph: '.widget-episodeBody p',
};

const reading = createEpisodeReading(SELECTORS);

/** The page readers the content script needs. */
export const kakuyomuPage = reading.page;

/** The Kakuyomu URL shape is an episode only, so a matched page is always an episode. */
export function kakuyomuPageKind(): PageKind {
  return 'episode';
}

/** Parses a Kakuyomu episode URL, or returns null when it is not one. */
export function parseEpisodeUrl(url: string): EpisodeUrl | null {
  if (!URL.canParse(url)) {
    return null;
  }
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.host !== 'kakuyomu.jp') {
    return null;
  }
  const match = EPISODE_PATH.exec(parsed.pathname);
  if (match === null) {
    return null;
  }
  const [, workId, episodeId] = match;
  if (workId === undefined || episodeId === undefined) {
    return null;
  }
  return { site: 'kakuyomu', workId, episodeId };
}

/** The Kakuyomu site adapter. */
export const kakuyomuAdapter: SiteAdapter = {
  match(url) {
    return parseEpisodeUrl(url) !== null;
  },
  parse(document) {
    const ids = parseEpisodeUrl(document.location.href);
    if (ids === null) {
      throw new Error('not an episode URL');
    }
    const episode: RawEpisode = {
      ...ids,
      workTitle: reading.readWorkTitle(document),
      episodeTitle: reading.readEpisodeTitle(document, ids.episodeId),
      paragraphs: reading.readParagraphs(document, ids.episodeId),
    };
    return episode;
  },
};
