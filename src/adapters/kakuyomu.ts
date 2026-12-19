import type { SiteAdapter } from '@/domain/ports';
import type { Episode, Paragraph, ParagraphPart } from '@/domain/types';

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

/** Reads the base text of a ruby element, outside rt and rp. */
function baseText(node: Node): string {
  let text = '';
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      text += child.textContent ?? '';
    } else if (child instanceof Element && child.tagName !== 'RT' && child.tagName !== 'RP') {
      text += baseText(child);
    }
  }
  return text;
}

/** Reads a ruby element as a ruby part, or its base as text when there is no reading. */
function readRuby(element: Element): ParagraphPart {
  const reading = [...element.querySelectorAll('rt')]
    .map((rt) => rt.textContent ?? '')
    .join('')
    .trim();
  const base = baseText(element).trim();
  return reading === '' ? { kind: 'text', text: base } : { kind: 'ruby', base, reading };
}

/** Yields the parts of one element. */
function* collectElement(element: Element): Generator<ParagraphPart> {
  switch (element.tagName) {
    case 'RT':
    case 'RP':
    case 'SCRIPT':
    case 'STYLE':
      return;
    case 'BR':
      yield { kind: 'text', text: '\n' };
      return;
    case 'RUBY':
      yield readRuby(element);
      return;
    default:
      yield* collectParts(element);
  }
}

/** Yields the raw parts of a node, in document order. */
function* collectParts(node: Node): Generator<ParagraphPart> {
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      const text = child.textContent ?? '';
      if (text.trim() !== '') {
        yield { kind: 'text', text };
      }
    } else if (child instanceof Element) {
      yield* collectElement(child);
    }
  }
}

/** Merges adjacent text, trims each run and drops empty runs. */
function mergeText(parts: Iterable<ParagraphPart>): ParagraphPart[] {
  const merged: ParagraphPart[] = [];
  const run: string[] = [];

  const flush = () => {
    const text = run.join('').trim();
    if (text !== '') {
      merged.push({ kind: 'text', text });
    }
    run.length = 0;
  };

  for (const part of parts) {
    if (part.kind === 'text') {
      run.push(part.text);
    } else {
      flush();
      merged.push(part);
    }
  }
  flush();
  return merged;
}

/** Reads the body paragraphs, keeping the document index. */
function readParagraphs(document: Document, episodeId: string): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  document.querySelectorAll(SELECTORS.bodyParagraph).forEach((node, index) => {
    paragraphs.push({
      id: `${episodeId}:${index}`,
      parts: mergeText(collectParts(node)),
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
