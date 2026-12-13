import type { SiteAdapter } from '@/domain/ports';
import type { Episode, Paragraph } from '@/domain/types';

/** The work and episode IDs of a Kakuyomu episode URL. */
export interface EpisodeUrl {
  workId: string;
  episodeId: string;
}

const EPISODE_PATH = /^\/works\/(\d+)\/episodes\/(\d+)\/?$/;

const TITLE_SELECTORS = ['.widget-episodeTitle', '.widget-episodeHeader h1'] as const;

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
  for (const selector of TITLE_SELECTORS) {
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
  document.querySelectorAll('.widget-episodeBody p').forEach((node, index) => {
    const text = (node.textContent ?? '').trim();
    paragraphs.push({
      id: `${episodeId}:${index}`,
      parts: text === '' ? [] : [{ kind: 'text', text }],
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
      ...ids,
      title: readTitle(document),
      paragraphs: readParagraphs(document, ids.episodeId),
    };
    return episode;
  },
};
