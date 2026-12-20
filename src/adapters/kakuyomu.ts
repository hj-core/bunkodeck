import type { SiteAdapter } from '@/domain/site';
import type { Episode, Paragraph } from '@/domain/translation';
import { readParagraphParts } from './paragraphs';

/** The work and episode IDs of a Kakuyomu episode URL. */
export interface EpisodeUrl {
  workId: string;
  episodeId: string;
}

const EPISODE_PATH = /^\/works\/(\d+)\/episodes\/(\d+)\/?$/;

const SELECTORS = {
  title: ['.widget-episodeTitle', '.widget-episodeHeader h1'],
  body: '.widget-episodeBody',
  bodyParagraph: '.widget-episodeBody p',
} as const;

/** The episode body element, or null when the page has none. */
export function episodeBody(document: Document): HTMLElement | null {
  return document.querySelector<HTMLElement>(SELECTORS.body);
}

/** The body paragraph elements, in document order. */
export function episodeParagraphs(document: Document): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(SELECTORS.bodyParagraph)];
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
  return { workId, episodeId };
}

/** Reads the episode title, or an empty string. */
function readTitle(document: Document): string {
  for (const selector of SELECTORS.title) {
    const title = document.querySelector(selector)?.textContent?.trim();
    if (title !== undefined && title !== '') {
      return title;
    }
  }
  return '';
}

/** Reads the body paragraphs, keeping the document index. */
function readParagraphs(document: Document, episodeId: string): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  document.querySelectorAll(SELECTORS.bodyParagraph).forEach((node, index) => {
    paragraphs.push({
      id: `${episodeId}:${index}`,
      parts: readParagraphParts(node),
    });
  });
  return paragraphs;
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
    const episode: Episode = {
      site: 'kakuyomu',
      ...ids,
      title: readTitle(document),
      paragraphs: readParagraphs(document, ids.episodeId),
    };
    return episode;
  },
};
