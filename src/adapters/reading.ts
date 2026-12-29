import type { ParagraphPart, RawParagraph } from '@/domain/site';

// Paragraph parts

/** The elements whose content is never paragraph text (TR-11). */
const SKIPPED_TAGS: ReadonlySet<string> = new Set(['RT', 'RP', 'SCRIPT', 'STYLE']);

/** Whether an element's content is skipped when reading paragraph parts (TR-11). */
function isSkippedElement(element: Element): boolean {
  return SKIPPED_TAGS.has(element.tagName);
}

/** Reads the base text of a ruby element, outside the skipped elements. */
function rubyBaseText(node: Node): string {
  let text = '';
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      text += child.textContent ?? '';
    } else if (child instanceof Element && !isSkippedElement(child)) {
      text += rubyBaseText(child);
    }
  }
  return text;
}

/** Reads a ruby element as a raw ruby part with its untrimmed base and reading. */
function readRubyPart(element: Element): ParagraphPart {
  const reading = [...element.querySelectorAll('rt')].map((rt) => rt.textContent ?? '').join('');
  const base = rubyBaseText(element);
  return { kind: 'ruby', base, reading };
}

/** Yields the parts of one element. */
function* collectElementParts(element: Element): Generator<ParagraphPart> {
  if (isSkippedElement(element)) {
    return;
  }
  switch (element.tagName) {
    case 'BR':
      yield { kind: 'text', text: '\n' };
      return;
    case 'RUBY':
      yield readRubyPart(element);
      return;
    default:
      yield* collectNodeParts(element);
  }
}

/** Yields the raw parts of a node, in document order. */
function* collectNodeParts(node: Node): Generator<ParagraphPart> {
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      yield { kind: 'text', text: child.textContent ?? '' };
    } else if (child instanceof Element) {
      yield* collectElementParts(child);
    }
  }
}

/**
 * Reads the raw parts of one paragraph element: every text node untrimmed,
 * every `<br>` as a newline text part, and every ruby element as a ruby part
 * with its untrimmed base and reading, in document order (FR-TRANS-03, TR-11, TR-12).
 */
export function readParagraphParts(node: Node): ParagraphPart[] {
  return [...collectNodeParts(node)];
}

// Episode reading

/** What a matched page is: an episode, or a work page without an episode body. */
export type PageKind = 'episode' | 'work';

/** The selectors one adapter reads an episode page with. */
export interface EpisodeSelectors {
  /** The work-title selectors, tried in order. */
  readonly workTitle: readonly string[];
  /** The short-story work-title selectors, tried in order; falls back to workTitle. */
  readonly shortStoryWorkTitle?: readonly string[];
  /** The episode-title selectors, tried in order. */
  readonly episodeTitle: readonly string[];
  /** The episode body. */
  readonly body: string;
  /** The body paragraphs. */
  readonly bodyParagraph: string;
}

/** The page readers the content script needs from one adapter. */
export interface PageReaders {
  /** Reads the episode body element, or null when the page has none. */
  readonly readBodyElement: (document: Document) => HTMLElement | null;
  /** Reads the body paragraph elements, in document order. */
  readonly readParagraphElements: (document: Document) => HTMLElement[];
}

/** The readers of one adapter's episode page. */
export interface EpisodeReading {
  /** The body, paragraph and work-title readers, as the registry needs them. */
  readonly page: PageReaders;
  /** Reads the work title, trimmed, or empty text when it is absent. */
  readWorkTitle(document: Document, shortStory?: boolean): string;
  /** Reads the episode title from the first non-empty selector match, or ''. */
  readEpisodeTitle(document: Document): string;
  /** Reads the body paragraphs, keeping the document index. */
  readParagraphs(document: Document, episodeId: string): RawParagraph[];
}

/** Reads the first matched non-empty trimmed text of the selectors, or ''. */
function readFirstText(document: Document, selectors: readonly string[]): string {
  for (const selector of selectors) {
    const text = document.querySelector(selector)?.textContent?.trim();
    if (text !== undefined && text !== '') {
      return text;
    }
  }
  return '';
}

/** Creates the readers of one adapter's episode page over its own selectors. */
export function createEpisodeReading(selectors: EpisodeSelectors): EpisodeReading {
  const readParagraphElements = (document: Document): HTMLElement[] => [
    ...document.querySelectorAll<HTMLElement>(selectors.bodyParagraph),
  ];
  const readWorkTitle = (document: Document, shortStory = false): string =>
    readFirstText(
      document,
      shortStory ? (selectors.shortStoryWorkTitle ?? selectors.workTitle) : selectors.workTitle,
    );
  const readEpisodeTitle = (document: Document): string =>
    readFirstText(document, selectors.episodeTitle);
  return {
    page: {
      readBodyElement: (document) => document.querySelector<HTMLElement>(selectors.body),
      readParagraphElements,
    },
    readWorkTitle,
    readEpisodeTitle,
    readParagraphs(document, episodeId) {
      return readParagraphElements(document).map((node, index) => ({
        id: `${episodeId}:${index}`,
        parts: readParagraphParts(node),
      }));
    },
  };
}
