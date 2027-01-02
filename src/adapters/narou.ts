import type { EpisodeUrl, RawEpisode, RawWorkTitle, SiteAdapter } from '@/domain/site';
import { createEpisodeReading, type EpisodeSelectors, type PageKind } from './reading';

/**
 * The content hosts of 小説家になろう. The 18+ portals redirect to
 * `novel18.syosetu.com`, so they are entry points, not additional origins
 * (TR-33).
 */
const HOSTS = ['ncode.syosetu.com', 'novel18.syosetu.com'] as const;

const EPISODE_PATH = /^\/(n\d+[a-z]+)\/(\d+)\/?$/i;
const WORK_PATH = /^\/(n\d+[a-z]+)\/?$/i;

const SELECTORS: EpisodeSelectors = {
  workTitle: ['.c-announce:not(.c-announce--note) a[href^="/n"]'],
  shortStoryWorkTitle: ['h1.p-novel__title'],
  episodeTitle: ['.p-novel__title'],
  body: '.p-novel__body',
  prefaceParagraph: '.p-novel__body .p-novel__text--preface p',
  bodyParagraph:
    '.p-novel__body .p-novel__text:not(.p-novel__text--preface):not(.p-novel__text--afterword) p',
  afterwordParagraph: '.p-novel__body .p-novel__text--afterword p',
};

const reading = createEpisodeReading(SELECTORS);

/** The page readers the content script needs. */
export const narouPage = reading.page;

/** Reads the work title, using the short-story selector for a short story. */
function readNarouWorkTitle(document: Document): RawWorkTitle {
  const ids = parseEpisodeUrl(document.location.href);
  const shortStory = ids !== null && ids.workId === ids.episodeId;
  return reading.readWorkTitle(document, shortStory);
}

/**
 * Reports a work page without an episode body as such: the `/<ncode>/` shape is
 * both the short story and the table of contents, and only the document tells
 * them apart (TR-103).
 */
export function narouPageKind(document: Document): PageKind {
  const ids = parseEpisodeUrl(document.location.href);
  const isWorkUrl = ids !== null && ids.episodeId === ids.workId;
  return isWorkUrl && document.querySelector(SELECTORS.body) === null ? 'work' : 'episode';
}

/**
 * Parses a Narou URL into its IDs, or returns null when it is not one. The
 * ncode is canonicalised to lowercase. A `/<workId>/` page is the short-story
 * shape, with the work ID as its episode ID; whether it carries an episode body
 * is decided from the document, since a serialized work's table of contents
 * has the same URL shape (TR-103).
 */
export function parseEpisodeUrl(url: string): EpisodeUrl | null {
  if (!URL.canParse(url)) {
    return null;
  }
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !(HOSTS as readonly string[]).includes(parsed.host)) {
    return null;
  }
  const episode = EPISODE_PATH.exec(parsed.pathname);
  if (episode !== null) {
    const [, workId, episodeId] = episode;
    if (workId === undefined || episodeId === undefined) {
      return null;
    }
    return { site: 'narou', workId: workId.toLowerCase(), episodeId };
  }
  const work = WORK_PATH.exec(parsed.pathname);
  if (work !== null) {
    const [, workId] = work;
    if (workId === undefined) {
      return null;
    }
    const canonical = workId.toLowerCase();
    return { site: 'narou', workId: canonical, episodeId: canonical };
  }
  return null;
}

/** The Narou site adapter. */
export const narouAdapter: SiteAdapter = {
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
      workTitle: readNarouWorkTitle(document),
      episodeTitle: reading.readEpisodeTitle(document, ids.episodeId),
      ...reading.readParagraphs(document, ids.episodeId),
    };
    return episode;
  },
};
