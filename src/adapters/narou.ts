import type { SiteAdapter } from '@/domain/site';
import type { Episode, Paragraph } from '@/domain/translation';
import { readParagraphParts } from './paragraphs';

/** The work and episode IDs of a Narou URL. */
export interface EpisodeUrl {
  workId: string;
  episodeId: string;
}

/**
 * The content hosts of 小説家になろう. The 18+ portals redirect to
 * `novel18.syosetu.com`, so they are entry points, not additional origins
 * (TR-33).
 */
const HOSTS = ['ncode.syosetu.com', 'novel18.syosetu.com'] as const;

const EPISODE_PATH = /^\/(n\d+[a-z]+)\/(\d+)\/?$/i;
const WORK_PATH = /^\/(n\d+[a-z]+)\/?$/i;

const SELECTORS = {
  title: '.p-novel__title',
  body: '.p-novel__body',
  bodyParagraph:
    '.p-novel__body .p-novel__text:not(.p-novel__text--preface):not(.p-novel__text--afterword) p',
} as const;

/** The episode body element, or null when the page has none. */
export function episodeBody(document: Document): HTMLElement | null {
  return document.querySelector<HTMLElement>(SELECTORS.body);
}

/** The body paragraph elements, in document order. */
export function episodeParagraphs(document: Document): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(SELECTORS.bodyParagraph)];
}

/**
 * Parses a Narou URL into its IDs, or returns null when it is not one. The
 * ncode is canonicalised to lowercase. A `/<workId>/` page is the short-story
 * shape, with the work ID as its episode ID; whether it carries an episode body
 * is decided from the document, since a serialized work's table of contents
 * has the same URL shape (TR-10).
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
    return { workId: workId.toLowerCase(), episodeId };
  }
  const work = WORK_PATH.exec(parsed.pathname);
  if (work !== null) {
    const [, workId] = work;
    if (workId === undefined) {
      return null;
    }
    const canonical = workId.toLowerCase();
    return { workId: canonical, episodeId: canonical };
  }
  return null;
}

/** Reads the episode title, or an empty string. */
function readTitle(document: Document): string {
  return document.querySelector(SELECTORS.title)?.textContent?.trim() ?? '';
}

/** Reads the body paragraphs, keeping the document index. */
function readParagraphs(document: Document, episodeId: string): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  document.querySelectorAll(SELECTORS.bodyParagraph).forEach((node, index) => {
    paragraphs.push({ id: `${episodeId}:${index}`, parts: readParagraphParts(node) });
  });
  return paragraphs;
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
    const episode: Episode = {
      site: 'narou',
      ...ids,
      title: readTitle(document),
      paragraphs: readParagraphs(document, ids.episodeId),
    };
    return episode;
  },
};
